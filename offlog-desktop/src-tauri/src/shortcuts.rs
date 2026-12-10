use tauri::Manager;
use tauri_plugin_global_shortcut::GlobalShortcutExt;

const GLOBAL_SHORTCUT: &str = "Ctrl+Alt+O";
// Quick Add's small window, over whatever app is in front.
const QUICK_SHORTCUT: &str = "Ctrl+Alt+N";
// Present when the user switched that global shortcut off. A file, not
// localStorage, because the shortcut is registered in setup(), before the
// frontend has loaded; AltGr layouts (Polish "ó" is AltGr+O) arrive as
// Ctrl+Alt, so for some people the shortcut swallows a letter.
const SHORTCUT_OFF_FILE: &str = "global-shortcut-off";
const QUICK_OFF_FILE: &str = "quick-add-shortcut-off";

fn shortcut_key(quick: bool) -> &'static str {
    if quick { QUICK_SHORTCUT } else { GLOBAL_SHORTCUT }
}

fn shortcut_off_path(app: &tauri::AppHandle, quick: bool) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(if quick { QUICK_OFF_FILE } else { SHORTCUT_OFF_FILE }))
}

#[tauri::command]
// On only when wanted and actually held: another app can own Ctrl+Alt+O, and
// the switch must not claim a hotkey that does nothing.
pub(crate) fn get_global_shortcut_enabled(app: tauri::AppHandle, quick: bool) -> bool {
    shortcut_off_path(&app, quick).is_none_or(|p| !p.exists()) && app.global_shortcut().is_registered(shortcut_key(quick))
}

#[tauri::command]
pub(crate) fn set_global_shortcut_enabled(app: tauri::AppHandle, quick: bool, enabled: bool) -> Result<(), String> {
    let key = shortcut_key(quick);
    let path = shortcut_off_path(&app, quick).ok_or("no config folder")?;
    if enabled {
        // Registered first: if another app holds the key, the "off" marker
        // stays and the preference keeps matching what the switch shows.
        if !app.global_shortcut().is_registered(key) {
            app.global_shortcut().register(key).map_err(|e| e.to_string())?;
        }
        let _ = std::fs::remove_file(&path);
    } else {
        if let Some(dir) = path.parent() { std::fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
        std::fs::write(&path, b"").map_err(|e| e.to_string())?;
        if app.global_shortcut().is_registered(key) {
            app.global_shortcut().unregister(key).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// Global shortcuts -- they work without Offlog focused.
// Registered once at startup; the handler lives in run()'s plugin()
// call.
//
// Deliberately NOT `?`. The key may already be owned by
// another running app, and Windows refuses the second
// registration. Propagating that error out of setup() would
// fail .build() and panic the whole app on startup -- tray,
// window and sync all gone over one key combo. Registration
// failure must stay non-fatal: log and carry on.
// Only the off marker decides: get_global_shortcut_enabled() also asks
// whether the key is held, which nothing has done yet.
pub(crate) fn register_at_start(app: &tauri::App) {
    for quick in [false, true] {
        let key = shortcut_key(quick);
        if shortcut_off_path(app.handle(), quick).is_none_or(|p| !p.exists())
            && let Err(e) = app.global_shortcut().register(key)
        {
            log::warn!("global shortcut {key} unavailable (already bound by another app?): {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{shortcut_key, GLOBAL_SHORTCUT, QUICK_SHORTCUT};

    #[test]
    fn each_switch_owns_its_own_shortcut() {
        assert_eq!(shortcut_key(false), GLOBAL_SHORTCUT);
        assert_eq!(shortcut_key(true), QUICK_SHORTCUT);
        assert_ne!(GLOBAL_SHORTCUT, QUICK_SHORTCUT);
    }
}
