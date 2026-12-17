use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

use crate::sync_commands::{device_name, PairingPort};
use crate::{discovery, pairing, sync_host};

struct NyxdbProcess(Mutex<Option<std::process::Child>>);

// Set before any deliberate NyxDB teardown (quit, reset_sync_data) so the
// supervisor never mistakes it for a crash and respawns the sidecar.
static NYXDB_STOPPING: AtomicBool = AtomicBool::new(false);

// Surfaces whatever discovery::browse_for_others() found at startup so
// the frontend can warn about a second host on the LAN. Managed empty
// before the background scan runs, so the command never errors -- it
// answers "nothing detected yet" if called before the scan finishes
// (a few seconds after NyxDB boots). Callers must poll rather than
// treat one empty answer as final.
pub(crate) struct DetectedOtherHosts(Mutex<Vec<discovery::OtherHost>>);

// Where a damaged NyxDB data folder was moved this run (supervise_nyxdb), for
// Settings to say so; also sent as the "sync-data-set-aside" event.
pub(crate) struct SyncDataSetAside(Mutex<Option<String>>);

#[tauri::command]
pub(crate) fn get_sync_data_set_aside(state: tauri::State<SyncDataSetAside>) -> Option<String> {
    state.0.lock().ok().and_then(|v| v.clone())
}

#[tauri::command]
pub(crate) fn get_detected_other_hosts(state: tauri::State<DetectedOtherHosts>) -> Vec<discovery::OtherHost> {
    state.0.lock().map(|v| v.clone()).unwrap_or_default()
}

// Shared by the tray "Quit" menu item and the ExitRequested handler in
// run() -- both are real, deliberate quits (closing the window to the tray
// never reaches either path), so both need the same NyxDB teardown. Every
// exit path must call this, or the sidecar outlives the app. Safe to call
// twice in a row: the Job/Child state is simply gone the second time and
// the `let _ =` swallows the no-op error.
pub(crate) fn terminate_nyxdb(app_handle: &tauri::AppHandle) {
    // The flag goes up before the kill and the Child is taken under the
    // same lock supervise_nyxdb() respawns under, so a restart racing this
    // either sees the flag or has its new Child taken and killed here.
    NYXDB_STOPPING.store(true, Ordering::SeqCst);
    let mut child = app_handle
        .try_state::<NyxdbProcess>()
        .and_then(|state| state.0.lock().ok().and_then(|mut guard| guard.take()));
    // Asked first so NyxDB can close its store itself; the Job kill below
    // still runs either way, for anything it left behind.
    if let Some(child) = child.as_mut() {
        sync_host::stop_gracefully(child, NYXDB_STOP_GRACE);
    }
    if let Some(job) = app_handle.try_state::<win32job::Job>() {
        let _ = unsafe { TerminateJobObject(job.handle(), 0) };
    }
    if let Some(mut child) = child {
        let _ = child.kill();
    }
}

// Right before the updater's installer runs: the plugin ends this process
// itself, past the exits above, and the installer replaces NyxDB's file.
#[tauri::command]
pub(crate) fn stop_sync_server(app: tauri::AppHandle) {
    terminate_nyxdb(&app);
}

// NyxDB's flush takes milliseconds; this only bounds a quit when it hangs.
const NYXDB_STOP_GRACE: Duration = Duration::from_millis(1500);

// Keeps polling after the initial readiness window instead of giving up:
// the pairing server and mDNS start only once, so a slow first start would
// otherwise leave the whole session unpairable. Stops only when the
// sidecar is gone -- exited on its own (supervise_nyxdb() then decides
// whether to restart it), or taken by terminate_nyxdb() on quit.
fn wait_ready_with_backoff(app_handle: &tauri::AppHandle, port: u16) -> bool {
    let mut attempt = 0u32;
    loop {
        let alive = app_handle.try_state::<NyxdbProcess>().is_some_and(|state| {
            state.0.lock().map(|mut guard| matches!(guard.as_mut().map(|c| c.try_wait()), Some(Ok(None)))).unwrap_or(false)
        });
        if !alive {
            log::error!("sync_host: NyxDB exited before becoming ready on port {port}");
            return false;
        }
        std::thread::sleep(sync_host::retry_delay(attempt));
        if sync_host::is_ready(port) {
            log::info!("sync_host: NyxDB ready on port {port} after {} retries", attempt + 1);
            return true;
        }
        attempt = attempt.saturating_add(1);
    }
}

