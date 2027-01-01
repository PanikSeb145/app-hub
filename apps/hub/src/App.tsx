import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppEntry, Connection, UpdateCandidate } from "@app-hub/updater-core";
import { checkForUpdates, compareVersions, fetchManifest, isNewer } from "@app-hub/updater-core";
import { Badge, Button, Card } from "@app-hub/ui";
import {
  CHANNEL_KEY,
  DEFAULT_MANIFEST_URL,
  GITHUB_OAUTH_CLIENT_ID,
  MANIFEST_URL_KEY,
} from "./config";
import {
  downloadGitHubConnectionApk,
  getAndroidInstalledVersion,
  getGitHubAuthStatus,
  installDownloadedApk,
  isAndroid,
  isTauri,
  launchAndroidApp,
  logoutGitHub,
  notifyGitHubDeviceCode,
  openAndroidSettings,
  openExternal,
  platform,
  pollGitHubDeviceLogin,
  resolveGitHubConnectionApk,
  scanApkDownloads,
  startGitHubDeviceLogin,
} from "./platform";
import type {
  AndroidInstalledVersion,
  AndroidScanResult,
  DownloadedApk,
  GitHubApkSource,
  GitHubAuthStatus,
  GitHubDeviceLogin,
} from "./platform";

type Channel = "stable" | "beta";

const DEVICE_FLOW_KEY = "app-hub.github-device-flow";

// Bekannte Android-Paketnamen für Apps aus dem Manifest (für APKs in Downloads).
const ANDROID_PACKAGE_BY_APP: Record<string, string> = {
  hub: "de.panikseb.apphub",
  "opencode-dashboard": "com.opencode.dashboard",
};

type StoredDeviceFlow = GitHubDeviceLogin & { startedAt: number };

function readStoredDeviceFlow(): StoredDeviceFlow | null {
  try {
    const raw = localStorage.getItem(DEVICE_FLOW_KEY);
    if (!raw) {
      return null;
    }
    const value = JSON.parse(raw) as Partial<StoredDeviceFlow>;
    if (
      typeof value.deviceCode !== "string" ||
      typeof value.userCode !== "string" ||
      typeof value.verificationUri !== "string" ||
      typeof value.expiresIn !== "number" ||
      typeof value.interval !== "number" ||
      typeof value.startedAt !== "number"
    ) {
      return null;
    }
    if (Date.now() - value.startedAt > (value.expiresIn + 30) * 1000) {
      localStorage.removeItem(DEVICE_FLOW_KEY);
      return null;
    }
    return value as StoredDeviceFlow;
  } catch {
    localStorage.removeItem(DEVICE_FLOW_KEY);
    return null;
  }
}

function writeStoredDeviceFlow(flow: StoredDeviceFlow | null): void {
  try {
    if (!flow) {
      localStorage.removeItem(DEVICE_FLOW_KEY);
      return;
    }
    localStorage.setItem(DEVICE_FLOW_KEY, JSON.stringify(flow));
  } catch {
    // Lokaler Speicher nicht verfügbar (z. B. privater Modus) – Flow nur im Speicher halten.
  }
}

function isTerminalDeviceFlowError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("abgelaufen") ||
    lower.includes("abgelehnt") ||
    lower.includes("access_denied") ||
    lower.includes("expired_token") ||
    lower.includes("client-id")
  );
}

function androidPackageFor(entry: { id: string; androidPackage?: string }): string | undefined {
  return entry.androidPackage ?? ANDROID_PACKAGE_BY_APP[entry.id];
}

