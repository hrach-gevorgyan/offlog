use tauri::Manager;
use tauri_plugin_global_shortcut::GlobalShortcutExt;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyboardLayoutList, ToUnicodeEx, HKL, VK_CONTROL, VK_MENU};

const GLOBAL_SHORTCUT: &str = "Ctrl+Alt+O";
// Quick Add's small window, over whatever app is in front.
const QUICK_SHORTCUT: &str = "Ctrl+Alt+N";
// Present when the user switched that global shortcut off. A file, not
// localStorage, because the shortcut is registered in setup(), before the
// frontend has loaded.
// A dev build shares the folder with the installed app, so it keeps its own.
const SHORTCUT_OFF_FILE: &str = if cfg!(debug_assertions) { "global-shortcut-off.dev" } else { "global-shortcut-off" };
const QUICK_OFF_FILE: &str = if cfg!(debug_assertions) { "quick-add-shortcut-off.dev" } else { "quick-add-shortcut-off" };

// Present when the user switched on one that would otherwise start off
// (types_a_letter).
const ON_SUFFIX: &str = ".on";

// AltGr arrives as Ctrl+Alt, so on some layouts the shortcut would take a
// letter away from every app: Polish ó is AltGr+O. True when any keyboard
// layout set up on this PC types something with it.
fn types_a_letter(quick: bool) -> bool {
    let key = if quick { b'N' } else { b'O' };
    let mut state = [0u8; 256];
    state[VK_CONTROL.0 as usize] = 0x80;
    state[VK_MENU.0 as usize] = 0x80;
    unsafe {
        let mut layouts = vec![HKL::default(); GetKeyboardLayoutList(None).max(0) as usize];
        let n = GetKeyboardLayoutList(Some(&mut layouts)).max(0) as usize;
        layouts.iter().take(n).any(|layout| {
            let mut out = [0u16; 8];
            // 4: leave the keyboard's own state alone. Negative is a dead key.
            let len = ToUnicodeEx(key.into(), 0, &state, &mut out, 4, Some(*layout));
            len < 0 || (len > 0 && out[0] >= 0x20)
        })
    }
}

// Whether to take the key at startup, from the two markers and the keyboard.
fn starts_on(off: bool, on: bool, types_a_letter: bool) -> bool {
    !off && (on || !types_a_letter)
}

fn shortcut_key(quick: bool) -> &'static str {
    if quick { QUICK_SHORTCUT } else { GLOBAL_SHORTCUT }
}

fn shortcut_off_path(app: &tauri::AppHandle, quick: bool) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(if quick { QUICK_OFF_FILE } else { SHORTCUT_OFF_FILE }))
}

fn on_path(off: &std::path::Path) -> std::path::PathBuf {
    let mut p = off.as_os_str().to_owned();
    p.push(ON_SUFFIX);
    p.into()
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
        if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
        let _ = std::fs::write(on_path(&path), b"");
    } else {
        if let Some(dir) = path.parent() { std::fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
        std::fs::write(&path, b"").map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(on_path(&path));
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
// Only the markers and the keyboard decide: get_global_shortcut_enabled() also asks
// whether the key is held, which nothing has done yet.
pub(crate) fn register_at_start(app: &tauri::App) {
    for quick in [false, true] {
        let key = shortcut_key(quick);
        let path = shortcut_off_path(app.handle(), quick);
        let (off, on) = path.map_or((false, false), |p| (p.exists(), on_path(&p).exists()));
        if !starts_on(off, on, types_a_letter(quick)) {
            log::info!("global shortcut {key} is off (off marker: {off})");
            continue;
        }
        if let Err(e) = app.global_shortcut().register(key)
        {
            log::warn!("global shortcut {key} unavailable (already bound by another app?): {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{shortcut_key, starts_on, GLOBAL_SHORTCUT, QUICK_SHORTCUT};

    #[test]
    fn a_key_that_types_a_letter_is_taken_only_when_asked_for() {
        assert!(starts_on(false, false, false));
        assert!(!starts_on(false, false, true));
        assert!(starts_on(false, true, true));
        assert!(!starts_on(true, false, false));
    }

    #[test]
    fn each_switch_owns_its_own_shortcut() {
        assert_eq!(shortcut_key(false), GLOBAL_SHORTCUT);
        assert_eq!(shortcut_key(true), QUICK_SHORTCUT);
        assert_ne!(GLOBAL_SHORTCUT, QUICK_SHORTCUT);
    }
}
