#!/usr/bin/env bash
# Läuft im Android-Emulator (reactivecircus/android-emulator-runner).
# Testet Start, Manifest, Downloads-Scan, Installation/Update über den
# System-Installer (FileProvider) und Starten einer Verbindungs-App.
set -uo pipefail

ART=release/artifacts
PKG=de.panikseb.apphub
FITNESS=de.gruber.fitnessapp
FAIL=0

fail() {
  echo "FEHLER: $1"
  FAIL=1
}

ok() {
  echo "OK: $1"
}

# dump_ui <datei> [erwartete-ERE]
# Wiederholt den Dump, bis die erwartete ERE im XML vorkommt (WebView-Inhalte
# erscheinen im Accessibility-Baum erst nach kurzer Verzögerung).
dump_ui() {
  local out="$1" expect="${2:-}" attempt
  for attempt in 1 2 3 4 5 6 7 8; do
    adb shell uiautomator dump /sdcard/window.xml >/dev/null 2>&1 || true
    adb shell cat /sdcard/window.xml >"$out" 2>/dev/null || true
    adb shell rm -f /sdcard/window.xml >/dev/null 2>&1 || true
    if grep -q '<hierarchy' "$out" 2>/dev/null; then
      if [ -z "$expect" ] || grep -Eq "$expect" "$out" 2>/dev/null; then
        return 0
      fi
    fi
    sleep 2
  done
  echo "WARN: uiautomator dump ohne erwarteten Inhalt ($expect): $out" >&2
  return 1
}

tap_text() {
  local xml="$1" pattern="$2" out x y
  if ! out=$(python3 .github/scripts/android-ui.py find "$xml" "$pattern"); then
    echo "Nicht gefunden (sichtbar): $pattern"
    return 1
  fi
  read -r x y _ <<<"$out"
  echo "Tippe '$pattern' bei $x,$y"
  adb shell input tap "$x" "$y"
}

dump_ui_any() {
  local name="$1" expect="${2:-}"
  dump_ui "$ART/$name.xml" "$expect" || true
  adb exec-out screencap -p >"$ART/$name.png" || true
}

wait_for_hub() {
  local i
  for i in $(seq 1 25); do
    if adb shell "dumpsys activity activities | grep -E 'topResumedActivity'" 2>/dev/null | grep -q "$PKG"; then
      return 0
    fi
    sleep 2
  done
  return 1
}

restart_hub() {
  adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
  adb shell am start -W -n "$PKG/.MainActivity" || true
  if wait_for_hub; then
    sleep 10
  else
    echo "WARN: Hub nicht im Vordergrund"
    sleep 5
  fi
}

scroll_to_connections() {
  local i
  for i in 1 2; do
    adb shell input swipe 540 2000 540 500 300
    sleep 2
  done
}

installed_version() {
  adb shell "dumpsys package $FITNESS | grep -E 'versionName=' | head -n 1" | tr -d '\r'
}

wait_installed_version() {
  local want="$1" i
  for i in $(seq 1 25); do
    if installed_version | grep -q "versionName=$want"; then
      return 0
    fi
    sleep 2
  done
  return 1
}

finish_installer() {
  local xml="$1"
  if [ -f "$xml" ] && tap_text "$xml" '^(Done|Fertig)$'; then
    sleep 3
  fi
  # Falls der Installer schon geschlossen ist, nichts tun; restart_hub räumt auf.
  return 0
}

# ANR-/Crash-Dialoge des langsamen Software-Emulators unterdrücken.
adb shell settings put global hide_error_dialogs 1
adb install -r "$ART/hub-smoke.apk" || fail "Hub-APK konnte nicht installiert werden"
adb shell appops set "$PKG" MANAGE_EXTERNAL_STORAGE allow
adb shell appops set "$PKG" REQUEST_INSTALL_PACKAGES allow
adb push "$ART/test-apks/fitness-test-1.5.apk" /sdcard/Download/fitness-test-1.5.apk
adb push "$ART/test-apks/hub-test-0.4.0.apk" /sdcard/Download/hub-test-0.4.0.apk
echo "--- Downloads ---"
adb shell ls -la /sdcard/Download/
adb logcat -c
restart_hub

