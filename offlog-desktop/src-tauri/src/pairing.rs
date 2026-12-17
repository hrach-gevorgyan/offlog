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
use crate::lan_server::{self, Reply, Request};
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

    /// The code left the screen: it must not work any more.
    pub fn cancel_code(&self) {
        *self.lock() = None;
    }

    /// True while a code is on screen and can still be used.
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
        let p = pending.as_mut()?;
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

/// Answers on the local network for the app's lifetime; returns the port.
/// `POST /pair` takes a JSON `{nonce, proof}`; a wrong, expired or already
/// used proof gets a bare 403 that doesn't say which. `POST /prove` lets a
/// paired phone check this is its PC (host_proof).
pub fn spawn_server(state: Arc<PairingState>, uuid: String, app_handle: tauri::AppHandle) -> std::io::Result<u16> {
    lan_server::serve(Arc::new(move |request| match (request.method.as_str(), request.path.as_str()) {
        ("POST", "/pair") => pair(&request.body, &state, &uuid, {
            let app_handle = app_handle.clone();
            Arc::new(move |event: &'static str| { let _ = app_handle.emit(event, ()); })
        }),
        ("POST", "/prove") => prove(&request, &state.info),
        _ => Reply::empty(404),
    }))
}

// Outcome logging only: never log the code, proof, nonce or anything from
// the request body or response.
static REJECTED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

// `tell` sends an event to the PC's window; a test listens instead.
type Tell = Arc<dyn Fn(&'static str) + Send + Sync>;

fn pair(body: &str, state: &PairingState, uuid: &str, tell: Tell) -> Reply {
    if !state.has_live_code() {
        return Reply::empty(403);
    }
    let decoded = serde_json::from_str::<PairRequest>(body).ok().and_then(|p| {
        let nonce = BASE64.decode(&p.nonce).ok()?;
        let proof = BASE64.decode(&p.proof).ok()?;
        Some((nonce, proof, p.v))
    });
    let Some((nonce, proof, v)) = decoded else { return Reply::empty(400) };
    if !accepts_client(v) {
        log::warn!("pairing: refused an app too old for encrypted sync");
        // The old app can only show its generic error, so the PC says why.
        tell("pairing-refused-old-app");
        return Reply::empty(426);
    }
    let Some(code) = state.try_consume(&nonce, &proof) else {
        let rejected = REJECTED.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
        log::warn!("pairing: request rejected ({rejected} rejected since start)");
        return Reply::empty(403);
    };
    let payload = PairResponse {
        port: state.info.port,
        user: &state.info.user,
        password: &state.info.password,
        uuid,
        key: &state.info.key,
    };
    let Some(json) = encrypt_response(&code, &nonce, &payload).and_then(|e| serde_json::to_string(&e).ok()) else {
        return Reply::empty(500);
    };
    // The PC's only direct signal that pairing finished, so only once the
    // phone has been sent its answer. Polling getDeviceLastSeen() alone would
    // leave the PC screen stuck on the code until the phone writes a doc of
    // its own; that poll then finds the phone's name.
    Reply {
        sent: Some(Box::new(move || {
            log::info!("pairing: succeeded");
            tell("pairing-succeeded");
        })),
        ..Reply::json(json)
    }
}

/// Shows a paired phone that this PC holds its sync key, before the phone
/// sends its sync password to an address it only heard announced
/// (discovery.ts). The uuid can't show that: it is announced to everyone.
/// Naming the address the phone reached keeps another device from passing the
/// question on to the real PC. One PBKDF2 round is a plain HMAC here: the key
/// is 32 random bytes, not a code to stretch.
fn host_proof(key: &str, nonce: &[u8], address: &str) -> String {
    let message = format!("offlog-host|{}|{address}", BASE64.encode(nonce));
    BASE64.encode(pbkdf2_hmac_array::<Sha256, 32>(key.as_bytes(), message.as_bytes(), 1))
}

#[derive(Deserialize)]
struct ProveRequest {
    nonce: String,
}

fn prove(request: &Request, info: &SyncHostInfo) -> Reply {
    let nonce = serde_json::from_str::<ProveRequest>(&request.body).ok().and_then(|r| BASE64.decode(&r.nonce).ok());
    match nonce {
        Some(nonce) if nonce.len() == 16 && !info.key.is_empty() => {
            let proof = host_proof(&info.key, &nonce, &format!("{}:{}", request.local_ip, info.port));
            Reply::json(serde_json::json!({ "proof": proof }).to_string())
        }
        _ => Reply::empty(400),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The PC's side of a whole /pair request. Nine single-line breaks used to
    // pass every test, answering a wrong code among them.
    fn ask(state: &PairingState, code: &str, v: u32) -> (Reply, Arc<Mutex<Vec<&'static str>>>) {
        let heard = Arc::new(Mutex::new(Vec::new()));
        let h = heard.clone();
        let nonce = [7u8; 16];
        let body = format!(r#"{{"nonce":"{}","proof":"{}","v":{v}}}"#, BASE64.encode(nonce), BASE64.encode(derive_key(code, &nonce, b"auth")));
        (pair(&body, state, "pc-uuid", Arc::new(move |e| h.lock().unwrap().push(e))), heard)
    }
    fn info() -> SyncHostInfo { SyncHostInfo { port: 25984, user: "offlog".into(), password: "pw".into(), key: "sync-key".into() } }

    #[test]
    fn the_right_code_gets_the_secrets_sealed_to_it_once() {
        let state = PairingState::new(info());
        let code = state.generate_code();
        let (reply, heard) = ask(&state, &code, PAIRING_VERSION);
        assert_eq!(reply.status, 200);
        assert!(!reply.json.contains("pw") && !reply.json.contains("sync-key"));
        let env: serde_json::Value = serde_json::from_str(&reply.json).unwrap();
        let cipher = Aes256Gcm::new(&Key::<Aes256Gcm>::from(derive_key(&code, &[7u8; 16], b"enc")));
        let iv: [u8; 12] = BASE64.decode(env["iv"].as_str().unwrap()).unwrap().try_into().unwrap();
        let plain = cipher.decrypt(&Nonce::from(iv), BASE64.decode(env["ciphertext"].as_str().unwrap()).unwrap().as_ref()).unwrap();
        let got: serde_json::Value = serde_json::from_slice(&plain).unwrap();
        assert_eq!((got["password"].as_str(), got["key"].as_str(), got["uuid"].as_str()), (Some("pw"), Some("sync-key"), Some("pc-uuid")));
        assert!(heard.lock().unwrap().is_empty(), "told only after the phone has the answer");
        (reply.sent.unwrap())();
        assert_eq!(*heard.lock().unwrap(), vec!["pairing-succeeded"]);
        assert_eq!(ask(&state, &code, PAIRING_VERSION).0.status, 403, "single use");
    }

    #[test]
    fn a_wrong_code_is_refused_and_too_many_end_the_code() {
        let state = PairingState::new(info());
        let code = state.generate_code();
        for _ in 0..MAX_ATTEMPTS - 1 { assert_eq!(ask(&state, "WRONG1", PAIRING_VERSION).0.status, 403); }
        assert_eq!(ask(&state, &code, PAIRING_VERSION).0.status, 200, "still usable before the limit");
        let code = state.generate_code();
        for _ in 0..MAX_ATTEMPTS { ask(&state, "WRONG1", PAIRING_VERSION); }
        assert_eq!(ask(&state, &code, PAIRING_VERSION).0.status, 403, "locked out after the limit");
    }

    #[test]
    fn no_code_an_old_app_or_a_broken_request_get_nothing() {
        let state = PairingState::new(info());
        assert_eq!(ask(&state, "ABCDEF", PAIRING_VERSION).0.status, 403);
        let code = state.generate_code();
        let (old, heard) = ask(&state, &code, PAIRING_VERSION - 1);
        assert_eq!(old.status, 426);
        assert_eq!(*heard.lock().unwrap(), vec!["pairing-refused-old-app"]);
        assert_eq!(pair("{not json", &state, "u", Arc::new(|_| {})).status, 400);
        state.cancel_code();
        assert_eq!(ask(&state, &code, PAIRING_VERSION).0.status, 403);
    }

    // The same fixture as tests/discovery.test.ts: the phone computes this too.
    #[test]
    fn host_proof_matches_the_javascript_sides_fixture() {
        let key = "c3luYy1rZXk=";
        assert_eq!(host_proof(key, &[1u8; 16], "192.168.1.20:25984"), "1UGra+715I2xr7vlI+GmO8inSqQJUENC4AYdYEe8jY0=");
        assert_ne!(host_proof(key, &[1u8; 16], "192.168.1.21:25984"), host_proof(key, &[1u8; 16], "192.168.1.20:25984"));
    }

    #[test]
    fn prove_answers_for_the_address_it_was_reached_at() {
        let info = SyncHostInfo { port: 25984, user: "u".into(), password: "p".into(), key: "k".into() };
        let ask = |body: &str, info: &SyncHostInfo| prove(&Request { method: "POST".into(), path: "/prove".into(), body: body.into(), local_ip: "10.0.0.5".parse().unwrap() }, info);
        let good = format!(r#"{{"nonce":"{}"}}"#, BASE64.encode([1u8; 16]));
        let reply = ask(&good, &info);
        assert_eq!(reply.status, 200);
        assert!(reply.json.contains(&host_proof("k", &[1u8; 16], "10.0.0.5:25984")));
        assert_eq!(ask(r#"{"nonce":"AAAA"}"#, &info).status, 400);
        assert_eq!(ask("{}", &info).status, 400);
        assert_eq!(ask(&good, &SyncHostInfo { key: String::new(), ..info.clone() }).status, 400);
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
        // Checked again where the code is spent, for one that ran out between.
        let late = state.generate_code();
        state.lock().as_mut().unwrap().expires_at = Instant::now();
        assert!(state.try_consume(&nonce, &derive_key(&late, &nonce, b"auth")).is_none());
        let closed = state.generate_code();
        state.cancel_code();
        assert!(!state.has_live_code());
        assert!(state.try_consume(&nonce, &derive_key(&closed, &nonce, b"auth")).is_none());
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
