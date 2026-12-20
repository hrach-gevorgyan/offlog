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
#[path = "pairing_tests.rs"]
mod tests;
