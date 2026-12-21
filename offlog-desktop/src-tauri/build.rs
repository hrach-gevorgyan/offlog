// Every command in lib.rs's generate_handler!. Declared here, a window may call
// only those its file in capabilities/ allows; left out, any window may.
const COMMANDS: &[&str] = &[
    "get_sync_info",
    "get_device_name",
    "is_debug_build",
    "generate_pairing_code",
    "cancel_pairing_code",
    "reset_sync_data",
    "stop_sync_server",
    "show_main_window",
    "show_main_window_at_start",
    "save_window_state",
    "quit_now",
    "get_global_shortcut_enabled",
    "set_global_shortcut_enabled",
    "open_quick_add",
    "show_quick_add",
    "size_quick_add",
    "hide_quick_add",
    "send_task_notification",
    "check_desktop_notification_setting",
    "open_web_link",
    "open_attachment",
    "get_detected_other_hosts",
    "get_sync_data_set_aside",
    "store_sync_secret",
    "get_sync_secret",
    "set_snap_overlay",
    "get_diagnostics",
    "get_start_with_windows",
    "set_start_with_windows",
    "get_region",
];

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)))
        .expect("tauri-build failed");
}
