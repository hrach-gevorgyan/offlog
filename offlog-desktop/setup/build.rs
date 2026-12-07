// Builds the one HTML page Setup shows (text, font and logo inside it, so it
// needs no network) and stamps the exe's icon, details and manifest.
use std::{env, fs, path::Path};

fn between<'a>(s: &'a str, from: &str, to: &str) -> &'a str {
    let s = s.split_once(from).map_or("", |x| x.1);
    s.split_once(to).map_or(s, |x| x.0)
}
fn esc(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;") }

fn base64(b: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { T[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

fn main() {
    let root = Path::new("../..");
    let read = |p: &str| {
        let f = root.join(p);
        println!("cargo:rerun-if-changed={}", f.display());
        fs::read_to_string(&f).unwrap_or_else(|e| panic!("{}: {e}", f.display())).replace("\r\n", "\n")
    };
    println!("cargo:rerun-if-changed=ui.html");
    println!("cargo:rerun-if-env-changed=OFFLOG_SETUP_TEST");

    let conf: serde_json::Value = serde_json::from_str(&read("offlog-desktop/src-tauri/tauri.conf.json")).unwrap();
    let version = conf["version"].as_str().unwrap().to_string();

    // A test build installs beside the real Offlog and shares nothing with it.
    let test = env::var("OFFLOG_SETUP_TEST").is_ok();
    let (product, id) = if test { ("OfflogSetupTest", "com.offlog.setuptest") } else { ("Offlog", "com.offlog.app") };
    println!("cargo:rustc-env=PRODUCT={product}");
    println!("cargo:rustc-env=BUNDLE_ID={id}");
    println!("cargo:rustc-env=APP_VERSION={version}");

    // This version's release notes, as the headings and bullets they are.
    let notes_md = read("docs/release-notes.md");
    let entry = between(&notes_md, &format!("\n## v{version}\n"), "\n## v");
    assert!(!entry.is_empty(), "docs/release-notes.md has no entry for {version}");
    let mut notes = String::new();
    for l in entry.lines() {
        if l.starts_with("### In short") { continue; }
        if let Some(h) = l.strip_prefix("### ") { notes += &format!("<h4>{}</h4>", esc(h)); }
        else if let Some(t) = l.strip_prefix("- ") { notes += &format!("<p class=\"li\">{}</p>", esc(t)); }
        else if !l.trim().is_empty() { notes += &format!("<p>{}</p>", esc(l)); }
    }
    let license: String = read("LICENSE").split("\n\n").map(|p| format!("<p>{}</p>", esc(&p.replace('\n', " ")))).collect();

    let mark_ts = read("offlog-app/src/lib/shared/mark.ts");
    let paths: Vec<&str> = mark_ts.split('"').filter(|s| s.starts_with('M')).collect();
    assert!(!paths.is_empty(), "no logo paths in mark.ts");
    let font = root.join("offlog-app/public/fonts/HankenGrotesk-variable.woff2");
    println!("cargo:rerun-if-changed={}", font.display());

    let html = fs::read_to_string("ui.html").unwrap()
        .replace("{{FONT}}", &base64(&fs::read(font).unwrap()))
        .replace("{{PATHS}}", &serde_json::to_string(&paths).unwrap())
        .replace("{{NOTES}}", &notes)
        .replace("{{LICENSE}}", &license)
        .replace("{{VERSION}}", &version);
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("ui.html"), html).unwrap();

    let mut res = tauri_winres::WindowsResource::new();
    println!("cargo:rerun-if-changed=../src-tauri/icons/icon.ico");
    res.set_icon("../src-tauri/icons/icon.ico")
        .set("ProductName", "Offlog").set("FileDescription", "Offlog Setup").set("CompanyName", "Offlog")
        .set("LegalCopyright", "© 2026 Offlog").set("FileVersion", &version).set("ProductVersion", &version)
        // asInvoker: without it Windows asks for an administrator for any file
        // with "setup" in its name.
        .set_manifest(r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
<trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo>
<dependency><dependentAssembly><assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/></dependentAssembly></dependency>
<application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings><dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness></windowsSettings></application>
<compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/></application></compatibility>
</assembly>"#);
    res.compile().unwrap();
}
