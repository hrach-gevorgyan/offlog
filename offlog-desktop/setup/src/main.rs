#![cfg_attr(not(test), windows_subsystem = "windows")]
// Offlog's installer and uninstaller window. Packed with the plain installer
// (scripts/pack-setup.cjs) it installs; the bare copy in Offlog's folder
// uninstalls.
mod engine;

use serde_json::{json, Value};
use std::{env, path::{Path, PathBuf}, process::{exit, Command}, thread, time::Duration};
use tao::{dpi::LogicalSize, event::{Event, WindowEvent}, event_loop::{ControlFlow, EventLoopBuilder}, platform::windows::{IconExtWindows, WindowBuilderExtWindows}, window::{Icon, WindowBuilder}};
use wry::{NewWindowResponse, WebContext, WebViewBuilder};

const UI: &str = include_str!(concat!(env!("OUT_DIR"), "/ui.html"));

enum Msg { Ipc(Value), Js(String), Show }

fn newer(v: &str) -> std::cmp::Ordering {
    match (semver::Version::parse(v), semver::Version::parse(engine::VERSION)) { (Ok(a), Ok(b)) => a.cmp(&b), _ => std::cmp::Ordering::Less }
}

fn state(uninstall_dir: Option<&Path>) -> Value {
    let found = engine::installed();
    let mode = match (&uninstall_dir, &found) {
        (Some(_), _) => "uninstall",
        (_, None) => "install",
        (_, Some(f)) => match newer(&f.version) { std::cmp::Ordering::Less => "update", std::cmp::Ordering::Equal => "reinstall", std::cmp::Ordering::Greater => "newer" },
    };
    let dir = uninstall_dir.map(PathBuf::from).or(found.as_ref().map(|f| f.dir.clone())).unwrap_or_else(engine::default_dir);
    json!({ "mode": mode, "installed": found.map(|f| f.version), "dir": dir, "free": engine::free_bytes(&dir), "running": engine::running(&dir) })
}

// The app's folder can't be emptied by a program running from it, so the
// uninstaller works from a temporary copy.
fn relocate() -> ! {
    let me = env::current_exe().unwrap_or_else(|_| exit(1));
    let dir = me.parent().map(PathBuf::from).unwrap_or_else(|| exit(1));
    let args: Vec<String> = env::args().skip(1).collect();
    // Another installer or a script asking for a quiet uninstall.
    if args.iter().any(|a| a == "/S" || a == "/P" || a.starts_with("_?=")) {
        let code = Command::new(dir.join("uninstall.exe")).args(args).status().ok().and_then(|s| s.code());
        exit(code.unwrap_or(1));
    }
    let copy = engine::temp_dir().map(|d| d.join("uninstall-offlog.exe"));
    let started = copy.and_then(|c| { std::fs::copy(&me, &c)?; Command::new(c).arg("--uninstall").arg(&dir).spawn() });
    exit(if started.is_ok() { 0 } else { 1 })
}

// A quiet install: the window's recommended options, an update keeping its
// folder and choices, never a downgrade, and Offlog not opened afterwards.
// Exit code 0 installed, 1 failed, 2 a newer Offlog is already there.
fn quiet(dir: Option<PathBuf>) -> ! {
    let found = engine::installed();
    if found.as_ref().is_some_and(|f| newer(&f.version) == std::cmp::Ordering::Greater) { exit(2); }
    let o = engine::Options { fresh: found.is_none(), dir: found.map(|f| f.dir).or(dir).unwrap_or_else(engine::default_dir), desktop: true, startup: true, quick: true };
    exit(if engine::unpack().ok().is_some_and(|s| engine::install(&o, &s).is_ok()) { 0 } else { 1 })
}

// No WebView2 (an old or stripped Windows): the plain installer's own window
// brings it along.
fn plain(uninstall_dir: Option<&Path>) -> ! {
    let run = match uninstall_dir { Some(d) => Command::new(d.join("uninstall.exe")).spawn(), None => engine::unpack().and_then(|p| Command::new(p).spawn()) };
    exit(if run.is_ok() { 0 } else { 1 })
}

