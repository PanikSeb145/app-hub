# Android

Status: APK-Build und Signing sind in der CI eingerichtet (`.github/workflows/android.yml`).
Ein Test auf Gerät oder Emulator steht noch aus. Siehe Issue #1.

## Voraussetzungen (lokal)

- Android Studio mit SDK, NDK und JDK 17
- Rust (stable) und Rust-Android-Targets:

      rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android

- Umgebungsvariablen: `ANDROID_HOME`, `NDK_HOME`, `JAVA_HOME`

## Befehle

    pnpm install
    pnpm --filter @app-hub/hub tauri android init --ci --skip-targets-install
    pnpm --filter @app-hub/hub tauri android dev
    pnpm --filter @app-hub/hub tauri android build --apk --target aarch64 --ci

Der Build legt die APK unter
`apps/hub/src-tauri/gen/android/app/build/outputs/apk/...` ab. `gen/` ist
gitignoriert und wird von `tauri android init` erzeugt.

## Signing

Ohne Signing-Konfiguration baut Gradle eine unsignierte Release-APK, die
Android nicht installiert. Der Upload-Key liegt **nicht** im Repo, sondern
als GitHub-Secret und lokal unter `~/.config/app-hub/` (siehe unten).

Keystore einmalig erzeugen (Beispiel):

    keytool -genkeypair -v -keystore hub-upload.jks -storetype JKS \
      -keyalg RSA -keysize 2048 -validity 10000 -alias hub \
      -dname "CN=PanikSebastian, O=PanikSeb, C=DE"

Diesen Keystore sicher aufbewahren: Updates brauchen zwingend dieselbe
Signatur, sonst verweigert Android die Installation.

GitHub-Secrets im Repo (`Settings > Secrets and variables > Actions`):

| Secret | Inhalt |
|---|---|
| `ANDROID_KEY_BASE64` | Keystore-Datei als Base64 (`base64 -w0 hub-upload.jks` bzw. PowerShell `[Convert]::ToBase64String([IO.File]::ReadAllBytes("..."))`) |
| `ANDROID_KEY_ALIAS` | Alias aus dem Keystore, z. B. `hub` |
| `ANDROID_KEY_PASSWORD` | Passwort des Keystores/Keys |

Der CI-Job schreibt daraus `gen/android/keystore.properties` und patcht
`gen/android/app/build.gradle.kts` mit `scripts/android-signing.mjs`
(SigningConfig `release` → `signingConfigs.getByName("release")`).

## CI

- `.github/workflows/android.yml`: manuell startbar (`workflow_dispatch`) und
  als wiederverwendbarer Workflow (`workflow_call`) aus `release.yml`.
  Baut die signierte APK für `aarch64` und lädt sie als Artifact hoch; bei
  einem Tag `hub@*` zusätzlich als Release-Asset `hub-<version>.apk`.
- `.github/workflows/release.yml`: startet bei Tags `*@*`. Der `desktop`-Job
  baut Installer + portable EXE, aktualisiert `release/manifest.json` und
  veröffentlicht das Release. Für `hub@*` folgt der `android`-Job, der die APK
  an dasselbe Release hängt.

## Update-Flow auf Android

Der Hub kann auf Android keine Windows-Installer ausführen. Im Manifest steht
für Apps mit Android-Build ein zusätzliches Feld `androidUrl` (und optional
`androidSha256`). Der Update-Button öffnet auf Android diese APK-URL im
System-Browser; Android übernimmt Download und Installation. Dafür braucht
der Hub kein REQUEST_INSTALL_PACKAGES.

- Apps ohne `androidUrl` werden auf Android als „kein Android-Build“ angezeigt
  und der Update-Button bleibt deaktiviert.
- Die eigene Hub-Version wird auf Android über `getVersion()`
  (`@tauri-apps/api/app`) erfasst, damit der Hub sich selbst als installiert
  erkennt.

## Grenzen

- Die installierte Version anderer Apps wird auf Android nicht automatisch
  erfasst (die APK installiert der System-Browser).
- Keine Fortschrittsanzeige, der Browser übernimmt den Download.
- Die CI baut nur `aarch64` (deckt moderne Geräte ab). Weitere ABIs bei Bedarf
  über `--target` ergänzen.
- SHA-256 prüft der Hub nur auf dem Desktop; auf Android prüft der
  System-Installer die APK-Signatur.
