// "Start on login", for this user only. The autostart plugin writes the
// machine-wide entry whenever Offlog runs as administrator, and the tray's
// switch, run as the user, can then never remove it.
use auto_launch::{AutoLaunch, AutoLaunchBuilder, WindowsEnableMode};
use tauri::Manager;

pub(crate) struct LoginEntry(AutoLaunch);

impl LoginEntry {
    pub(crate) fn is_enabled(&self) -> bool {
        self.0.is_enabled().unwrap_or(false)
    }

    pub(crate) fn enable(&self) -> Result<(), String> {
        self.0.enable().map_err(|e| e.to_string())
    }

    pub(crate) fn disable(&self) -> Result<(), String> {
        self.0.disable().map_err(|e| e.to_string())
    }
}

// Settings' "Start Offlog with Windows" switch, the same entry as the tray's.
#[tauri::command]
pub(crate) fn get_start_with_windows(app: tauri::AppHandle) -> bool {
    app.state::<LoginEntry>().is_enabled()
}

// Refused in a debug build: the entry's name is shared, so it would point
// the installed app's login entry at the debug build.
#[tauri::command]
pub(crate) fn set_start_with_windows(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Err("not in a debug build".into());
    }
    let entry = app.state::<LoginEntry>();
    if enabled { entry.enable() } else { entry.disable() }
}

fn builder(name: &str, path: &str) -> AutoLaunchBuilder {
    let mut b = AutoLaunchBuilder::new();
    b.set_app_name(name)
        .set_app_path(path)
        .set_args(&[crate::window::LAUNCH_HIDDEN_ARG])
        .set_windows_enable_mode(WindowsEnableMode::CurrentUser);
    b
}

// The same name, path and flag the plugin used, so an entry it wrote is
// this entry.
pub(crate) fn install(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let exe = std::env::current_exe()?.display().to_string();
    #[cfg(target_os = "linux")]
    let path = app.env().appimage.and_then(|p| p.to_str().map(str::to_string)).unwrap_or(exe);
    #[cfg(not(target_os = "linux"))]
    let path = exe;
    let entry = builder(&app.package_info().name, &path).build()?;
    app.manage(LoginEntry(entry));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::builder;
    use auto_launch::WindowsEnableMode;

    #[test]
    fn writes_only_the_users_own_entry() {
        let b = builder("Offlog", "C:\\Offlog\\offlog.exe");
        assert_eq!(b.windows_enable_mode, WindowsEnableMode::CurrentUser);
        assert_eq!(b.args.as_deref(), Some(&[crate::window::LAUNCH_HIDDEN_ARG.to_string()][..]));
    }
}
