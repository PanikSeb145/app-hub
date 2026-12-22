use std::fs;
use std::io::{Cursor, Read};
use std::path::PathBuf;
use std::time::Duration;

use reqwest::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

const API: &str = "https://api.github.com";
const DEVICE_SCOPE: &str = "repo";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredAuth {
    access_token: String,
    login: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    avatar_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubAuthStatus {
    pub logged_in: bool,
    pub login: String,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct DeviceCodeApi {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: u64,
    interval: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubDeviceLogin {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: u64,
    interval: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubDevicePoll {
    pub status: String,
    pub auth: Option<GitHubAuthStatus>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubApkSource {
    pub repo: String,
    pub file_name: String,
    pub label: String,
    pub kind: String,
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubApkDownload {
    pub file_name: String,
    pub path: String,
    pub size: u64,
    pub label: String,
}

#[derive(Debug, Clone)]
enum ApkKind {
    Artifact { id: u64 },
    ReleaseAsset { id: u64 },
    RepoFile { sha: String },
}

#[derive(Debug, Clone)]
struct ResolvedApk {
    kind: ApkKind,
    file_name: String,
    label: String,
    size: Option<u64>,
}

impl ResolvedApk {
    fn kind_name(&self) -> &'static str {
        match &self.kind {
            ApkKind::Artifact { .. } => "artifact",
            ApkKind::ReleaseAsset { .. } => "release",
            ApkKind::RepoFile { .. } => "repo",
        }
    }
}

fn auth_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join("github-auth.json"))
}

fn read_auth(app: &AppHandle) -> Option<StoredAuth> {
    let path = auth_path(app).ok()?;
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_auth(app: &AppHandle, auth: &StoredAuth) -> Result<(), String> {
    let path = auth_path(app)?;
    let raw = serde_json::to_string_pretty(auth).map_err(|error| error.to_string())?;
    fs::write(&path, raw).map_err(|error| format!("GitHub-Anmeldung speichern fehlgeschlagen: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn remove_auth(app: &AppHandle) -> Result<(), String> {
    let path = auth_path(app)?;
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("Abmelden fehlgeschlagen: {error}")),
    }
}

fn status_from_auth(auth: Option<&StoredAuth>) -> GitHubAuthStatus {
    match auth {
        Some(auth) => GitHubAuthStatus {
            logged_in: true,
            login: auth.login.clone(),
            name: auth.name.clone(),
            avatar_url: auth.avatar_url.clone(),
        },
        None => GitHubAuthStatus {
            logged_in: false,
            login: String::new(),
            name: None,
            avatar_url: None,
        },
    }
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("app-hub")
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|error| format!("HTTP-Client konnte nicht erstellt werden: {error}"))
}

fn encode_component(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{:02X}", byte)),
        }
    }
    out
}

fn parse_repo(repo_url: &str) -> Result<(String, String), String> {
    let trimmed = repo_url.trim().trim_end_matches('/');
    let trimmed = trimmed.strip_suffix(".git").unwrap_or(trimmed);
    let rest = trimmed
        .strip_prefix("https://github.com/")
        .ok_or_else(|| "Nur GitHub-Repos werden unterstützt.".to_string())?;
    let mut parts = rest.split('/');
    let owner = parts.next().unwrap_or("");
    let repo = parts.next().unwrap_or("");
    if owner.is_empty() || repo.is_empty() || parts.next().is_some() {
        return Err("GitHub-Repo-URL ist ungültig.".into());
    }
    let valid = |value: &str| {
        value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    if !valid(owner) || !valid(repo) {
        return Err("GitHub-Repo-URL enthält ungültige Zeichen.".into());
    }
    Ok((owner.to_string(), repo.to_string()))
}

fn github_error(code: u16, body: &str) -> String {
    let message = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|value| value.get("message").and_then(Value::as_str).map(str::to_string));
    match code {
        401 => "GitHub-Anmeldung ist ungültig oder abgelaufen. Bitte neu anmelden.".into(),
        403 => {
            let limit = message
                .as_deref()
                .map(|text| text.to_lowercase().contains("rate limit"))
                .unwrap_or(false);
            if limit {
                "GitHub-API-Limit erreicht. Bitte später erneut versuchen.".into()
            } else {
                "Kein Zugriff auf dieses GitHub-Repo (fehlende Berechtigung?).".into()
            }
        }
        404 => "GitHub-Repo oder Datei nicht gefunden (oder kein Zugriff).".into(),
        _ => match message {
            Some(message) => format!("GitHub-API-Fehler {code}: {message}"),
            None => format!("GitHub-API-Fehler {code}."),
        },
    }
}

async fn api_get_json(client: &reqwest::Client, token: &str, url: &str) -> Result<Value, String> {
    let response = client
        .get(url)
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .await
        .map_err(|error| format!("GitHub nicht erreichbar: {error}"))?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(github_error(status.as_u16(), &body));
    }
    let text = response.text().await.map_err(|error| error.to_string())?;
    serde_json::from_str(&text).map_err(|error| format!("GitHub-Antwort unlesbar: {error}"))
}

