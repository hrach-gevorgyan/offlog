use tauri::Manager;

// Notes arrive by sync, so only a plain http(s) address may reach
// ShellExecute: anything else (a path, file:, a custom scheme) could open a
// file or start a program.
fn is_web_link(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let rest = lower.strip_prefix("https://").or_else(|| lower.strip_prefix("http://"));
    matches!(rest, Some(r) if !r.is_empty())
        && url.len() <= 2048
        && !url.chars().any(|c| c.is_whitespace() || c.is_control() || c == '"')
}

// Opens a link from a task's notes in the default browser.
#[tauri::command]
pub(crate) fn open_web_link(url: String) -> Result<(), String> {
    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    if !is_web_link(&url) {
        return Err("not a web address".into());
    }
    let r = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
    // ShellExecute reports success as a value above 32.
    if (r.0 as isize) <= 32 {
        return Err(format!("could not open the link ({})", r.0 as isize));
    }
    Ok(())
}

// A filename arrives on a synced doc, so it is data, never a path: keep only
// its last component and drop what Windows refuses or treats specially, and
// the direction marks that would make "x<RLO>fdp.exe" read as "xexe.pdf".
fn safe_attachment_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base.trim_start_matches('.')
        .chars()
        .filter(|c| !matches!(c, '\u{200E}' | '\u{200F}' | '\u{061C}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'))
        .map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c })
        .collect();
    let cleaned = cleaned.trim().trim_end_matches(['.', ' ']).to_string();
    if cleaned.is_empty() { return "attachment".into(); }
    if is_reserved_device(cleaned.split('.').next().unwrap_or("")) { format!("_{cleaned}") } else { cleaned }
}

// Windows device names, matched on the part before the first dot with
// trailing spaces ignored, as Win32 does ("CON .txt" is the console).
fn is_reserved_device(stem: &str) -> bool {
    let stem = stem.trim_end().to_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$") { return true; }
    let mut chars = stem.chars();
    let head: String = chars.by_ref().take(3).collect();
    let tail: Vec<char> = chars.collect();
    (head == "COM" || head == "LPT") && tail.len() == 1 && matches!(tail[0], '0'..='9' | '\u{00B9}' | '\u{00B2}' | '\u{00B3}')
}

// Temp copies opened from a task, one folder per open named
// "<unix-secs>-<random>". Each open clears folders older than an hour, and
// start-up clears them all; a file still open in another app is locked and
// just survives to the next sweep. Debug builds keep their own folder, since
// they share the identifier but not the single-instance guard.
fn open_attachments_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let name = if cfg!(debug_assertions) { "open-attachments-dev" } else { "open-attachments" };
    Ok(app.path().app_cache_dir().map_err(|e| e.to_string())?.join(name))
}

const OPEN_COPY_MAX_AGE_SECS: u64 = 3600;

