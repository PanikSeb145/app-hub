import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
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

pkg.version = next.join(".");
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");

const tag = app + "@" + pkg.version;
execFileSync("git", ["add", pkgPath], { stdio: "inherit" });
execFileSync("git", ["commit", "-m", "release(" + app + "): " + pkg.version], { stdio: "inherit" });
execFileSync("git", ["tag", tag], { stdio: "inherit" });
console.log("Tag " + tag + " erstellt. Jetzt: git push --follow-tags");