// Runs once per session, the first time NyxDB is ready -- never again on a
// supervisor restart: the pairing server's port and the mDNS daemon are
// tied to this process, not to the sidecar, and survive it.
fn start_pairing_and_discovery(app_handle: &tauri::AppHandle, info: &sync_host::SyncHostInfo) {
    let Some(uuid) = sync_host::fetch_uuid(info.port) else {
        log::warn!("discovery: couldn't fetch NyxDB uuid, skipping mDNS advertise");
        return;
    };
    // Runs before this instance advertises itself below, so it
    // can only see genuinely other hosts, never a self-echo.
    let others = discovery::browse_for_others(Duration::from_millis(1500), &uuid);
    if !others.is_empty() {
        log::warn!("discovery: {} other Offlog host(s) detected on this network", others.len());
    }
    if let Some(state) = app_handle.try_state::<DetectedOtherHosts>()
        && let Ok(mut guard) = state.0.lock()
    {
        *guard = others;
    }
    let pairing_state = Arc::new(pairing::PairingState::new(info.clone()));
    match pairing::spawn_server(pairing_state.clone(), uuid.clone(), app_handle.clone()) {
        Ok(pairing_port) => {
            app_handle.manage(PairingPort(pairing_port));
            app_handle.manage(pairing_state);
            let name = device_name();
            if let Some(daemon) = discovery::advertise(info.port, &uuid, &name, pairing_port) {
                app_handle.manage(daemon);
            }
        }
        Err(e) => log::error!("pairing: failed to start server: {e}"),
    }
}

const SUPERVISE_POLL: Duration = Duration::from_secs(5);
const FIRST_START_RETRY: Duration = Duration::from_secs(5);
const FIRST_START_RETRY_MAX: Duration = Duration::from_secs(300);

// Tries `start` until it works or `stopping()`, waiting longer each time.
fn start_with_retry<T, E: std::fmt::Display>(mut start: impl FnMut() -> Result<T, E>, stopping: impl Fn() -> bool, sleep: impl Fn(Duration)) -> Result<T, E> {
    let mut wait = FIRST_START_RETRY;
    loop {
        match start() {
            Ok(v) => return Ok(v),
            Err(e) if stopping() => return Err(e),
            Err(e) => {
                log::error!("sync_host: failed to spawn NyxDB sidecar: {e}; trying again in {} s", wait.as_secs());
                sleep(wait);
                wait = (wait * 2).min(FIRST_START_RETRY_MAX);
                if stopping() { return Err(e); }
            }
        }
    }
}

