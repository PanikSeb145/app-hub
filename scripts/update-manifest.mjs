import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);

function option(name, fallback) {
  const index = args.indexOf("--" + name);
  return index >= 0 ? args[index + 1] : fallback;
}

const app = option("app");
const version = option("version");
const url = option("url");
const file = option("file");
const name = option("name", app);

if (!app || !version || !url || !file) {
  console.error(
    "Nutzung: node scripts/update-manifest.mjs --app <id> --version <x.y.z> --url <https-url> --file <pfad> [--name <anzeigename>]",
  );
  process.exit(1);
}

const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
const manifestPath = "release/manifest.json";
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

manifest.apps = manifest.apps.filter((entry) => entry.id !== app);
manifest.apps.push({
  id: app,
  name,
  version,
  channel: "stable",
  url,
  sha256,
  notes: "Automatisch veröffentlicht.",
});
manifest.apps.sort((a, b) => a.id.localeCompare(b.id));
manifest.generatedAt = new Date().toISOString();

writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log("Manifest aktualisiert: " + app + " " + version + " (" + sha256.slice(0, 12) + "...)");
