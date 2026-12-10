// Windows 11 shows its Snap Layouts flyout only over a window that answers
// WM_NCHITTEST with HTMAXBUTTON. The frameless window's maximize button is
// HTML inside WebView2's own child window, which never receives that hit
// test, so an invisible native child window is laid exactly over the HTML
// button (TitleBar.svelte reports its rect) and claims to be the maximize
// button. It never paints: WebView2 shows through it.
//
// It must stay WS_CHILD | WS_CLIPSIBLINGS with no extended styles:
// WS_EX_LAYERED or WS_EX_TRANSPARENT make it hit-test transparent and the
// flyout silently stops appearing. Because it owns the mouse over the
// button, it also performs the click and reports hover to the page.
//
// Windows 10 has no flyout; the overlay then only does the click.

use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use windows::core::w;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, GetParent, IsZoomed, RegisterClassW, SetWindowPos, ShowWindow,
    HTMAXBUTTON, HWND_TOP, SWP_NOACTIVATE, SWP_SHOWWINDOW, SW_MAXIMIZE, SW_RESTORE, WINDOW_EX_STYLE,
    WM_NCHITTEST, WM_NCLBUTTONDOWN, WM_NCLBUTTONUP, WM_NCMOUSELEAVE, WM_NCMOUSEMOVE, WNDCLASSW,
    WS_CHILD, WS_CLIPSIBLINGS, WS_VISIBLE,
};

// HWNDs are not Send; kept as their integer value.
static OVERLAY: Mutex<isize> = Mutex::new(0);
static APP: OnceLock<AppHandle> = OnceLock::new();
static STATE: Mutex<(bool, bool)> = Mutex::new((false, false)); // (hovered, pressed)

fn emit_hover(hovered: bool) {
    if let Some(app) = APP.get() {
        let _ = app.emit("snap-max-hover", hovered);
    }
}

unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_NCHITTEST => LRESULT(HTMAXBUTTON as isize),
        WM_NCMOUSEMOVE => {
            let mut st = STATE.lock().unwrap_or_else(|e| e.into_inner());
            if !st.0 {
                st.0 = true;
                let mut tme = TRACKMOUSEEVENT {
                    cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE | TME_NONCLIENT,
                    hwndTrack: hwnd,
                    dwHoverTime: 0,
                };
                let _ = unsafe { TrackMouseEvent(&mut tme) };
                drop(st);
                emit_hover(true);
            }
            LRESULT(0)
        }
        WM_NCMOUSELEAVE => {
            *STATE.lock().unwrap_or_else(|e| e.into_inner()) = (false, false);
            emit_hover(false);
            LRESULT(0)
        }
        // Handled here, not by DefWindowProc: its caption-button tracking is
        // meant for a top-level window and would act on this child.
        WM_NCLBUTTONDOWN => {
            STATE.lock().unwrap_or_else(|e| e.into_inner()).1 = true;
            LRESULT(0)
        }
        WM_NCLBUTTONUP => {
            let pressed = std::mem::replace(&mut STATE.lock().unwrap_or_else(|e| e.into_inner()).1, false);
            if pressed
                && let Ok(parent) = unsafe { GetParent(hwnd) }
            {
                let _ = unsafe { ShowWindow(parent, if IsZoomed(parent).as_bool() { SW_RESTORE } else { SW_MAXIMIZE }) };
            }
            LRESULT(0)
        }
        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}

fn ensure_overlay(parent: HWND) -> Option<HWND> {
    let mut slot = OVERLAY.lock().unwrap_or_else(|e| e.into_inner());
    if *slot != 0 {
        return Some(HWND(*slot as *mut _));
    }
    unsafe {
        let instance = GetModuleHandleW(None).ok()?;
        let class = w!("OfflogSnapMaxButton");
        let wc = WNDCLASSW { lpfnWndProc: Some(wnd_proc), hInstance: instance.into(), lpszClassName: class, ..Default::default() };
        RegisterClassW(&wc);
        let hwnd = CreateWindowExW(
            WINDOW_EX_STYLE(0), class, w!(""), WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS,
            0, 0, 0, 0, Some(parent), None, Some(instance.into()), None,
        ).ok()?;
        *slot = hwnd.0 as isize;
        Some(hwnd)
    }
}

// CSS pixels of the page to the window's physical pixels.
fn physical_rect(x: f64, y: f64, width: f64, height: f64, scale: f64) -> (i32, i32, i32, i32) {
    ((x * scale).round() as i32, (y * scale).round() as i32, (width * scale).round() as i32, (height * scale).round() as i32)
}

// x/y/width/height in CSS pixels of the page, which fills the client area.
#[tauri::command]
pub fn set_snap_overlay(app: AppHandle, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    let _ = APP.set(app.clone());
    let window = app.get_webview_window("main").ok_or("no main window")?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let parent = window.hwnd().map_err(|e| e.to_string())?;
    let (px, py, pw, ph) = physical_rect(x, y, width, height, scale);
    let parent_raw = parent.0 as isize;
    app.run_on_main_thread(move || {
        let parent = HWND(parent_raw as *mut _);
        if let Some(hwnd) = ensure_overlay(parent) {
            // HWND_TOP each time: WebView2 may re-stack its own child above.
            unsafe {
                let _ = SetWindowPos(hwnd, Some(HWND_TOP), px, py, pw, ph, SWP_NOACTIVATE | SWP_SHOWWINDOW);
            }
        }
    }).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::physical_rect;

    #[test]
    fn the_overlay_rect_scales_css_pixels_to_the_window_and_rounds() {
        assert_eq!(physical_rect(10.0, 0.0, 46.0, 32.0, 1.0), (10, 0, 46, 32));
        assert_eq!(physical_rect(10.0, 0.0, 46.0, 32.0, 1.5), (15, 0, 69, 48));
        assert_eq!(physical_rect(100.4, 0.6, 45.5, 31.5, 1.25), (126, 1, 57, 39));
    }
}
