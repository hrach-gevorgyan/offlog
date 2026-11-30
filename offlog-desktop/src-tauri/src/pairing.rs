// Pairing handshake — getting real credentials onto a phone safely, without
// ever putting them on the wire in the clear over mDNS (discovery.rs
// carries only the sync server's uuid — never credentials).
//
// Threat model: a same-Wi-Fi handshake between two devices one person
// owns. A short-lived, single-use, human-read code is the intended level
// of security here, not TLS/PKI.
//
// The code itself never crosses the network, and neither does the
// credential response in the clear: both are challenge-response'd through
// PBKDF2 key stretching keyed by the code. Anyone holding one proof -- an
// eavesdropper on the exchange, or a fake host the phone was tricked into
// pairing with, which never meets this side's expiry or guess limit -- can
// test codes offline, so the code's length is what protects the sync
// password and key. It must stay at 50 bits or more: six digits fall in
// about a minute on one GPU even at 210k rounds.
use crate::sync_host::SyncHostInfo;
use tauri::Emitter;
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use pbkdf2::pbkdf2_hmac_array;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tiny_http::{Response, Server};

const CODE_TTL: Duration = Duration::from_secs(5 * 60);
// Failed guesses are capped per generated code. Without a cap, a LAN
// attacker could submit unlimited sequential guesses against the code
// inside the TTL window. This bounds any *online* (live
// request-by-request) brute-force attempt to a handful of tries, with no
// rate-limiting machinery needed. It does not bound an *offline* attempt
// against a captured exchange — see the module comment.
const MAX_ATTEMPTS: u32 = 8;

// Deliberately below OWASP's storage-grade 600k -- this runs synchronously
// in the pairing request path (a human is watching a spinner), not a
// background job, so the cost has to stay imperceptible on the legitimate
// path while still meaningfully taxing an offline brute-force attempt
// that has to pay it once per candidate code.
const PBKDF2_ROUNDS: u32 = 210_000;

// Crockford base32: no I, L, O or U, so nothing reads as another
// character; the phone maps those back (discovery.ts normalizePairingCode).
// 10 characters are 50 bits. 256 is a multiple of 32, so `% 32` is unbiased.
const CODE_ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LEN: usize = 10;

struct PendingCode {
    code: String,
    expires_at: Instant,
    attempts: u32,
}

pub struct PairingState {
    pending: Mutex<Option<PendingCode>>,
    info: SyncHostInfo,
}

impl PairingState {
    pub fn new(info: SyncHostInfo) -> Self {
        Self { pending: Mutex::new(None), info }
    }

    // A panic while the lock was held must not leave every later pairing
    // panicking on a poisoned mutex; the state itself is always consistent.
    fn lock(&self) -> std::sync::MutexGuard<'_, Option<PendingCode>> {
        self.pending.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// True while a code is on screen and can still be used. Outside that
    /// window a request is turned away before a handler thread exists, so a
    /// client that stalls its body can't pin threads between pairings.
    fn has_live_code(&self) -> bool {
        self.lock().as_ref().is_some_and(|p| p.expires_at > Instant::now())
    }

    /// Generates a new code, replacing (invalidating) any
    /// previous one. Single-use: consumed by the first successful
    /// /pair request, same as an expired one, so a stale code left
    /// showing on screen can't be reused after someone's already
    /// paired with it.
    pub fn generate_code(&self) -> String {
        let code: String = (0..CODE_LEN).map(|_| CODE_ALPHABET[(rand::random::<u8>() % 32) as usize] as char).collect();
        let mut pending = self.lock();
        *pending = Some(PendingCode { code: code.clone(), expires_at: Instant::now() + CODE_TTL, attempts: 0 });
        code
    }

    /// Verifies `proof` against the pending code without ever seeing the
    /// client's copy of the code itself, and returns the still-pending
    /// code on success (needed by the caller to derive the response
    /// encryption key -- kept out of this function so the mutex isn't
    /// held across the AES-GCM work).
    fn try_consume(&self, nonce: &[u8], proof: &[u8]) -> Option<String> {
        let mut pending = self.lock();
        let Some(p) = pending.as_mut() else { return None };
        if p.expires_at <= Instant::now() {
            *pending = None;
            return None;
        }
        let expected = derive_key(&p.code, nonce, b"auth");
        // Constant-time compare -- a timing side-channel here would leak
        // how many leading bytes of a guess were right, cheapening the
        // exact brute-force this whole scheme exists to slow down.
        if ct_eq(&expected, proof) {
            let code = p.code.clone();
            *pending = None; // single-use
            return Some(code);
        }
        p.attempts += 1;
        if p.attempts >= MAX_ATTEMPTS {
            *pending = None; // brute-force lockout -- a fresh code must be generated
        }
        None
    }
}

