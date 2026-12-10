// Debug builds only: lets a developer take a picture of the app's own page.
// Writing an output path into %TEMP%\offlog-debug-capture.req makes the app
// render its WebView2 page (CapturePreview) to that PNG. The picture can only
// ever hold the page's own pixels, never other windows on the screen, which
// is the point: screen copies of the window's area picked up whatever sat on
// top of it.

use std::{path::PathBuf, time::Duration};
use tauri::{AppHandle, Manager};
use webview2_com::{
    CapturePreviewCompletedHandler,
    Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
};
use windows::core::HSTRING;
use windows::Win32::System::Com::{STGM_CREATE, STGM_WRITE};
use windows::Win32::UI::Shell::SHCreateStreamOnFileEx;

fn request_file() -> PathBuf {
    std::env::temp_dir().join("offlog-debug-capture.req")
}

// The request file holds the output path; blank means no request.
fn capture_target(request: &str) -> Option<String> {
    let out = request.trim();
    (!out.is_empty()).then(|| out.to_string())
}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(500));
        let req = request_file();
        let Ok(out) = std::fs::read_to_string(&req) else { continue };
        let _ = std::fs::remove_file(&req);
        let Some(out) = capture_target(&out) else { continue };
        let Some(window) = app.get_webview_window("main") else { continue };
        let _ = window.with_webview(move |wv| unsafe {
            let Ok(core) = wv.controller().CoreWebView2() else { return };
            let Ok(stream) = SHCreateStreamOnFileEx(&HSTRING::from(out.as_str()), (STGM_CREATE | STGM_WRITE).0, 0x80, true, None) else {
                log::warn!("debug capture: could not create {out}");
                return;
            };
            let keep = stream.clone();
            let handler = CapturePreviewCompletedHandler::create(Box::new(move |res| {
                drop(keep);
                if let Err(e) = res {
                    log::warn!("debug capture failed: {e}");
                }
                Ok(())
            }));
            if let Err(e) = core.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, &stream, &handler) {
                log::warn!("debug capture failed: {e}");
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::capture_target;

    #[test]
    fn a_blank_request_takes_no_picture() {
        assert_eq!(capture_target(""), None);
        assert_eq!(capture_target("  \r\n"), None);
        assert_eq!(capture_target(" C:\\tmp\\shot.png\r\n").as_deref(), Some("C:\\tmp\\shot.png"));
    }
}
