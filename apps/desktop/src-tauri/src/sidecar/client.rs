//! Thin HTTP client to the sidecar's endpoints. Every request carries the
//! per-launch bearer token (see `auth`); the sidecar rejects requests
//! without it.

use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION};

use super::auth;

/// A blocking client that sends `Authorization: Bearer <token>` for the
/// currently running sidecar on every request.
pub fn authed_client(timeout: Duration) -> Result<reqwest::blocking::Client, String> {
    let token = auth::current().ok_or_else(|| "sidecar token not initialised".to_string())?;
    let mut value = HeaderValue::from_str(&format!("Bearer {token}"))
        .map_err(|e| format!("invalid sidecar token header: {e}"))?;
    value.set_sensitive(true);
    let mut headers = HeaderMap::new();
    headers.insert(AUTHORIZATION, value);
    reqwest::blocking::Client::builder()
        .timeout(timeout)
        .default_headers(headers)
        // Loopback only: never follow a redirect off 127.0.0.1 (it would
        // carry the token elsewhere) and never go through a proxy.
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .build()
        .map_err(|e| format!("failed to build sidecar client: {e}"))
}

pub fn health_check(port: u16) -> Result<(), String> {
    let url = format!("http://127.0.0.1:{port}/health");
    let client = authed_client(Duration::from_millis(500))
        .map_err(|e| format!("failed to build health-check client: {e}"))?;
    let response = client
        .get(url)
        .send()
        .map_err(|e| format!("health check request failed: {e}"))?;
    if response.status().is_success() {
        Ok(())
    } else {
        Err(format!(
            "health check returned status {}",
            response.status()
        ))
    }
}

/// Best-effort graceful shutdown request. The supervisor force-kills the
/// process afterward if it hasn't exited within a few seconds, so a failed
/// request here (e.g. the sidecar already died) is not itself an error.
pub fn request_shutdown(port: u16) {
    let url = format!("http://127.0.0.1:{port}/shutdown");
    if let Ok(client) = authed_client(Duration::from_millis(500)) {
        let _ = client.post(url).send();
    }
}
