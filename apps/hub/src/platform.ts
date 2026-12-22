import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AppEntry, InstalledApp, Progress, UpdaterPlatform } from "@app-hub/updater-core";

const FALLBACK_KEY = "app-hub.installed";
const HUB_APP_ID = "hub";

export const isTauri = "__TAURI_INTERNALS__" in window;
export const isAndroid = isTauri && navigator.userAgent.includes("Android");

export interface DownloadedApk {
  packageId: string;
  versionName: string;
  versionCode: number;
  fileName: string;
  path: string;
  size: number;
  lastModified: number;
}

export interface AndroidScanResult {
  apks: DownloadedApk[];
  hasAllFilesAccess: boolean;
  canInstallPackages: boolean;
}

export interface AndroidInstalledVersion {
  installed: boolean;
  versionName: string;
  versionCode: number;
}

function readFallback(): InstalledApp[] {
  try {
    return JSON.parse(localStorage.getItem(FALLBACK_KEY) ?? "[]") as InstalledApp[];
  } catch {
    return [];
  }
}

export async function openExternal(url: string): Promise<void> {
  if (isTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function scanApkDownloads(): Promise<AndroidScanResult> {
  if (!isAndroid) {
    return { apks: [], hasAllFilesAccess: false, canInstallPackages: false };
  }
  return invoke<AndroidScanResult>("scan_apk_downloads");
}

export async function getAndroidInstalledVersion(
  packageId: string,
): Promise<AndroidInstalledVersion> {
  if (!isAndroid) {
    return { installed: false, versionName: "", versionCode: 0 };
  }
  return invoke<AndroidInstalledVersion>("get_android_installed_version", { packageId });
}

export async function installDownloadedApk(path: string): Promise<void> {
  await invoke("install_downloaded_apk", { path });
}

export async function launchAndroidApp(packageId: string): Promise<void> {
  await invoke("launch_android_app", { packageId });
}

export async function openAndroidSettings(kind: "allFiles" | "install"): Promise<void> {
  await invoke("open_android_settings", { kind });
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