# ANR-Dialoge des Emulators (z. B. Pixel Launcher) wegklicken.
for _ in 1 2 3 4 5; do
  dump_ui "$ART/window-dump-check.xml" || true
  if grep -q 'aerr_wait' "$ART/window-dump-check.xml" 2>/dev/null; then
    echo "ANR-Dialog gefunden, tippe auf Wait"
    read -r X Y < <(python3 - "$ART/window-dump-check.xml" <<'PY'
import re
import sys

xml = open(sys.argv[1], encoding="utf-8").read()
m = re.search(
    r'resource-id="android:id/aerr_wait"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',
    xml,
)
if m:
    x1, y1, x2, y2 = map(int, m.groups())
    print((x1 + x2) // 2, (y1 + y2) // 2)
PY
)
    if [ -n "${X:-}" ]; then
      adb shell input tap "$X" "$Y"
    fi
    sleep 3
  else
    break
  fi
done

dump_ui_any "hub-screen-top" 'App Hub'

# --- 1. Installieren aus Downloads (Fitness App 1.5) ---
scroll_to_connections
dump_ui "$ART/window-dump-connections.xml" 'Fitness App' || true
adb exec-out screencap -p >"$ART/hub-screen-connections.png"
if grep -q 'Fitness App' "$ART/window-dump-connections.xml" 2>/dev/null; then
  ok "Fitness App wird in den Verbindungen angezeigt"
else
  fail "Fitness App nicht in den Verbindungen sichtbar"
fi

if tap_text "$ART/window-dump-connections.xml" '^Installieren$'; then
  sleep 6
  dump_ui_any "installer-fitness-1" 'Install|Update'
  if tap_text "$ART/installer-fitness-1.xml" '^(Install|Install anyway)$'; then
    if wait_installed_version "1.5"; then
      ok "Fitness App 1.5 wurde über den Hub installiert"
    else
      fail "Fitness App 1.5 nicht installiert"
    fi
    dump_ui_any "installer-fitness-2"
    finish_installer "$ART/installer-fitness-2.xml"
  else
    fail "Install-Button im System-Installer nicht gefunden"
  fi
else
  fail "Installieren-Button für Fitness App nicht gefunden"
fi
echo "Fitness App nach Installation: $(installed_version)"

# --- 2. Update nur bei neuer APK in Downloads (1.5 -> 1.6) ---
adb push "$ART/test-apks/fitness-test-1.6.apk" /sdcard/Download/fitness-test-1.6.apk
restart_hub
scroll_to_connections
dump_ui "$ART/hub-before-update.xml" 'Fitness App' || true
adb exec-out screencap -p >"$ART/hub-before-update.png"
if grep -q 'Downloads: 1.6' "$ART/hub-before-update.xml" 2>/dev/null; then
  ok "Hub erkennt die neue APK 1.6 in Downloads"
else
  fail "Hub zeigt keine neue APK 1.6 an"
fi
if tap_text "$ART/hub-before-update.xml" '^Aktualisieren$'; then
  sleep 6
  dump_ui_any "installer-fitness-update-1" 'Update|Install'
  if tap_text "$ART/installer-fitness-update-1.xml" '^(Update|Install|Update anyway|Install anyway)$'; then
    if wait_installed_version "1.6"; then
      ok "Fitness App wurde über den Hub auf 1.6 aktualisiert"
    else
      fail "Fitness App nicht auf 1.6 aktualisiert"
    fi
    dump_ui_any "installer-fitness-update-2"
    finish_installer "$ART/installer-fitness-update-2.xml"
  else
    fail "Update-Button im System-Installer nicht gefunden"
  fi
else
  fail "Aktualisieren-Button für Fitness App nicht gefunden"
fi
echo "Fitness App nach Update: $(installed_version)"

# --- 3. Starten der installierten App ---
restart_hub
scroll_to_connections
dump_ui "$ART/hub-after-update.xml" 'Fitness App' || true
adb exec-out screencap -p >"$ART/hub-after-update.png"
if grep -q 'Installiert: 1.6' "$ART/hub-after-update.xml" 2>/dev/null; then
  ok "Hub zeigt Fitness App 1.6 als installiert"
else
  fail "Hub zeigt installierte Version 1.6 nicht an"
fi
if tap_text "$ART/hub-after-update.xml" '^Starten$'; then
  sleep 6
  dump_ui_any "fitness-launched" 'Fitness Test'
  adb shell "dumpsys activity activities | grep -i -E 'topResumedActivity|ResumedActivity' | head -n 3" >"$ART/after-launch-activity.txt" || true
  cat "$ART/after-launch-activity.txt"
  if grep -q "$FITNESS" "$ART/after-launch-activity.txt"; then
    ok "Fitness App wurde über den Hub gestartet"
  else
    fail "Fitness App wurde nicht gestartet"
  fi
  adb shell input keyevent KEYCODE_HOME
  sleep 2
else
  fail "Starten-Button für Fitness App nicht gefunden"
fi

# --- 4. Hub: Installer aus Downloads öffnen (Fake-APK 0.4.0) ---
restart_hub
dump_ui_any "hub-top-final" 'App Hub'
scroll_to_connections
dump_ui "$ART/hub-bottom-final.xml" 'Fitness App' || true
if tap_text "$ART/hub-bottom-final.xml" '^Aus Downloads installieren$'; then
  sleep 8
  dump_ui_any "installer-hub" 'Hub Test'
  if grep -q 'Hub Test' "$ART/installer-hub.xml" 2>/dev/null; then
    ok "System-Installer zeigt das Hub-Update auf 0.4.0"
  else
    fail "System-Installer für Hub-Update nicht sichtbar"
  fi
  # Home statt Back: der Installer kann bereits geschlossen sein, Back würde
  # sonst den Hub beenden.
  adb shell input keyevent KEYCODE_HOME
  sleep 2
  restart_hub
else
  fail "Button 'Aus Downloads installieren' nicht gefunden"
fi

# --- 5. Abschlussprüfung ---
sleep 3
adb logcat -d -s AppHub:I AndroidRuntime:E >"$ART/logcat.txt" || true
adb logcat -d | grep -i -E 'panikseb|AppHub|fitnessapp' | tail -n 300 >"$ART/logcat-app.txt" || true
echo "--- AppHub-Logcat ---"
cat "$ART/logcat.txt"

if grep -q 'scanDownloads: 2 APK(s), allFiles=true, install=true' "$ART/logcat.txt"; then
  ok "Downloads-Scan hat beide Test-APKs gefunden"
else
  fail "Kein erfolgreicher scanDownloads-Log gefunden"
fi
if grep -q 'installApk: fitness-test-1.5.apk via content://de.panikseb.apphub.fileprovider/' "$ART/logcat.txt"; then
  ok "FileProvider-Installer für Fitness 1.5 geöffnet"
else
  fail "Kein installApk-Log für Fitness 1.5"
fi
if grep -q 'installApk: fitness-test-1.6.apk via content://de.panikseb.apphub.fileprovider/' "$ART/logcat.txt"; then
  ok "FileProvider-Installer für Fitness 1.6 geöffnet"
else
  fail "Kein installApk-Log für Fitness 1.6"
fi
if grep -q 'launchApp: de.gruber.fitnessapp' "$ART/logcat.txt"; then
  ok "launchApp für Fitness App aufgerufen"
else
  fail "Kein launchApp-Log für Fitness App"
fi
if grep -q 'installApk: hub-test-0.4.0.apk via content://de.panikseb.apphub.fileprovider/' "$ART/logcat.txt"; then
  ok "FileProvider-Installer für Hub-Update geöffnet"
else
  fail "Kein installApk-Log für Hub-Update"
fi
if [ -n "$(adb shell pidof "$PKG" | tr -d '\r')" ]; then
  ok "Hub-Prozess läuft"
else
  fail "Hub-Prozess läuft nicht"
fi

if [ "$FAIL" -ne 0 ]; then
  echo "Smoke-Test FEHLGESCHLAGEN"
  exit 1
fi
echo "Smoke-Test OK: alle Prüfungen bestanden."
