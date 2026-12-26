use std::time::Duration;

use base64::Engine;
use serde_json::json;

const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

fn validate_base_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim().trim_end_matches('/').to_string();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("Server-URL muss mit http:// oder https:// beginnen.".into());
    }
    Ok(trimmed)
}

/// GET-Anfrage an den OpenCode-Server im Namen der Oberflaeche. Antwortformat
/// wie in der Android-Bruecke: JSON-String `{"status": <http-code>, "body": "..."}`
/// bzw. `status: 0` bei Verbindungsfehlern.
#[tauri::command]
async fn http_get(url: String, password: String, path: String) -> Result<String, String> {
    if !path.starts_with('/') {
        return Ok(json!({ "status": 0, "body": "Ungueltiger API-Pfad." }).to_string());
    }
    let base = match validate_base_url(&url) {
        Ok(base) => base,
        Err(message) => return Ok(json!({ "status": 0, "body": message }).to_string()),
    };
    let client = match reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(25))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            return Ok(json!({ "status": 0, "body": format!("HTTP-Client: {error}") }).to_string())
        }
    };
    let credentials = base64::engine::general_purpose::STANDARD
        .encode(format!("opencode:{password}"));
    let response = client
        .get(format!("{base}{path}"))
        .header("Accept", "application/json")
        .header("Authorization", format!("Basic {credentials}"))
        .send()
        .await;
    match response {
        Ok(response) => {
            let status = response.status().as_u16();
            let body = response.text().await.unwrap_or_default();
            if body.len() > MAX_RESPONSE_BYTES {
                return Ok(json!({ "status": 0, "body": "Server-Antwort zu gross." }).to_string());
            }
            Ok(json!({ "status": status, "body": body }).to_string())
        }
        Err(error) => Ok(json!({ "status": 0, "body": format!("Server nicht erreichbar: {error}") }).to_string()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![http_get])
        .run(tauri::generate_context!())
        .expect("Fehler beim Start der Opencode-Dashboard-App");
}
