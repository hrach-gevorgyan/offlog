// One WebView2 environment for every window, made here instead of by wry so it
// can turn on custom crash reporting: WebView2 then keeps its crash dumps in
// the profile's EBWebView\Crashpad folder on this PC instead of sending them
// to Microsoft. Windows' own diagnostic data still follows the Windows setting.
//
// The rest copies wry's own environment (webview2/mod.rs, create_environment):
// the same profile folder, browser arguments and language. Windows sharing one
// profile must be started with identical options, or creating the second
// fails, so the main window and Quick Add both take this one.

use std::path::Path;
#[cfg(windows)]
use std::sync::mpsc;

#[cfg(windows)]
use webview2_com::Microsoft::Web::WebView2::Win32::{CreateCoreWebView2EnvironmentWithOptions, ICoreWebView2Environment, ICoreWebView2EnvironmentOptions};
#[cfg(windows)]
use webview2_com::{CoreWebView2EnvironmentOptions, CreateCoreWebView2EnvironmentCompletedHandler};
#[cfg(windows)]
use windows::core::{HSTRING, PCWSTR};
#[cfg(windows)]
use windows::Win32::Foundation::E_POINTER;
#[cfg(windows)]
use windows::Win32::Globalization::{GetUserDefaultUILanguage, LCIDToLocaleName, LOCALE_ALLOW_NEUTRAL_NAMES, MAX_LOCALE_NAME};

// Made on the main thread, then only carried to the window builder, which
// hands it back to the main thread: the same as tauri's own WebviewAttributes.
#[cfg(windows)]
pub(crate) struct SharedEnvironment(pub(crate) Option<ICoreWebView2Environment>);
#[cfg(windows)]
unsafe impl Send for SharedEnvironment {}
#[cfg(windows)]
unsafe impl Sync for SharedEnvironment {}

/// Main thread only (it pumps messages while WebView2 starts). None when this
/// WebView2 can't: the windows then fall back to wry's own environment.
#[cfg(windows)]
pub(crate) fn create(profile: &Path, browser_args: &str) -> Option<ICoreWebView2Environment> {
    match try_create(profile, browser_args) {
        Ok(env) => Some(env),
        Err(e) => {
            log::warn!("webview: own environment unavailable, using the default one: {e}");
            None
        }
    }
}

#[cfg(windows)]
fn try_create(profile: &Path, browser_args: &str) -> Result<ICoreWebView2Environment, String> {
    let options = CoreWebView2EnvironmentOptions::default();
    let (tx, rx) = mpsc::channel();
    unsafe {
        options.set_additional_browser_arguments(browser_args.to_string());
        options.set_is_custom_crash_reporting_enabled(true);
        let mut lang = [0u16; MAX_LOCALE_NAME as usize];
        LCIDToLocaleName(GetUserDefaultUILanguage() as u32, Some(&mut lang), LOCALE_ALLOW_NEUTRAL_NAMES);
        let end = lang.iter().position(|&c| c == 0).unwrap_or(lang.len());
        options.set_language(String::from_utf16_lossy(&lang[..end]));

        CreateCoreWebView2EnvironmentWithOptions(
            PCWSTR::null(),
            &HSTRING::from(profile.as_os_str()),
            &ICoreWebView2EnvironmentOptions::from(options),
            &CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |error_code, environment| {
                let result = error_code.and_then(|_| environment.ok_or_else(|| windows::core::Error::from(E_POINTER)));
                let _ = tx.send(result);
                Ok(())
            })),
        )
        .map_err(|e| e.to_string())?;
    }
    webview2_com::wait_with_pump(rx).map_err(|e| format!("{e:?}"))?.map_err(|e| e.to_string())
}

/// The WebView2 profile: tauri's default folder in an installed build, its
/// own beside it in a debug build (lib.rs setup), so a dev run never opens the
/// installed build's tasks. Every window must be given this same folder.
pub(crate) fn profile_dir(app: &tauri::AppHandle) -> tauri::Result<std::path::PathBuf> {
    use tauri::Manager;
    let dir = app.path().app_local_data_dir()?;
    #[cfg(debug_assertions)]
    let dir = dir.join("webview-dev");
    Ok(dir)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};

    // The main window and Quick Add each start WebView2 on one profile; the
    // second start must succeed with the same options, or Quick Add never opens.
    #[test]
    fn starts_twice_on_one_profile_with_crash_reports_kept_here() {
        let dir = std::env::temp_dir().join(format!("offlog-webview-env-{}", std::process::id()));
        std::thread::spawn(move || {
            unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().expect("COM") };
            let args = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";
            try_create(&dir, args).expect("first start");
            try_create(&dir, args).expect("second start, same options");
            let _ = std::fs::remove_dir_all(&dir);
        }).join().expect("thread");
    }
}
