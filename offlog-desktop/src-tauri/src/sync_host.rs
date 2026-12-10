// Embedded sync host. Manages a bundled NyxDB instance
// (github.com/hrach-gevorgyan/nyxdb) as a child process so a
// non-technical user never installs or configures a sync server
// themselves: this module generates its own random port/credentials on
// first launch, persists them, and starts/stops the process alongside
// the app's own lifecycle. Configuration is plain env vars only
// (port/data-dir/credentials/CORS origins) — no config file to write.
//
// `nyxdb_binary_path()` resolves via `app.path().resource_dir()` for a
// real installed build (bundled as a Tauri resource, `tauri.conf.json`'s
// `bundle.resources`); `cargo tauri dev` gets its own isolated working
// copy instead of ever running NyxDB live out of the shared
// `vendor/nyxdb-win` source dir — see that function's own comment.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use rand::RngExt;
use serde::{Deserialize, Serialize};
use std::fs;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Serialize, Deserialize, Clone)]
pub struct SyncHostInfo {
    pub port: u16,
    pub user: String,
    pub password: String,
    /// 32 random bytes, base64: the key devices encrypt synced documents
    /// with (offlog-app syncCrypto.ts). Handed to a phone only inside the
    /// encrypted pairing reply. Empty in a file from before encryption,
    /// which load_or_create_info() upgrades once.
    #[serde(default)]
    pub key: String,
}

fn random_key() -> String {
    let mut bytes = [0u8; 32];
    rand::fill(&mut bytes);
    BASE64.encode(bytes)
}

fn random_string(len: usize) -> String {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let mut rng = rand::rng();
    (0..len)
        .map(|_| CHARS[rng.random_range(0..CHARS.len())] as char)
        .collect()
}

fn pick_free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(25984)
}

/// Every generated value here is created exactly once per install and
/// reused on every subsequent launch — regenerating the port/password
/// on every start would break anything (e.g. a paired phone) that
/// already has last run's URL/credentials saved.
///
/// Regenerating re-keys the host and breaks every paired phone, so it only
/// happens when there is genuinely no usable file. A file that exists but
/// won't parse is renamed to `<name>.bad-<unix-secs>` first, never
/// overwritten; a file that exists but can't be read or set aside gets a
/// session-only identity and is left on disk for the next launch.
pub fn load_or_create_info(config_path: &Path) -> SyncHostInfo {
    match fs::read(config_path) {
        Ok(bytes) => match serde_json::from_slice::<SyncHostInfo>(&bytes) {
            Ok(info) if !info.key.is_empty() => return info,
            // From before encryption: gains a key, and a new password so a
            // device that hasn't updated gets a clear sync error instead of
            // syncing readable data that nothing reads any more.
            Ok(mut info) => {
                info.key = random_key();
                info.password = random_string(24);
                if let Err(e) = write_atomically(config_path, &serde_json::to_vec_pretty(&info).unwrap()) {
                    log::error!("sync_host: couldn't save the new sync key to {} ({e})", config_path.display());
                }
                return info;
            }
            Err(e) => {
                let bad = quarantine_path(config_path);
                if let Err(re) = fs::rename(config_path, &bad) {
                    log::error!("sync_host: {} is unparseable ({e}) and couldn't be set aside ({re}); using a session-only identity", config_path.display());
                    return new_info();
                }
                log::warn!("sync_host: {} was unparseable ({e}); moved to {} and generating a new identity -- paired phones must pair again", config_path.display(), bad.display());
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            log::error!("sync_host: couldn't read {} ({e}); using a session-only identity", config_path.display());
            return new_info();
        }
    }
    let info = new_info();
    if let Err(e) = write_atomically(config_path, &serde_json::to_vec_pretty(&info).unwrap()) {
        log::error!("sync_host: couldn't save {} ({e})", config_path.display());
    }
    info
}

/// The saved port is drawn once from Windows' dynamic range, where Hyper-V,
/// WSL and Docker reserve blocks at boot and other apps get ports too. If it
/// can no longer be bound and nothing NyxDB-like answers on it (an earlier
/// sidecar of ours would), move to a fresh port and save it; the password and
/// identity stay, and paired phones re-find the PC by uuid over mDNS.
pub fn ensure_port_usable(mut info: SyncHostInfo, config_path: &Path) -> SyncHostInfo {
    if TcpListener::bind(("0.0.0.0", info.port)).is_ok() || fetch_uuid(info.port).is_some() {
        return info;
    }
    let old = info.port;
    let mut port = pick_free_port();
    for _ in 0..5 {
        if port != old { break; }
        port = pick_free_port();
    }
    info.port = port;
    log::warn!("sync_host: port {old} is taken by another program; moving the sync host to {port}");
    if let Err(e) = write_atomically(config_path, &serde_json::to_vec_pretty(&info).unwrap()) {
        log::error!("sync_host: couldn't save the new port to {} ({e})", config_path.display());
    }
    info
}

fn new_info() -> SyncHostInfo {
    SyncHostInfo {
        port: pick_free_port(),
        user: "offlog".to_string(),
        password: random_string(24),
        key: random_key(),
    }
}

fn quarantine_path(config_path: &Path) -> PathBuf {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut name = config_path.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".bad-{secs}"));
    config_path.with_file_name(name)
}

