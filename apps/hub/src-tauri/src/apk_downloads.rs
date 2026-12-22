use serde::{Deserialize, Serialize};
use tauri::{plugin::TauriPlugin, AppHandle, Wry};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedApk {
    pub package_id: String,
    pub version_name: String,
    #[serde(default)]
    pub version_code: i64,
    pub file_name: String,
    pub path: String,
    pub size: u64,
    pub last_modified: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanDownloadsResult {
    pub apks: Vec<DownloadedApk>,
    pub has_all_files_access: bool,
    pub can_install_packages: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledVersion {
    pub installed: bool,
    pub version_name: String,
    #[serde(default)]
    pub version_code: i64,
}

#[cfg(target_os = "android")]
struct AndroidBridge(tauri::plugin::PluginHandle<Wry>);

/// Registriert die kleine Android-Brücke (Kotlin) für Downloads/APK-Installation.
/// Auf dem Desktop ist das Plugin nur ein leerer Platzhalter; die Befehle
/// liefern dort einen Fehler.
pub fn init() -> TauriPlugin<Wry> {
    tauri::plugin::Builder::new("apkdownloads")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = api
                    .register_android_plugin("de.panikseb.apphub.apkdownloads", "ApkDownloadsPlugin")
                    .map_err(|error| -> Box<dyn std::error::Error> {
                        format!("{error:?}").into()
                    })?;
                app.manage(AndroidBridge(handle));
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, api);
            }
            Ok(())
        })
        .build()
}

#[cfg(target_os = "android")]
fn run_mobile<T: serde::de::DeserializeOwned>(
    app: &AppHandle,
    command: &str,
    payload: serde_json::Value,
) -> Result<T, String> {
    use tauri::Manager;
    let bridge = app
        .try_state::<AndroidBridge>()
        .ok_or_else(|| "Android-Bridge nicht initialisiert.".to_string())?;
    bridge
        .0
        .run_mobile_plugin::<T>(command, payload)
        .map_err(|_| format!("Android-Aufruf {command} fehlgeschlagen."))
}

#[tauri::command]
pub async fn scan_apk_downloads(app: AppHandle) -> Result<ScanDownloadsResult, String> {
    #[cfg(target_os = "android")]
    {
        run_mobile(&app, "scanDownloads", serde_json::json!({}))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("Downloads-Scan gibt es nur auf Android.".into())
    }
}

#[tauri::command]
pub async fn get_android_installed_version(
    app: AppHandle,
    package_id: String,
) -> Result<InstalledVersion, String> {
    #[cfg(target_os = "android")]
    {
        run_mobile(
            &app,
            "getInstalledVersion",
            serde_json::json!({ "packageId": package_id }),
        )
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, package_id);
        Err("Nur auf Android verfügbar.".into())
    }
}

#[tauri::command]
pub async fn install_downloaded_apk(app: AppHandle, path: String) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        run_mobile::<serde_json::Value>(
            &app,
            "installApk",
            serde_json::json!({ "path": path }),
        )?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, path);
        Err("APK-Installation gibt es nur auf Android.".into())
    }
}

#[tauri::command]
pub async fn launch_android_app(app: AppHandle, package_id: String) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        run_mobile::<serde_json::Value>(
            &app,
            "launchApp",
            serde_json::json!({ "packageId": package_id }),
        )?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, package_id);
        Err("Apps starten gibt es nur auf Android.".into())
    }
}

#[tauri::command]
pub async fn open_android_settings(app: AppHandle, kind: String) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        run_mobile::<serde_json::Value>(
            &app,
            "openSettings",
            serde_json::json!({ "kind": kind }),
        )?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, kind);
        Err("Android-Einstellungen gibt es nur auf Android.".into())
    }
}