// A tiny constant-time byte-equality check -- avoiding a full `subtle`
// crate dependency for one comparison. A length mismatch (which can't
// happen here -- both sides are fixed 32-byte PBKDF2 outputs) short-
// circuits before the constant-time loop, which is fine: length alone
// isn't secret.
fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// PBKDF2-HMAC-SHA256(code, nonce||tag) -- `tag` domain-separates the
/// auth key from the encryption key so a leaked/observed auth proof can't
/// be reused to derive the encryption key, even though both come from the
/// same code+nonce pair.
fn derive_key(code: &str, nonce: &[u8], tag: &[u8]) -> [u8; 32] {
    let mut salt = Vec::with_capacity(nonce.len() + tag.len());
    salt.extend_from_slice(nonce);
    salt.extend_from_slice(tag);
    pbkdf2_hmac_array::<Sha256, 32>(code.as_bytes(), &salt, PBKDF2_ROUNDS)
}

#[derive(Deserialize)]
struct PairRequest {
    // Both base64-encoded. `nonce` is fresh per attempt (the client
    // generates it), `proof` is PBKDF2(code, nonce||"auth") -- the code
    // itself is never sent.
    nonce: String,
    proof: String,
    /// The client's pairing protocol; absent from apps before the sync key.
    #[serde(default)]
    v: u32,
}

/// 2: the client reads `key` from the reply. An older app would ignore it
/// and sync readable documents to a database nothing else reads.
/// 3: the client accepts the 10-character code; an older one only lets
/// the user type six digits. Either is turned away (426) before its code
/// or attempts are spent.
const PAIRING_VERSION: u32 = 3;
fn accepts_client(v: u32) -> bool { v >= PAIRING_VERSION }

#[derive(Serialize)]
struct PairResponse<'a> {
    port: u16,
    user: &'a str,
    password: &'a str,
    uuid: &'a str,
    /// The sync key (sync_host.rs). Only ever sent inside this encrypted reply.
    key: &'a str,
}

#[derive(Serialize)]
struct PairEnvelope {
    // AES-256-GCM, key = PBKDF2(code, nonce||"enc"). The client already
    // has `code` (typed by the user) and `nonce` (it generated the
    // request), so it can derive the same key without either travelling
    // on the wire.
    iv: String,
    ciphertext: String,
}

fn encrypt_response(code: &str, nonce: &[u8], payload: &PairResponse) -> Option<PairEnvelope> {
    let key_bytes = derive_key(code, nonce, b"enc");
    let cipher = Aes256Gcm::new(&Key::<Aes256Gcm>::from(key_bytes));
    // A fresh random IV per response -- reusing the encryption *key*
    // across pair attempts never happens anyway (each code, and so each
    // key, is single-use), but a random IV costs nothing and rules out
    // ever relying on that for GCM's nonce-reuse requirement.
    let mut iv_bytes = [0u8; 12];
    for b in iv_bytes.iter_mut() {
        *b = rand::random::<u8>();
    }
    let json = serde_json::to_vec(payload).ok()?;
    let ciphertext = cipher.encrypt(&Nonce::from(iv_bytes), json.as_ref()).ok()?;
    Some(PairEnvelope { iv: BASE64.encode(iv_bytes), ciphertext: BASE64.encode(ciphertext) })
}

