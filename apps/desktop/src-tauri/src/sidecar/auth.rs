//! Per-launch shared secret between the app and its sidecar.
//!
//! The sidecar's HTTP API listens on 127.0.0.1, which every other program
//! on the machine (and any web page, via DNS rebinding) can also reach.
//! So every time the app starts the sidecar it generates a fresh random
//! token, hands it to the child in the `DAWSONS_SIDECAR_TOKEN` environment
//! variable (not argv, which other users can read via `ps`), and sends it
//! as `Authorization: Bearer <token>` on every request. The sidecar
//! rejects anything else (services/ai-sidecar/app/security.py).

use std::sync::RwLock;

pub const TOKEN_ENV: &str = "DAWSONS_SIDECAR_TOKEN";

static TOKEN: RwLock<Option<String>> = RwLock::new(None);

/// 244 bits from the OS CSPRNG (uuid v4 is generated with `getrandom`).
pub fn generate() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

/// Generates and remembers a new token for the sidecar about to be spawned.
/// Any previous sidecar's token stops being sent.
pub fn rotate() -> String {
    let token = generate();
    if let Ok(mut guard) = TOKEN.write() {
        *guard = Some(token.clone());
    }
    token
}

pub fn current() -> Option<String> {
    TOKEN.read().ok().and_then(|g| g.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_long_and_unique() {
        let a = generate();
        let b = generate();
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn rotate_replaces_the_current_token() {
        let first = rotate();
        assert_eq!(current().as_deref(), Some(first.as_str()));
        let second = rotate();
        assert_ne!(first, second);
        assert_eq!(current().as_deref(), Some(second.as_str()));
    }
}
