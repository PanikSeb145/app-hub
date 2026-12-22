import { useCallback, useEffect, useMemo, useState } from "react";
import type { AppEntry, Connection, UpdateCandidate } from "@app-hub/updater-core";
import { checkForUpdates, compareVersions, fetchManifest, isNewer } from "@app-hub/updater-core";
import { Badge, Button, Card } from "@app-hub/ui";
import { CHANNEL_KEY, DEFAULT_MANIFEST_URL, MANIFEST_URL_KEY } from "./config";
import {
  getAndroidInstalledVersion,
  installDownloadedApk,
  isAndroid,
  isTauri,
  launchAndroidApp,
  openAndroidSettings,
  openExternal,
  platform,
  scanApkDownloads,
} from "./platform";
import type { AndroidInstalledVersion, AndroidScanResult, DownloadedApk } from "./platform";

type Channel = "stable" | "beta";

// Bekannte Android-Paketnamen für Apps aus dem Manifest (für APKs in Downloads).
const ANDROID_PACKAGE_BY_APP: Record<string, string> = {
  hub: "de.panikseb.apphub",
};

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
  const [connectionInstalled, setConnectionInstalled] = useState<
    Record<string, AndroidInstalledVersion>
  >({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, number | null>>({});
  const [log, setLog] = useState<string[]>([]);

  const appendLog = useCallback((line: string) => {
    const stamp = new Date().toLocaleTimeString();
    setLog((current) => ["[" + stamp + "] " + line, ...current].slice(0, 200));
  }, []);

  const refreshAndroid = useCallback(
    async (list: Connection[]) => {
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
        setConnectionInstalled(Object.fromEntries(entries));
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
      await refreshAndroid(manifest.connections);
    } catch (error) {
      appendLog("Fehler: " + (error instanceof Error ? error.message : String(error)));
    }
  }, [appendLog, channel, manifestUrl, refreshAndroid]);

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

  const updatable = useMemo(
    () =>
      candidates.filter(
        (candidate) => candidate.updateAvailable && !(isAndroid && !candidate.entry.androidUrl),
      ),
    [candidates],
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
          const apkPackage = isAndroid ? ANDROID_PACKAGE_BY_APP[entry.id] : undefined;
          const apk = apkPackage ? newestApk(apkPackage) : null;
          const apkNewer =
            apk !== null &&
            (candidate.installedVersion === null || isNewer(apk.versionName, candidate.installedVersion));
          return (
            <article className="app-card" key={entry.id}>
              <header>
                <h3>{entry.name}</h3>
                {candidate.updateAvailable ? (
                  androidMissing ? (
                    <Badge tone="muted">kein Android-Build</Badge>
                  ) : (
                    <Badge tone={candidate.installedVersion ? "warn" : "muted"}>
                      {candidate.installedVersion ? "Update" : "nicht installiert"}
                    </Badge>
                  )
                ) : (
                  <Badge tone="ok">aktuell</Badge>
                )}
              </header>
              <p className="version">
                {candidate.installedVersion ?? "–"} → {entry.version}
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
                disabled={busyId !== null || !candidate.updateAvailable || androidMissing}
              >
                {busyId === entry.id ? "Läuft ..." : "Aktualisieren"}
              </Button>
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
          <div className="app-grid">
            {connections.map((connection) => {
              const installed = connectionInstalled[connection.id];
              const apk = isAndroid ? newestApk(connection.androidPackage) : null;
              const newer = apk !== null && isNewerApk(apk, installed);
              const isInstalled = installed?.installed ?? false;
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
                  <div className="card-actions">
                    <Button variant="ghost" onClick={() => void openExternal(connection.repoUrl)}>
                      Repo öffnen
                    </Button>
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