async fn download_bytes(
    client: &reqwest::Client,
    token: &str,
    url: &str,
    accept: &str,
) -> Result<Vec<u8>, String> {
    let response = client
        .get(url)
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(ACCEPT, accept)
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .await
        .map_err(|error| format!("GitHub-Download fehlgeschlagen: {error}"))?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(github_error(status.as_u16(), &body));
    }
    response
        .bytes()
        .await
        .map(|bytes| bytes.to_vec())
        .map_err(|error| format!("GitHub-Download abgebrochen: {error}"))
}

async fn resolve_apk(
    client: &reqwest::Client,
    token: &str,
    owner: &str,
    repo: &str,
) -> Result<Option<ResolvedApk>, String> {
    // 1. Offizielles Release-Asset mit .apk bevorzugen.
    let releases_url = format!("{API}/repos/{owner}/{repo}/releases?per_page=10");
    let releases = api_get_json(client, token, &releases_url).await?;
    if let Some(releases) = releases.as_array() {
        for release in releases {
            if release.get("draft").and_then(Value::as_bool).unwrap_or(false) {
                continue;
            }
            let tag = release
                .get("tag_name")
                .and_then(Value::as_str)
                .unwrap_or("Release");
            let assets = release.get("assets").and_then(Value::as_array);
            if let Some(assets) = assets {
                for asset in assets {
                    let Some(name) = asset.get("name").and_then(Value::as_str) else {
                        continue;
                    };
                    if !name.to_lowercase().ends_with(".apk") {
                        continue;
                    }
                    let Some(id) = asset.get("id").and_then(Value::as_u64) else {
                        continue;
                    };
                    let size = asset.get("size").and_then(Value::as_u64);
                    return Ok(Some(ResolvedApk {
                        kind: ApkKind::ReleaseAsset { id },
                        file_name: name.to_string(),
                        label: format!("{name} ({tag})"),
                        size,
                    }));
                }
            }
        }
    }

    // 2. CI-Artefakt (z. B. Fitness App) mit APK im Namen.
    let artifacts_url = format!("{API}/repos/{owner}/{repo}/actions/artifacts?per_page=50");
    match api_get_json(client, token, &artifacts_url).await {
        Ok(value) => {
            if let Some(artifacts) = value.get("artifacts").and_then(Value::as_array) {
                for artifact in artifacts {
                    if artifact.get("expired").and_then(Value::as_bool).unwrap_or(false) {
                        continue;
                    }
                    let Some(name) = artifact.get("name").and_then(Value::as_str) else {
                        continue;
                    };
                    if !name.to_lowercase().contains("apk") {
                        continue;
                    }
                    let Some(id) = artifact.get("id").and_then(Value::as_u64) else {
                        continue;
                    };
                    let size = artifact.get("size_in_bytes").and_then(Value::as_u64);
                    return Ok(Some(ResolvedApk {
                        kind: ApkKind::Artifact { id },
                        file_name: name.to_string(),
                        label: format!("{name} (CI-Artefakt)"),
                        size,
                    }));
                }
            }
        }
        // Keine Actions-Berechtigung/abgeschaltet: Repo-Datei trotzdem versuchen.
        Err(_) => {}
    }

    // 3. Im Repo eingecheckte APK (z. B. Android-Dashboard).
    let tree_url = format!("{API}/repos/{owner}/{repo}/git/trees/HEAD?recursive=1");
    let tree = api_get_json(client, token, &tree_url).await?;
    let mut best: Option<(usize, String, String, Option<u64>)> = None;
    if let Some(entries) = tree.get("tree").and_then(Value::as_array) {
        for entry in entries {
            if entry.get("type").and_then(Value::as_str) != Some("blob") {
                continue;
            }
            let Some(path) = entry.get("path").and_then(Value::as_str) else {
                continue;
            };
            if !path.to_lowercase().ends_with(".apk") {
                continue;
            }
            let Some(sha) = entry.get("sha").and_then(Value::as_str) else {
                continue;
            };
            let depth = path.matches('/').count();
            let size = entry.get("size").and_then(Value::as_u64);
            if best.as_ref().map(|(d, ..)| depth < *d).unwrap_or(true) {
                best = Some((depth, path.to_string(), sha.to_string(), size));
            }
        }
    }
    Ok(best.map(|(_, path, sha, size)| ResolvedApk {
        kind: ApkKind::RepoFile { sha },
        file_name: path.rsplit('/').next().unwrap_or("update.apk").to_string(),
        label: format!("{path} (Repo-Datei)"),
        size,
    }))
}

