mod apk_downloads;
mod github;

use std::fs;
use std::path::PathBuf;
use std::process::Command;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledApp {
    pub id: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Progress {
    pub received: u64,
    pub total: Option<u64>,
    pub percent: Option<f64>,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

fn registry_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("installed.json"))
}

fn read_registry(app: &AppHandle) -> Result<Vec<InstalledApp>, String> {
    let path = registry_path(app)?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(path).map_err(|error| error.to_string())?;
    serde_json::from_str(&raw).map_err(|error| error.to_string())
}

fn write_registry(app: &AppHandle, apps: &[InstalledApp]) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(apps).map_err(|error| error.to_string())?;
    fs::write(registry_path(app)?, raw).map_err(|error| error.to_string())
}

#[tauri::command]
fn get_installed_apps(app: AppHandle) -> Result<Vec<InstalledApp>, String> {
    read_registry(&app)
}

#[tauri::command]
async fn install_update(
    app: AppHandle,
    app_id: String,
    version: String,
    url: String,
    sha256: String,
) -> Result<(), String> {
    if cfg!(target_os = "android") {
        // Auf Android gibt es keine ausführbaren Windows-Installer. Das Frontend
        // öffnet dort die APK-URL im Browser, dieser Pfad bleibt Desktop-only.
        return Err("Auf Android wird das Update im Browser installiert".into());
    }

    if !url.starts_with("https://") {
        return Err("Nur HTTPS-Downloads erlaubt".into());
    }

    let response = reqwest::get(&url).await.map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("Download fehlgeschlagen: {}", response.status()));
    }

    let total = response.content_length();
    let mut received: u64 = 0;
    let mut hasher = Sha256::new();
    let mut bytes: Vec<u8> = Vec::new();
    let mut stream = response.bytes_stream();

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| error.to_string())?;
        received += chunk.len() as u64;
        hasher.update(&chunk);
        bytes.extend_from_slice(&chunk);
        let percent = total.map(|size| (received as f64 / size as f64) * 100.0);
        let _ = app.emit(
            "update://progress",
            Progress {
                received,
                total,
                percent,
            },
        );
    }

    let actual = hex::encode(hasher.finalize());
    if actual.to_lowercase() != sha256.to_lowercase() {
        return Err("SHA-256 stimmt nicht - Update verworfen".into());
    }

    let installer_dir = data_dir(&app)?.join("installers");
    fs::create_dir_all(&installer_dir).map_err(|error| error.to_string())?;

    // NSIS-Installer angenommen. Bei MSI stattdessen msiexec aufrufen.
    let installer = installer_dir.join(format!("{}-{}.exe", app_id, version));
    fs::write(&installer, &bytes).map_err(|error| error.to_string())?;

    let status = Command::new(&installer)
        .arg("/S")
        .status()
        .map_err(|error| error.to_string())?;
    if !status.success() {
        return Err(format!("Installer beendet mit Code {:?}", status.code()));
    }

    let mut apps = read_registry(&app)?;
    apps.retain(|item| item.id != app_id);
    apps.push(InstalledApp {
        id: app_id,
        version,
    });
    write_registry(&app, &apps)?;
    Ok(())
}

#[tauri::command]
fn rollback_app(app: AppHandle, app_id: String) -> Result<(), String> {
    if cfg!(target_os = "android") {
        return Err("Rollback gibt es nur auf dem Desktop".into());
    }

    let installer_dir = data_dir(&app)?.join("installers");
    let mut installers: Vec<PathBuf> = fs::read_dir(&installer_dir)
        .map_err(|error| error.to_string())?
        .filter_map(|entry| entry.ok().map(|item| item.path()))
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .map(|name| name.starts_with(&app_id))
                .unwrap_or(false)
        })
        .collect();

    // Lexikografische Sortierung reicht für den Anfang: letzter Eintrag ist die
    // aktuellste Version, der vorletzte die Vorversion.
    installers.sort();
    if installers.len() < 2 {
        return Err("Keine Vorversion im Cache".into());
    }
    let previous = installers.remove(installers.len() - 2);

    let status = Command::new(&previous)
        .arg("/S")
        .status()
        .map_err(|error| error.to_string())?;
    if !status.success() {
        return Err("Rollback-Installer fehlgeschlagen".into());
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(apk_downloads::init())
        .invoke_handler(tauri::generate_handler![
            get_installed_apps,
            install_update,
            rollback_app,
            apk_downloads::scan_apk_downloads,
            apk_downloads::get_android_installed_version,
            apk_downloads::install_downloaded_apk,
            apk_downloads::launch_android_app,
            apk_downloads::open_android_settings,
            github::github_start_device_login,
            github::github_poll_device_login,
            github::github_auth_status,
            github::github_logout,
            github::github_resolve_connection_apk,
            github::github_download_connection_apk
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Start der Tauri-App");
}
