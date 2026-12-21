// Windows' own first day of the week and clock (Settings -> Time & language ->
// Language & region -> Regional format), which the WebView never sees: its
// language is the display language, so an English (United States) Windows
// set to a Monday week and 24-hour clock would otherwise start on Sunday with
// a 12-hour clock. Read on each start; a choice made in Offlog's Settings wins.

#[derive(serde::Serialize)]
pub(crate) struct Region {
    monday: bool,
    h24: bool,
}

#[cfg(windows)]
fn locale_text(kind: u32) -> Option<String> {
    use windows::core::PCWSTR;
    use windows::Win32::Globalization::GetLocaleInfoEx;
    let mut buf = [0u16; 80];
    // A null locale name is LOCALE_NAME_USER_DEFAULT, with the user's own overrides.
    let len = unsafe { GetLocaleInfoEx(PCWSTR::null(), kind, Some(&mut buf)) };
    if len <= 1 { return None; }
    Some(String::from_utf16_lossy(&buf[..len as usize - 1]))
}

// LOCALE_IFIRSTDAYOFWEEK counts from "0" Monday to "6" Sunday; only Sunday
// and Monday are choices, so every other first day maps to Monday. The short
// time pattern is the taskbar clock's: "H" is the 24-hour hour, "h" 12-hour.
fn parse(first_day: &str, short_time: &str) -> Region {
    Region { monday: first_day.trim() != "6", h24: short_time.contains('H') }
}

#[cfg(windows)]
#[tauri::command]
pub(crate) fn get_region() -> Option<Region> {
    use windows::Win32::Globalization::{LOCALE_IFIRSTDAYOFWEEK, LOCALE_SSHORTTIME};
    Some(parse(&locale_text(LOCALE_IFIRSTDAYOFWEEK)?, &locale_text(LOCALE_SSHORTTIME)?))
}

#[cfg(not(windows))]
#[tauri::command]
pub(crate) fn get_region() -> Option<Region> {
    None
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn sunday_is_the_only_sunday_start() {
        assert!(!parse("6", "h:mm tt").monday);
        assert!(parse("0", "HH:mm").monday);
        assert!(parse("5", "HH:mm").monday);
    }

    #[test]
    fn the_clock_follows_the_hour_letter() {
        assert!(parse("0", "HH:mm").h24);
        assert!(parse("0", "H:mm").h24);
        assert!(!parse("6", "h:mm tt").h24);
    }
}
