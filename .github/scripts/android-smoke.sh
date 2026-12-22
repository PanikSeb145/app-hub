#!/usr/bin/env bash
# Läuft im Android-Emulator (reactivecircus/android-emulator-runner).
set -uo pipefail

ART=release/artifacts
PKG=de.panikseb.apphub

# ANR-/Crash-Dialoge des langsamen Software-Emulators unterdrücken.
adb shell settings put global hide_error_dialogs 1
adb install -r "$ART/hub-smoke.apk"
adb shell appops set "$PKG" MANAGE_EXTERNAL_STORAGE allow
adb shell appops set "$PKG" REQUEST_INSTALL_PACKAGES allow
adb push "$ART/test-apks/fitness-test-1.5.apk" /sdcard/Download/fitness-test-1.5.apk
adb push "$ART/test-apks/hub-test-0.4.0.apk" /sdcard/Download/hub-test-0.4.0.apk
echo "--- Downloads ---"
adb shell ls -la /sdcard/Download/
adb logcat -c
adb shell am start -W -n "$PKG/.MainActivity" || true
sleep 20

dump_ui() {
  adb shell uiautomator dump /sdcard/window.xml >/dev/null 2>&1 || true
  adb shell cat /sdcard/window.xml >"$1" || true
  adb shell rm -f /sdcard/window.xml >/dev/null 2>&1 || true
}

# ANR-Dialoge des Emulators (z. B. Pixel Launcher) wegklicken.
for _ in 1 2 3 4 5; do
  dump_ui "$ART/window-dump-check.xml"
  if grep -q 'aerr_wait' "$ART/window-dump-check.xml"; then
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

adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1 || true
sleep 8

echo "--- Prozess ---"
adb shell "ps -A | head -n 5" || true
echo "ps -A -o PID,NAME:"
adb shell "ps -A -o PID,NAME 2>&1 | grep -i panikseb" || true
echo "ps -A:"
adb shell "ps -A 2>&1 | grep -i panikseb" || true
echo "pidof package:"
adb shell pidof "$PKG" || true
echo "pidof comm:"
adb shell pidof de.panikseb.app || true
echo "dumpsys:"
adb shell "dumpsys activity activities | grep -i -E 'ResumedActivity|panikseb' | head -n 10" || true

adb exec-out screencap -p >"$ART/hub-screen-top.png"
dump_ui "$ART/window-dump-top.xml"

echo "UI-Dump (oben) enthält Fitness App: $(grep -c 'Fitness App' "$ART/window-dump-top.xml" || true)"

# Zum Bereich "Verbindungen" scrollen.
for _ in 1 2; do
  adb shell input swipe 540 2000 540 500 300
  sleep 2
done
adb exec-out screencap -p >"$ART/hub-screen-connections.png"
dump_ui "$ART/window-dump-connections.xml"
echo "UI-Dump (Verbindungen) enthält Fitness App: $(grep -c 'Fitness App' "$ART/window-dump-connections.xml" || true)"

for _ in 1 2 3; do
  adb shell input swipe 540 2000 540 500 300
  sleep 2
done
adb exec-out screencap -p >"$ART/hub-screen-bottom.png"
dump_ui "$ART/window-dump-bottom.xml"

adb logcat -d -s AppHub:I AndroidRuntime:E >"$ART/logcat.txt" || true
adb logcat -d | grep -i -E 'panikseb|AppHub' | tail -n 150 >"$ART/logcat-app.txt" || true
echo "--- AppHub-Logcat ---"
cat "$ART/logcat.txt"

if ! grep -q 'scanDownloads: 2 APK(s), allFiles=true, install=true' "$ART/logcat.txt"; then
  echo "FEHLER: Kein erfolgreicher scanDownloads-Log gefunden"
  exit 1
fi
if [ -z "$(adb shell pidof "$PKG" | tr -d '\r')" ]; then
  echo "FEHLER: Hub-Prozess läuft nicht"
  exit 1
fi
echo "Smoke-Test OK: Hub gestartet und Downloads gescannt."
