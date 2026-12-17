// What "Copy diagnostics" (Settings → Advanced) adds on the PC: the end of
// Offlog's own log and when WebView2 last crashed. Read only when the person
// asks, handed to them to share; nothing is sent anywhere.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use tauri::Manager;

const TAIL_BYTES: u64 = 48 * 1024;
const TAIL_LINES: usize = 150;

#[derive(serde::Serialize)]
pub(crate) struct Diagnostics {
    log_tail: String,
    /// When each WebView2 crash dump kept on this PC was written, ms since 1970.
    crash_times: Vec<u64>,
}

#[tauri::command]
pub(crate) fn get_diagnostics(app: tauri::AppHandle) -> Diagnostics {
    let name = if cfg!(debug_assertions) { "Offlog-dev.log" } else { "Offlog.log" };
    let log_tail = app.path().app_log_dir().ok()
        .and_then(|dir| tail(&dir.join(name)))
        .map(|t| hide_home(&t))
        .unwrap_or_default();
    let crash_times = crate::webview_env::profile_dir(&app).ok()
        .map(|p| crash_times(&p.join("EBWebView").join("Crashpad").join("reports")))
        .unwrap_or_default();
    Diagnostics { log_tail, crash_times }
}

fn tail(path: &Path) -> Option<String> {
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(TAIL_BYTES))).ok()?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    Some(lines[lines.len().saturating_sub(TAIL_LINES)..].join("\n"))
}

// Paths in the log name the Windows account; the copy says %USERPROFILE%.
fn hide_home(text: &str) -> String {
    match std::env::var("USERPROFILE") {
        Ok(home) if !home.is_empty() => text.replace(&home, "%USERPROFILE%"),
        _ => text.to_string(),
    }
}

fn crash_times(dir: &Path) -> Vec<u64> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut times: Vec<u64> = entries.flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x.eq_ignore_ascii_case("dmp")))
        .filter_map(|e| e.metadata().ok()?.modified().ok())
        .filter_map(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .collect();
    times.sort_unstable();
    times
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_last_lines_and_hides_the_account() {
        let dir = std::env::temp_dir().join(format!("offlog-diag-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let log = dir.join("Offlog.log");
        let body: String = (0..400).map(|i| format!("line {i}\n")).collect();
        std::fs::write(&log, body).unwrap();
        let t = tail(&log).unwrap();
        assert_eq!(t.lines().count(), TAIL_LINES);
        assert_eq!(t.lines().last(), Some("line 399"));
        if let Ok(home) = std::env::var("USERPROFILE") {
            assert_eq!(hide_home(&format!("using {home}\\x")), "using %USERPROFILE%\\x");
        }
        std::fs::write(dir.join("a.dmp"), b"x").unwrap();
        std::fs::write(dir.join("notes.txt"), b"x").unwrap();
        assert_eq!(crash_times(&dir).len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