export function App() {
  const [manifestUrl, setManifestUrl] = useState(
    () => localStorage.getItem(MANIFEST_URL_KEY) ?? DEFAULT_MANIFEST_URL,
  );
  const [channel, setChannel] = useState<Channel>(() =>
    localStorage.getItem(CHANNEL_KEY) === "beta" ? "beta" : "stable",
  );
  const [candidates, setCandidates] = useState<UpdateCandidate[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [scan, setScan] = useState<AndroidScanResult | null>(null);
  const [androidInstalled, setAndroidInstalled] = useState<
    Record<string, AndroidInstalledVersion>
  >({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, number | null>>({});
  const [log, setLog] = useState<string[]>([]);
  const [githubAuth, setGithubAuth] = useState<GitHubAuthStatus | null>(null);
  const [githubDevice, setGithubDevice] = useState<StoredDeviceFlow | null>(() =>
    readStoredDeviceFlow(),
  );
  const [githubApks, setGithubApks] = useState<Record<string, GitHubApkSource | null>>({});
  const [githubStarting, setGithubStarting] = useState(false);
  const [githubChecking, setGithubChecking] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);

  const appendLogRef = useRef<(line: string) => void>(() => {});
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const githubDeviceRef = useRef<StoredDeviceFlow | null>(githubDevice);
  const pollInFlightCodeRef = useRef<string | null>(null);
  const pollWantedRef = useRef(false);
  const pollScheduleRef = useRef<(ms: number) => void>(() => {});

  const appendLog = useCallback((line: string) => {
    const stamp = new Date().toLocaleTimeString();
    setLog((current) => ["[" + stamp + "] " + line, ...current].slice(0, 200));
  }, []);
  appendLogRef.current = appendLog;

  const updateGithubDevice = useCallback((next: StoredDeviceFlow | null) => {
    githubDeviceRef.current = next;
    setGithubDevice(next);
    writeStoredDeviceFlow(next);
  }, []);

  const refreshAndroid = useCallback(
    async (list: { id: string; androidPackage?: string }[]) => {
      if (!isAndroid) {
        return;
      }
      try {
        const result = await scanApkDownloads();
        setScan(result);
        const withPackage = list.filter((item) => item.androidPackage);
        const entries = await Promise.all(
          withPackage.map(async (item) => {
            const info = await getAndroidInstalledVersion(item.androidPackage ?? "");
            return [item.id, info] as const;
          }),
        );
        setAndroidInstalled(Object.fromEntries(entries));
        appendLogRef.current(
          "Downloads geprüft: " +
            result.apks.length +
            " APK(s)" +
            (result.hasAllFilesAccess ? "" : " (kein Zugriff auf Downloads)"),
        );
      } catch (error) {
        appendLogRef.current(
          "Downloads-Scan fehlgeschlagen: " +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    },
    [],
  );

  const refreshGitHub = useCallback(async (list: Connection[]) => {
    if (!isTauri) {
      setGithubAuth({ loggedIn: false, login: "", name: null, avatarUrl: null });
      setGithubApks({});
      return false;
    }
    try {
      const auth = await getGitHubAuthStatus();
      setGithubAuth(auth);
      if (auth.loggedIn) {
        updateGithubDevice(null);
        setGithubError(null);
      }
      if (!auth.loggedIn) {
        setGithubApks({});
        return false;
      }
      const entries = await Promise.all(
        list.map(async (item) => {
          try {
            const source = await resolveGitHubConnectionApk(item.repoUrl);
            return [item.id, source] as const;
          } catch (error) {
            appendLogRef.current(
              "GitHub (" +
                item.name +
                "): " +
                (error instanceof Error ? error.message : String(error)),
            );
            return [item.id, null] as const;
          }
        }),
      );
      setGithubApks(Object.fromEntries(entries) as Record<string, GitHubApkSource | null>);
      return true;
    } catch (error) {
      appendLogRef.current(
        "GitHub-Status fehlgeschlagen: " +
          (error instanceof Error ? error.message : String(error)),
      );
      return false;
    }
  }, [updateGithubDevice]);

  const refresh = useCallback(async () => {
    try {
      appendLogRef.current("Prüfe Manifest: " + manifestUrl);
      const [manifest, installed] = await Promise.all([
        fetchManifest(manifestUrl),
        platform.getInstalled(),
      ]);
      setCandidates(checkForUpdates(manifest, installed, channel));
      setConnections(manifest.connections);
      appendLogRef.current("Manifest geladen: " + manifest.apps.length + " Apps.");
      const androidTargets = [
        ...manifest.connections,
        ...manifest.apps.map((entry) => ({
          id: entry.id,
          androidPackage: androidPackageFor(entry),
        })),
      ];
      await refreshAndroid(androidTargets);
      await refreshGitHub(manifest.connections);
    } catch (error) {
      appendLogRef.current("Fehler: " + (error instanceof Error ? error.message : String(error)));
    }
  }, [channel, manifestUrl, refreshAndroid, refreshGitHub]);
  refreshRef.current = refresh;

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    localStorage.setItem(MANIFEST_URL_KEY, manifestUrl);
  }, [manifestUrl]);

  useEffect(() => {
    localStorage.setItem(CHANNEL_KEY, channel);
  }, [channel]);

  // Nach Rückkehr aus Browser, Installer oder Einstellungen neu prüfen.
  useEffect(() => {
    if (!isAndroid) {
      return;
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshRef.current();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);

  // GitHub-Gerätecode-Flow (OAuth Device Flow): robustes Polling, das auch nach
  // App-Pause/Rückkehr aus dem Browser oder nach einem WebView-Neustart weiterläuft.
  useEffect(() => {
    if (!githubDevice) {
      pollWantedRef.current = false;
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    pollWantedRef.current = true;

    const schedule = (ms: number) => {
      if (cancelled || !pollWantedRef.current) {
        return;
      }
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(() => {
        void poll("timer");
      }, ms);
    };
    pollScheduleRef.current = schedule;

    const poll = async (reason: "timer" | "resume" | "manual" | "start") => {
      const current = githubDeviceRef.current;
      if (!current || !pollWantedRef.current) {
        return;
      }
      if (pollInFlightCodeRef.current === current.deviceCode) {
        // Gleiches Flow-Polling läuft bereits (z. B. alter Effekt/StrictMode).
        // Dessen finally stößt per pollScheduleRef einen Folge-Poll an.
        return;
      }

      const remainingMs = (current.expiresIn + 30) * 1000 - (Date.now() - current.startedAt);
      if (remainingMs <= 0) {
        updateGithubDevice(null);
        const msg = "Der GitHub-Code ist abgelaufen. Bitte neu starten.";
        setGithubError(msg);
        appendLogRef.current("GitHub-Anmeldung: " + msg);
        return;
      }

      pollInFlightCodeRef.current = current.deviceCode;
      if (reason !== "timer") {
        setGithubChecking(true);
      }
      let nextDelayMs: number | null = null;
      try {
        const result = await pollGitHubDeviceLogin(GITHUB_OAUTH_CLIENT_ID, current.deviceCode);
        if (githubDeviceRef.current?.deviceCode !== current.deviceCode) {
          return;
        }
        if (result.status === "authorized" && result.auth) {
          updateGithubDevice(null);
          setGithubError(null);
          setGithubAuth(result.auth);
          appendLogRef.current("Mit GitHub angemeldet als @" + result.auth.login + ".");
          await refreshRef.current();
          return;
        }
        if (result.status === "slow_down") {
          const next: StoredDeviceFlow = { ...current, interval: Math.max(current.interval + 5, 10) };
          updateGithubDevice(next);
          nextDelayMs = next.interval * 1000 + 500;
          return;
        }
        // authorization_pending
        nextDelayMs = Math.max(5, githubDeviceRef.current?.interval ?? current.interval) * 1000 + 500;
      } catch (error) {
        if (githubDeviceRef.current?.deviceCode !== current.deviceCode) {
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        if (isTerminalDeviceFlowError(message)) {
          updateGithubDevice(null);
          setGithubError(message);
          appendLogRef.current("GitHub-Anmeldung: " + message);
          return;
        }
        appendLogRef.current(
          "GitHub-Anmeldung wird fortgesetzt (" +
            (reason === "resume" ? "nach Rückkehr" : "temporärer Fehler") +
            "): " +
            message,
        );
        nextDelayMs = Math.max(8, githubDeviceRef.current?.interval ?? current.interval) * 1000;
      } finally {
        if (pollInFlightCodeRef.current === current.deviceCode) {
          pollInFlightCodeRef.current = null;
        }
        if (!cancelled) {
          setGithubChecking(false);
        }
        // Aktiven Flow immer weiter pollen: wenn dieser Effekt alt/abgebrochen ist,
        // übernimmt der aktuelle Effekt-Timer über pollScheduleRef.
        if (pollWantedRef.current && githubDeviceRef.current?.deviceCode === current.deviceCode) {
          const delay = nextDelayMs ?? Math.max(5, githubDeviceRef.current?.interval ?? 5) * 1000 + 500;
          pollScheduleRef.current(delay);
        }
      }
    };

    const onResume = () => {
      if (document.visibilityState === "visible") {
        void poll("resume");
      }
    };

    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);
    void poll("start");

    return () => {
      cancelled = true;
      pollWantedRef.current = false;
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("focus", onResume);
    };
  }, [githubDevice?.deviceCode, githubDevice?.startedAt, updateGithubDevice]);

  const updatable = useMemo(
    () =>
      candidates.filter((candidate) => {
        if (isAndroid && !candidate.entry.androidUrl) {
          return false;
        }
        if (isAndroid) {
          const pkg = androidPackageFor(candidate.entry);
          const info = pkg ? androidInstalled[candidate.entry.id] : undefined;
          if (info?.installed) {
            return isNewer(candidate.entry.version, info.versionName);
          }
        }
        return candidate.updateAvailable;
      }),
    [candidates, isAndroid, androidInstalled],
  );
  const pending = updatable.length;
  function newestApk(packageId: string | undefined): DownloadedApk | null {
    if (!scan || !packageId) {
      return null;
    }
    const matches = scan.apks.filter((apk) => apk.packageId === packageId);
    matches.sort(
      (a, b) =>
        b.versionCode - a.versionCode ||
        compareVersions(b.versionName, a.versionName) ||
        b.lastModified - a.lastModified,
    );
    return matches[0] ?? null;
  }

  function isNewerApk(apk: DownloadedApk, installed: AndroidInstalledVersion | undefined): boolean {
    if (!installed || !installed.installed) {
      return true;
    }
    if (isNewer(apk.versionName, installed.versionName)) {
      return true;
    }
    return apk.versionName === installed.versionName && apk.versionCode > installed.versionCode;
  }

  async function update(entry: AppEntry) {
    setBusyId(entry.id);
    setProgress((current) => ({ ...current, [entry.id]: 0 }));
    try {
      appendLog("Update " + entry.name + " auf " + entry.version + " ...");
      await platform.downloadAndInstall(entry, (event) => {
        setProgress((current) => ({ ...current, [entry.id]: event.percent }));
      });
      appendLog(entry.name + " " + entry.version + " installiert.");
      await refresh();
    } catch (error) {
      appendLog("Update fehlgeschlagen: " + (error instanceof Error ? error.message : String(error)));
    } finally {
      setBusyId(null);
      setProgress((current) => ({ ...current, [entry.id]: null }));
    }
  }

  async function updateAll() {
    for (const candidate of updatable) {
      await update(candidate.entry);
    }
  }

  async function installFromDownloads(id: string, apk: DownloadedApk) {
    setBusyId("apk:" + id);
    try {
      appendLog("Öffne Installer für " + apk.fileName + " (" + apk.versionName + ") ...");
      await installDownloadedApk(apk.path);
      appendLog("Installer geöffnet – Installation auf dem Gerät bestätigen.");
    } catch (error) {
      appendLog(
        "Installation fehlgeschlagen: " +
          (error instanceof Error ? error.message : String(error)),
      );
    } finally {
      setBusyId(null);
    }
  }

  async function launchApp(connection: Connection) {
    if (!connection.androidPackage) {
      return;
    }
    setBusyId("launch:" + connection.id);
    try {
      appendLog("Starte " + connection.name + " ...");
      await launchAndroidApp(connection.androidPackage);
    } catch (error) {
      appendLog("Start fehlgeschlagen: " + (error instanceof Error ? error.message : String(error)));
    } finally {
      setBusyId(null);
    }
  }

  async function openSettings(kind: "allFiles" | "install") {
    try {
      await openAndroidSettings(kind);
    } catch (error) {
      appendLog(
        "Einstellungen konnten nicht geöffnet werden: " +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  async function startGitHubLogin() {
    setGithubStarting(true);
    setGithubError(null);
    try {
      const device = await startGitHubDeviceLogin(GITHUB_OAUTH_CLIENT_ID);
      updateGithubDevice({ ...device, startedAt: Date.now() });
      appendLog(
        "GitHub-Code " + device.userCode + " auf " + device.verificationUri + " eingeben.",
      );
      try {
        await notifyGitHubDeviceCode(device.userCode, device.verificationUri);
      } catch (error) {
        appendLog(
          "Benachrichtigung mit dem GitHub-Code fehlgeschlagen: " +
            (error instanceof Error ? error.message : String(error)),
        );
      }
      try {
        await openExternal(device.verificationUri);
      } catch (error) {
        appendLog(
          "GitHub-Seite konnte nicht geöffnet werden: " +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setGithubError(message);
      appendLog("GitHub-Anmeldung: " + message);
    } finally {
      setGithubStarting(false);
    }
  }

  async function openGitHubDevicePage() {
    if (!githubDevice) {
      return;
    }
    try {
      await openExternal(githubDevice.verificationUri);
    } catch (error) {
      appendLog(
        "GitHub-Seite konnte nicht geöffnet werden: " +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  async function logoutFromGitHub() {
    try {
      const auth = await logoutGitHub();
      setGithubAuth(auth);
      setGithubApks({});
      updateGithubDevice(null);
      setGithubError(null);
      appendLog("Von GitHub abgemeldet.");
    } catch (error) {
      appendLog(
        "Abmelden fehlgeschlagen: " + (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  async function cancelGitHubLogin() {
    updateGithubDevice(null);
    setGithubError(null);
    appendLog("GitHub-Anmeldung abgebrochen.");
  }

  async function checkGitHubNow() {
    // Manueller Check: Auth-Status neu laden (falls Token bereits gespeichert wurde)
    // und den Device-Flow sofort pollen.
    setGithubChecking(true);
    try {
      const auth = await getGitHubAuthStatus();
      setGithubAuth(auth);
      if (auth.loggedIn) {
        updateGithubDevice(null);
        setGithubError(null);
        appendLog("Mit GitHub angemeldet als @" + auth.login + ".");
        await refresh();
        return;
      }
      if (githubDeviceRef.current) {
        // Poll-Effekt übernimmt beim nächsten Lauf; wir stoßen zusätzlich direkt an.
        const result = await pollGitHubDeviceLogin(
          GITHUB_OAUTH_CLIENT_ID,
          githubDeviceRef.current.deviceCode,
        );
        if (result.status === "authorized" && result.auth) {
          updateGithubDevice(null);
          setGithubError(null);
          setGithubAuth(result.auth);
          appendLog("Mit GitHub angemeldet als @" + result.auth.login + ".");
          await refresh();
          return;
        }
        if (result.status === "slow_down") {
          updateGithubDevice({
            ...githubDeviceRef.current,
            interval: Math.max(githubDeviceRef.current.interval + 5, 10),
          });
        }
        appendLog("GitHub-Anmeldung noch ausstehend – warte auf Bestätigung im Browser.");
      } else {
        appendLog("Keine aktive GitHub-Anmeldung gefunden.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isTerminalDeviceFlowError(message)) {
        updateGithubDevice(null);
        setGithubError(message);
      }
      appendLog("GitHub-Status: " + message);
    } finally {
      setGithubChecking(false);
    }
  }

  async function downloadFromGitHub(connection: Connection) {
    setBusyId("github:" + connection.id);
    try {
      appendLog("Lade APK von GitHub: " + connection.name + " ...");
      const result = await downloadGitHubConnectionApk(connection.repoUrl);
      appendLog(
        "APK gespeichert: " +
          result.fileName +
          " (" +
          (result.size / (1024 * 1024)).toFixed(1) +
          " MB) in Downloads.",
      );
      await refresh();
    } catch (error) {
      appendLog(
        "GitHub-Download fehlgeschlagen: " +
          (error instanceof Error ? error.message : String(error)),
      );
    } finally {
      setBusyId(null);
    }
  }
  const modeLabel = isAndroid ? "Android" : isTauri ? "Desktop" : "Browser-Vorschau";

  return (
    <main className="app">
      <div className="ambient ambient-a" aria-hidden="true" />
      <div className="ambient ambient-b" aria-hidden="true" />

      <header className="app-header glass">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <span className="brand-dot" />
          </div>
          <div>
            <p className="eyebrow">App Hub</p>
            <h1>Deine Apps. Ein Ort.</h1>
            <p className="subtitle">
              Updates, Installationen und Verbindungen – klar und zuverlässig auf {modeLabel}.
            </p>
          </div>
        </div>
        <div className="header-side">
          <div className="status-pills">
            <span className="pill">
              <span className={"pill-dot " + (pending > 0 ? "is-warn" : "is-ok")} />
              {pending > 0 ? pending + " Update" + (pending === 1 ? "" : "s") : "Alles aktuell"}
            </span>
            <span className="pill pill-muted">{modeLabel}</span>
            {githubAuth?.loggedIn ? (
              <span className="pill pill-ok">@{githubAuth.login}</span>
            ) : null}
          </div>
          <div className="header-actions">
            <Button variant="ghost" onClick={() => void refresh()}>
              Neu prüfen
            </Button>
            <Button onClick={() => void updateAll()} disabled={pending === 0 || busyId !== null}>
              Alle aktualisieren
            </Button>
          </div>
        </div>
      </header>

      <div className="layout-grid">
        <Card title="Einstellungen" className="panel-settings">
          <label className="field">
            <span>Manifest-URL</span>
            <input
              value={manifestUrl}
              onChange={(event) => setManifestUrl(event.target.value)}
              spellCheck={false}
              inputMode="url"
            />
          </label>
          <label className="field">
            <span>Kanal</span>
            <select
              value={channel}
              onChange={(event) => setChannel(event.target.value === "beta" ? "beta" : "stable")}
            >
              <option value="stable">Stable – empfohlen</option>
              <option value="beta">Beta – früher dran</option>
            </select>
          </label>
          <p className="field-hint">
            Das Manifest steuert, welche Apps und Versionen der Hub anzeigt.
          </p>
        </Card>

        <Card title="GitHub" className="panel-github">
          <div className="github-auth">
            {!isTauri ? (
              <div className="github-state">
                <span className="state-title">Nur in der App verfügbar</span>
                <span className="notes">
                  Die GitHub-Anmeldung funktioniert in der Desktop- und Android-App.
                </span>
              </div>
            ) : githubAuth === null ? (
              <div className="github-state">
                <span className="state-title">Status wird geprüft …</span>
                <span className="notes">Einen Moment bitte.</span>
              </div>
            ) : githubAuth.loggedIn ? (
              <>
                <div className="github-state">
                  <span className="state-title">
                    <span className="status-dot is-ok" aria-hidden="true" />
                    Angemeldet als <strong>@{githubAuth.login}</strong>
                  </span>
                  <span className="notes">
                    {githubAuth.name ? githubAuth.name + " · " : ""}
                    Private Repos und CI-Artefakte sind verfügbar.
                  </span>
                </div>
                <div className="card-actions">
                  <Button
                    variant="ghost"
                    onClick={() => void logoutFromGitHub()}
                    disabled={githubStarting || busyId !== null}
                  >
                    Abmelden
                  </Button>
                </div>
              </>
            ) : githubDevice ? (
              <>
                <div className="github-state">
                  <span className="state-title">
                    <span className="status-dot is-warn" aria-hidden="true" />
                    Warte auf Bestätigung im Browser
                  </span>
                  <span className="notes">
                    Code auf GitHub eingeben. Nach der Bestätigung erkennt der Hub die Anmeldung
                    automatisch – auch wenn du aus dem Browser zurückkommst.
                  </span>
                </div>
                <div className="device-code-box">
                  <span className="device-code-label">Dein Code</span>
                  <strong className="device-code">{githubDevice.userCode}</strong>
                </div>
                <div className="card-actions">
                  <Button variant="ghost" onClick={() => void openGitHubDevicePage()}>
                    GitHub öffnen
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => void checkGitHubNow()}
                    disabled={githubChecking}
                  >
                    {githubChecking ? "Prüfe …" : "Status prüfen"}
                  </Button>
                  <Button variant="ghost" onClick={() => void cancelGitHubLogin()}>
                    Abbrechen
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="github-state">
                  <span className="state-title">
                    <span className={"status-dot" + (githubError ? " is-error" : "")} aria-hidden="true" />
                    {githubError ? "Anmeldung fehlgeschlagen" : "Nicht angemeldet"}
                  </span>
                  <span className="notes">
                    {githubError
                      ? githubError
                      : "Mit GitHub anmelden, um private Repos und CI-Artefakte zu erreichen."}
                  </span>
                </div>
                {githubError ? (
                  <div className="notice notice-error" role="alert">
                    <div className="notice-icon" aria-hidden="true">!</div>
                    <div className="notice-body">
                      <div className="notice-row">
                        <span>{githubError}</span>
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setGithubError(null);
                            void startGitHubLogin();
                          }}
                          disabled={githubStarting || busyId !== null}
                        >
                          Erneut versuchen
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : null}
                <div className="card-actions">
                  <Button
                    onClick={() => void startGitHubLogin()}
                    disabled={githubStarting || busyId !== null}
                  >
                    {githubStarting ? "Starte …" : "Mit GitHub anmelden"}
                  </Button>
                </div>
              </>
            )}
          </div>
        </Card>
      </div>

      <section className="section-block">
        <div className="section-head">
          <div>
            <p className="eyebrow">Apps</p>
            <h2 className="section-title">Deine Anwendungen</h2>
          </div>
          <span className="section-meta">{candidates.length} im Manifest</span>
        </div>
        <div className="app-grid">
          {candidates.map((candidate) => {
            const entry = candidate.entry;
            const value = progress[entry.id];
            const androidMissing = isAndroid && !entry.androidUrl;
            const apkPackage = isAndroid ? androidPackageFor(entry) : undefined;
            const androidInfo = apkPackage ? androidInstalled[entry.id] : undefined;
            const installedVersion =
              isAndroid && androidInfo?.installed
                ? androidInfo.versionName
                : candidate.installedVersion;
            const updateAvailable =
              isAndroid && androidInfo?.installed
                ? isNewer(entry.version, androidInfo.versionName)
                : candidate.updateAvailable;
            const apk = apkPackage ? newestApk(apkPackage) : null;
            const apkNewer =
              apk !== null &&
              (installedVersion === null || isNewer(apk.versionName, installedVersion));
            const statusLabel = updateAvailable
              ? androidMissing
                ? "Kein Android-Build"
                : installedVersion
                  ? "Update verfügbar"
                  : "Bereit zur Installation"
              : "Aktuell";
            const statusTone = updateAvailable
              ? androidMissing
                ? "muted"
                : installedVersion
                  ? "warn"
                  : "muted"
              : "ok";
            return (
              <article className="app-card" key={entry.id}>
                <div className="app-card-top">
                  <div className="app-icon" aria-hidden="true">
                    {entry.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="app-card-heading">
                    <header className="app-card-header">
                      <h3>{entry.name}</h3>
                      <Badge tone={statusTone as "ok" | "warn" | "muted" | "danger"}>
                        {statusLabel}
                      </Badge>
                    </header>
                    <p className="version">
                      <span className="version-label">Installiert</span>
                      <span className="version-value">{installedVersion ?? "–"}</span>
                      <span className="version-arrow" aria-hidden="true">→</span>
                      <span className="version-label">Verfügbar</span>
                      <span className="version-value">{entry.version}</span>
                    </p>
                  </div>
                </div>
                {entry.notes ? <p className="notes">{entry.notes}</p> : null}
                {apk && apkNewer ? (
                  <p className="notes note-highlight">
                    Neue APK in Downloads: {apk.fileName} (v{apk.versionName})
                  </p>
                ) : null}
                {typeof value === "number" ? (
                  <div className="progress" aria-label="Download-Fortschritt">
                    <div style={{ width: Math.max(6, value).toFixed(0) + "%" }} />
                  </div>
                ) : null}
                <div className="card-actions">
                  <Button
                    onClick={() => void update(entry)}
                    disabled={busyId !== null || !updateAvailable || androidMissing}
                  >
                    {busyId === entry.id ? "Läuft …" : updateAvailable ? "Aktualisieren" : "Aktuell"}
                  </Button>
                  {isAndroid && installedVersion && apkPackage ? (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        void launchApp({
                          id: entry.id,
                          name: entry.name,
                          repoUrl: entry.url,
                          androidPackage: apkPackage,
                        })
                      }
                      disabled={busyId !== null}
                    >
                      Starten
                    </Button>
                  ) : null}
                  {apk && apkNewer ? (
                    <Button
                      variant="ghost"
                      onClick={() => void installFromDownloads(entry.id, apk)}
                      disabled={busyId !== null}
                    >
                      {busyId === "apk:" + entry.id ? "Läuft …" : "Aus Downloads installieren"}
                    </Button>
                  ) : null}
                </div>
              </article>
            );
          })}
          {candidates.length === 0 ? (
            <div className="empty-state">
              <p className="empty-title">Keine Apps gefunden</p>
              <p className="empty">Prüfe die Manifest-URL oder deine Verbindung.</p>
            </div>
          ) : null}
        </div>
      </section>

      {connections.length > 0 ? (
        <section className="section-block">
          <div className="section-head">
            <div>
              <p className="eyebrow">Verbindungen</p>
              <h2 className="section-title">Verbundene Projekte</h2>
            </div>
            <span className="section-meta">{connections.length} Repos</span>
          </div>

          {isAndroid && scan && (!scan.hasAllFilesAccess || !scan.canInstallPackages) ? (
            <div className="notice">
              <div className="notice-icon" aria-hidden="true">!</div>
              <div className="notice-body">
                {!scan.hasAllFilesAccess ? (
                  <div className="notice-row">
                    <span>
                      Der Hub braucht Zugriff auf den Ordner „Downloads“, um neue APKs zu erkennen.
                    </span>
                    <Button variant="ghost" onClick={() => void openSettings("allFiles")}>
                      Zugriff erlauben
                    </Button>
                  </div>
                ) : null}
                {!scan.canInstallPackages ? (
                  <div className="notice-row">
                    <span>Android muss Installationen aus unbekannten Quellen erlauben.</span>
                    <Button variant="ghost" onClick={() => void openSettings("install")}>
                      Installation erlauben
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="app-grid">
            {connections.map((connection) => {
              const installed = androidInstalled[connection.id];
              const apk = isAndroid ? newestApk(connection.androidPackage) : null;
              const newer = apk !== null && isNewerApk(apk, installed);
              const isInstalled = installed?.installed ?? false;
              const githubChecked = connection.id in githubApks;
              const githubApk = githubApks[connection.id] ?? null;
              return (
                <article className="app-card" key={connection.id}>
                  <div className="app-card-top">
                    <div className="app-icon app-icon-alt" aria-hidden="true">
                      {connection.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="app-card-heading">
                      <header className="app-card-header">
                        <h3>{connection.name}</h3>
                        {isAndroid ? (
                          newer ? (
                            <Badge tone="warn">{isInstalled ? "Update" : "Installierbar"}</Badge>
                          ) : isInstalled ? (
                            <Badge tone="ok">Installiert</Badge>
                          ) : (
                            <Badge tone="muted">Keine APK</Badge>
                          )
                        ) : (
                          <Badge tone="muted">Repo</Badge>
                        )}
                      </header>
                      <p className="version">
                        {isAndroid ? (
                          <>
                            <span className="version-label">Installiert</span>
                            <span className="version-value">
                              {isInstalled ? (installed?.versionName ?? "?") : "–"}
                            </span>
                          </>
                        ) : (
                          <span className="version-value version-value-muted">
                            {connection.androidPackage ?? "Kein Android-Paket hinterlegt"}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  {connection.description ? (
                    <p className="notes">{connection.description}</p>
                  ) : null}
                  {isAndroid && apk ? (
                    <p className="notes note-highlight">
                      APK in Downloads: {apk.versionName} ({apk.fileName})
                    </p>
                  ) : isAndroid ? (
                    <p className="notes">Keine passende APK in Downloads gefunden.</p>
                  ) : null}
                  {isTauri && githubAuth?.loggedIn && githubChecked ? (
                    <p className="notes">
                      {githubApk
                        ? "GitHub: " + githubApk.label
                        : "GitHub: kein passendes APK in Repo oder CI gefunden."}
                    </p>
                  ) : null}
                  <div className="card-actions">
                    <Button variant="ghost" onClick={() => void openExternal(connection.repoUrl)}>
                      Repo öffnen
                    </Button>
                    {isTauri && githubAuth?.loggedIn && githubApk ? (
                      <Button
                        variant="ghost"
                        onClick={() => void downloadFromGitHub(connection)}
                        disabled={busyId !== null || (isAndroid && !scan?.hasAllFilesAccess)}
                      >
                        {busyId === "github:" + connection.id
                          ? "Lade …"
                          : isAndroid
                            ? "APK von GitHub laden"
                            : "APK herunterladen"}
                      </Button>
                    ) : null}
                    {isAndroid && isInstalled ? (
                      <Button
                        variant="ghost"
                        onClick={() => void launchApp(connection)}
                        disabled={busyId !== null}
                      >
                        {busyId === "launch:" + connection.id ? "Startet …" : "Starten"}
                      </Button>
                    ) : null}
                    {isAndroid && apk && newer ? (
                      <Button
                        onClick={() => void installFromDownloads(connection.id, apk)}
                        disabled={busyId !== null || !scan?.canInstallPackages}
                      >
                        {busyId === "apk:" + connection.id
                          ? "Läuft …"
                          : isInstalled
                            ? "Aktualisieren"
                            : "Installieren"}
                      </Button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      <Card title="Aktivität" className="panel-log">
        <div className="log" aria-live="polite">
          {log.length === 0 ? (
            <p className="empty">Noch keine Einträge.</p>
          ) : (
            log.map((line, index) => (
              <div className="log-line" key={index}>
                {line}
              </div>
            ))
          )}
        </div>
      </Card>
    </main>
  );
}