// Restarts NyxDB if it exits mid-session, with the same binary, data dir,
// port and credentials (so paired phones and the app's own sync URL keep
// working), inside the original Job. Backoff and the give-up limit are
// sync_host::RestartPolicy; after a burst of crashes it rests an hour and
// tries again. Returns on quit, or if the Child has been taken by
// terminate_nyxdb().
fn supervise_nyxdb(
    app_handle: &tauri::AppHandle,
    binary: &std::path::Path,
    data_dir: &std::path::Path,
    info: &sync_host::SyncHostInfo,
    mut announced: bool,
) {
    let mut policy = sync_host::RestartPolicy::default();
    let mut damaged = sync_host::DamagedStore::default();
    loop {
        std::thread::sleep(SUPERVISE_POLL);
        if NYXDB_STOPPING.load(Ordering::SeqCst) {
            return;
        }
        let Some(state) = app_handle.try_state::<NyxdbProcess>() else { return };
        let status = {
            let Ok(mut guard) = state.0.lock() else { return };
            let Some(child) = guard.as_mut() else { return };
            match child.try_wait() {
                Ok(None) => continue,
                Ok(Some(status)) => status,
                Err(e) => {
                    log::warn!("sync_host: couldn't poll NyxDB status: {e}");
                    continue;
                }
            }
        };
        if NYXDB_STOPPING.load(Ordering::SeqCst) {
            return;
        }
        // NyxDB is not running here, so its folder is free to move. Every
        // device keeps a full copy, so a fresh store loses nothing.
        if damaged.record_exit(status.code()) {
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            match sync_host::set_aside_data_dir(data_dir, now) {
                Ok(to) => {
                    log::error!("sync_host: NyxDB can't open its data; moved it to {} and starting fresh, devices upload again on their next sync", to.display());
                    let path = to.display().to_string();
                    if let Some(state) = app_handle.try_state::<SyncDataSetAside>()
                        && let Ok(mut guard) = state.0.lock() { *guard = Some(path.clone()); }
                    let _ = app_handle.emit("sync-data-set-aside", path);
                }
                Err(e) => log::error!("sync_host: NyxDB can't open its data, and moving it aside failed: {e}"),
            }
        }
        let delay = match policy.record_crash(Instant::now()) {
            Some(delay) => {
                log::warn!("sync_host: NyxDB exited ({status}); restarting in {} s", delay.as_secs());
                delay
            }
            None => {
                log::error!(
                    "sync_host: NyxDB exited ({status}) {} times within {} s; trying again in {} min",
                    sync_host::MAX_CRASHES_IN_WINDOW,
                    sync_host::CRASH_WINDOW.as_secs(),
                    sync_host::REST_AFTER_CRASH_BURST.as_secs() / 60
                );
                sync_host::REST_AFTER_CRASH_BURST
            }
        };
        std::thread::sleep(delay);

        let Some(job) = app_handle.try_state::<win32job::Job>() else { return };
        {
            let Ok(mut guard) = state.0.lock() else { return };
            // Checked under the lock terminate_nyxdb() takes the Child
            // under, so a quit can't land between this check and the spawn.
            if NYXDB_STOPPING.load(Ordering::SeqCst) || guard.is_none() {
                return;
            }
            match sync_host::respawn_nyxdb(binary, data_dir, info, &job) {
                Ok(child) => *guard = Some(child),
                Err(e) => {
                    // The exited Child stays in place, so the next poll
                    // sees it again and counts this as another crash.
                    log::error!("sync_host: failed to restart NyxDB: {e}");
                    continue;
                }
            }
        }
        log::info!("sync_host: NyxDB restarted on port {}", info.port);
        if sync_host::wait_ready(info.port, Duration::from_secs(20)) || wait_ready_with_backoff(app_handle, info.port) {
            sync_host::ensure_database(info);
            // The frontend restarts its replication (store.ts), which may
            // otherwise sit in a retry wait of several minutes.
            let _ = app_handle.emit("sync-host-restarted", ());
            if !announced {
                start_pairing_and_discovery(app_handle, info);
                announced = true;
            }
        }
    }
}

pub(crate) struct NyxdbDataDir(std::path::PathBuf);

// reset_sync_data below wipes the local NyxDB data dir so a first-run
// state can be tested. It is gated on both sides -- the Rust command
// refuses outside a debug build, and the frontend only renders the
// button for a debug build -- so it can never be reachable in a real
// release. It terminates via the Job Object rather than killing the
// tracked Child directly, so the whole process tree goes down.
#[cfg(windows)]
unsafe extern "system" {
    fn TerminateJobObject(hjob: isize, uexitcode: u32) -> i32;
}

#[tauri::command]
pub(crate) fn reset_sync_data(app: tauri::AppHandle, job: tauri::State<win32job::Job>, data_dir: tauri::State<NyxdbDataDir>) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("reset_sync_data is only available in debug builds".to_string());
    }
    // win32job::Job has no terminate() of its own -- TerminateJobObject is
    // the raw Win32 call, taking the same job handle already used to
    // register the NyxDB process (sync_host::spawn_nyxdb()).
    NYXDB_STOPPING.store(true, Ordering::SeqCst);
    let ok = unsafe { TerminateJobObject(job.handle(), 0) };
    if ok == 0 {
        NYXDB_STOPPING.store(false, Ordering::SeqCst);
        return Err("TerminateJobObject failed".to_string());
    }
    let _ = std::fs::remove_dir_all(&data_dir.0);
    if let Ok(exe) = std::env::current_exe() {
        let _ = std::process::Command::new(exe).spawn();
    }
    app.exit(0);
    Ok(())
}

