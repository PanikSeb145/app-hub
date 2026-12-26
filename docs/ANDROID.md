# Android

Status: APK-Build und Signing sind in der CI eingerichtet (`.github/workflows/android.yml`).
Der Emulator-Smoke-Test (`.github/workflows/android-smoke.yml`) läuft durch:
Start, Manifest, Downloads-Scan, Installation, Update, Starten einer Verbindung
und Hub-Installer wurden automatisiert geprüft. Ein Test auf dem Galaxy A54
steht noch aus. Siehe Issue #1.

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
- `.github/workflows/android-smoke.yml`: manueller Smoke-Test auf einem
  Android-Emulator (`workflow_dispatch`). Baut eine `x86_64`-APK, installiert
  sie, startet den Hub und legt Screenshots, UI-Dumps und Logcat als Artifact
  ab. Das Skript (`.github/scripts/android-smoke.sh`) schiebt Test-APKs nach
  `Downloads` und prüft automatisiert:
  - Downloads-Scan und Anzeige der Verbindungen,
  - Installation der Fitness-App 1.5 über den System-Installer,
  - Update auf 1.6 nur, weil die neue APK in Downloads liegt,
  - Starten der installierten Fitness-App,
  - Installer-Dialog für ein Hub-Update aus Downloads.

Vor dem Signieren (und im Smoke-Test) kopiert `scripts/android-patch.mjs` die
Kotlin-Brücke ins generierte Android-Projekt und ergänzt die nötigen
Berechtigungen im `AndroidManifest.xml`.

## Update-Flow auf Android

Der Hub kann auf Android keine Windows-Installer ausführen. Im Manifest steht
für Apps mit Android-Build ein zusätzliches Feld `androidUrl` (und optional
`androidSha256`). Der Update-Button öffnet auf Android diese APK-URL im
System-Browser. Sobald eine neue, passende APK in `Downloads` liegt, zeigt der
Hub sie an und installiert sie über den System-Installer.

- Apps ohne `androidUrl` werden auf Android als „kein Android-Build“ angezeigt
  und der Update-Button bleibt deaktiviert.
- Die eigene Hub-Version wird auf Android über `getVersion()`
  (`@tauri-apps/api/app`) erfasst, damit der Hub sich selbst als installiert
  erkennt.

## Verbindungen & APK-Erkennung in Downloads

Das Manifest kann neben `apps` einen optionalen Block `connections` enthalten.
Verbindungen sind Apps aus anderen (auch privaten) Repos, die kein
öffentliches Release im Manifest haben. Beispiel:

    "connections": [
      {
        "id": "fitness-app",
        "name": "Fitness App",
        "repoUrl": "https://github.com/PanikSeb145/fitness-app",
        "androidPackage": "de.gruber.fitnessapp"
      },
      {
        "id": "opencode-dashboard",
        "name": "Opencode Dashboard",
        "repoUrl": "https://github.com/PanikSeb145/Android-Dashboard",
        "androidPackage": "com.opencode.dashboard"
      },
      {
        "id": "kalender",
        "name": "Kalender",
        "repoUrl": "https://github.com/PanikSeb145/KalenderV1.0",
        "androidPackage": "de.kalender.v1"
      }
    ]

Auf dem Desktop zeigt der Hub die Verbindungen nur als Repo-Karten mit
„Repo öffnen“. Auf Android (z. B. dem Galaxy A54) kommt die
Downloads-Erkennung dazu:

- Der Hub scannt `Download/` (inkl. Unterordner bis Tiefe 2) nach `.apk`-Dateien
  und liest Paketname, Version und Versionscode aus der jeweiligen APK.
- Für Apps aus dem Manifest wird eine passende APK anhand des Paketnamens
  erkannt (Hub: `de.panikseb.apphub`).
- „Aktualisieren“ bzw. „Installieren“ erscheint nur, wenn in Downloads eine
  passende, neuere APK liegt. „Starten“ startet eine installierte App über
  ihren Launch-Intent.
- Fehlt der Zugriff oder die Erlaubnis für unbekannte Quellen, verlinkt der
  Hub direkt in die passenden Android-Einstellungen.