// Removes every copy folder at least max_age old, one by one so a locked
// file stops only its own folder. A name without a readable time counts as old.
fn prune_open_copies(dir: &std::path::Path, now_secs: u64, max_age_secs: u64) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let made = name.split('-').next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
        if now_secs.saturating_sub(made) >= max_age_secs {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

// Start-up clears every copy left by an earlier run.
pub(crate) fn clear_open_copies(app: &tauri::AppHandle) {
    if let Ok(dir) = open_attachments_dir(app) { prune_open_copies(&dir, now_secs(), 0); }
}

// Opens an attachment in its default Windows app, any file type: the user
// accepted that through the one-time notice. Each open gets its own folder
// so two attachments with one name never overwrite each other.
#[tauri::command]
pub(crate) fn open_attachment(app: tauri::AppHandle, name: String, data: String) -> Result<(), String> {
    use base64::Engine;
    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    let root = open_attachments_dir(&app)?;
    let now = now_secs();
    prune_open_copies(&root, now, OPEN_COPY_MAX_AGE_SECS);
    let random: String = (0..16).map(|_| format!("{:x}", rand::random::<u8>() % 16)).collect();
    let dir = root.join(format!("{now}-{random}"));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(safe_attachment_name(&name));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    let r = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(path.as_os_str()), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
    // ShellExecute reports success as a value above 32.
    if (r.0 as isize) <= 32 {
        return Err(format!("could not open the file ({})", r.0 as isize));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{is_web_link, safe_attachment_name, prune_open_copies, is_reserved_device};

    #[test]
    fn attachment_names_lose_direction_marks_and_every_device_name() {
        assert_eq!(safe_attachment_name("invoice\u{202E}fdp.exe"), "invoicefdp.exe");
        assert_eq!(safe_attachment_name("a\u{2066}b\u{2069}\u{200F}.txt"), "ab.txt");
        assert_eq!(safe_attachment_name("CON .txt"), "_CON .txt");
        assert_eq!(safe_attachment_name("conin$.log"), "_conin$.log");
        assert_eq!(safe_attachment_name("CONOUT$"), "_CONOUT$");
        assert_eq!(safe_attachment_name("COM\u{00B9}.txt"), "_COM\u{00B9}.txt");
        assert_eq!(safe_attachment_name("lpt\u{00B3}"), "_lpt\u{00B3}");
        assert_eq!(safe_attachment_name("COM10.txt"), "COM10.txt");
        assert_eq!(safe_attachment_name("CONSOLE.md"), "CONSOLE.md");
    }

    #[test]
    fn open_copies_older_than_the_limit_go_one_folder_at_a_time() {
        let root = std::env::temp_dir().join(format!("offlog-open-copies-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for name in ["1000-aaaa", "4500-bbbb", "legacy"] {
            std::fs::create_dir_all(root.join(name)).unwrap();
            std::fs::write(root.join(name).join("f.txt"), b"x").unwrap();
        }
        prune_open_copies(&root, 5000, 3600);
        assert!(!root.join("1000-aaaa").exists());
        assert!(!root.join("legacy").exists());
        assert!(root.join("4500-bbbb").exists());
        prune_open_copies(&root, 5000, 0);
        assert!(!root.join("4500-bbbb").exists());
        prune_open_copies(&root.join("missing"), 5000, 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn attachment_names_stay_inside_their_folder() {
        assert_eq!(safe_attachment_name("report.pdf"), "report.pdf");
        assert_eq!(safe_attachment_name(r"..\..\Windows\evil.exe"), "evil.exe");
        assert_eq!(safe_attachment_name("../../.bashrc"), "bashrc");
        assert_eq!(safe_attachment_name("a<b>c:d|e?.txt"), "a_b_c_d_e_.txt");
        assert_eq!(safe_attachment_name("notes.txt. . "), "notes.txt");
        assert_eq!(safe_attachment_name("CON.txt"), "_CON.txt");
        assert_eq!(safe_attachment_name("com1"), "_com1");
        assert_eq!(safe_attachment_name("COMPANY.docx"), "COMPANY.docx");
        assert_eq!(safe_attachment_name(".."), "attachment");
        assert_eq!(safe_attachment_name(""), "attachment");
    }

    #[test]
    fn only_plain_web_addresses_pass() {
        assert!(is_web_link("https://offlog.io"));
        assert!(is_web_link("HTTP://example.com/a?b=c#d"));
        for bad in ["", "https://", "file:///C:/Windows/System32/calc.exe", r"C:\Windows\notepad.exe",
                    "javascript:alert(1)", "ms-settings:privacy", "https://a b", "https://a\"b", "https://a\nb", "mailto:x@y.z"] {
            assert!(!is_web_link(bad), "{bad:?} must be refused");
        }
        assert!(!is_web_link(&format!("https://{}", "a".repeat(2050))));
    }

    #[test]
    fn device_names_are_matched_like_win32_does() {
        for name in ["con", "Prn", "AUX ", "nul", "COM0", "lpt9", "conin$", "COM\u{00B2}"] {
            assert!(is_reserved_device(name), "{name:?} is a device");
        }
        for name in ["", "CO", "COM", "COM10", "LPTX", "CONSOLE", " CON"] {
            assert!(!is_reserved_device(name), "{name:?} is not a device");
        }
    }
}