/// Temp file + rename, so a crash mid-write leaves either the old file or
/// the new one, never a truncated one that would later force a re-key.
fn write_atomically(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut tmp_name = path.file_name().unwrap_or_default().to_os_string();
    tmp_name.push(".tmp");
    let tmp = path.with_file_name(tmp_name);
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)
}

/// `cargo build`/`cargo run` (no bundling step) has no resource dir to
/// resolve, so this falls back to the same `vendor/nyxdb-win` path the
/// fetch script populates, resolved via CARGO_MANIFEST_DIR. A packaged
/// build (`cargo tauri build`/`cargo tauri dev`) bundles that same
/// directory as a Tauri resource (`tauri.conf.json`'s `bundle.resources`)
/// under `nyxdb/`, resolved here via `resource_dir()` instead.
///
/// Both paths are read directly rather than copied to a separate
/// writable location first — this only works because the NSIS
/// installer's default `installMode` is per-user (installs under a
/// location the user's own account already owns, no elevation). If that
/// ever changes to a per-machine install, this needs to split into a
/// read-only resource dir (the binary) and a writable data dir under
/// `app_data_dir()` instead — already the case here, since NyxDB's own
/// data lives under `app_data_dir()`, never next to the binary.
///
/// A release build never falls back: CARGO_MANIFEST_DIR is the build
/// machine's folder, and on another PC anyone able to create that folder
/// would choose the exe the app runs. A missing bundled copy fails to spawn
/// instead.
pub fn nyxdb_binary_path(resource_dir: Option<PathBuf>) -> PathBuf {
    if let Some(dir) = resource_dir {
        let candidate = dir.join("nyxdb").join("nyxdb.exe");
        if candidate.exists() || !cfg!(debug_assertions) {
            return candidate;
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("vendor")
        .join("nyxdb-win")
        .join("nyxdb.exe")
}

/// Sidecar hardening, all of it load-bearing:
/// - `CREATE_NO_WINDOW`, or the spawned exe flashes a console on launch.
/// - stdin/stdout/stderr to null: nothing reads the sidecar's pipes, and a
///   filled pipe buffer would block the child. Its diagnostics come from
///   the app's own log instead.
/// - A Windows Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, so
///   the OS kills this process the instant the app's process handle
///   closes for any reason — normal exit, crash, or external force-kill —
///   with no app-side cleanup needed on that path. The returned Job must
///   be kept alive for the app's lifetime; dropping it closes the handle
///   and kills the sidecar.
#[cfg(windows)]
pub fn spawn_nyxdb(binary_path: &Path, data_dir: &Path, info: &SyncHostInfo) -> std::io::Result<(Child, win32job::Job)> {
    use win32job::{ExtendedLimitInfo, Job};

    let mut child = spawn_nyxdb_process(binary_path, data_dir, info)?;

    // Without the job nothing would kill this process on quit, and it would
    // keep the port and data directory from the next launch.
    let mut limits = ExtendedLimitInfo::new();
    limits.limit_kill_on_job_close();
    let job = Job::create_with_limit_info(&limits)
        .map_err(|e| std::io::Error::other(format!("failed to create job object: {e}")))
        .and_then(|job| {
            assign_to_job(&job, &child)?;
            Ok(job)
        });
    match job {
        Ok(job) => Ok((child, job)),
        Err(e) => {
            let _ = child.kill();
            Err(e)
        }
    }
}

/// Restarts NyxDB with the same binary, data dir and identity (port and
/// credentials), inside the Job the first spawn created — so the
/// kill-on-close guarantee, `terminate_nyxdb()` and `reset_sync_data`
/// all keep covering the new process without any change to managed state.
#[cfg(windows)]
pub fn respawn_nyxdb(binary_path: &Path, data_dir: &Path, info: &SyncHostInfo, job: &win32job::Job) -> std::io::Result<Child> {
    let mut child = spawn_nyxdb_process(binary_path, data_dir, info)?;
    if let Err(e) = assign_to_job(job, &child) {
        let _ = child.kill();
        return Err(e);
    }
    Ok(child)
}

#[cfg(windows)]
fn assign_to_job(job: &win32job::Job, child: &Child) -> std::io::Result<()> {
    use std::os::windows::io::AsRawHandle;
    job.assign_process(child.as_raw_handle() as _)
        .map_err(|e| std::io::Error::other(format!("failed to assign process to job: {e}")))
}

#[cfg(windows)]
fn spawn_nyxdb_process(binary_path: &Path, data_dir: &Path, info: &SyncHostInfo) -> std::io::Result<Child> {
    use std::os::windows::process::CommandExt;

    let _ = fs::create_dir_all(data_dir);
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    // Its own process group, so stop_gracefully() can send Ctrl+Break to
    // NyxDB alone and not to everything else on that console.
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;

    // `.current_dir()` is required, not cosmetic — without it the
    // app-spawned process binds a different port than the one requested
    // via NYXDB_ADDR.
    let working_dir = binary_path.parent().unwrap_or(binary_path);

    Command::new(binary_path)
        .current_dir(working_dir)
        .env("NYXDB_ADDR", format!("0.0.0.0:{}", info.port))
        .env("NYXDB_DATA", data_dir)
        .env("NYXDB_USER", &info.user)
        .env("NYXDB_PASSWORD", &info.password)
        // NyxDB requires an explicit CORS allowlist (no wildcard) --
        // capacitor.config.ts's androidScheme:'https' with the default
        // hostname means the Android app's real origin is
        // https://localhost, not http://tauri.localhost (the desktop
        // app's own WebView origin). Both must be listed or sync
        // requests from a phone are silently rejected.
        .env("NYXDB_CORS_ORIGINS", "http://tauri.localhost,https://localhost")
        .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
}

#[cfg(windows)]
unsafe extern "system" {
    fn AttachConsole(pid: u32) -> i32;
    fn FreeConsole() -> i32;
    fn GetConsoleWindow() -> isize;
    fn GenerateConsoleCtrlEvent(event: u32, group: u32) -> i32;
    fn SetConsoleCtrlHandler(handler: Option<unsafe extern "system" fn(u32) -> i32>, add: i32) -> i32;
}

#[cfg(windows)]
unsafe extern "system" fn ignore_ctrl(_: u32) -> i32 {
    1
}

/// Asks NyxDB to stop with Ctrl+Break, which it answers by flushing its
/// store to disk and exiting, then waits up to `timeout`. Returns true if
/// it exited. NyxDB acknowledges a write only after flushing it, so a kill
/// loses nothing today; this keeps a quit safe without relying on that.
///
/// Ctrl+Break only reaches processes on the sender's console, and the app
/// has none of its own, so it attaches to NyxDB's hidden one for the send.
/// The app's own handler must swallow the event while attached: the
/// default handler for Ctrl+Break ends the process.
#[cfg(windows)]
pub fn stop_gracefully(child: &mut Child, timeout: Duration) -> bool {
    const CTRL_BREAK_EVENT: u32 = 1;
    const ATTACH_PARENT_PROCESS: u32 = u32::MAX;
    if matches!(child.try_wait(), Ok(Some(_))) {
        return true;
    }
    let pid = child.id();
    let sent = unsafe {
        let had_console = GetConsoleWindow() != 0;
        SetConsoleCtrlHandler(Some(ignore_ctrl), 1);
        FreeConsole();
        let sent = AttachConsole(pid) != 0 && GenerateConsoleCtrlEvent(CTRL_BREAK_EVENT, pid) != 0;
        FreeConsole();
        if had_console {
            AttachConsole(ATTACH_PARENT_PROCESS);
        }
        sent
    };
    if !sent {
        log::warn!("sync_host: couldn't ask NyxDB to stop; stopping it at once");
        return false;
    }
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    log::warn!("sync_host: NyxDB didn't stop within {timeout:?}; stopping it at once");
    false
}

/// Ready means the port answers with NyxDB's welcome document, not just a
/// TCP accept: another program on the port would otherwise count as ready
/// and be sent the sync password.
pub fn wait_ready(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if is_ready(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    false
}

pub fn is_ready(port: u16) -> bool {
    TcpStream::connect(("127.0.0.1", port)).is_ok() && fetch_uuid(port).is_some()
}

/// Delay before readiness re-check `attempt` (0-based) once the initial
/// wait has run out: doubling from 1 s, capped at 30 s.
pub fn retry_delay(attempt: u32) -> Duration {
    Duration::from_secs(1u64 << attempt.min(5)).min(Duration::from_secs(30))
}

/// Crashes within this window count toward `MAX_CRASHES_IN_WINDOW`.
pub const CRASH_WINDOW: Duration = Duration::from_secs(5 * 60);
/// The crash that reaches this count within `CRASH_WINDOW` is not
/// restarted at once: a sidecar that keeps dying would otherwise respawn
/// in a tight loop.
pub const MAX_CRASHES_IN_WINDOW: usize = 5;
/// After that, one more try this much later, then the same policy afresh.
/// The tray session can last weeks, and the usual causes of a burst (a
/// full disk, a file held by a scanner) clear on their own.
pub const REST_AFTER_CRASH_BURST: Duration = Duration::from_secs(60 * 60);

/// Restart policy for an exited NyxDB sidecar. Pure: the caller passes the
/// clock, so the window and backoff are testable without sleeping.
#[derive(Default)]
pub struct RestartPolicy {
    recent: Vec<Instant>,
}

impl RestartPolicy {
    /// Records an exit at `now`. Returns how long to wait before restarting,
    /// or `None` when this exit is the `MAX_CRASHES_IN_WINDOW`th within
    /// `CRASH_WINDOW`: the supervisor rests `REST_AFTER_CRASH_BURST`, longer
    /// than the window, so the crashes before it no longer count.
    pub fn record_crash(&mut self, now: Instant) -> Option<Duration> {
        self.recent.retain(|t| now.saturating_duration_since(*t) < CRASH_WINDOW);
        self.recent.push(now);
        if self.recent.len() >= MAX_CRASHES_IN_WINDOW {
            return None;
        }
        Some(restart_delay(self.recent.len() - 1))
    }

    #[cfg(test)]
    pub fn crashes_in_window(&self) -> usize {
        self.recent.len()
    }
}

/// Delay before a restart, given how many earlier crashes are still inside
/// the window: doubling from 2 s, capped at 60 s.
pub fn restart_delay(prior_crashes: usize) -> Duration {
    Duration::from_secs(2u64 << prior_crashes.min(5)).min(Duration::from_secs(60))
}

/// NyxDB's exit code when its store can't be opened or is damaged.
pub const EXIT_DAMAGED_STORE: i32 = 3;

/// Decides when a damaged store is set aside: on the second damaged-store
/// exit in a row (one alone can be a passing lock on the folder), and only
/// once per run, so a failing disk can't make it move folders in a loop.
/// Pure, so it is testable without a process.
#[derive(Default)]
pub struct DamagedStore {
    in_a_row: u32,
    set_aside: bool,
}

impl DamagedStore {
    pub fn record_exit(&mut self, code: Option<i32>) -> bool {
        if code != Some(EXIT_DAMAGED_STORE) {
            self.in_a_row = 0;
            return false;
        }
        self.in_a_row += 1;
        if self.in_a_row >= 2 && !self.set_aside {
            self.set_aside = true;
            return true;
        }
        false
    }
}

/// How many set-aside folders are kept; each is a full copy of the store.
const KEEP_SET_ASIDE: usize = 2;

/// Renames a damaged NyxDB data folder to `<name>.damaged-<unix-secs>` beside
/// it, so NyxDB starts on a fresh one and every device uploads its full copy
/// again on its next sync. The newest `KEEP_SET_ASIDE` stay, as they may hold
/// something worth recovering by hand; older ones are removed, or a disk that
/// keeps failing would gain a full copy on every start.
pub fn set_aside_data_dir(data_dir: &Path, now_secs: u64) -> std::io::Result<PathBuf> {
    let name = data_dir.file_name().and_then(|n| n.to_str()).unwrap_or("nyxdb-data");
    let target = data_dir.with_file_name(format!("{name}.damaged-{now_secs}"));
    fs::rename(data_dir, &target)?;
    if let Some(parent) = target.parent() {
        prune_set_aside(parent, name);
    }
    Ok(target)
}

/// Removes all but the newest `KEEP_SET_ASIDE` `<name>.damaged-<secs>`
/// folders. Best effort: a folder that can't be removed is left.
fn prune_set_aside(parent: &Path, name: &str) {
    let prefix = format!("{name}.damaged-");
    let Ok(entries) = fs::read_dir(parent) else { return };
    let mut aside: Vec<(u64, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let secs = e.file_name().to_str()?.strip_prefix(&prefix)?.parse::<u64>().ok()?;
            e.path().is_dir().then(|| (secs, e.path()))
        })
        .collect();
    aside.sort_by_key(|a| std::cmp::Reverse(a.0));
    for (_, old) in aside.into_iter().skip(KEEP_SET_ASIDE) {
        if let Err(e) = fs::remove_dir_all(&old) {
            log::warn!("sync_host: could not remove the old set-aside folder {}: {e}", old.display());
        }
    }
}

/// Creates the database devices sync to, end-to-end encrypted, named after
/// the sync key (`encrypted_db_name`) — idempotent (a 412 "already exists"
/// is treated the same as 201 created). A new key (a rebuilt
/// sync-host.json) therefore starts a new, empty database instead of one
/// holding documents no device can open; nothing is ever wiped under a
/// running replication. The readable `offlog` database of an install from
/// before encryption is emptied into the app and deleted by the app itself
/// (retirePlainServer), never created here.
pub fn ensure_database(info: &SyncHostInfo) {
    let name = encrypted_db_name(&info.key);
    let url = format!("http://127.0.0.1:{}/{name}", info.port);
    let result = ureq::put(&url)
        .header(
            "Authorization",
            &format!(
                "Basic {}",
                base64_encode(&format!("{}:{}", info.user, info.password))
            ),
        )
        .send_empty();
    match result {
        Ok(_) => log::info!("sync_host: {name} database ready"),
        Err(ureq::Error::StatusCode(412)) => log::info!("sync_host: {name} database already exists"),
        Err(e) => log::warn!("sync_host: failed to create {name} database: {e}"),
    }
}

/// `offlog-e-` and 16 hex digits of a SHA-256 of the key: only a one-way
/// hash ever reaches the server. Must match offlog-app syncCrypto.ts
/// encryptedDbName().
pub fn encrypted_db_name(key: &str) -> String {
    use sha2::{Digest, Sha256};
    let hash = Sha256::digest(format!("offlog-db-key-v1\n{key}").as_bytes());
    format!("offlog-e-{}", hash[..8].iter().map(|b| format!("{b:02x}")).collect::<String>())
}

/// NyxDB's `GET /` welcome response includes a permanent per-server
/// `uuid` — reused as this install's stable identity for mDNS
/// advertising instead of inventing a separate identity scheme.
pub fn fetch_uuid(port: u16) -> Option<String> {
    let url = format!("http://127.0.0.1:{port}/");
    // Bounded: a foreign listener may accept and never answer.
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(2))).build().into();
    let mut resp = agent.get(&url).call().ok()?;
    let text = resp.body_mut().read_to_string().ok()?;
    let body: serde_json::Value = serde_json::from_str(&text).ok()?;
    body.get("uuid")?.as_str().map(|s| s.to_string())
}

