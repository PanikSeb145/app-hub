import { useCallback, useEffect, useMemo, useState } from "react";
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

// Bekannte Android-Paketnamen für Apps aus dem Manifest (für APKs in Downloads).
const ANDROID_PACKAGE_BY_APP: Record<string, string> = {
  hub: "de.panikseb.apphub",
  "opencode-dashboard": "com.opencode.dashboard",
};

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
  const [githubDevice, setGithubDevice] = useState<GitHubDeviceLogin | null>(null);
  const [githubApks, setGithubApks] = useState<Record<string, GitHubApkSource | null>>({});
  const [githubStarting, setGithubStarting] = useState(false);

  const appendLog = useCallback((line: string) => {
    const stamp = new Date().toLocaleTimeString();
    setLog((current) => ["[" + stamp + "] " + line, ...current].slice(0, 200));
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
        appendLog(
          "Downloads geprüft: " +
            result.apks.length +
            " APK(s)" +
            (result.hasAllFilesAccess ? "" : " (kein Zugriff auf Downloads)"),
        );
      } catch (error) {
        appendLog(
          "Downloads-Scan fehlgeschlagen: " +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    },
    [appendLog],
  );

  const refreshGitHub = useCallback(
    async (list: Connection[]) => {
      if (!isTauri) {
        setGithubAuth({ loggedIn: false, login: "", name: null, avatarUrl: null });
        setGithubApks({});
        return;
      }
      try {
        const auth = await getGitHubAuthStatus();
        setGithubAuth(auth);
        if (!auth.loggedIn) {
          setGithubApks({});
          return;
        }
        const entries = await Promise.all(
          list.map(async (item) => {
            try {
              const source = await resolveGitHubConnectionApk(item.repoUrl);
              return [item.id, source] as const;
            } catch (error) {
              appendLog(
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
      } catch (error) {
        appendLog(
          "GitHub-Status fehlgeschlagen: " +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    },
    [appendLog],
  );

  const refresh = useCallback(async () => {
    try {
      appendLog("Prüfe Manifest: " + manifestUrl);
      const [manifest, installed] = await Promise.all([
        fetchManifest(manifestUrl),
        platform.getInstalled(),
      ]);
      setCandidates(checkForUpdates(manifest, installed, channel));
      setConnections(manifest.connections);
      appendLog("Manifest geladen: " + manifest.apps.length + " Apps.");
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
      appendLog("Fehler: " + (error instanceof Error ? error.message : String(error)));
    }
  }, [appendLog, channel, manifestUrl, refreshAndroid, refreshGitHub]);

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
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refresh]);

  // GitHub-Gerätecode-Flow (OAuth Device Flow): solange ein Code aktiv ist,
  // fragt der Hub regelmäßig nach, ob die Anmeldung bestätigt wurde.
  useEffect(() => {
    if (!githubDevice) {
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    const intervalMs = Math.max(5, githubDevice.interval) * 1000 + 500;
    const timeout = window.setTimeout(() => {
      if (cancelled) {
        return;
      }
      setGithubDevice(null);
      appendLog("GitHub-Code abgelaufen – bitte neu starten.");
    }, (githubDevice.expiresIn + 30) * 1000);
    const poll = async () => {
      if (cancelled) {
        return;
      }
      try {
        const result = await pollGitHubDeviceLogin(
          GITHUB_OAUTH_CLIENT_ID,
          githubDevice.deviceCode,
        );
        if (cancelled) {
          return;
        }
        if (result.status === "authorized" && result.auth) {
          window.clearTimeout(timeout);
          setGithubDevice(null);
          setGithubAuth(result.auth);
          appendLog("Mit GitHub angemeldet als @" + result.auth.login + ".");
          await refresh();
          return;
        }
        if (result.status === "slow_down") {
          window.clearTimeout(timeout);
          setGithubDevice((current) =>
            current ? { ...current, interval: current.interval + 5 } : current,
          );
          return;
        }
        timer = window.setTimeout(() => void poll(), intervalMs);
      } catch (error) {
        if (cancelled) {
          return;
        }
        window.clearTimeout(timeout);
        setGithubDevice(null);
        appendLog(
          "GitHub-Anmeldung: " + (error instanceof Error ? error.message : String(error)),
        );
      }
    };
    timer = window.setTimeout(() => void poll(), intervalMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    };
  }, [githubDevice, appendLog, refresh]);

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
    try {
      const device = await startGitHubDeviceLogin(GITHUB_OAUTH_CLIENT_ID);
      setGithubDevice(device);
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
      appendLog(
        "GitHub-Anmeldung: " + (error instanceof Error ? error.message : String(error)),
      );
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
      setGithubDevice(null);
      appendLog("Von GitHub abgemeldet.");
    } catch (error) {
      appendLog(
        "Abmelden fehlgeschlagen: " + (error instanceof Error ? error.message : String(error)),
      );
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

  return (
    <main className="app">
      <header className="app-header">
        <div>
          <h1>App Hub</h1>
          <p className="subtitle">
            {isAndroid ? "Android-Modus" : isTauri ? "Desktop-Modus" : "Browser-Vorschau"} ·{" "}
            {pending > 0 ? pending + " Updates verfügbar" : "alles aktuell"}
          </p>
        </div>
        <div className="header-actions">
          <Button variant="ghost" onClick={() => void refresh()}>
            Neu prüfen
          </Button>
          <Button onClick={() => void updateAll()} disabled={pending === 0 || busyId !== null}>
            Alle aktualisieren
          </Button>
        </div>
      </header>

      <Card title="Einstellungen">
        <label className="field">
          <span>Manifest-URL</span>
          <input value={manifestUrl} onChange={(event) => setManifestUrl(event.target.value)} />
        </label>
        <label className="field">
          <span>Kanal</span>
          <select
            value={channel}
            onChange={(event) => setChannel(event.target.value === "beta" ? "beta" : "stable")}
          >
            <option value="stable">stable</option>
            <option value="beta">beta</option>
          </select>
        </label>
      </Card>

      <section className="app-grid">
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
          return (
            <article className="app-card" key={entry.id}>
              <header>
                <h3>{entry.name}</h3>
                {updateAvailable ? (
                  androidMissing ? (
                    <Badge tone="muted">kein Android-Build</Badge>
                  ) : (
                    <Badge tone={installedVersion ? "warn" : "muted"}>
                      {installedVersion ? "Update" : "nicht installiert"}
                    </Badge>
                  )
                ) : (
                  <Badge tone="ok">aktuell</Badge>
                )}
              </header>
              <p className="version">
                {installedVersion ?? "–"} → {entry.version}
              </p>
              {entry.notes ? <p className="notes">{entry.notes}</p> : null}
              {apk && apkNewer ? (
                <p className="notes">
                  Neue APK in Downloads: {apk.fileName} (v{apk.versionName})
                </p>
              ) : null}
              {typeof value === "number" ? (
                <div className="progress">
                  <div style={{ width: value.toFixed(0) + "%" }} />
                </div>
              ) : null}
              <Button
                onClick={() => void update(entry)}
                disabled={busyId !== null || !updateAvailable || androidMissing}
              >
                {busyId === entry.id ? "Läuft ..." : "Aktualisieren"}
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
                  {busyId === "apk:" + entry.id ? "Läuft ..." : "Aus Downloads installieren"}
                </Button>
              ) : null}
            </article>
          );
        })}
        {candidates.length === 0 ? <p className="empty">Keine Apps im Manifest gefunden.</p> : null}
      </section>

      {connections.length > 0 ? (
        <Card title="Verbindungen">
          {isAndroid && scan && (!scan.hasAllFilesAccess || !scan.canInstallPackages) ? (
            <div className="notice">
              {!scan.hasAllFilesAccess ? (
                <>
                  <span>
                    Der Hub braucht Zugriff auf den Ordner Downloads, um neue APKs zu erkennen.
                  </span>
                  <Button variant="ghost" onClick={() => void openSettings("allFiles")}>
                    Zugriff auf Downloads erlauben
                  </Button>
                </>
              ) : null}
              {!scan.canInstallPackages ? (
                <>
                  <span>Android muss Installationen aus unbekannten Quellen erlauben.</span>
                  <Button variant="ghost" onClick={() => void openSettings("install")}>
                    Installation erlauben
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
          <div className="github-auth">
            {!isTauri ? (
              <span className="notes">GitHub-Anmeldung gibt es in der Desktop- und Android-App.</span>
            ) : githubAuth === null ? (
              <span className="notes">GitHub-Status wird geprüft ...</span>
            ) : githubAuth.loggedIn ? (
              <>
                <span className="notes">
                  GitHub: <strong>@{githubAuth.login}</strong>
                  {githubAuth.name ? " (" + githubAuth.name + ")" : ""}
                </span>
                <Button
                  variant="ghost"
                  onClick={() => void logoutFromGitHub()}
                  disabled={githubStarting || busyId !== null}
                >
                  Abmelden
                </Button>
              </>
            ) : githubDevice ? (
              <>
                <span className="notes">
                  GitHub-Code: <strong className="device-code">{githubDevice.userCode}</strong> – auf
                  GitHub eingeben und Anmeldung bestätigen.
                </span>
                <Button variant="ghost" onClick={() => void openGitHubDevicePage()}>
                  GitHub öffnen
                </Button>
                <Button variant="ghost" onClick={() => setGithubDevice(null)}>
                  Abbrechen
                </Button>
              </>
            ) : (
              <>
                <span className="notes">
                  Mit GitHub anmelden, um private Repos und CI-Artefakte zu erreichen.
                </span>
                <Button
                  variant="ghost"
                  onClick={() => void startGitHubLogin()}
                  disabled={githubStarting || busyId !== null}
                >
                  {githubStarting ? "Starte ..." : "Mit GitHub anmelden"}
                </Button>
              </>
            )}
          </div>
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
                  <header>
                    <h3>{connection.name}</h3>
                    {isAndroid ? (
                      newer ? (
                        <Badge tone="warn">{isInstalled ? "Update" : "installierbar"}</Badge>
                      ) : isInstalled ? (
                        <Badge tone="ok">aktuell</Badge>
                      ) : (
                        <Badge tone="muted">keine APK in Downloads</Badge>
                      )
                    ) : (
                      <Badge tone="muted">Repo</Badge>
                    )}
                  </header>
                  {connection.description ? (
                    <p className="notes">{connection.description}</p>
                  ) : null}
                  {isAndroid ? (
                    <p className="version">
                      {isInstalled
                        ? "Installiert: " + (installed?.versionName ?? "?")
                        : "nicht installiert"}
                      {apk
                        ? " · Downloads: " + apk.versionName + " (" + apk.fileName + ")"
                        : " · keine APK in Downloads"}
                    </p>
                  ) : (
                    <p className="version">
                      {connection.androidPackage ?? "kein Android-Paket hinterlegt"}
                    </p>
                  )}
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
                        disabled={
                          busyId !== null || (isAndroid && !scan?.hasAllFilesAccess)
                        }
                      >
                        {busyId === "github:" + connection.id
                          ? "Lade ..."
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
                        {busyId === "launch:" + connection.id ? "Startet ..." : "Starten"}
                      </Button>
                    ) : null}
                    {isAndroid && apk && newer ? (
                      <Button
                        onClick={() => void installFromDownloads(connection.id, apk)}
                        disabled={busyId !== null || !scan?.canInstallPackages}
                      >
                        {busyId === "apk:" + connection.id
                          ? "Läuft ..."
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
        </Card>
      ) : null}

      <Card title="Protokoll">
        <div className="log">
          {log.length === 0
            ? "Noch keine Einträge."
            : log.map((line, index) => <div key={index}>{line}</div>)}
        </div>
      </Card>
    </main>
  );
}
