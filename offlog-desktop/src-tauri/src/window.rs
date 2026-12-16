use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{Emitter, Manager};
use tauri_plugin_window_state::{AppHandleExt as WindowStateExt, StateFlags};

// The login entry launches with this flag. The app then stays in the tray:
// the start-up reveal (show_main_window_at_start and the 5-second fallback)
// does nothing. Every deliberate show -- tray, Ctrl+Alt+O, a second launch,
// a reminder click -- still shows the window.
pub(crate) const LAUNCH_HIDDEN_ARG: &str = "--minimized";
static LAUNCHED_HIDDEN: AtomicBool = AtomicBool::new(false);

// Size, position and maximized state, restored by tauri-plugin-window-state.
// Never VISIBLE: the window's visibility belongs to the start-up reveal and
// the --minimized login start. Never DECORATIONS: the frame is always off
// (tauri.conf.json), and a state file saved with the native frame would
// otherwise bring it back.
// A dev build shares the folder with the installed app, so it keeps its own.
pub(crate) const WINDOW_STATE_FILE: &str = if cfg!(debug_assertions) { ".window-state.dev.json" } else { ".window-state.json" };

pub(crate) fn window_state_flags() -> StateFlags {
    StateFlags::all() & !StateFlags::VISIBLE & !StateFlags::DECORATIONS
}

// The main window starts hidden (tauri.conf.json's `visible: false`) so
// there's no blank-white-then-content-pops-in flash while the frontend's
// own onMount does its thing (theme, init(), view restore) -- App.svelte
// calls show_main_window_at_start once `ready = true` is actually painted,
// revealing a window that's already fully rendered instead of an empty
// shell. `show()` is idempotent, so the setup()-side timeout fallback below
// firing after this already ran is harmless.
#[tauri::command]
pub(crate) fn show_main_window(app: tauri::AppHandle) {
    bring_to_front(&app);
}

// Only for the reveal at start-up; anything the user asked for uses
// show_main_window, so a login start can't swallow it.
#[tauri::command]
pub(crate) fn show_main_window_at_start(app: tauri::AppHandle) {
    if !LAUNCHED_HIDDEN.load(Ordering::SeqCst)
        && let Some(w) = app.get_webview_window("main")
    {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

// The plugin writes its file only on a normal exit, which Offlog rarely has:
// Windows ends it at sign-out and an update exits the process. So the state
// is also written on close-to-tray, on Quit and before an update installs.
#[tauri::command]
pub(crate) fn save_window_state(app: tauri::AppHandle) {
    if let Err(e) = app.save_window_state(window_state_flags()) {
        log::warn!("window state: could not save: {e}");
    }
}

// Shared by the tray menu, tray left-click, and the global shortcut handler
// -- all need to reliably bring the main window to the front, not
// just make it visible.
//
// set_focus() alone is not enough when the window is already open but
// unfocused: Windows' foreground-lock timeout silently ignores
// SetForegroundWindow (what set_focus() calls) from a thread that isn't
// the current foreground app, which a global-shortcut or tray callback
// never is. Toggling always-on-top is the workaround -- Windows treats
// that as a legitimate reason to actually raise the window. Keep both
// set_always_on_top calls.
pub(crate) fn bring_to_front(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = w.set_always_on_top(true);
        let _ = w.set_always_on_top(false);
    }
}

// Safety net for the hidden-until-ready window (tauri.conf.json's
// `visible: false`, revealed by the frontend calling
// show_main_window_at_start once its first render is painted):
// if that call is ever late or never arrives (a frontend JS
// error before `ready = true`, a slow first paint on a very
// underpowered machine), the window must not stay invisible
// forever with no way for the user to even see an error.
// show() is idempotent, so this firing after the frontend
// already revealed the window is a harmless no-op.
pub(crate) fn start_reveal_fallback(app: &tauri::App) {
    let launched_hidden = std::env::args().any(|a| a == LAUNCH_HIDDEN_ARG);
    LAUNCHED_HIDDEN.store(launched_hidden, Ordering::SeqCst);
    let timeout_handle = app.handle().clone();
    if !launched_hidden {
        tauri::async_runtime::spawn(async move {
            // std::thread::sleep, not an async sleep -- same pattern
            // sync_host::wait_ready uses, and avoids taking tokio as a
            // direct dependency for one sleep.
            std::thread::sleep(Duration::from_secs(5));
            if let Some(w) = timeout_handle.get_webview_window("main") {
                let _ = w.show();
            }
        });
    }
}

// Every hide to the tray goes through here: the page gets no
// visibilitychange, and saving an open task and App Lock both need to know.
pub(crate) fn hide_to_tray(app: &tauri::AppHandle) {
    let _ = app.save_window_state(window_state_flags());
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
    let _ = app.emit("window-away", true);
}

// A link or file dropped on the page, or any other stray navigation, must
// never replace Offlog with a website: there is no way back from one.
pub(crate) fn is_own_page(url: &tauri::Url) -> bool {
    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost") || url.as_str() == "about:blank"
}

// Closing the window (the titlebar X) hides it instead of
// quitting -- a tray-resident app stays running so the global
// quick-capture shortcut and sync host keep working with the
// window closed. The only real quit path is the tray menu's
// "Quit" item (or an OS-level process kill).
pub(crate) fn hide_on_close(app: &tauri::App) {
    if let Some(w) = app.get_webview_window("main") {
        let w_hide = w.clone();
        let state_handle = app.handle().clone();
        w.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                hide_to_tray(&state_handle);
            }
            if matches!(event, tauri::WindowEvent::Resized(_)) && w_hide.is_minimized().unwrap_or(false) {
                let _ = state_handle.emit("window-away", false);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::{is_own_page, window_state_flags};

    #[test]
    fn only_offlogs_own_pages_may_load() {
        for own in ["http://tauri.localhost/", "https://tauri.localhost/quickadd.html", "tauri://localhost/index.html", "about:blank"] {
            assert!(is_own_page(&own.parse().unwrap()), "{own}");
        }
        for other in ["https://example.com/", "http://localhost:5173/", "https://tauri.localhost.example.com/", "file:///C:/a.html", "data:text/html,x"] {
            assert!(!is_own_page(&other.parse().unwrap()), "{other}");
        }
    }

    #[test]
    fn restored_window_state_never_carries_visibility_or_the_native_frame() {
        use tauri_plugin_window_state::StateFlags;
        let flags = window_state_flags();
        assert!(!flags.contains(StateFlags::VISIBLE));
        assert!(!flags.contains(StateFlags::DECORATIONS));
        assert!(flags.contains(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED));
    }
}
