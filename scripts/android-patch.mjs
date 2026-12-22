// Ergänzt das von `tauri android init` erzeugte Android-Projekt um die
// Kotlin-Brücke für APK-Downloads und die dafür nötigen Manifest-Rechte.
//
// Usage: node scripts/android-patch.mjs [apps/hub/src-tauri/gen/android]

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const genDir = resolve(process.argv[2] ?? "apps/hub/src-tauri/gen/android");
const sourceKotlin = resolve("apps/hub/android/ApkDownloadsPlugin.kt");
const targetKotlin = join(
  genDir,
  "app/src/main/java/de/panikseb/apphub/apkdownloads/ApkDownloadsPlugin.kt",
);
const manifestPath = join(genDir, "app/src/main/AndroidManifest.xml");

function fail(message) {
  console.error("Android-Patch: " + message);
  process.exit(1);
}

if (!existsSync(genDir)) {
  fail("Android-Projekt nicht gefunden: " + genDir);
}
if (!existsSync(sourceKotlin)) {
  fail("Kotlin-Quelle nicht gefunden: " + sourceKotlin);
}
if (!existsSync(manifestPath)) {
  fail("AndroidManifest.xml nicht gefunden: " + manifestPath);
}

mkdirSync(dirname(targetKotlin), { recursive: true });
copyFileSync(sourceKotlin, targetKotlin);

let manifest = readFileSync(manifestPath, "utf8");

const permissions = [
  ["android.permission.REQUEST_INSTALL_PACKAGES", ""],
  ["android.permission.MANAGE_EXTERNAL_STORAGE", ""],
  ["android.permission.QUERY_ALL_PACKAGES", ""],
  ["android.permission.READ_EXTERNAL_STORAGE", ' android:maxSdkVersion="32"'],
];

const missing = permissions.filter(([name]) => !manifest.includes('android:name="' + name + '"'));
if (missing.length > 0) {
  const lines = missing
    .map(([name, extra]) => '    <uses-permission android:name="' + name + '"' + extra + " />")
    .join("\n");
  const applicationIndex = manifest.indexOf("<application");
  if (applicationIndex < 0) {
    fail("<application> in AndroidManifest.xml nicht gefunden.");
  }
  const lineStart = manifest.lastIndexOf("\n", applicationIndex) + 1;
  manifest = manifest.slice(0, lineStart) + lines + "\n" + manifest.slice(lineStart);
  writeFileSync(manifestPath, manifest);
  console.log("Android-Patch: " + missing.length + " Berechtigungen ergänzt.");
}

console.log("Android-Patch: Kotlin-Brücke installiert und Manifest geprüft.");