/// Runs the one-endpoint pairing HTTP server on its own thread for the
/// app's lifetime. `POST /pair` with a JSON `{nonce, proof}` body is the
/// only route -- anything else, or a wrong/expired/already-used proof,
/// gets a bare 403 with no distinguishing detail (don't leak whether a
/// proof was "close" or "expired" vs. "never existed").
pub fn spawn_server(state: Arc<PairingState>, uuid: String, app_handle: tauri::AppHandle) -> std::io::Result<u16> {
    let server = Server::http("0.0.0.0:0")
        .map_err(|e| std::io::Error::other(format!("failed to bind pairing server: {e}")))?;
    let port = server.server_addr().to_ip().map(|a| a.port()).unwrap_or(0);

    // Each request on its own thread, so a client that never finishes its
    // body cannot stall pairing for everyone else; the cap bounds how many
    // such clients can hold a thread at once. tiny_http has no read timeout,
    // so a client that stalls mid-body would hold its slot forever and, after
    // MAX_IN_FLIGHT of them, refuse every pairing until restart: a watchdog
    // gives the slot back after REQUEST_DEADLINE. The stuck thread itself
    // stays blocked until the socket dies.
    let in_flight = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    std::thread::spawn(move || {
        for request in server.incoming_requests() {
            use std::sync::atomic::Ordering;
            if !state.has_live_code() {
                let _ = request.respond(Response::empty(403).with_header(cors_header()));
                continue;
            }
            if in_flight.load(Ordering::SeqCst) >= MAX_IN_FLIGHT {
                let _ = request.respond(Response::empty(503).with_header(cors_header()));
                continue;
            }
            let slot = Slot::take(in_flight.clone());
            let (state, uuid, app_handle) = (state.clone(), uuid.clone(), app_handle.clone());
            let watchdog = slot.clone();
            std::thread::spawn(move || {
                std::thread::sleep(REQUEST_DEADLINE);
                watchdog.release();
            });
            std::thread::spawn(move || {
                handle_pair_request(request, &state, &uuid, &app_handle);
                slot.release();
            });
        }
    });

    Ok(port)
}

const MAX_BODY: usize = 4096;
const MAX_IN_FLIGHT: usize = 8;
// A real pairing body is ~200 bytes and arrives in milliseconds.
const REQUEST_DEADLINE: std::time::Duration = std::time::Duration::from_secs(10);

// One request's share of the in-flight count. Released by whichever comes
// first, the handler finishing or the deadline; never twice.
#[derive(Clone)]
struct Slot {
    in_flight: Arc<std::sync::atomic::AtomicUsize>,
    released: Arc<std::sync::atomic::AtomicBool>,
}

impl Slot {
    fn take(in_flight: Arc<std::sync::atomic::AtomicUsize>) -> Self {
        in_flight.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        Slot { in_flight, released: Arc::new(std::sync::atomic::AtomicBool::new(false)) }
    }

    fn release(&self) {
        if !self.released.swap(true, std::sync::atomic::Ordering::SeqCst) {
            self.in_flight.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
        }
    }
}
// Outcome logging only: never log the code, proof, nonce or anything from
// the request body or response.
static REJECTED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

// Every response must carry Access-Control-Allow-Origin, including the
// error ones. A WebView's fetch() silently rejects a cross-origin
// response with no CORS header, surfacing as a bare "Failed to fetch"
// indistinguishable from the host being unreachable; curl doesn't
// enforce CORS, so manual testing won't catch a missing header.
//
// `*` is deliberate and safe here: no credentials or cookies are
// involved, and the secret protecting this endpoint is the pairing
// code itself (via the proof), not origin-based access control.
// OPTIONS is answered defensively in case a WebView/fetch combination
// sends a preflight.
fn cors_header() -> tiny_http::Header {
    tiny_http::Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap()
}

