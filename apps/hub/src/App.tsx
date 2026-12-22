import { useCallback, useEffect, useMemo, useState } from "react";
import type { AppEntry, UpdateCandidate } from "@app-hub/updater-core";
import { checkForUpdates, fetchManifest } from "@app-hub/updater-core";
import { Badge, Button, Card } from "@app-hub/ui";
import { CHANNEL_KEY, DEFAULT_MANIFEST_URL, MANIFEST_URL_KEY } from "./config";
import { isAndroid, isTauri, platform } from "./platform";

type Channel = "stable" | "beta";

export function App() {
  const [manifestUrl, setManifestUrl] = useState(
    () => localStorage.getItem(MANIFEST_URL_KEY) ?? DEFAULT_MANIFEST_URL,
  );
  const [channel, setChannel] = useState<Channel>(() =>
    localStorage.getItem(CHANNEL_KEY) === "beta" ? "beta" : "stable",
  );
  const [candidates, setCandidates] = useState<UpdateCandidate[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, number | null>>({});
  const [log, setLog] = useState<string[]>([]);

  const appendLog = useCallback((line: string) => {
    const stamp = new Date().toLocaleTimeString();
    setLog((current) => ["[" + stamp + "] " + line, ...current].slice(0, 200));
  }, []);

  const refresh = useCallback(async () => {
    try {
      appendLog("Prüfe Manifest: " + manifestUrl);
      const [manifest, installed] = await Promise.all([
        fetchManifest(manifestUrl),
        platform.getInstalled(),
      ]);
      setCandidates(checkForUpdates(manifest, installed, channel));
      appendLog("Manifest geladen: " + manifest.apps.length + " Apps.");
    } catch (error) {
      appendLog("Fehler: " + (error instanceof Error ? error.message : String(error)));
    }
  }, [appendLog, channel, manifestUrl]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    localStorage.setItem(MANIFEST_URL_KEY, manifestUrl);
  }, [manifestUrl]);

  useEffect(() => {
    localStorage.setItem(CHANNEL_KEY, channel);
  }, [channel]);

  const pending = useMemo(
    () => candidates.filter((candidate) => candidate.updateAvailable).length,
    [candidates],
  );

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
    for (const candidate of candidates.filter((item) => item.updateAvailable)) {
      await update(candidate.entry);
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
            </article>
          );
        })}
        {candidates.length === 0 ? <p className="empty">Keine Apps im Manifest gefunden.</p> : null}
      </section>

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
