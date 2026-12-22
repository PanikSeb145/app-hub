# Task 01 - Android-Support für den Hub

- Status: Build, Signing, APK-Erkennung in Downloads und Emulator-Smoke-Test erledigt; Test auf dem Galaxy A54 offen
- Issue: #1
- Erstellt: 2026-12-22
- Gedacht für: einen Agenten auf einer Maschine mit Node, Rust und Android Studio

## Kontext

app-hub ist ein pnpm-Monorepo:

    apps/hub              React + Tauri 2, der Launcher/Update-Manager
    apps/demo-dashboard   Beispiel-App
    packages/updater-core Versionsvergleich, Update-Check, SHA-256
    packages/manifest-schema Zod-Schema für release/manifest.json
    packages/ui           gemeinsame React-Komponenten

Der Hub lädt release/manifest.json, vergleicht Versionen und ruft auf Windows
die Installer auf. Auf Android gibt es keine Windows-Installer.

## Ziel

Der Hub soll auf Android laufen und Apps als APK aktualisieren können.
Auf Android öffnet der Update-Button die APK-URL im System-Browser, Android
übernimmt Download und Installation.

## Voraussetzungen auf der Zielmaschine

Windows-Toolchain:

    winget install OpenJS.NodeJS.LTS
    winget install Rustlang.Rustup
    winget install Microsoft.VisualStudio.2022.BuildTools
    corepack enable

Android Studio mit SDK, NDK und JDK 17 installieren. Danach:

    rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android

Umgebungsvariablen setzen: ANDROID_HOME, NDK_HOME, JAVA_HOME.

## Erste Schritte

    git clone https://github.com/PanikSeb145/app-hub.git
    cd app-hub
    pnpm install
    pnpm typecheck
    pnpm --filter @app-hub/hub tauri android init
    pnpm --filter @app-hub/hub tauri android dev

## Bereits implementiert

- apps/hub/src/platform.ts erkennt Android (isAndroid) und öffnet die APK-URL
  über @tauri-apps/plugin-opener statt den Windows-Installer aufzurufen.
- apps/hub/src-tauri/src/lib.rs: Guards in install_update und rollback_app,
  opener-Plugin registriert.
- opener-Plugin ist in Cargo.toml, package.json und den Capabilities angebunden.
- docs/ANDROID.md beschreibt das Android-Setup.

## Offene Arbeit

1. ~~Repo öffentlich schalten~~ - erledigt (Repo ist public).
2. ~~Workflows von ci/ nach .github/workflows/ verschieben~~ - erledigt.
3. ~~Icons erzeugen~~ - erledigt (`apps/hub/logo.png` + `src-tauri/icons`).
4. Android bauen und auf Gerät oder Emulator testen - APK wird in der CI
   gebaut (siehe docs/ANDROID.md). Emulator-Smoke-Test `android-smoke` ist
   erfolgreich (Start, Downloads-Scan, Installation 1.5, Update auf 1.6,
   Starten, Hub-Installer). Test auf dem Galaxy A54 steht noch aus.
5. ~~Signing-Keystore anlegen und in der CI hinterlegen~~ - erledigt
   (GitHub-Secrets ANDROID_KEY_BASE64, ANDROID_KEY_ALIAS,
   ANDROID_KEY_PASSWORD; lokale Kopie unter ~/.config/app-hub/).
6. ~~CI-Job für den APK-Build ergänzen~~ - erledigt
   (.github/workflows/android.yml, aus release.yml aufgerufen).
7. ~~Installierte Version auf Android erfassen~~ - erledigt für den Hub
   selbst über `getVersion()` (`@tauri-apps/api/app`).
8. ~~Manifest um `androidUrl` (und optional `androidSha256`) erweitert~~ -
   erledigt, Update-Button öffnet auf Android die APK-URL.
9. ~~Verbindungen (`connections`) für fitness-app und Android-Dashboard~~ -
   erledigt; auf Android werden passende APKs in Downloads erkannt und nur
   dann aktualisiert/installiert (plus „Starten“ für installierte Apps).
   Native Brücke: `apps/hub/android/ApkDownloadsPlugin.kt`,
   `scripts/android-patch.mjs`.
10. GitHub-Anmeldung (OAuth Device Flow, Scope `repo`) für private Repos und
    CI-Artefakte ergänzt; APK-Download landet in Downloads
    (`apps/hub/src-tauri/src/github.rs`, `docs/ANDROID.md`).
11. Issue #1 aktualisieren und schließen, wenn alle Kriterien grün sind.

## Akzeptanzkriterien

- Hub startet auf Android (Gerät oder Emulator).
- App-Liste und Versionsvergleich funktionieren.
- Update-Button öffnet den APK-Download.
- Desktop-Verhalten unverändert: pnpm typecheck grün, Tauri-Build auf Windows läuft.
- Signierte APK wird erzeugt und der Weg ist dokumentiert.

## Fallstricke

- Auf Android niemals Windows-Installer ausführen. Die Guards im Rust-Code sind Absicht.
- Auf Android prüft der System-Installer die APK-Signatur. Unsere SHA-256-Prüfung
  gilt nur für den Desktop-Downloadpfad.
- Tauri-Android braucht eine NDK-Version, die zum Rust-Target passt.
- Der Standard-Manifest-URL zeigt auf
  https://raw.githubusercontent.com/PanikSeb145/app-hub/main/release/manifest.json
  und funktioniert bei privatem Repo nicht.
- Keine Workflow-Dateien mit einem Token ohne workflow-Scope pushen.

## Definition of Done

Issue #1 geschlossen, docs/ANDROID.md aktualisiert, CI grün.
