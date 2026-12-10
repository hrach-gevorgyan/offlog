use tauri::Emitter;

// Every desktop reminder is built here with tauri-winrt-notification; the
// app has no notification plugin. Its Toast::on_activated is what gets a
// click or a Done/Snooze press back to the frontend, as the
// 'notification-action' event.
//
// That callback lives only as long as this process, and Windows can't
// relaunch the app for a toast clicked from the notification list (no COM
// activator is registered). The Reminder scenario keeps the toast on screen
// until the user acts on it, so the press reaches the running app instead of
// a toast that slid into the list and went dead.
#[tauri::command]
pub(crate) fn send_task_notification(app: tauri::AppHandle, title: String, body: String, task_id: String) -> Result<(), String> {
    use tauri_winrt_notification::{Scenario, Toast};
    let app_id = app.config().identifier.clone();
    let emit_id = task_id.clone();
    Toast::new(&app_id)
        .title(&title)
        .text1(&body)
        .scenario(Scenario::Reminder)
        .add_button("Done", "done")
        .add_button("Snooze 1h", "snooze")
        .add_button("Tomorrow", "tomorrow")
        .on_activated(move |action| {
            let action_id = action.unwrap_or_default();
            let _ = app.emit("notification-action", (action_id, emit_id.clone()));
            Ok(())
        })
        .show()
        .map_err(|e| format!("failed to show notification: {e}"))
}

// Windows still accepts a toast when Offlog's notifications are switched
// off and just doesn't show it, so the frontend reads the real per-app
// toggle here, via WinRT -- the same setting the user flips under
// Settings > Notifications -- before firing a reminder. Any query failure (unregistered
// AUMID, non-Windows target, API unavailable) falls back to `true`, same
// as the frontend's prior always-granted assumption -- an unreadable
// setting shouldn't regress a working install to "blocked".
#[tauri::command]
pub(crate) fn check_desktop_notification_setting(app: tauri::AppHandle) -> bool {
    use windows::UI::Notifications::{NotificationSetting, ToastNotificationManager};
    use windows::core::HSTRING;
    let app_id = app.config().identifier.clone();
    (|| -> windows::core::Result<bool> {
        let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))?;
        Ok(notifier.Setting()? == NotificationSetting::Enabled)
    })()
    .unwrap_or(true)
}
