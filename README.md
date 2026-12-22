# App Hub

Zentraler Launcher und Update-Manager für alle meine Apps und Dashboards.
Jede App liegt als eigenes Paket im Monorepo, der Hub prüft GitHub-Releases
und aktualisiert einzeln oder alle auf einmal.

## Voraussetzungen

- Node.js 20+ und pnpm
- Rust (stable) und Visual Studio Build Tools (C++), nur für Tauri
- WebView2 (auf Windows 11 vorinstalliert)

Einmalig einrichten:

    winget install OpenJS.NodeJS.LTS
    winget install Rustlang.Rustup
    winget install Microsoft.VisualStudio.2022.BuildTools
    corepack enable

## Quickstart

    pnpm install
    pnpm dev:hub
    pnpm --filter @app-hub/hub tauri dev

## Icons

Tauri braucht Icons zum Bundlen. Aus einem quadratischen Logo erzeugen:

    pnpm --filter @app-hub/hub tauri icon logo.png

## Release einer App

    pnpm release demo-dashboard patch
    git push --follow-tags

Die CI erkennt das Tag demo-dashboard@0.1.1, baut die App, veröffentlicht
das GitHub Release, lädt die Artefakte hoch und aktualisiert
release/manifest.json.

## Struktur

    apps/
      hub/                Launcher und Update-Manager (Tauri)
      demo-dashboard/     Beispiel-App
    packages/
      manifest-schema/    Zod-Schema für release/manifest.json
      updater-core/       Versionsvergleich, Update-Check, SHA-256
      ui/                 gemeinsame React-Komponenten
    release/manifest.json zentrales Verzeichnis aller Versionen
    scripts/              Release- und Manifest-Helfer
    .github/workflows/    CI: Build und Release pro App

## Update-Flow

1. Hub lädt release/manifest.json.
2. Vergleich mit den installierten Versionen aus
   %APPDATA%/de.panikseb.apphub/installed.json.
3. Download, SHA-256-Prüfung in Rust, Installer still ausführen,
   Registry aktualisieren.
4. Der alte Installer bleibt im Cache, Rollback ist möglich.

## Sicherheit

- Keine Installation ohne SHA-256-Match.
- Nur HTTPS-URLs.
- Optional Minisign-Signatur (Feld signature im Manifest), Ausbau für v2.

## Konfiguration

Die Manifest-URL lässt sich im Hub in den Einstellungen überschreiben
(landet in localStorage). Der Standard steht in apps/hub/src/config.ts.
