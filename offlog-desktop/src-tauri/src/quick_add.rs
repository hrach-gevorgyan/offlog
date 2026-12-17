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

// Centered on a screen, a sixth of the way down; all in that screen's pixels.
// The window takes the target screen's scale once there, so its width is
// measured in that scale, not the one it has now.
fn top_left(x: i32, y: i32, screen: (u32, u32), width_now: u32, scale_now: f64, scale_there: f64) -> (i32, i32) {
    let width = width_now as f64 / scale_now * scale_there;
    (x + ((screen.0 as f64 - width) / 2.0).round() as i32, y + screen.1 as i32 / 6)
}

// On the screen the mouse is on, in its upper part.
#[tauri::command]
pub(crate) fn show_quick_add(app: tauri::AppHandle) {
    let Some(w) = app.get_webview_window(QUICK_WINDOW) else { return };
    let screen = app.cursor_position().ok().and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten());
    if let (Some(m), Ok(size), Ok(scale)) = (screen, w.outer_size(), w.scale_factor()) {
        let (x, y) = top_left(m.position().x, m.position().y, (m.size().width, m.size().height), size.width, scale, m.scale_factor());
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    }
    let _ = w.show();
    let _ = w.set_focus();
}

// As tall as its form, whose lists open inside it; wider and taller with
// the page's text size (`zoom`), so the form keeps its own layout.
#[tauri::command]
pub(crate) fn size_quick_add(app: tauri::AppHandle, height: f64, zoom: Option<f64>) {
    if let Some(w) = app.get_webview_window(QUICK_WINDOW) {
        let (width, height) = quick_size(height, zoom.unwrap_or(1.0));
        let _ = w.set_size(tauri::LogicalSize::new(width, height));
    }
}

fn quick_size(height: f64, zoom: f64) -> (f64, f64) {
    let zoom = zoom.clamp(0.5, 2.0);
    (QUICK_WIDTH * zoom, height.clamp(80.0, 700.0 * zoom))
}

#[tauri::command]
pub(crate) fn hide_quick_add(app: tauri::AppHandle) {
    if let Some(w) = app.get_webview_window(QUICK_WINDOW) {
        let _ = w.hide();
    }
}

#[cfg(test)]
mod tests {
    use super::{quick_size, top_left};

    #[test]
    fn grows_with_the_text_size() {
        assert_eq!(quick_size(300.0, 1.0), (680.0, 300.0));
        assert_eq!(quick_size(900.0, 1.5), (1020.0, 900.0));
        assert_eq!(quick_size(5000.0, 9.0), (1360.0, 1400.0));
    }

    #[test]
    fn centers_by_the_target_screen_pixels() {
        // 680 logical px, now on a 100% screen, are 1020 pixels of a 150% one.
        assert_eq!(top_left(1920, 0, (2560, 1440), 680, 1.0, 1.5), (1920 + 770, 240));
        assert_eq!(top_left(0, 0, (1920, 1080), 1020, 1.5, 1.0), (620, 180));
    }
}