// Called from setup(): picks this build's config and data paths, manages
// the sync state, and boots NyxDB on a background thread.
pub(crate) fn start(app: &tauri::App) -> tauri::Result<()> {
    let app_data_dir = app.path().app_data_dir()?;
    // `app_data_dir()` depends only on the app identifier, not on
    // debug_assertions, so `cargo tauri dev` and an installed build
    // would otherwise share one sync-host.json (port/credentials)
    // while running against different NyxDB data -- a phone paired
    // against one build's identity would silently talk to the
    // other's database. Debug builds get their own config file so
    // the two identities can never collide.
    let config_filename = if cfg!(debug_assertions) { "sync-host.dev.json" } else { "sync-host.json" };
    let config_path = app_data_dir.join(config_filename);
    let info = sync_host::ensure_port_usable(sync_host::load_or_create_info(&config_path), &config_path);

    let resource_dir = app.path().resource_dir().ok();
    let nyxdb_binary = sync_host::nyxdb_binary_path(resource_dir);
    log::info!("sync_host: using NyxDB binary {}", nyxdb_binary.display());
    // Same debug/release split as config_filename above: a dev
    // run's database must never share a directory with an
    // installed build's.
    let data_dirname = if cfg!(debug_assertions) { "nyxdb-data-dev" } else { "nyxdb-data" };
    let data_dir = app_data_dir.join(data_dirname);
    app.manage(NyxdbDataDir(data_dir.clone()));
    app.manage(DetectedOtherHosts(Mutex::new(Vec::new())));
    app.manage(SyncDataSetAside(Mutex::new(None)));

    // info is managed immediately (below) so get_sync_info answers
    // right away with the sidecar's port -- config.ts's
    // initTauriSyncDefaults() only needs that to point PouchDB at
    // the right URL, and its `retry: true` live sync tolerates the
    // target not answering yet.
    //
    // Everything that actually needs NyxDB running (spawning it,
    // waiting for its port, creating the database, starting the
    // pairing server, mDNS advertising) must stay off setup()'s
    // thread: Tauri doesn't paint the window until setup() returns,
    // so doing it inline shows a blank window for the whole boot.
    // Keep it in this background task.
    let app_handle = app.handle().clone();
    let nyxdb_binary_bg = nyxdb_binary.clone();
    let data_dir_bg = data_dir.clone();
    let info_bg = info.clone();
    //
    // A plain OS thread, not an async task: the readiness retry
    // below can block for as long as NyxDB stays down, which would
    // pin one of the async runtime's few worker threads.
    std::thread::spawn(move || {
        // A first start that fails (the binary held by an antivirus scan, a
        // full disk) is tried again with a growing wait, as a crash later is;
        // otherwise phones could neither sync nor pair until Offlog restarts.
        let started = start_with_retry(
            || sync_host::spawn_nyxdb(&nyxdb_binary_bg, &data_dir_bg, &info_bg),
            || NYXDB_STOPPING.load(Ordering::SeqCst),
            std::thread::sleep,
        );
        match started {
            Ok((mut child, job)) if NYXDB_STOPPING.load(Ordering::SeqCst) => {
                // Quit while it was starting: nothing may outlive Offlog.
                let _ = child.kill();
                drop(job);
            }
            Ok((child, job)) => {
                // The Job must stay alive for the app's lifetime — its
                // Drop impl closes the job handle, and closing it is
                // exactly what triggers JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
                // which is what ties the NyxDB child to this process on
                // every exit path including a crash or force-kill. Keep
                // it in tauri's managed state (which lives until the
                // process ends); never let it drop early.
                app_handle.manage(job);
                app_handle.manage(NyxdbProcess(Mutex::new(Some(child))));
                let ready = sync_host::wait_ready(info_bg.port, Duration::from_secs(20));
                log::info!("sync_host: NyxDB ready = {ready} on port {}", info_bg.port);
                let announced = ready || wait_ready_with_backoff(&app_handle, info_bg.port);
                if announced {
                    sync_host::ensure_database(&info_bg);
                    start_pairing_and_discovery(&app_handle, &info_bg);
                }
                supervise_nyxdb(&app_handle, &nyxdb_binary_bg, &data_dir_bg, &info_bg, announced);
            }
            Err(e) => {
                log::error!("sync_host: failed to spawn NyxDB sidecar: {e}");
                app_handle.manage(NyxdbProcess(Mutex::new(None)));
            }
        }
    });

    app.manage(info);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    // A first start that failed was never tried again: phones could not sync
    // or pair until Offlog was restarted.
    #[test]
    fn a_failed_first_start_is_tried_again_with_a_growing_wait() {
        let tries = Cell::new(0);
        let waits = RefCell::new(Vec::new());
        let got = start_with_retry(
            || { tries.set(tries.get() + 1); if tries.get() < 4 { Err("held by a scan") } else { Ok(7) } },
            || false,
            |d| waits.borrow_mut().push(d.as_secs()),
        );
        assert_eq!(got, Ok(7));
        assert_eq!(*waits.borrow(), vec![5, 10, 20]);
    }

    #[test]
    fn quitting_stops_the_retries() {
        let tries = Cell::new(0);
        let got: Result<(), &str> = start_with_retry(|| { tries.set(tries.get() + 1); Err("no") }, || tries.get() >= 2, |_| {});
        assert!(got.is_err());
        assert_eq!(tries.get(), 2);
    }
}
