import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);

function option(name, fallback) {
  const index = args.indexOf("--" + name);
  return index >= 0 ? args[index + 1] : fallback;
}

const app = option("app");
const version = option("version");
const url = option("url");
const file = option("file");
const androidUrl = option("android-url");
const androidFile = option("android-file");
const androidPackage = option("android-package");

if (!app || !version || !url || !file) {
  console.error(
    "Nutzung: node scripts/update-manifest.mjs --app <id> --version <x.y.z> --url <https-url> --file <pfad> [--name <anzeigename>] [--android-url <https-url>] [--android-file <pfad>] [--android-package <paketname>] [--notes <text>]",
  );
  process.exit(1);
}

let name = option("name");
if (!name) {
  // Anzeigename aus der Tauri-Konfiguration, sonst die App-ID.
  const confPath = resolve("apps", app, "src-tauri", "tauri.conf.json");
  if (existsSync(confPath)) {
    try {
      name = JSON.parse(readFileSync(confPath, "utf8")).productName;
    } catch {
      name = undefined;
    }
  }
  name = name || app;
}

const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
const manifestPath = "release/manifest.json";
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

const entry = {
  id: app,
  name,
  version,
  channel: "stable",
  url,
  sha256,
  notes: option("notes", "Automatisch veröffentlicht."),
};
if (androidUrl) {
  entry.androidUrl = androidUrl;
}
if (androidPackage) {
  entry.androidPackage = androidPackage;
}
if (androidFile) {
  entry.androidSha256 = createHash("sha256").update(readFileSync(androidFile)).digest("hex");
}

manifest.apps = manifest.apps.filter((item) => item.id !== app);
manifest.apps.push(entry);
manifest.apps.sort((a, b) => a.id.localeCompare(b.id));
manifest.generatedAt = new Date().toISOString();

writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log("Manifest aktualisiert: " + app + " " + version + " (" + sha256.slice(0, 12) + "...)");
