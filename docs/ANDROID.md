# Android

Status: Grundgerüst vorhanden, noch nicht gebaut oder getestet.
Siehe Issue #1.

## Voraussetzungen

- Android Studio mit SDK, NDK und JDK 17
- Rust-Android-Targets:
      rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
- Umgebungsvariablen: ANDROID_HOME, NDK_HOME, JAVA_HOME

## Befehle

    pnpm install
    pnpm --filter @app-hub/hub tauri android init
    pnpm --filter @app-hub/hub tauri android dev
    pnpm --filter @app-hub/hub tauri android build

## Update-Flow auf Android

Der Hub kann auf Android keine Windows-Installer ausführen. Stattdessen öffnet
der Update-Button die APK-URL im System-Browser; Android übernimmt Download und
Installation. Dafür braucht der Hub kein REQUEST_INSTALL_PACKAGES.

## Grenzen

- Die installierte Version wird auf Android nicht automatisch erfasst.
- Keine Fortschrittsanzeige, der Browser übernimmt den Download.
- Ein signierter APK-Build ist noch nicht in der CI.
