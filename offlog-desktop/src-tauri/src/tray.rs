use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};
use tauri_plugin_autostart::ManagerExt as AutostartManagerExt;
use tauri_plugin_window_state::AppHandleExt as WindowStateExt;

use crate::sidecar::terminate_nyxdb;
use crate::window::{bring_to_front, hide_to_tray, window_state_flags};

// The page saves an open task first ("quitting") and then calls quit_now. A
// page that is stuck or never loaded must not keep the app running.
const QUIT_GRACE: std::time::Duration = std::time::Duration::from_secs(4);

#[tauri::command]
pub(crate) fn quit_now(app: tauri::AppHandle) {
    let _ = app.save_window_state(window_state_flags());
    terminate_nyxdb(&app);
    app.exit(0);
}

fn quit(app: &tauri::AppHandle) {
    if app.emit("quitting", ()).is_err() {
        quit_now(app.clone());
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(QUIT_GRACE);
        quit_now(app);
    });
}

// Rewrite an existing login entry on every start: one written
// without LAUNCH_HIDDEN_ARG, or pointing at a folder Offlog has
// since been reinstalled away from, gets the current flag and
// path. Only when is_enabled() -- which also honours Windows
// Settings' Startup apps switch -- because enable() switches that
// back on, and must not override a user who turned it off there.
// Release only: the entry's name is shared, so a debug build
// would repoint the installed app's login entry at itself.
pub(crate) fn refresh_login_entry(app: &tauri::App) {
    #[cfg(not(debug_assertions))]
    if app.autolaunch().is_enabled().unwrap_or(false) {
        let autolaunch = app.autolaunch();
        if let Err(e) = autolaunch.enable() {
            log::warn!("autostart: could not refresh the login entry: {e}");
        }
    }
    #[cfg(debug_assertions)]
    let _ = app;
}

pub(crate) fn build(app: &tauri::App) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "Show Offlog", true, None::<&str>)?;
    let quickadd_item = MenuItem::with_id(app, "quickadd", "Quick Add", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
    // Read the real OS autostart-registration state at menu-build
    // time rather than an in-memory flag; the click handler below
    // keeps the CheckMenuItem in sync via set_checked(), holding it
    // through a cheap Rc-backed .clone().
    let autostart_checked = app.autolaunch().is_enabled().unwrap_or(false);
    let autostart_item = CheckMenuItem::with_id(app, "autostart", "Start on login", !cfg!(debug_assertions), autostart_checked, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let tray_menu = Menu::with_items(app, &[
        &show_item,
        &quickadd_item,
        &settings_item,
        &PredefinedMenuItem::separator(app)?,
        &autostart_item,
        &PredefinedMenuItem::separator(app)?,
        &quit_item,
    ])?;
    let autostart_item_for_toggle = autostart_item.clone();
    let autostart_item_for_open = autostart_item.clone();
    let last_left_up = std::sync::Mutex::new(None::<std::time::Instant>);
    TrayIconBuilder::new()
        .icon(app.default_window_icon().unwrap().clone())
        .menu(&tray_menu)
        .show_menu_on_left_click(false)
        .tooltip("Offlog")
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "show" => bring_to_front(app),
            "quickadd" => {
                let _ = app.emit("quick-add", ());
            }
            "settings" => {
                bring_to_front(app);
                let _ = app.emit("open-settings", ());
            }
            "autostart" => {
                let mgr = app.autolaunch();
                let now_enabled = mgr.is_enabled().unwrap_or(false);
                let toggled = if now_enabled { mgr.disable() } else { mgr.enable() };
                if let Err(e) = toggled {
                    log::warn!("autostart: could not change the login entry: {e}");
                }
                // The menu flips the checkmark itself on click; set it
                // from the registry so a failed write can't show a
                // state that was never applied.
                let _ = autostart_item_for_toggle.set_checked(mgr.is_enabled().unwrap_or(false));
            }
            "quit" => quit(app),
            _ => {}
        })
        // Left click toggles show/hide rather than always showing,
        // so the tray icon can also tuck the window away again.
        .on_tray_icon_event(move |tray, event| {
            // Re-read before the menu opens: Windows Settings' Startup
            // apps switch can change the state while Offlog runs.
            if let TrayIconEvent::Click { button: MouseButton::Right, button_state: MouseButtonState::Down, .. } = event {
                let _ = autostart_item_for_open.set_checked(tray.app_handle().autolaunch().is_enabled().unwrap_or(false));
            }
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                // A double click arrives as two clicks: the second must not
                // hide (and, with App Lock, lock) what the first just opened.
                let now = std::time::Instant::now();
                let mut last = last_left_up.lock().unwrap_or_else(|e| e.into_inner());
                let second = is_second_click(*last, now, double_click_time());
                *last = if second { None } else { Some(now) };
                drop(last);
                if second {
                    return;
                }
                let app = tray.app_handle();
                // A minimized window still counts as visible to
                // Windows; it should come back, not be hidden.
                let shown = app.get_webview_window("main")
                    .map(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
                    .unwrap_or(false);
                if shown {
                    hide_to_tray(app);
                } else {
                    bring_to_front(app);
                }
            }
        })
        .build(app)?;
    Ok(())
}

// Windows' own setting for how close two clicks make a double click.
fn double_click_time() -> std::time::Duration {
    #[cfg(windows)]
    {
        // SAFETY: GetDoubleClickTime takes no arguments and only reads a setting.
        let ms = unsafe { windows::Win32::UI::Input::KeyboardAndMouse::GetDoubleClickTime() };
        std::time::Duration::from_millis(u64::from(ms))
    }
    #[cfg(not(windows))]
    {
        std::time::Duration::from_millis(500)
    }
}

/// The second click of a double click: within the double-click time of a
/// first one that was acted on.
fn is_second_click(last: Option<std::time::Instant>, now: std::time::Instant, window: std::time::Duration) -> bool {
    last.is_some_and(|t| now.duration_since(t) <= window)
}

#[cfg(test)]
mod tests {
    use super::is_second_click;
    use std::time::{Duration, Instant};

    #[test]
    fn only_the_second_click_of_a_double_click_is_skipped() {
        let t = Instant::now();
        let w = Duration::from_millis(500);
        assert!(!is_second_click(None, t, w));
        assert!(is_second_click(Some(t), t + Duration::from_millis(200), w));
        assert!(!is_second_click(Some(t), t + Duration::from_millis(900), w));
    }
}
