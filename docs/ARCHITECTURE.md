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
          "url": "https://github.com/PanikSeb145/app-hub/releases/download/demo-dashboard%400.1.1/demo-dashboard-0.1.1-setup.exe",
          "androidUrl": "https://github.com/PanikSeb145/app-hub/releases/download/hub%400.2.0/hub-0.2.0.apk",
          "androidSha256": "optional, 64 Hex-Zeichen",
          "sha256": "64 Hex-Zeichen",
          "notes": "Was sich geändert hat"
        }
      ],
      "connections": [
        {
          "id": "fitness-app",
          "name": "Fitness App",
          "repoUrl": "https://github.com/PanikSeb145/fitness-app",
          "androidPackage": "de.gruber.fitnessapp"
        }
      ]
    }

`connections` ist optional (Standard: leere Liste) und verlinkt Apps aus
anderen Repos, die noch kein öffentliches Release haben.

## Update-Ablauf

1. Hub: fetchManifest() lädt und validiert das Manifest.
2. platform.getInstalled() liest installed.json (Rust) oder localStorage (Browser).
3. checkForUpdates() vergleicht SemVer und filtert nach Kanal.
4. Klick auf Update: invoke("install_update", { appId, version, url, sha256 }).
5. Rust lädt die Datei, emittiert update://progress, prüft SHA-256.
6. Bei Match: Installer nach %APPDATA%/.../installers schreiben, still starten.
7. installed.json aktualisieren.

Auf Android (und nur dort) öffnet der Update-Button stattdessen
`entry.androidUrl` über das opener-Plugin im System-Browser. Der Hub scannt
zusätzlich den Downloads-Ordner nach APKs (Kotlin-Brücke
`apps/hub/android/ApkDownloadsPlugin.kt`, eingebunden über
`apps/hub/src-tauri/src/apk_downloads.rs`). Findet er dort eine passende,
neuere APK, öffnet er den System-Installer per FileProvider. Apps ohne
`androidUrl` sind auf Android nicht über das Manifest aktualisierbar und
werden entsprechend markiert. Verbindungen (`connections`) werden nur über
APKs in Downloads aktualisiert oder gestartet. Die eigene Hub-Version liest
der Hub auf Android über `getVersion()`.

Für private Verbindungs-Repos kann sich der Hub per GitHub-Gerätecode-Flow
anmelden (`apps/hub/src-tauri/src/github.rs`). Das Token bleibt in den
App-Daten und wird nur serverseitig in Rust für GitHub-API-Aufrufe genutzt.
Der Hub ermittelt die neueste APK aus Release-Assets, CI-Artefakten oder dem
Repo und lädt sie nach Downloads; die Installation läuft danach wie bei jeder
anderen APK in Downloads über den System-Installer.

## Sicherheit

- SHA-256 wird in Rust über die tatsächlich geladenen Bytes berechnet.
- Die URL muss mit https:// beginnen.
- Der Installer-Cache dient als Rollback-Quelle.
- Für produktive Releases: Code-Signing-Zertifikat für die EXE und Minisign
  für das Manifest einplanen.

## Release-Pipeline

1. pnpm release <app> patch: Version in apps/<app>/package.json erhöhen
   (inkl. src-tauri/tauri.conf.json und Cargo.toml, falls vorhanden),
   committen, Tag <app>@<version> setzen.
2. git push --follow-tags löst .github/workflows/release.yml aus.
3. CI baut Frontend und Tauri-Bundle (NSIS-Installer, MSI und portable EXE).
4. scripts/update-manifest.mjs berechnet den Hash des Artefakts und
   aktualisiert release/manifest.json. Für `hub` wird zusätzlich die
   `androidUrl` auf die APK aus `.github/workflows/android.yml` gesetzt.
5. softprops/action-gh-release lädt die Artefakte am Tag hoch
   (`<app>-<version>-setup.exe`, `<app>-<version>-portable.exe`, bei hub
   zusätzlich `hub-<version>.apk`).

## Roadmap

- Rollback-Button im Hub
- Auto-Update für den Hub selbst
- Minisign-Signaturen
- Beta-Kanal
