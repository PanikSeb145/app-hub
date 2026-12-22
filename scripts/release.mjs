import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [app, bump = "patch"] = process.argv.slice(2);

if (!app) {
  console.error("Nutzung: pnpm release <app> [patch|minor|major]");
  process.exit(1);
}

const pkgPath = resolve("apps", app, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
const [major = 0, minor = 0, patch = 0] = pkg.version.split(".").map(Number);

const next = {
  major: [major + 1, 0, 0],
  minor: [major, minor + 1, 0],
  patch: [major, minor, patch + 1],
}[bump];

if (!next) {
  console.error("Unbekannter Bump: " + bump);
  process.exit(1);
}

const version = next.join(".");
const changed = [];

pkg.version = version;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
changed.push(pkgPath);

// Tauri-Bundle, Installer und APK tragen die Version aus tauri.conf.json.
const tauriConfPath = resolve("apps", app, "src-tauri", "tauri.conf.json");
if (existsSync(tauriConfPath)) {
  const conf = JSON.parse(readFileSync(tauriConfPath, "utf8"));
  conf.version = version;
  writeFileSync(tauriConfPath, JSON.stringify(conf, null, 2) + "\n");
  changed.push(tauriConfPath);
}

// Auch die Crate-Version mitziehen, damit Cargo und Bundle zusammenpassen.
const cargoPath = resolve("apps", app, "src-tauri", "Cargo.toml");
if (existsSync(cargoPath)) {
  const raw = readFileSync(cargoPath, "utf8");
  const patched = raw.replace(
    /(\[package\][\s\S]*?^version\s*=\s*")[^"]*(")/m,
    "$1" + version + "$2",
  );
  if (patched === raw && !raw.includes('version = "' + version + '"')) {
    console.error("Cargo.toml: [package]-Version nicht gefunden");
    process.exit(1);
  }
  writeFileSync(cargoPath, patched);
  changed.push(cargoPath);
}

const tag = app + "@" + version;
execFileSync("git", ["add", ...changed], { stdio: "inherit" });
execFileSync("git", ["commit", "-m", "release(" + app + "): " + version], { stdio: "inherit" });
// Annotiertes Tag, damit `git push --follow-tags` es mitnimmt.
execFileSync("git", ["tag", "-a", tag, "-m", "release(" + app + "): " + version], {
  stdio: "inherit",
});
console.log("Tag " + tag + " erstellt. Jetzt: git push --follow-tags");
