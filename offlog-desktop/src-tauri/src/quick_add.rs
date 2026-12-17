use tauri::Manager;

pub(crate) const QUICK_WINDOW: &str = "quickadd";
const QUICK_WIDTH: f64 = 680.0;

// Quick Add's small window (QuickAddWindow.svelte). The main window's page
// answers the shortcut (quickWindow.ts): it knows whether Offlog is locked and
// has the projects to offer. Made on first use and kept, hidden, after that.
// True when it already existed. Async: creating a window in a plain command
// deadlocks on Windows.
#[tauri::command]
pub(crate) async fn open_quick_add(app: tauri::AppHandle) -> Result<bool, String> {
    if app.get_webview_window(QUICK_WINDOW).is_some() {
        return Ok(true);
    }
    let mut window = tauri::WebviewWindowBuilder::new(&app, QUICK_WINDOW, tauri::WebviewUrl::App("quickadd.html".into()))
        .title("Quick Add")
        .inner_size(QUICK_WIDTH, 130.0)
        .decorations(false)
        .transparent(true)
        .effects(tauri::window::EffectsBuilder::new().effect(tauri::window::Effect::Acrylic).build())
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false);
    // Windows sharing one WebView2 profile must be started with the same
    // arguments, or creating the second fails.
    if let Some(args) = app.config().app.windows.iter().find(|w| w.label == "main").and_then(|w| w.additional_browser_args.clone()) {
        window = window.additional_browser_args(&args);
    }
    window = window.data_directory(crate::webview_env::profile_dir(&app).map_err(|e| e.to_string())?);
    if let Some(env) = app.try_state::<crate::webview_env::SharedEnvironment>().and_then(|s| s.0.clone()) {
        window = window.with_environment(env);
    }
    let window = window.build().map_err(|e| e.to_string())?;
    // Windows 11 rounds framed windows only, unless asked.
    if let Ok(hwnd) = window.hwnd() {
        use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
        let round = DWMWCP_ROUND;
        let _ = unsafe {
            DwmSetWindowAttribute(windows::Win32::Foundation::HWND(hwnd.0), DWMWA_WINDOW_CORNER_PREFERENCE, &round as *const _ as *const _, std::mem::size_of_val(&round) as u32)
        };
    }
    Ok(false)
}

// On the screen the mouse is on, in its upper part.
#[tauri::command]
pub(crate) fn show_quick_add(app: tauri::AppHandle) {
    let Some(w) = app.get_webview_window(QUICK_WINDOW) else { return };
    let screen = app.cursor_position().ok().and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten());
    if let (Some(m), Ok(size)) = (screen, w.outer_size()) {
        let x = m.position().x + (m.size().width as i32 - size.width as i32) / 2;
        let y = m.position().y + m.size().height as i32 / 6;
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    }
    let _ = w.show();
    let _ = w.set_focus();
}

// As tall as its form, whose lists open inside it.
#[tauri::command]
pub(crate) fn size_quick_add(app: tauri::AppHandle, height: f64) {
    if let Some(w) = app.get_webview_window(QUICK_WINDOW) {
        let _ = w.set_size(tauri::LogicalSize::new(QUICK_WIDTH, height.clamp(80.0, 700.0)));
    }
}

#[tauri::command]
pub(crate) fn hide_quick_add(app: tauri::AppHandle) {
    if let Some(w) = app.get_webview_window(QUICK_WINDOW) {
        let _ = w.hide();
    }
}
