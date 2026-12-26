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

Tauri braucht Icons zum Bundlen. Die Master liegen für `hub`, `demo-dashboard`,
`fitness-app` und `opencode-dashboard` unter `apps/<app>/logo.png`
(1024×1024, schwarze abgerundete Kachel mit weißem Line-Art-Motiv, transparente
Ecken).

- `hub`, `demo-dashboard`: Tauri-Sets unter `apps/<app>/src-tauri/icons`
  (Desktop, iOS, Android)
- `opencode-dashboard`: Windows-Tauri-Set unter `apps/opencode-dashboard/src-tauri/icons`,
  generierte Sets unter `apps/opencode-dashboard/icons`
- `fitness-app`: generierte Sets unter `apps/fitness-app/icons`
- Android-Adaptive: schwarzer Hintergrund, weißes Foreground/Monochrome, Motiv
  innerhalb der Safe Area

Ein Tauri-Set lässt sich aus dem Master zum Beispiel so neu erzeugen:

    pnpm --filter @app-hub/hub tauri icon apps/hub/logo.png

| App | Motiv |
| --- | --- |
| `hub` (App Hub) | Zentraler Knoten mit vier verbundenen App-Punkten |
| `demo-dashboard` | Panel mit Balkendiagramm |
| `fitness-app` | Hantel |
| `opencode-dashboard` | Terminal-Panel mit `>` und drei aufsteigenden Mint-Balken |

## Release einer App

    pnpm release demo-dashboard patch
    git push --follow-tags

Die CI erkennt das Tag demo-dashboard@0.1.1, baut die App, veröffentlicht
das GitHub Release, lädt die Artefakte hoch und aktualisiert
release/manifest.json. Für `hub` baut sie zusätzlich im Android-Job eine
signierte APK (siehe docs/ANDROID.md) und trägt deren URL als `androidUrl`
ins Manifest ein.

## Android

Der Hub lässt sich als Android-App bauen (Tauri 2). Einrichtung, Signing und
CI Job stehen in [docs/ANDROID.md](docs/ANDROID.md).

Im Manifest listet der optionale Block `connections` weitere Repos (z. B.
fitness-app und Kalender). Auf Android scannt der Hub den Ordner
Downloads nach passenden APKs und aktualisiert oder startet die Apps nur auf
Basis dieser gefundenen APK; auf dem Desktop bleiben es reine Repo-Links.

Für private Repos kann man sich im Hub per GitHub-Gerätecode anmelden (Scope
`repo`). Danach findet der Hub die neueste APK in Releases, CI-Artefakten oder
im Repo und lädt sie auf Knopfdruck nach Downloads. Details stehen in
[docs/ANDROID.md](docs/ANDROID.md#github-anmeldung-private-repos).

## Struktur

    apps/
      hub/                Launcher und Update-Manager (Tauri, Android-fähig)
      demo-dashboard/     Beispiel-App (Vite + Tauri-Shell)
      opencode-dashboard/ Opencode Dashboard für Windows (Tauri-Shell) + Android-APK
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
