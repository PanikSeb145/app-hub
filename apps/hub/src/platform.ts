import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AppEntry, InstalledApp, Progress, UpdaterPlatform } from "@app-hub/updater-core";

const FALLBACK_KEY = "app-hub.installed";
const HUB_APP_ID = "hub";

export const isTauri = "__TAURI_INTERNALS__" in window;
export const isAndroid = isTauri && navigator.userAgent.includes("Android");

function readFallback(): InstalledApp[] {
  try {
    return JSON.parse(localStorage.getItem(FALLBACK_KEY) ?? "[]") as InstalledApp[];
  } catch {
    return [];
  }
}

export const platform: UpdaterPlatform = {
  async getInstalled() {
    if (!isTauri) {
      return readFallback();
    }
    const installed = await invoke<InstalledApp[]>("get_installed_apps");
    if (isAndroid) {
      // Auf Android installiert der System-Browser die APK; der Hub kann sein
      // eigenes Update daher nicht in installed.json mitschreiben. Die eigene
      // Version kommt direkt aus den App-Metadaten.
      try {
        const { getVersion } = await import("@tauri-apps/api/app");
        const version = await getVersion();
        const rest = installed.filter((app) => app.id !== HUB_APP_ID);
        return [...rest, { id: HUB_APP_ID, version }];
      } catch {
        return installed;
      }
    }
    return installed;
  },

  async downloadAndInstall(entry: AppEntry, onProgress?: (progress: Progress) => void) {
    if (isAndroid) {
      // Android kann keine Windows-Installer ausführen: APK-URL im Browser
      // öffnen, Android übernimmt Download und Installation.
      if (!entry.androidUrl) {
        throw new Error("Für " + entry.name + " gibt es keinen Android-Build.");
      }
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      onProgress?.({ received: 0, total: null, percent: 100 });
      await openUrl(entry.androidUrl);
      return;
    }

    if (!isTauri) {
      onProgress?.({ received: 0, total: null, percent: null });
      const installed = readFallback().filter((app) => app.id !== entry.id);
      installed.push({ id: entry.id, version: entry.version });
      localStorage.setItem(FALLBACK_KEY, JSON.stringify(installed));
      return;
    }

    const unlisten = await listen<Progress>("update://progress", (event) => {
      onProgress?.(event.payload);
    });

    try {
      await invoke("install_update", {
        appId: entry.id,
        version: entry.version,
        url: entry.url,
        sha256: entry.sha256,
      });
    } finally {
      unlisten();
    }
  },
};