fn main() {
    engine::sweep();
    let args: Vec<String> = env::args().collect();
    let uninstall_dir = (args.get(1).map(String::as_str) == Some("--uninstall")).then(|| args.get(2).map(PathBuf::from)).flatten();
    let packed = engine::payload().is_some();
    if uninstall_dir.is_none() && !packed { relocate(); }
    if uninstall_dir.is_none() && let Some(dir) = engine::silent(&args[1..]) { quiet(dir); }
    // Only a folder that really is Offlog's.
    if uninstall_dir.as_ref().is_some_and(|d| !d.join("uninstall.exe").exists()) { exit(1); }
    if wry::webview_version().is_err() { plain(uninstall_dir.as_deref()); }

    let event_loop = EventLoopBuilder::<Msg>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    // A small or zoomed screen gets a smaller window; its page scrolls.
    let room = event_loop.primary_monitor().map(|m| m.size().to_logical::<f64>(m.scale_factor())).unwrap_or(LogicalSize::new(860.0, 628.0));
    let size = LogicalSize::new(860f64.min(room.width - 16.0), 580f64.min(room.height - 48.0));
    let window = match WindowBuilder::new()
        .with_title(if uninstall_dir.is_some() { "Uninstall Offlog" } else { "Offlog Setup" })
        .with_inner_size(size).with_window_icon(Icon::from_resource(1, None).ok()).with_resizable(false).with_decorations(false)
        .with_undecorated_shadow(true).with_visible(false)
        .build(&event_loop) { Ok(w) => w, Err(_) => plain(uninstall_dir.as_deref()) };
    if let Some(m) = window.current_monitor() {
        let (s, w) = (m.size(), window.outer_size());
        window.set_outer_position(tao::dpi::PhysicalPosition::new(m.position().x + (s.width as i32 - w.width as i32) / 2, m.position().y + (s.height as i32 - w.height as i32) / 2));
    }

    let mut ctx = WebContext::new(engine::temp_dir().ok().map(|d| d.join("webview")));
    let to_main = proxy.clone();
    let first = state(uninstall_dir.as_deref());
    let webview = WebViewBuilder::new_with_web_context(&mut ctx)
        .with_devtools(cfg!(debug_assertions)).with_hotkeys_zoom(false)
        .with_initialization_script(format!("window.SETUP={};addEventListener('contextmenu',e=>e.preventDefault());", first))
        .with_html(UI)
        .with_navigation_handler(|url| url.starts_with("about:") || url.starts_with("data:"))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_ipc_handler(move |r| { if let Ok(v) = serde_json::from_str(r.body()) { let _ = to_main.send_event(Msg::Ipc(v)); } })
        .build(&window);
    let Ok(webview) = webview else { plain(uninstall_dir.as_deref()) };

    // The page shows the window once it is painted; if it never says so, an
    // invisible installer would look like nothing happened.
    let late = proxy.clone();
    thread::spawn(move || { thread::sleep(Duration::from_secs(4)); let _ = late.send_event(Msg::Show); });

    let mut busy = false;
    let mut seen = false;
    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } if !busy => *flow = ControlFlow::Exit,
            Event::UserEvent(Msg::Show) => if !seen { seen = true; window.set_visible(true); window.set_focus(); },
            Event::UserEvent(Msg::Js(js)) => { busy = false; let _ = webview.evaluate_script(&js); }
            Event::UserEvent(Msg::Ipc(m)) => {
                let on = |k: &str| m[k].as_bool().unwrap_or(false);
                let dir = || PathBuf::from(m["dir"].as_str().unwrap_or_default());
                match m["do"].as_str().unwrap_or_default() {
                    "ready" => { let _ = proxy.send_event(Msg::Show); }
                    "drag" => { let _ = window.drag_window(); }
                    "min" => window.set_minimized(true),
                    "close" if !busy => *flow = ControlFlow::Exit,
                    "check" => { let _ = webview.evaluate_script(&format!("checked({})", state(uninstall_dir.as_deref()))); }
                    "browse" => if let Some(p) = rfd::FileDialog::new().set_parent(&window).pick_folder() {
                        let d = engine::own_folder(&p);
                        let _ = webview.evaluate_script(&format!("folder({})", json!({ "dir": d, "free": engine::free_bytes(&d) })));
                    },
                    "install" if !busy && packed => {
                        busy = true;
                        let found = engine::installed();
                        let o = engine::Options { dir: found.as_ref().map(|f| f.dir.clone()).unwrap_or_else(dir), desktop: on("desktop"), startup: on("startup"), quick: on("quick"), fresh: found.is_none() };
                        let p = proxy.clone();
                        thread::spawn(move || { let r = engine::unpack().map_err(|_| "Could not unpack Offlog. Please try again.".to_string()).and_then(|s| engine::install(&o, &s)); let _ = p.send_event(Msg::Js(format!("finished({})", json!(r.err())))); });
                    }
                    "uninstall" if !busy => if let Some(d) = uninstall_dir.clone().or_else(|| engine::installed().map(|f| f.dir)) {
                        busy = true;
                        let (p, del) = (proxy.clone(), on("delete"));
                        thread::spawn(move || { let r = engine::uninstall(&d, del); let _ = p.send_event(Msg::Js(format!("finished({})", json!(r.err())))); });
                    },
                    "launch" => { if let Some(f) = engine::installed() { let _ = engine::launch(&f.dir); } *flow = ControlFlow::Exit; }
                    _ => {}
                }
            }
            _ => {}
        }
    });
}
