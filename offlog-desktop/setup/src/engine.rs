// What Setup does to the PC. The real work is the plain NSIS installer (inside
// this exe) and its uninstaller, run silently; this adds the choices they have
// no switch for.
use std::{env, fs, io, os::windows::{ffi::OsStrExt, process::CommandExt}, path::{Path, PathBuf}, process::Command, thread::sleep, time::Duration};
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

pub const PRODUCT: &str = env!("PRODUCT");
pub const BUNDLE_ID: &str = env!("BUNDLE_ID");
pub const VERSION: &str = env!("APP_VERSION");
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
// Read by src-tauri/src/lib.rs: the login start's argument, and the marker that
// turns Ctrl+Alt+N off.
const LOGIN_ARG: &str = "--minimized";
const QUICK_OFF_FILE: &str = "quick-add-shortcut-off";
// The last 16 bytes of a packed Setup: the installer's length, then this.
const MAGIC: &[u8; 8] = b"OFFLOGPK";

pub struct Installed { pub version: String, pub dir: PathBuf }
pub struct Options { pub dir: PathBuf, pub desktop: bool, pub startup: bool, pub quick: bool, pub fresh: bool }

fn var(name: &str) -> Option<PathBuf> { env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute()) }
pub fn exe_name() -> String { format!("{PRODUCT}.exe") }
pub fn default_dir() -> PathBuf { var("LOCALAPPDATA").unwrap_or_else(|| PathBuf::from(r"C:\")).join(PRODUCT) }

pub fn installed() -> Option<Installed> {
    let k = RegKey::predef(HKEY_CURRENT_USER).open_subkey(format!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{PRODUCT}")).ok()?;
    let dir: String = k.get_value("InstallLocation").ok()?;
    let dir = PathBuf::from(dir.trim_matches('"'));
    if !dir.join(exe_name()).exists() { return None; }
    Some(Installed { version: k.get_value("DisplayVersion").ok()?, dir })
}

// Windows refuses to open a running program's file for writing.
pub fn running(dir: &Path) -> bool {
    let exe = dir.join(exe_name());
    exe.exists() && matches!(fs::OpenOptions::new().write(true).open(exe).map_err(|e| e.raw_os_error()), Err(Some(32)))
}

pub fn free_bytes(dir: &Path) -> u64 {
    let Some(at) = dir.ancestors().find(|p| p.exists()) else { return 0 };
    let wide: Vec<u16> = at.as_os_str().encode_wide().chain([0]).collect();
    let mut free = 0u64;
    unsafe { windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()); }
    free
}

// The installer packed behind this exe, if any: the copy kept in Offlog's own
// folder has none, and is the uninstaller.
pub fn payload() -> Option<Vec<u8>> { split(&fs::read(env::current_exe().ok()?).ok()?).map(<[u8]>::to_vec) }
pub fn split(all: &[u8]) -> Option<&[u8]> {
    let end = all.len().checked_sub(16)?;
    if &all[end + 8..] != MAGIC { return None; }
    let len = usize::try_from(u64::from_le_bytes(all[end..end + 8].try_into().ok()?)).ok()?;
    let start = end.checked_sub(len)?;
    (len > 0).then(|| &all[start..end])
}

// Earlier runs' folders, a day on: a running Setup may still use its own.
pub fn sweep() {
    for e in fs::read_dir(env::temp_dir()).into_iter().flatten().flatten() {
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|t| t.as_secs() > 86400);
        if old && e.file_name().to_string_lossy().starts_with("offlog-setup-") { let _ = fs::remove_dir_all(e.path()); }
    }
}

pub fn temp_dir() -> io::Result<PathBuf> {
    let d = env::temp_dir().join(format!("offlog-setup-{}", std::process::id()));
    fs::create_dir_all(&d)?;
    Ok(d)
}

// A picked folder gets Offlog's own inside it, so uninstalling can never reach
// anything else that was there.
pub fn own_folder(picked: &Path) -> PathBuf {
    if picked.file_name().is_some_and(|n| n.eq_ignore_ascii_case(PRODUCT)) { picked.into() } else { picked.join(PRODUCT) }
}

// `/S` from a script or a deployment tool: the window's recommended options,
// no window. `/D=` names the folder as NSIS takes it, last and unquoted, so
// a path with spaces arrives split over several arguments.
pub fn silent(args: &[String]) -> Option<Option<PathBuf>> {
    if !args.iter().any(|a| a.eq_ignore_ascii_case("/S")) { return None; }
    let at = args.iter().position(|a| a.get(..3).is_some_and(|p| p.eq_ignore_ascii_case("/D=")));
    Some(at.map(|i| args[i..].join(" ")[3..].trim().to_string()).filter(|d| !d.is_empty()).map(|d| own_folder(Path::new(&d))))
}

pub fn unpack() -> io::Result<PathBuf> {
    let f = temp_dir()?.join("installer.exe");
    fs::write(&f, payload().ok_or(io::ErrorKind::NotFound)?)?;
    Ok(f)
}

pub fn install(o: &Options, setup: &Path) -> Result<(), String> {
    if o.fresh && !writable(&o.dir) { return Err("Offlog can't be installed in that folder. Go back and choose another one.".into()); }
    let lnk = desktop_link();
    let had_lnk = lnk.as_ref().is_some_and(|p| p.exists());
    let mut c = Command::new(setup);
    c.arg("/S");
    // An update leaves shortcuts as they are.
    if !o.fresh { c.arg("/UPDATE"); }
    // NSIS wants /D last and unquoted, spaces and all.
    c.raw_arg(format!("/D={}", o.dir.display()));
    let ok = c.status().map_err(|_| "Could not start the installer. Please try again.")?.success();
    if !ok || !o.dir.join(exe_name()).exists() { return Err("Offlog could not be installed. Close it if it is open, then please try again.".into()); }
    if o.fresh {
        if !o.desktop && !had_lnk && let Some(p) = lnk { let _ = fs::remove_file(p); }
        if o.startup { let _ = set_startup(&o.dir); }
        let _ = set_quick(o.quick);
    }
    Ok(())
}

// Not Program Files, say: Setup never asks for an administrator.
pub fn writable(dir: &Path) -> bool {
    let probe = dir.join(".offlog-setup");
    let ok = fs::create_dir_all(dir).and_then(|_| fs::write(&probe, b"")).is_ok();
    let _ = fs::remove_file(probe);
    let _ = fs::remove_dir(dir); // stays if it holds anything
    ok
}

fn desktop_link() -> Option<PathBuf> {
    let k = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Explorer\Shell Folders").ok()?;
    Some(PathBuf::from(k.get_value::<String, _>("Desktop").ok()?).join(format!("{PRODUCT}.lnk")))
}
fn set_startup(dir: &Path) -> io::Result<()> {
    RegKey::predef(HKEY_CURRENT_USER).create_subkey(RUN_KEY)?.0
        .set_value(PRODUCT, &format!("\"{}\" {LOGIN_ARG}", dir.join(exe_name()).display()))
}
fn set_quick(on: bool) -> io::Result<()> {
    let dir = var("APPDATA").ok_or(io::ErrorKind::NotFound)?.join(BUNDLE_ID);
    let f = dir.join(QUICK_OFF_FILE);
    if on { let _ = fs::remove_file(f); return Ok(()); }
    fs::create_dir_all(dir)?;
    fs::write(f, b"")
}

// The test product never runs: it would host sync beside the real Offlog.
pub fn launch(dir: &Path) -> io::Result<()> {
    if PRODUCT != "Offlog" { return Ok(()); }
    Command::new(dir.join(exe_name())).current_dir(dir).spawn().map(|_| ())
}

pub fn uninstall(dir: &Path, delete_data: bool) -> Result<(), String> {
    const FAIL: &str = "Could not uninstall Offlog. Close it if it is open, then please try again.";
    let un = dir.join("uninstall.exe");
    // _?= keeps the uninstaller here, so it can be waited for; it then can't
    // delete itself, which the two lines after do.
    let ok = Command::new(&un).arg("/S").raw_arg(format!("_?={}", dir.display())).status().map_err(|_| FAIL)?.success();
    if !ok || dir.join(exe_name()).exists() { return Err(FAIL.into()); }
    let _ = fs::remove_file(un);
    // Only if empty: anything else in there isn't Offlog's.
    let _ = fs::remove_dir(dir);
    if delete_data {
        // Where it was installed, which NSIS remembers for next time.
        let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(format!(r"Software\Offlog\{PRODUCT}"));
        for base in ["APPDATA", "LOCALAPPDATA"] {
            let Some(d) = var(base).map(|b| b.join(BUNDLE_ID)) else { continue };
            // Files stay locked for a moment after Offlog closes.
            for _ in 0..20 {
                if !d.exists() || fs::remove_dir_all(&d).is_ok() { break; }
                sleep(Duration::from_millis(250));
            }
            if d.exists() { return Err("Offlog is uninstalled, but some of its data could not be deleted. Restart Windows, then delete it by hand.".into()); }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn packed(body: &[u8], len: u64) -> Vec<u8> { [b"EXE".as_slice(), body, &len.to_le_bytes(), MAGIC].concat() }

    #[test]
    fn reads_a_quiet_install_and_its_folder() {
        let a = |s: &str| s.split(' ').map(String::from).collect::<Vec<_>>();
        assert_eq!(silent(&a("")), None);
        assert_eq!(silent(&a("--uninstall C:\\x")), None);
        assert_eq!(silent(&a("/S")), Some(None));
        assert_eq!(silent(&a("/s /D=")), Some(None));
        assert_eq!(silent(&a("/S /D=D:\\My Apps")), Some(Some(PathBuf::from("D:\\My Apps").join(PRODUCT))));
        assert_eq!(silent(&a(&format!("/S /d=D:\\Tools\\{PRODUCT}"))), Some(Some(PathBuf::from(format!("D:\\Tools\\{PRODUCT}")))));
    }

    #[test]
    fn finds_only_a_whole_packed_installer() {
        assert_eq!(split(&packed(b"installer", 9)), Some(b"installer".as_slice()));
        assert_eq!(split(b"a plain exe with nothing behind it"), None);
        assert_eq!(split(&packed(b"x", 999)), None); // cut short
        assert_eq!(split(&packed(b"", 0)), None);
        assert_eq!(split(b""), None);
    }

    // The whole round trip on this PC. Only ever the test product:
    //   OFFLOG_SETUP_TEST=1 OFFLOG_TEST_INSTALLER=<exe> cargo test --release -- --ignored
    #[test]
    #[ignore]
    fn installs_updates_and_uninstalls() {
        assert_ne!(PRODUCT, "Offlog");
        let setup = PathBuf::from(env::var_os("OFFLOG_TEST_INSTALLER").expect("OFFLOG_TEST_INSTALLER"));
        assert!(installed().is_none(), "left over from an earlier run");
        // A folder with a space and someone else's file in it.
        let parent = env::temp_dir().join("offlog setup test");
        let dir = own_folder(&parent);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("not-offlog.txt"), b"keep").unwrap();
        let data = var("APPDATA").unwrap().join(BUNDLE_ID);
        let run = || RegKey::predef(HKEY_CURRENT_USER).open_subkey(RUN_KEY).unwrap().get_value::<String, _>(PRODUCT).ok();
        let fresh = || Options { dir: dir.clone(), desktop: false, startup: true, quick: false, fresh: true };

        install(&fresh(), &setup).unwrap();
        let f = installed().expect("registered");
        assert_eq!((f.version.as_str(), &f.dir), (VERSION, &dir));
        assert!(!desktop_link().unwrap().exists(), "no desktop shortcut was asked for");
        assert!(run().unwrap().contains(LOGIN_ARG));
        assert!(data.join(QUICK_OFF_FILE).exists());
        let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(format!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{PRODUCT}")).unwrap();
        assert!(key.get_value::<String, _>("UninstallString").unwrap().contains("offlog-setup.exe"));
        assert!(!running(&dir));

        // An update keeps the choices.
        install(&Options { desktop: true, startup: false, quick: true, fresh: false, dir: dir.clone() }, &setup).unwrap();
        assert!(!desktop_link().unwrap().exists());
        assert!(run().is_some() && data.join(QUICK_OFF_FILE).exists());

        uninstall(&dir, false).unwrap();
        assert!(installed().is_none() && run().is_none());
        assert!(data.exists(), "tasks were to be kept");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "only the stranger's file is left");

        install(&Options { desktop: true, ..fresh() }, &setup).unwrap();
        assert!(desktop_link().unwrap().exists());
        uninstall(&dir, true).unwrap();
        assert!(!data.exists() && !desktop_link().unwrap().exists());
        assert!(RegKey::predef(HKEY_CURRENT_USER).open_subkey(format!(r"Software\Offlog\{PRODUCT}")).is_err());
        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn sees_whether_offlog_is_open() {
        let dir = env::temp_dir().join(format!("offlog-open-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert!(!running(&dir), "not installed");
        fs::copy(r"C:\Windows\System32\PING.EXE", dir.join(exe_name())).unwrap();
        assert!(!running(&dir), "installed, not open");
        let mut app = Command::new(dir.join(exe_name())).args(["-n", "30", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
        let open = running(&dir);
        app.kill().unwrap();
        app.wait().unwrap();
        fs::remove_dir_all(&dir).unwrap();
        assert!(open);
    }

    #[test]
    fn refuses_a_folder_it_may_not_write_to_and_leaves_no_trace() {
        let new = env::temp_dir().join(format!("offlog-write-test-{}", std::process::id()));
        assert!(writable(&new) && !new.exists());
        // Inside a file: no one may, not even the administrator CI runs as.
        assert!(!writable(&env::current_exe().unwrap().join("Offlog")));
        assert!(!writable(Path::new(r"Q:\no such drive\Offlog")));
    }

    #[test]
    fn a_picked_folder_gets_its_own_inside() {
        assert_eq!(own_folder(Path::new(r"D:\Apps")), Path::new(r"D:\Apps").join(PRODUCT));
        assert_eq!(own_folder(&Path::new(r"D:\Apps").join(PRODUCT.to_lowercase())), Path::new(r"D:\Apps").join(PRODUCT.to_lowercase()));
        assert_eq!(own_folder(Path::new(r"D:\")), Path::new(r"D:\").join(PRODUCT));
    }
}
