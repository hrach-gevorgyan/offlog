// The main window's page keeps the reminders and the sync running, often from
// the tray where nobody would see it gone. When WebView2's page process ends
// (a crash, or Windows reclaiming memory) the page is loaded again. A page that
// keeps ending is left alone after a few tries, so a crash at start cannot loop.
// A hung page is not reloaded: a long restore looks the same and would be cut off.

use std::time::{Duration, Instant};

const SPAN: Duration = Duration::from_secs(10 * 60);
const MAX_RELOADS: usize = 3;

/// Whether to reload now; `past` holds the earlier reloads and is kept to the span.
fn allow_reload(past: &mut Vec<Instant>, now: Instant) -> bool {
    past.retain(|t| now.duration_since(*t) < SPAN);
    if past.len() >= MAX_RELOADS {
        return false;
    }
    past.push(now);
    true
}

#[cfg(windows)]
pub(crate) fn watch(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED};
    use webview2_com::ProcessFailedEventHandler;

    let _ = window.with_webview(|wv| unsafe {
        let Ok(core) = wv.controller().CoreWebView2() else { return };
        let mut reloads = Vec::new();
        let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
            let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            args.ProcessFailedKind(&mut kind)?;
            if kind != COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                log::warn!("WebView2 process failed (kind {}); the page was not reloaded", kind.0);
                return Ok(());
            }
            if allow_reload(&mut reloads, Instant::now()) {
                log::warn!("the page's process ended; loading it again");
                sender.Reload()?;
            } else {
                log::error!("the page's process keeps ending; it is not reloaded again");
            }
            Ok(())
        }));
        let mut token = 0i64;
        if let Err(e) = core.add_ProcessFailed(&handler, &mut token) {
            log::warn!("could not watch the page's process: {e}");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{allow_reload, MAX_RELOADS, SPAN};
    use std::time::{Duration, Instant};

    #[test]
    fn reloads_a_few_times_then_stops_until_the_span_has_passed() {
        let t = Instant::now();
        let mut past = Vec::new();
        for i in 0..MAX_RELOADS {
            assert!(allow_reload(&mut past, t + Duration::from_secs(i as u64)));
        }
        assert!(!allow_reload(&mut past, t + Duration::from_secs(60)));
        assert!(allow_reload(&mut past, t + SPAN + Duration::from_secs(10)));
    }
}