fn handle_pair_request(mut request: tiny_http::Request, state: &PairingState, uuid: &str, app_handle: &tauri::AppHandle) {
    if request.method() == &tiny_http::Method::Options {
        let response = Response::empty(204)
            .with_header(cors_header())
            .with_header(tiny_http::Header::from_bytes(&b"Access-Control-Allow-Methods"[..], &b"POST"[..]).unwrap())
            .with_header(tiny_http::Header::from_bytes(&b"Access-Control-Allow-Headers"[..], &b"Content-Type"[..]).unwrap());
        let _ = request.respond(response);
        return;
    }
    if request.method() != &tiny_http::Method::Post || request.url() != "/pair" {
        let _ = request.respond(Response::empty(404).with_header(cors_header()));
        return;
    }
    // The real body is about 200 bytes; a larger one is refused before
    // reading, and the read is capped either way.
    if request.body_length().is_some_and(|n| n > MAX_BODY) {
        let _ = request.respond(Response::empty(413).with_header(cors_header()));
        return;
    }
    let mut body = String::new();
    if std::io::Read::read_to_string(&mut std::io::Read::take(request.as_reader(), MAX_BODY as u64), &mut body).is_err() {
        let _ = request.respond(Response::empty(400).with_header(cors_header()));
        return;
    }
    let parsed: Option<PairRequest> = serde_json::from_str(&body).ok();
    let decoded = parsed.and_then(|p| {
        let nonce = BASE64.decode(&p.nonce).ok()?;
        let proof = BASE64.decode(&p.proof).ok()?;
        Some((nonce, proof, p.v))
    });
    let Some((nonce, proof, v)) = decoded else {
        let _ = request.respond(Response::empty(400).with_header(cors_header()));
        return;
    };
    if !accepts_client(v) {
        log::warn!("pairing: refused an app too old for encrypted sync");
        // The old app can only show its generic error, so the PC says why.
        let _ = app_handle.emit("pairing-refused-old-app", ());
        let _ = request.respond(Response::empty(426).with_header(cors_header()));
        return;
    }
    let Some(code) = state.try_consume(&nonce, &proof) else {
        let rejected = REJECTED.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
        log::warn!("pairing: request rejected ({rejected} rejected since start)");
        let _ = request.respond(Response::empty(403).with_header(cors_header()));
        return;
    };
    log::info!("pairing: succeeded");
    // Fired the instant the handshake itself succeeds, before the
    // response even goes out: it is the PC's only direct signal that
    // pairing finished. Polling getDeviceLastSeen() alone would leave
    // the PC screen stuck on the code until the phone writes a doc of
    // its own. This doesn't carry the phone's device name (not known
    // until it syncs a doc) -- the frontend's poll resolves that
    // separately.
    let _ = app_handle.emit("pairing-succeeded", ());
    let payload = PairResponse {
        port: state.info.port,
        user: &state.info.user,
        password: &state.info.password,
        uuid,
        key: &state.info.key,
    };
    let Some(envelope) = encrypt_response(&code, &nonce, &payload) else {
        let _ = request.respond(Response::empty(500).with_header(cors_header()));
        return;
    };
    let json = serde_json::to_string(&envelope).unwrap_or_default();
    let response = Response::from_string(json)
        .with_header(tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
        .with_header(cors_header());
    let _ = request.respond(response);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_slot_is_given_back_once_whether_the_handler_or_the_deadline_comes_first() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let in_flight = Arc::new(AtomicUsize::new(0));
        let a = Slot::take(in_flight.clone());
        let b = Slot::take(in_flight.clone());
        assert_eq!(in_flight.load(Ordering::SeqCst), 2);
        let watchdog = a.clone();
        watchdog.release(); // the deadline passes first
        a.release(); // the stalled handler finally ends
        assert_eq!(in_flight.load(Ordering::SeqCst), 1);
        b.release();
        assert_eq!(in_flight.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn derive_key_is_deterministic_and_domain_separated() {
        let code = "482913";
        let nonce = [1u8; 16];
        assert_eq!(derive_key(code, &nonce, b"auth"), derive_key(code, &nonce, b"auth"));
        // The whole point of the "auth" vs "enc" tag: knowing one must not
        // hand over the other, even from the identical code+nonce.
        assert_ne!(derive_key(code, &nonce, b"auth"), derive_key(code, &nonce, b"enc"));
        // A different nonce (a replayed/observed proof from a previous
        // attempt) must not validate against a fresh one.
        assert_ne!(derive_key(code, &nonce, b"auth"), derive_key(code, &[2u8; 16], b"auth"));
        assert_ne!(derive_key(code, &nonce, b"auth"), derive_key("000000", &nonce, b"auth"));
    }

    // The tests above only prove derive_key() is self-consistent: a crate
    // bump that changed its output would keep every one of them green
    // while silently breaking pairing against any phone, since the JS side
    // derives the same bytes independently. This pins the actual bytes
    // against the exact fixture tests/discovery.test.ts checks its own
    // WebCrypto implementation with, so the cross-language contract
    // fails loudly from whichever side drifts first.
    #[test]
    fn derive_key_matches_the_javascript_sides_fixture_byte_for_byte() {
        let auth_proof = BASE64
            .decode("UP+xg803OQQ1jqjCLNJKRNj7DPaZO6Y1wgbaM3/edQA=")
            .unwrap();
        assert_eq!(derive_key("482913", &[1u8; 16], b"auth").as_slice(), auth_proof.as_slice());
    }

    #[test]
    fn ct_eq_matches_standard_equality_without_early_exit() {
        assert!(ct_eq(b"identical", b"identical"));
        assert!(!ct_eq(b"different", b"differfnt"));
        assert!(!ct_eq(b"short", b"longer than that"));
    }

    // encrypt_response()'s counterpart isn't exercised here via
    // spawn_server (no HTTP round-trip in a unit test) -- this proves the
    // primitive itself: the key the legitimate client derives (same
    // code+nonce, tag "enc") decrypts what the server encrypted, and a
    // key derived from any other code does not. This is exactly what
    // discovery.ts's deriveBits()+crypto.subtle.decrypt() do on the other
    // side of the wire. Cross-language compatibility (this ciphertext
    // format decrypting under WebCrypto's AES-GCM) has no automated
    // test; a change to encrypt_response() needs a manual check against
    // the JS side.
    #[test]
    fn encrypt_response_round_trips_under_the_matching_key_only() {
        let code = "482913";
        let nonce = [1u8; 16];
        let payload = PairResponse { port: 25984, user: "offlog", password: "s3cr3t-pw", uuid: "test-uuid", key: "c3luYy1rZXk=" };
        let envelope = encrypt_response(code, &nonce, &payload).unwrap();

        let key_bytes = derive_key(code, &nonce, b"enc");
        let cipher = Aes256Gcm::new(&Key::<Aes256Gcm>::from(key_bytes));
        let iv = BASE64.decode(&envelope.iv).unwrap();
        let ciphertext = BASE64.decode(&envelope.ciphertext).unwrap();
        let nonce_iv = Nonce::try_from(iv.as_slice()).unwrap();
        let plaintext = cipher.decrypt(&nonce_iv, ciphertext.as_ref()).unwrap();
        let decoded: serde_json::Value = serde_json::from_slice(&plaintext).unwrap();
        assert_eq!(decoded["port"], 25984);
        assert_eq!(decoded["user"], "offlog");
        assert_eq!(decoded["password"], "s3cr3t-pw");
        assert_eq!(decoded["key"], "c3luYy1rZXk=");

        let wrong_key = derive_key("000000", &nonce, b"enc");
        let wrong_cipher = Aes256Gcm::new(&Key::<Aes256Gcm>::from(wrong_key));
        assert!(wrong_cipher.decrypt(&nonce_iv, ciphertext.as_ref()).is_err());
    }

    #[test]
    fn try_consume_locks_out_after_max_attempts_and_is_single_use() {
        let state = PairingState::new(SyncHostInfo { port: 1, user: "u".into(), password: "p".into(), key: "k".into() });
        let code = state.generate_code();
        let nonce = [3u8; 16];
        let wrong_proof = derive_key("000000", &nonce, b"auth");

        for _ in 0..MAX_ATTEMPTS {
            assert!(state.try_consume(&nonce, &wrong_proof).is_none());
        }
        // The code is now locked out even though it was never actually
        // guessed correctly.
        let right_proof = derive_key(&code, &nonce, b"auth");
        assert!(state.try_consume(&nonce, &right_proof).is_none());

        // A fresh code is unlocked and works once...
        let code2 = state.generate_code();
        let right_proof2 = derive_key(&code2, &nonce, b"auth");
        assert_eq!(state.try_consume(&nonce, &right_proof2).as_deref(), Some(code2.as_str()));
        // ...and is consumed: the same correct proof doesn't work twice.
        assert!(state.try_consume(&nonce, &right_proof2).is_none());
    }

    #[test]
    fn a_code_is_live_only_until_it_is_used_or_expires() {
        let state = PairingState::new(SyncHostInfo { port: 1, user: "u".into(), password: "p".into(), key: "k".into() });
        assert!(!state.has_live_code());
        let code = state.generate_code();
        assert!(state.has_live_code());
        let nonce = [5u8; 16];
        assert!(state.try_consume(&nonce, &derive_key(&code, &nonce, b"auth")).is_some());
        assert!(!state.has_live_code());
        state.generate_code();
        state.lock().as_mut().unwrap().expires_at = Instant::now();
        assert!(!state.has_live_code());
    }

    #[test]
    fn codes_are_ten_unambiguous_characters_and_vary() {
        let state = PairingState::new(SyncHostInfo { port: 1, user: "u".into(), password: "p".into(), key: "k".into() });
        let a = state.generate_code();
        let b = state.generate_code();
        assert_eq!(a.len(), CODE_LEN);
        assert!(a.bytes().all(|c| CODE_ALPHABET.contains(&c)));
        assert_ne!(a, b);
    }

    #[test]
    fn an_app_from_before_the_sync_key_is_turned_away() {
        assert!(!accepts_client(0));
        assert!(!accepts_client(1));
        assert!(!accepts_client(2));
        assert!(accepts_client(3));
        let old: PairRequest = serde_json::from_str(r#"{"nonce":"bg==","proof":"cA=="}"#).unwrap();
        assert_eq!(old.v, 0);
    }
}
