use std::sync::Arc;
#[cfg(windows)]
use tauri::Manager;

use crate::{discovery, pairing, sync_host};
#[cfg(windows)]
use crate::secure_storage;

pub(crate) fn device_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Offlog PC".to_string())
}

// The default name for this computer's edits, before the user picks one.
#[tauri::command]
pub(crate) fn get_device_name() -> String {
    device_name()
}

#[tauri::command]
pub(crate) fn get_sync_info(info: tauri::State<sync_host::SyncHostInfo>) -> sync_host::SyncHostInfo {
    info.inner().clone()
}

// The sync password (a paired phone's credential, or one typed into
// Settings' manual-connection field) is encrypted at rest via Windows
// DPAPI and kept separately from sync-host.json, the sync server's own
// identity (its admin password and the sync key), plain JSON beside the
// data those protect (security.md §2).
// See secure_storage.rs. Debug builds use their own file, same split as
// sync-host.dev.json -- a dev run must never read or overwrite the
// installed build's stored credential.
#[cfg(windows)]
fn sync_secret_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let filename = if cfg!(debug_assertions) { "sync-secret.dev.enc" } else { "sync-secret.enc" };
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join(filename))
}

#[tauri::command]
#[cfg(windows)]
pub(crate) fn store_sync_secret(app: tauri::AppHandle, user: String, pass: String) -> Result<(), String> {
    secure_storage::store_secret(&sync_secret_path(&app)?, &user, &pass).map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
#[cfg(windows)]
pub(crate) struct SyncSecret { user: String, pass: String }

#[tauri::command]
#[cfg(windows)]
pub(crate) fn get_sync_secret(app: tauri::AppHandle) -> Result<Option<SyncSecret>, String> {
    Ok(secure_storage::load_secret(&sync_secret_path(&app)?).map(|(user, pass)| SyncSecret { user, pass }))
}

// Lets the frontend gate dev-only UI (the "Reset test data" button) on
// whether this is actually a debug build -- the frontend has no other
// way to know, since it's the same web bundle either way.
#[tauri::command]
pub(crate) fn is_debug_build() -> bool {
    cfg!(debug_assertions)
}

#[tauri::command]
pub(crate) fn generate_pairing_code(state: tauri::State<Arc<pairing::PairingState>>, port: tauri::State<PairingPort>) -> PairingOffer {
    PairingOffer { code: state.generate_code(), name: device_name(), port: port.0, addresses: discovery::lan_addresses() }
}

/// The connect window closed.
#[tauri::command]
pub(crate) fn cancel_pairing_code(state: tauri::State<Arc<pairing::PairingState>>) {
    state.cancel_code();
}

pub(crate) struct PairingPort(pub(crate) u16);

/// What the pairing screen shows and its QR holds (offlog-app pairingQr.ts).
#[derive(serde::Serialize)]
pub(crate) struct PairingOffer {
    code: String,
    name: String,
    port: u16,
    addresses: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::PairingOffer;

    // The pairing screen and its QR read these exact keys (offlog-app pairingQr.ts).
    #[test]
    fn the_pairing_offer_serializes_with_the_keys_the_app_reads() {
        let offer = PairingOffer { code: "ABCDE12345".into(), name: "PC".into(), port: 5985, addresses: vec!["192.168.1.2".into()] };
        assert_eq!(
            serde_json::to_value(offer).unwrap(),
            serde_json::json!({ "code": "ABCDE12345", "name": "PC", "port": 5985, "addresses": ["192.168.1.2"] })
        );
    }
}