Die native Brücke steckt in `apps/hub/android/ApkDownloadsPlugin.kt` und wird
von `scripts/android-patch.mjs` ins generierte Projekt kopiert. Das Skript
ergänzt außerdem die Manifest-Berechtigungen `MANAGE_EXTERNAL_STORAGE`,
`REQUEST_INSTALL_PACKAGES`, `QUERY_ALL_PACKAGES` und (bis API 32)
`READ_EXTERNAL_STORAGE`. Der Installer bekommt die APK über den
FileProvider des Tauri-Projekts (`<applicationId>.fileprovider`) als
`content://`-URI.

## GitHub-Anmeldung (private Repos)

Im Abschnitt „Verbindungen“ kann man sich per GitHub-Gerätecode-Flow
(OAuth Device Flow) anmelden. Der Hub braucht dafür nur den Scope `repo`, also
Zugriff auf die eigenen (auch privaten) Repositories:

1. „Mit GitHub anmelden“ antippen. Der Hub zeigt einen Code wie `ABCD-1234`,
   schickt ihn zusätzlich als System-Benachrichtigung (damit er beim Wechsel in
   den Browser nicht verloren geht; Android fragt beim ersten Mal nach der
   Benachrichtigungs-Erlaubnis) und öffnet `https://github.com/login/device`
   im Browser.
2. Code auf GitHub eingeben, Anmeldung bestätigen und zum Hub zurückkehren.
3. Der Hub fragt den Status automatisch ab und zeigt danach `@Benutzername`.

Danach ermittelt der Hub pro Verbindung die neueste passende APK:

- zuerst ein `.apk`-Asset im neuesten GitHub-Release,
- sonst ein nicht abgelaufenes CI-Artefakt mit „apk“ im Namen (z. B.
  `fitness-app-debug-apk` bei `fitness-app`),
- sonst eine im Repo eingecheckte `.apk` (z. B. `Opencode-Dashboard.apk`).

„APK von GitHub laden“ lädt die Datei nach `Downloads` (auf dem Desktop in den
Downloads-Ordner). Auf Android erscheint „Installieren“ bzw. „Aktualisieren“
danach nur, wenn die neue APK auch wirklich neuer als die installierte Version
ist. Die Installation bestätigt weiterhin der System-Installer.

Das Zugriffstoken wird nur in den App-Daten (`github-auth.json`) gespeichert
und nie an das Frontend oder in Logs weitergegeben. „Abmelden“ löscht es.
Implementiert in `apps/hub/src-tauri/src/github.rs` und `apps/hub/src/App.tsx`.

Für den Device Flow ist keine eigene OAuth-App nötig: Standardmäßig nutzt der
Hub die öffentliche Client-ID der GitHub CLI (`178c6fc778ccc68e1d6a`,
Gerätecode-Flow mit Scope `repo`). Wer eine eigene GitHub-OAuth-App anlegen
möchte, kann deren Client-ID beim Build über `VITE_GITHUB_CLIENT_ID` setzen;
ein Client-Secret wird nicht gebraucht.

## Grenzen

- Der Hub braucht auf Android „Alle Dateien“-Zugriff (für `Downloads`) und die
  Erlaubnis für Installationen aus unbekannten Quellen; beides führt der Hub
  über Buttons in die System-Einstellungen.
- Der Scan liest nur den öffentlichen Downloads-Ordner, keine anderen Ordner.
- Keine Fortschrittsanzeige, den Download der APK übernimmt der Browser bzw.
  beim GitHub-Download der Hub selbst (ohne Fortschrittsbalken).
- Die GitHub-Anmeldung wird im Emulator-Smoke-Test nicht bis zur Autorisierung
  durchgespielt (dafür ist ein echter GitHub-Account nötig); der Gerätecode-Flow
  und die APK-Downloads sind für das Galaxy A54 dokumentiert und manuell zu
  testen.
- Die CI baut nur `aarch64` (deckt moderne Geräte ab). Weitere ABIs bei Bedarf
  über `--target` ergänzen.
- SHA-256 prüft der Hub nur auf dem Desktop; auf Android prüft der
  System-Installer die APK-Signatur.