fn sanitize_apk_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("update.apk");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').to_string();
    if cleaned.is_empty() {
        return "update.apk".into();
    }
    if cleaned.to_lowercase().ends_with(".apk") {
        cleaned
    } else {
        format!("{cleaned}.apk")
    }
}

fn apk_from_artifact_zip(bytes: &[u8]) -> Result<(String, Vec<u8>), String> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|error| format!("CI-Artefakt konnte nicht entpackt werden: {error}"))?;
    let mut best: Option<(String, Vec<u8>)> = None;
    for index in 0..archive.len() {
        let mut file = archive
            .by_index(index)
            .map_err(|error| format!("CI-Artefakt-Eintrag unlesbar: {error}"))?;
        let name = file.name().to_string();
        if name.ends_with('/') || !name.to_lowercase().ends_with(".apk") {
            continue;
        }
        let mut data = Vec::new();
        file.read_to_end(&mut data)
            .map_err(|error| format!("CI-Artefakt-Eintrag unlesbar: {error}"))?;
        if best
            .as_ref()
            .map(|(_, current)| data.len() > current.len())
            .unwrap_or(true)
        {
            best = Some((name, data));
        }
    }
    drop(archive);
    let Some((name, data)) = best else {
        return Err("Im CI-Artefakt wurde keine APK gefunden.".into());
    };
    let file_name = sanitize_apk_name(&name);
    Ok((file_name, data))
}

fn downloads_dir(app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(target_os = "android")]
    {
        let _ = app;
        Ok(PathBuf::from("/storage/emulated/0/Download"))
    }
    #[cfg(not(target_os = "android"))]
    {
        app.path()
            .download_dir()
            .map_err(|error| format!("Downloads-Ordner nicht gefunden: {error}"))
    }
}

#[tauri::command]
pub async fn github_start_device_login(client_id: String) -> Result<GitHubDeviceLogin, String> {
    let client_id = client_id.trim().to_string();
    if client_id.is_empty() {
        return Err("GitHub OAuth Client-ID fehlt.".into());
    }
    let client = http_client()?;
    let body = format!(
        "client_id={}&scope={}",
        encode_component(&client_id),
        encode_component(DEVICE_SCOPE)
    );
    let response = client
        .post("https://github.com/login/device/code")
        .header(ACCEPT, "application/json")
        .header(CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|error| format!("GitHub nicht erreichbar: {error}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "GitHub-Anmeldung konnte nicht gestartet werden ({}).",
            status.as_u16()
        ));
    }
    let text = response.text().await.map_err(|error| error.to_string())?;
    let api: DeviceCodeApi = serde_json::from_str(&text)
        .map_err(|_| "GitHub-Antwort zur Anmeldung war unlesbar.".to_string())?;
    Ok(GitHubDeviceLogin {
        device_code: api.device_code,
        user_code: api.user_code,
        verification_uri: api.verification_uri,
        expires_in: api.expires_in,
        interval: api.interval,
    })
}