fn base64_encode(input: &str) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bytes = input.as_bytes();
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 0x3F) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 0x3F) as usize] as char } else { '=' });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("offlog-sync-host-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn entries(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }

    #[test]
    fn keeps_a_free_port_and_moves_off_one_another_program_holds() {
        let dir = temp_dir("port");
        let path = dir.join("sync-host.json");
        let info = load_or_create_info(&path);
        let kept = ensure_port_usable(info.clone(), &path);
        assert_eq!(kept.port, info.port);

        // Something that isn't NyxDB now holds the saved port.
        let squatter = TcpListener::bind(("0.0.0.0", info.port)).unwrap();
        let moved = ensure_port_usable(info.clone(), &path);
        assert_ne!(moved.port, info.port);
        assert_eq!((moved.user.as_str(), moved.password.as_str()), (info.user.as_str(), info.password.as_str()));
        assert_eq!(load_or_create_info(&path).port, moved.port, "the new port is saved");
        assert!(!is_ready(info.port), "a listener that isn't NyxDB is not ready");
        drop(squatter);
    }

    #[test]
    fn creates_once_and_reloads_the_same_identity_without_rewriting() {
        let dir = temp_dir("create");
        let path = dir.join("sync-host.json");
        let first = load_or_create_info(&path);
        let bytes = fs::read(&path).unwrap();
        let second = load_or_create_info(&path);
        assert_eq!((first.port, first.user, first.password), (second.port, second.user, second.password));
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert_eq!(entries(&dir), vec!["sync-host.json"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_new_install_has_a_256_bit_sync_key() {
        let dir = temp_dir("newkey");
        let info = load_or_create_info(&dir.join("sync-host.json"));
        assert_eq!(BASE64.decode(&info.key).unwrap().len(), 32);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_install_from_before_encryption_gains_a_key_and_a_new_password_once() {
        let dir = temp_dir("upgrade");
        let path = dir.join("sync-host.json");
        fs::write(&path, br#"{"port": 41234, "user": "offlog", "password": "old-password-123"}"#).unwrap();
        let upgraded = load_or_create_info(&path);
        assert_eq!(upgraded.port, 41234, "the port stays");
        assert_ne!(upgraded.password, "old-password-123", "the password changes, so unupdated devices stop syncing");
        assert_eq!(BASE64.decode(&upgraded.key).unwrap().len(), 32);
        let again = load_or_create_info(&path);
        assert_eq!((again.password, again.key), (upgraded.password, upgraded.key), "saved, never re-keyed");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_file_is_set_aside_not_overwritten() {
        let dir = temp_dir("corrupt");
        let path = dir.join("sync-host.json");
        let garbage = b"{\"port\": 123, \"user\": \"off";
        fs::write(&path, garbage).unwrap();
        let info = load_or_create_info(&path);

        let names = entries(&dir);
        assert_eq!(names.len(), 2, "{names:?}");
        let bad = names.iter().find(|n| n.starts_with("sync-host.json.bad-")).expect("quarantined copy");
        assert_eq!(fs::read(dir.join(bad)).unwrap(), garbage);
        let saved: SyncHostInfo = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!((saved.port, saved.password), (info.port, info.password));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unreadable_path_is_left_alone() {
        let dir = temp_dir("unreadable");
        // A directory where the file should be: the read fails with
        // something other than NotFound.
        let path = dir.join("sync-host.json");
        fs::create_dir_all(&path).unwrap();
        let _ = load_or_create_info(&path);
        assert!(path.is_dir());
        assert_eq!(entries(&dir), vec!["sync-host.json"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn retry_delay_doubles_then_caps() {
        let secs: Vec<u64> = (0..10).map(|a| retry_delay(a).as_secs()).collect();
        assert_eq!(secs, vec![1, 2, 4, 8, 16, 30, 30, 30, 30, 30]);
        assert_eq!(retry_delay(u32::MAX), Duration::from_secs(30));
    }

    #[test]
    fn restart_delay_doubles_from_two_then_caps_at_sixty() {
        let secs: Vec<u64> = (0..8).map(|n| restart_delay(n).as_secs()).collect();
        assert_eq!(secs, vec![2, 4, 8, 16, 32, 60, 60, 60]);
        assert_eq!(restart_delay(usize::MAX), Duration::from_secs(60));
    }

    #[test]
    fn rapid_crashes_back_off_then_give_up_on_the_fifth() {
        let t0 = Instant::now();
        let mut p = RestartPolicy::default();
        let delays: Vec<Option<u64>> = (0..5).map(|i| p.record_crash(t0 + Duration::from_secs(i * 10)).map(|d| d.as_secs())).collect();
        assert_eq!(delays, vec![Some(2), Some(4), Some(8), Some(16), None]);
    }

    #[test]
    fn crashes_older_than_the_window_stop_counting() {
        let t0 = Instant::now();
        let mut p = RestartPolicy::default();
        for i in 0..4 {
            assert!(p.record_crash(t0 + Duration::from_secs(i)).is_some());
        }
        // Just past the window from the 4th crash: all four have aged out,
        // so this is treated as a first crash again.
        let later = t0 + Duration::from_secs(3) + CRASH_WINDOW;
        assert_eq!(p.record_crash(later), Some(Duration::from_secs(2)));
        assert_eq!(p.crashes_in_window(), 1);
    }

    #[test]
    fn five_crashes_spread_just_inside_the_window_still_give_up() {
        let t0 = Instant::now();
        let mut p = RestartPolicy::default();
        let step = (CRASH_WINDOW - Duration::from_secs(1)) / 4;
        for i in 0..4 {
            assert!(p.record_crash(t0 + step * i).is_some());
        }
        assert_eq!(p.record_crash(t0 + step * 4), None);
    }

    #[test]
    fn after_resting_the_next_crash_counts_as_a_first_one() {
        let t0 = Instant::now();
        let mut p = RestartPolicy::default();
        for i in 0..4 {
            assert!(p.record_crash(t0 + Duration::from_secs(i)).is_some());
        }
        assert_eq!(p.record_crash(t0 + Duration::from_secs(4)), None);
        assert!(REST_AFTER_CRASH_BURST > CRASH_WINDOW);
        let after_rest = t0 + Duration::from_secs(4) + REST_AFTER_CRASH_BURST;
        assert_eq!(p.record_crash(after_rest), Some(Duration::from_secs(2)));
    }

    #[test]
    fn each_sync_key_gets_its_own_database_named_like_the_app_names_it() {
        // Pinned to syncCrypto.test.ts's value for the same key.
        assert_eq!(encrypted_db_name("a2V5LWE="), "offlog-e-e153e859bc5ce847");
        assert_ne!(encrypted_db_name("a2V5LWE="), encrypted_db_name("a2V5LWI="));
    }

    #[test]
    fn a_damaged_store_is_set_aside_on_the_second_exit_in_a_row_and_only_once() {
        let mut d = DamagedStore::default();
        assert!(!d.record_exit(Some(EXIT_DAMAGED_STORE)));
        assert!(!d.record_exit(Some(1)));
        assert!(!d.record_exit(Some(EXIT_DAMAGED_STORE)));
        assert!(d.record_exit(Some(EXIT_DAMAGED_STORE)));
        assert!(!d.record_exit(Some(EXIT_DAMAGED_STORE)));
        assert!(!d.record_exit(Some(EXIT_DAMAGED_STORE)));
        assert!(!DamagedStore::default().record_exit(None));
    }

    #[test]
    fn setting_a_store_aside_keeps_everything_in_it() {
        let root = std::env::temp_dir().join(format!("offlog-aside-{}", std::process::id()));
        let data = root.join("nyxdb-data");
        fs::create_dir_all(&data).unwrap();
        fs::write(data.join("db"), b"store").unwrap();
        fs::create_dir_all(data.join("att").join("offlog-e-1")).unwrap();
        fs::write(data.join("att").join("offlog-e-1").join("0123abcd"), b"photo").unwrap();
        let moved = set_aside_data_dir(&data, 1700000000).unwrap();
        assert_eq!(moved, root.join("nyxdb-data.damaged-1700000000"));
        assert!(!data.exists());
        assert_eq!(fs::read(moved.join("db")).unwrap(), b"store");
        assert_eq!(fs::read(moved.join("att").join("offlog-e-1").join("0123abcd")).unwrap(), b"photo");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn only_the_newest_two_set_aside_folders_are_kept() {
        let root = std::env::temp_dir().join(format!("offlog-aside-keep-{}", std::process::id()));
        let data = root.join("nyxdb-data");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("nyxdb-data.damaged-100")).unwrap();
        fs::create_dir_all(root.join("nyxdb-data.damaged-200")).unwrap();
        fs::create_dir_all(root.join("nyxdb-data-dev.damaged-50")).unwrap();
        fs::create_dir_all(&data).unwrap();
        set_aside_data_dir(&data, 300).unwrap();
        assert!(!root.join("nyxdb-data.damaged-100").exists());
        assert!(root.join("nyxdb-data.damaged-200").exists());
        assert!(root.join("nyxdb-data.damaged-300").exists());
        // Another store's folders are not this one's to remove.
        assert!(root.join("nyxdb-data-dev.damaged-50").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    /// NyxDB must answer the Ctrl+Break by exiting on its own, with every
    /// write it acknowledged still there on the next start. (A kill right
    /// after writing doesn't reliably lose data here, so `stopped` is what
    /// tells the two apart.)
    #[cfg(windows)]
    #[test]
    fn stops_on_ctrl_break_with_every_acknowledged_write() {
        let binary = nyxdb_binary_path(None);
        if !binary.exists() {
            eprintln!("skipped: no vendored NyxDB (scripts/fetch-nyxdb-win.ps1)");
            return;
        }
        let dir = temp_dir("graceful");
        let data = dir.join("data");
        let info = new_info();
        let auth = format!("Basic {}", base64_encode(&format!("{}:{}", info.user, info.password)));
        let db = format!("http://127.0.0.1:{}/{}", info.port, encrypted_db_name(&info.key));

        let mut child = spawn_nyxdb_process(&binary, &data, &info).unwrap();
        assert!(wait_ready(info.port, Duration::from_secs(20)));
        ensure_database(&info);
        for i in 0..40 {
            ureq::put(&format!("{db}/d{i}")).header("Authorization", &auth).header("Content-Type", "application/json")
                .send(format!("{{\"n\":{i}}}")).unwrap();
        }
        let stopped = stop_gracefully(&mut child, Duration::from_secs(5));
        let _ = child.kill();
        assert!(stopped, "NyxDB exits on Ctrl+Break");

        let mut child = spawn_nyxdb_process(&binary, &data, &info).unwrap();
        assert!(wait_ready(info.port, Duration::from_secs(20)));
        let missing: Vec<i32> = (0..40).filter(|i| ureq::get(&format!("{db}/d{i}")).header("Authorization", &auth).call().is_err()).collect();
        let _ = child.kill();
        let _ = child.wait();
        let _ = fs::remove_dir_all(&dir);
        assert!(missing.is_empty(), "lost after the stop: {missing:?}");
    }

    #[test]
    fn the_basic_auth_encoder_matches_standard_base64() {
        for s in ["", "f", "fo", "foo", "foob", "fooba", "foobar", "offlog:p4ss/w+rd=", "ü✓"] {
            assert_eq!(base64_encode(s), BASE64.encode(s.as_bytes()), "{s:?}");
        }
        assert_eq!(base64_encode("offlog:secret"), "b2ZmbG9nOnNlY3JldA==");
    }

    #[test]
    fn generated_secrets_have_the_promised_shape() {
        let key = BASE64.decode(random_key()).unwrap();
        assert_eq!(key.len(), 32);
        assert_ne!(random_key(), random_key());
        let pw = random_string(24);
        assert_eq!(pw.len(), 24);
        assert!(pw.chars().all(|c| c.is_ascii_alphanumeric()));
        assert_ne!(random_string(24), pw);
    }

    #[test]
    fn a_corrupt_file_is_renamed_beside_itself() {
        let p = Path::new(r"C:\data\sync-host.json");
        let q = quarantine_path(p);
        assert_eq!(q.parent(), p.parent());
        let name = q.file_name().unwrap().to_string_lossy().into_owned();
        let secs = name.strip_prefix("sync-host.json.bad-").expect(&name);
        assert!(secs.parse::<u64>().unwrap() > 1_600_000_000);
    }

    #[test]
    fn atomic_writes_create_the_folder_replace_the_file_and_leave_no_temp() {
        let dir = temp_dir("atomic");
        let path = dir.join("nested").join("info.json");
        write_atomically(&path, b"one").unwrap();
        write_atomically(&path, b"two").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"two");
        assert_eq!(entries(&dir.join("nested")), ["info.json"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_bundled_nyxdb_wins_and_a_debug_build_falls_back_to_vendor() {
        let dir = temp_dir("binary");
        fs::create_dir_all(dir.join("nyxdb")).unwrap();
        fs::write(dir.join("nyxdb").join("nyxdb.exe"), b"").unwrap();
        assert_eq!(nyxdb_binary_path(Some(dir.clone())), dir.join("nyxdb").join("nyxdb.exe"));
        let vendor = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("vendor").join("nyxdb-win").join("nyxdb.exe");
        assert_eq!(nyxdb_binary_path(None), vendor);
        // Tests are debug builds: a missing bundled copy falls back.
        assert_eq!(nyxdb_binary_path(Some(dir.join("missing"))), vendor);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_normal_exit_between_damaged_ones_resets_the_count() {
        let mut d = DamagedStore::default();
        assert!(!d.record_exit(Some(EXIT_DAMAGED_STORE)));
        assert!(!d.record_exit(Some(0)));
        assert!(!d.record_exit(Some(EXIT_DAMAGED_STORE)));
        assert!(!d.record_exit(None));
        assert!(!d.record_exit(Some(EXIT_DAMAGED_STORE)));
        assert!(d.record_exit(Some(EXIT_DAMAGED_STORE)));
    }

    #[test]
    fn pruning_set_aside_folders_ignores_other_names_and_files() {
        let dir = temp_dir("prune-other");
        for n in ["nyxdb-data.damaged-1", "nyxdb-data.damaged-2", "nyxdb-data.damaged-3", "nyxdb-data.damaged-x", "other.damaged-0"] {
            fs::create_dir_all(dir.join(n)).unwrap();
        }
        fs::write(dir.join("nyxdb-data.damaged-0"), b"file").unwrap();
        prune_set_aside(&dir, "nyxdb-data");
        assert_eq!(entries(&dir), ["nyxdb-data.damaged-0", "nyxdb-data.damaged-2", "nyxdb-data.damaged-3", "nyxdb-data.damaged-x", "other.damaged-0"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_sync_host_file_round_trips_and_an_old_one_reads_without_a_key() {
        let info = SyncHostInfo { port: 1234, user: "offlog".into(), password: "pw".into(), key: "k".into() };
        let back: SyncHostInfo = serde_json::from_slice(&serde_json::to_vec(&info).unwrap()).unwrap();
        assert_eq!((back.port, back.user.as_str(), back.password.as_str(), back.key.as_str()), (1234, "offlog", "pw", "k"));
        let old: SyncHostInfo = serde_json::from_str(r#"{"port":1,"user":"u","password":"p"}"#).unwrap();
        assert_eq!(old.key, "");
    }
}
