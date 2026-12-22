import type { AppEntry, Manifest } from "@app-hub/manifest-schema";
import { parseManifest } from "@app-hub/manifest-schema";

export type { AppEntry, Connection, Manifest } from "@app-hub/manifest-schema";

export interface InstalledApp {
  id: string;
  version: string;
}

export type Channel = "stable" | "beta";

export interface Progress {
  received: number;
  total: number | null;
  percent: number | null;
}

export interface UpdateCandidate {
  entry: AppEntry;
  installedVersion: string | null;
  updateAvailable: boolean;
}

export function parseVersion(version: string): [number, number, number] {
  const clean = version.trim().replace(/^v/, "");
  const [core] = clean.split("-");
  const parts = (core ?? "0.0.0").split(".").map((part) => Number.parseInt(part, 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let index = 0; index < 3; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) {
      return diff > 0 ? 1 : -1;
    }
  }
  return 0;
}

export function isNewer(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}

export function checkForUpdates(
  manifest: Manifest,
  installed: InstalledApp[],
  channel: Channel = "stable",
): UpdateCandidate[] {
  return manifest.apps
    .filter((entry) => channel === "beta" || entry.channel === "stable")
    .map((entry) => {
      const current = installed.find((app) => app.id === entry.id) ?? null;
      return {
        entry,
        installedVersion: current?.version ?? null,
        updateAvailable: current === null ? true : isNewer(entry.version, current.version),
      };
    });
}

export async function fetchManifest(url: string): Promise<Manifest> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error("Manifest konnte nicht geladen werden (" + response.status + ")");
  }
  return parseManifest(await response.json());
}

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function verifySha256(data: ArrayBuffer, expected: string): Promise<boolean> {
  const actual = await sha256Hex(data);
  return actual.toLowerCase() === expected.toLowerCase();
}

export interface UpdaterPlatform {
  getInstalled(): Promise<InstalledApp[]>;
  downloadAndInstall(entry: AppEntry, onProgress?: (progress: Progress) => void): Promise<void>;
}

export interface HubState {
  manifest: Manifest;
  installed: InstalledApp[];
  candidates: UpdateCandidate[];
}

export async function loadState(
  platform: UpdaterPlatform,
  manifestUrl: string,
  channel: Channel = "stable",
): Promise<HubState> {
  const [manifest, installed] = await Promise.all([
    fetchManifest(manifestUrl),
    platform.getInstalled(),
  ]);
  return { manifest, installed, candidates: checkForUpdates(manifest, installed, channel) };
}
