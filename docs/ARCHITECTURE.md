# Architektur

## Bausteine

- apps/hub: Tauri-Fenster mit React-Oberfläche. Zeigt alle Apps aus dem Manifest,
  vergleicht Versionen und startet Updates.
- packages/updater-core: plattformunabhängige Logik. Manifest laden, Versionen
  vergleichen, Update-Kandidaten bestimmen, SHA-256 berechnen.
- packages/manifest-schema: Zod-Schema. Eine Quelle der Wahrheit für das Format
  von release/manifest.json.
- apps/<name>: die eigentlichen Apps. Jede hat ein eigenes package.json, eine
  eigene Version und optional ein src-tauri für den Desktop-Build.

## Manifest

release/manifest.json ist das zentrale Verzeichnis:

    {
      "schemaVersion": 1,
      "generatedAt": "2026-01-01T00:00:00.000Z",
      "apps": [
        {
          "id": "demo-dashboard",
          "name": "Demo Dashboard",
          "version": "0.1.1",
          "channel": "stable",
          "url": "https://github.com/PanikSeb145/app-hub/releases/download/demo-dashboard%400.1.1/demo-dashboard-0.1.1.zip",
          "sha256": "64 Hex-Zeichen",
          "notes": "Was sich geändert hat"
        }
      ]
    }

## Update-Ablauf

1. Hub: fetchManifest() lädt und validiert das Manifest.
2. platform.getInstalled() liest installed.json (Rust) oder localStorage (Browser).
3. checkForUpdates() vergleicht SemVer und filtert nach Kanal.
4. Klick auf Update: invoke("install_update", { appId, version, url, sha256 }).
5. Rust lädt die Datei, emittiert update://progress, prüft SHA-256.
6. Bei Match: Installer nach %APPDATA%/.../installers schreiben, still starten.
7. installed.json aktualisieren.

## Sicherheit

- SHA-256 wird in Rust über die tatsächlich geladenen Bytes berechnet.
- Die URL muss mit https:// beginnen.
- Der Installer-Cache dient als Rollback-Quelle.
- Für produktive Releases: Code-Signing-Zertifikat für die EXE und Minisign
  für das Manifest einplanen.

## Release-Pipeline

1. pnpm release <app> patch: Version in apps/<app>/package.json erhöhen,
   committen, Tag <app>@<version> setzen.
2. git push --follow-tags löst .github/workflows/release.yml aus.
3. CI baut Frontend und optional das Tauri-Bundle.
4. scripts/update-manifest.mjs berechnet den Hash des Artefakts und
   aktualisiert release/manifest.json.
5. softprops/action-gh-release lädt die Artefakte am Tag hoch.

## Roadmap

- Rollback-Button im Hub
- Auto-Update für den Hub selbst
- Minisign-Signaturen
- Beta-Kanal
