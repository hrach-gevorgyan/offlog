mod autostart;
mod discovery;
mod lan_server;
mod notifications;
mod open_external;
mod page_recovery;
mod pairing;
mod quick_add;
#[cfg(windows)]
mod secure_storage;
mod shortcuts;
mod sidecar;
mod snap_layout;
#[cfg(debug_assertions)]
mod debug_capture;
mod diagnostics;
mod sync_commands;
mod sync_host;
mod tray;
mod webview_env;
mod window;

use tauri::Emitter;
#[cfg(debug_assertions)]
use tauri::Manager;
use tauri_plugin_global_shortcut::{Code, Modifiers, ShortcutState};

use window::bring_to_front;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    // setup() creates the main window itself, with Offlog's own WebView2
    // environment (webview_env.rs) and, in a debug build, its own profile.
    for w in context.config_mut().app.windows.iter_mut() {
        w.create = false;
    }
    let builder = tauri::Builder::default();
    // Must be registered FIRST (plugin docs) so a second launch is
    // rejected before it can start doing anything expensive.
    //
    // Load-bearing, not a nicety: the app is tray-resident and can be
    // running with no visible window, so relaunching from the taskbar
    // (or autostart-on-login plus one manual click) is expected. Without
    // this guard a second instance reads the same sync-host.json and
    // forks a second NyxDB sidecar onto the same port and data
    // directory, claims its own tray icon, advertises the same uuid
    // over mDNS, and replicates against the first. terminate_nyxdb()
    // can only kill the Job it owns, so quitting one instance leaves
    // the other's sidecar holding the data dir.
    //
    // Instead, a second launch surfaces the existing window and exits.
    // Release only: the lock is keyed on the identifier alone, which a
    // debug build shares, so a dev run would just surface the installed
    // app (and work against its data) instead of starting.
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        bring_to_front(app);
    }));
    builder
        .plugin(tauri_plugin_window_state::Builder::default().with_filename(window::WINDOW_STATE_FILE).with_state_flags(window::window_state_flags()).with_denylist(&[quick_add::QUICK_WINDOW]).build())
        // Backup/Export can't use a blob URL + `<a download>`: WebView2 has
        // no download manager to hand the file off to, so the download is
        // silently inert. These two give the frontend a real native
        // "Save As" dialog plus file write.
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        // tauri.conf.json's `plugins.updater` block points at a signed
        // endpoint (GitHub Releases' "latest" URL) with a pubkey from
        // `cargo tauri signer generate`; check()/download()/install() hit
        // real infrastructure. The check/download/install state machine and
        // its UI live in offlog-app's updateChecker.ts + UpdateModal.svelte.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri::plugin::Builder::<tauri::Wry>::new("own-pages").on_navigation(|_, url| window::is_own_page(url)).build())
        // The global shortcut handler only shows the window and emits an
        // event; navigation lives in the frontend (App.svelte), the same
        // split as send_task_notification's 'notification-action' event.
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app, shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                if shortcut.matches(Modifiers::CONTROL | Modifiers::ALT, Code::KeyN) {
                    let _ = app.emit("quick-add", ());
                    return;
                }
                bring_to_front(app);
                let _ = app.emit("show-dashboard", ());
            }
        }).build())
        .setup(|app| {
            // Enabled in every build, not just debug -- an installed
            // release build with no log file is undiagnosable. Don't gate
            // this on `cfg!(debug_assertions)`. tauri-plugin-log's own
            // rotation handles file growth.
            //
            // Debug builds log to Offlog-dev.log so reset-dev-env.ps1 can
            // clear dev logs without touching the installed build's
            // Offlog.log in the same folder.
            let log_builder = tauri_plugin_log::Builder::default().level(log::LevelFilter::Info);
            #[cfg(debug_assertions)]
            let log_builder = log_builder.clear_targets().targets([
                tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir { file_name: Some("Offlog-dev".into()) }),
            ]);
            app.handle().plugin(log_builder.build())?;
            open_external::clear_open_copies(app.handle());

            // The main window, made here rather than by Tauri from the config
            // (run() turns that off): it takes Offlog's own WebView2
            // environment, which keeps crash dumps on this PC. The profile is
            // Tauri's default folder, where the tasks already are; debug
            // builds get their own beside it (webview_env::profile_dir), since
            // both builds load the same tauri.localhost origin and would
            // otherwise share the installed build's IndexedDB and localStorage.
            if let Some(cfg) = app.config().app.windows.iter().find(|w| w.label == "main").cloned() {
                let profile = webview_env::profile_dir(app.handle())?;
                #[allow(unused_mut)]
                let mut main = tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)?.data_directory(profile.clone());
                #[cfg(windows)]
                {
                    let env = webview_env::create(&profile, cfg.additional_browser_args.as_deref().unwrap_or_default());
                    app.manage(webview_env::SharedEnvironment(env.clone()));
                    if let Some(env) = env { main = main.with_environment(env); }
                }
                let _main = main.build()?;
                #[cfg(windows)]
                page_recovery::watch(&_main);
            }
            #[cfg(debug_assertions)]
            debug_capture::start(app.handle().clone());

            sidecar::start(app)?;
            window::start_reveal_fallback(app);
            // Start-on-login toggle in the tray menu (tray.rs). The entry carries
            // LAUNCH_HIDDEN_ARG so a login start stays in the tray.
            autostart::install(app)?;
            tray::refresh_login_entry(app);
            window::hide_on_close(app);
            tray::build(app)?;
            shortcuts::register_at_start(app);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![sync_commands::get_sync_info, sync_commands::get_device_name, sync_commands::is_debug_build, sync_commands::generate_pairing_code, sync_commands::cancel_pairing_code, sidecar::reset_sync_data, sidecar::stop_sync_server, window::show_main_window, window::show_main_window_at_start, window::save_window_state, tray::quit_now, shortcuts::get_global_shortcut_enabled, shortcuts::set_global_shortcut_enabled, quick_add::open_quick_add, quick_add::show_quick_add, quick_add::size_quick_add, quick_add::hide_quick_add, notifications::send_task_notification, notifications::check_desktop_notification_setting, open_external::open_web_link, open_external::open_attachment, sidecar::get_detected_other_hosts, sidecar::get_sync_data_set_aside, sync_commands::store_sync_secret, sync_commands::get_sync_secret, snap_layout::set_snap_overlay, diagnostics::get_diagnostics, autostart::get_start_with_windows, autostart::set_start_with_windows])
        .build(context)
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::ExitRequested { .. } = event {
                // A graceful exit still needs the explicit Job-based
                // termination; relying on JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                // firing when the Job goes out of scope isn't reliably
                // timely on this path.
                sidecar::terminate_nyxdb(app_handle);
            }
        });
}
