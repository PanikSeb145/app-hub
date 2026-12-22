# Task 02 - Desktop-EXE und Installer

- Status: umgesetzt und veröffentlicht (Hub 0.4.0, Demo-Dashboard 0.1.1); End-to-End-Update-Klick auf Windows noch manuell zu prüfen
- Erstellt: 2026-12-22
- Gedacht für: einen Agenten auf einer Maschine mit Node, Rust und Windows Build Tools

## Ziel

Jede App im Monorepo soll als Windows-EXE baubar sein: installierbar (NSIS/MSI)
und optional portabel.

## Ist-Zustand

- apps/hub ist eine Tauri-App, bundle.targets = nsis, msi in tauri.conf.json.
- .github/workflows/release.yml sammelt die NSIS-EXE aus
  apps/<app>/src-tauri/target/release/bundle/nsis/*.exe und trägt sie ins
  Manifest ein.
- apps/demo-dashboard ist nur ein Vite-Frontend und hat keinen src-tauri-Shell.
- Icons fehlen (tauri.conf.json verweist auf icons/...).
- Noch kein Build gelaufen, auf der Erstellermaschine fehlen Node und Rust.

## Schritte

1. Toolchain installieren (siehe README).
2. Icons erzeugen:

       pnpm --filter @app-hub/hub tauri icon logo.png

3. Hub bauen:

       pnpm --filter @app-hub/hub tauri build

   Ergebnis: apps/hub/src-tauri/target/release/bundle/nsis/*.exe und
   apps/hub/src-tauri/target/release/bundle/msi/*.msi

4. Portabel: die reine EXE unter apps/hub/src-tauri/target/release/hub.exe
   kopieren und zusätzlich ins Release legen.
5. Demo-Dashboard zur Tauri-App machen: in apps/demo-dashboard tauri init
   ausführen (oder den Shell aus dem Hub kopieren), Identifier z.B.
   de.panikseb.demo.
6. Ersten Hub-Release markieren:

       pnpm release hub minor
       git push --follow-tags

7. Prüfen: Die Release-Assets enthalten die EXE, das Manifest hat die
   korrekte URL und den Hash.
8. Entscheiden, ob der Hub sich selbst updaten soll (Roadmap).

## Akzeptanzkriterien

- Hub startet als installierte EXE.
- Demo-Dashboard lässt sich als EXE bauen.
- Der Release-Workflow erzeugt EXE und Manifest-Eintrag.
- Update vom Hub auf eine neuere Version funktioniert.

## Fallstricke

- tauri build bricht ohne Icons ab.
- Ohne Code-Signing-Zertifikat zeigt Windows SmartScreen eine Warnung.
  Für den Anfang okay, später ein Zertifikat einplanen.
- Die CI erwartet NSIS. Wer nur MSI baut, muss den Pfad im Workflow anpassen.
- Der Hub aktualisiert aktuell nur andere Apps, nicht sich selbst.

## Verifikation (2026-12-22)

- Release-Workflow `release` (GitHub Actions) baut und veröffentlicht:
  - `hub@0.4.0`: `hub-0.4.0-setup.exe`, `hub-0.4.0-portable.exe`,
    `hub-0.4.0.apk` (signiert, Zertifikat-SHA-256
    `82:AA:D0:EC:...:9E:55` passend zum Upload-Key).
  - `hub@0.3.0`: `hub-0.3.0-setup.exe`, `hub-0.3.0-portable.exe`,
    `hub-0.3.0.apk`.
  - `demo-dashboard@0.1.1`: `demo-dashboard-0.1.1-setup.exe`,
    `demo-dashboard-0.1.1-portable.exe`.
- Beide portablen EXEs (0.3.0 und 0.4.0) wurden unter Windows gestartet und
  blieben nach 4–5 s stabil als Prozess aktiv (Fenster/WebView2 startet).
- `release/manifest.json` enthält die korrekten URLs und SHA-256-Hashes;
  der Manifest-Bot trägt neue Versionen automatisch ein.
- Der Setup-Installer wurde gebaut, aber auf der Erstellermaschine nicht
  interaktiv installiert (keine Adminrechte). Der Klick auf „Aktualisieren“
  im Hub (Download, Hash-Prüfung, stiller NSIS-Lauf, Rollback) ist im Code
  vorhanden und sollte auf einem Windows-Rechner einmal mit einer älteren
  Hub-Version getestet werden.