#[tauri::command]
pub async fn github_poll_device_login(
    app: AppHandle,
    client_id: String,
    device_code: String,
) -> Result<GitHubDevicePoll, String> {
    let client_id = client_id.trim().to_string();
    if client_id.is_empty() {
        return Err("GitHub OAuth Client-ID fehlt.".into());
    }
    let client = http_client()?;
    let body = format!(
        "client_id={}&device_code={}&grant_type={}",
        encode_component(&client_id),
        encode_component(&device_code),
        encode_component("urn:ietf:params:oauth:grant-type:device_code")
    );
    let response = client
        .post("https://github.com/login/oauth/access_token")
        .header(ACCEPT, "application/json")
        .header(CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|error| format!("GitHub nicht erreichbar: {error}"))?;
    let text = response.text().await.map_err(|error| error.to_string())?;
    let value: Value = serde_json::from_str(&text)
        .map_err(|_| "GitHub-Antwort zur Anmeldung war unlesbar.".to_string())?;
    if let Some(token) = value.get("access_token").and_then(Value::as_str) {
        let user = api_get_json(&client, token, &format!("{API}/user")).await?;
        let login = user
            .get("login")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if login.is_empty() {
            return Err("GitHub-Benutzername konnte nicht ermittelt werden.".into());
        }
        let auth = StoredAuth {
            access_token: token.to_string(),
            login,
            name: user.get("name").and_then(Value::as_str).map(str::to_string),
            avatar_url: user
                .get("avatar_url")
                .and_then(Value::as_str)
                .map(str::to_string),
        };
        save_auth(&app, &auth)?;
        return Ok(GitHubDevicePoll {
            status: "authorized".into(),
            auth: Some(status_from_auth(Some(&auth))),
        });
    }
    match value.get("error").and_then(Value::as_str).unwrap_or("") {
        "authorization_pending" => Ok(GitHubDevicePoll {
            status: "pending".into(),
            auth: None,
        }),
        "slow_down" => Ok(GitHubDevicePoll {
            status: "slow_down".into(),
            auth: None,
        }),
        "expired_token" => Err("Der GitHub-Code ist abgelaufen. Bitte neu starten.".into()),
        "access_denied" => Err("GitHub-Anmeldung wurde abgelehnt.".into()),
        other => Err(format!(
            "GitHub-Anmeldung fehlgeschlagen: {}",
            if other.is_empty() {
                "unbekannter Fehler"
            } else {
                other
            }
        )),
    }
}

#[tauri::command]
pub fn github_auth_status(app: AppHandle) -> Result<GitHubAuthStatus, String> {
    Ok(status_from_auth(read_auth(&app).as_ref()))
}

#[tauri::command]
pub fn github_logout(app: AppHandle) -> Result<GitHubAuthStatus, String> {
    remove_auth(&app)?;
    Ok(status_from_auth(None))
}

#[tauri::command]
pub async fn github_resolve_connection_apk(
    app: AppHandle,
    repo_url: String,
) -> Result<Option<GitHubApkSource>, String> {
    let auth = read_auth(&app).ok_or_else(|| "Nicht mit GitHub angemeldet.".to_string())?;
    let (owner, repo) = parse_repo(&repo_url)?;
    let client = http_client()?;
    let resolved = resolve_apk(&client, &auth.access_token, &owner, &repo).await?;
    Ok(resolved.map(|apk| {
        let kind = apk.kind_name().to_string();
        GitHubApkSource {
            repo: format!("{owner}/{repo}"),
            file_name: apk.file_name,
            label: apk.label,
            kind,
            size: apk.size,
        }
    }))
}

#[tauri::command]
pub async fn github_download_connection_apk(
    app: AppHandle,
    repo_url: String,
) -> Result<GitHubApkDownload, String> {
    let auth = read_auth(&app).ok_or_else(|| "Nicht mit GitHub angemeldet.".to_string())?;
    let (owner, repo) = parse_repo(&repo_url)?;
    let client = http_client()?;
    let resolved = resolve_apk(&client, &auth.access_token, &owner, &repo)
        .await?
        .ok_or_else(|| "Kein passendes APK im Repo oder in den CI-Artefakten gefunden.".to_string())?;
    let (file_name, bytes) = match &resolved.kind {
        ApkKind::ReleaseAsset { id } => {
            let url = format!("{API}/repos/{owner}/{repo}/releases/assets/{id}");
            let bytes =
                download_bytes(&client, &auth.access_token, &url, "application/octet-stream").await?;
            (sanitize_apk_name(&resolved.file_name), bytes)
        }
        ApkKind::Artifact { id } => {
            let url = format!("{API}/repos/{owner}/{repo}/actions/artifacts/{id}/zip");
            let bytes =
                download_bytes(&client, &auth.access_token, &url, "application/octet-stream").await?;
            apk_from_artifact_zip(&bytes)?
        }
        ApkKind::RepoFile { sha } => {
            let url = format!("{API}/repos/{owner}/{repo}/git/blobs/{sha}");
            let bytes = download_bytes(
                &client,
                &auth.access_token,
                &url,
                "application/vnd.github.raw+json",
            )
            .await?;
            (sanitize_apk_name(&resolved.file_name), bytes)
        }
    };
    if !bytes.starts_with(b"PK") {
        return Err("Die heruntergeladene Datei ist keine gültige APK.".into());
    }
    let dir = downloads_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|error| format!("Downloads-Ordner nicht beschreibbar: {error}"))?;
    let path = dir.join(&file_name);
    fs::write(&path, &bytes)
        .map_err(|error| format!("APK konnte nicht in Downloads gespeichert werden: {error}"))?;
    Ok(GitHubApkDownload {
        file_name,
        path: path.to_string_lossy().to_string(),
        size: bytes.len() as u64,
        label: resolved.label,
    })
}
