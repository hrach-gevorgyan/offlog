// pairing.rs's tests, in their own file so CodeQL can leave out their fixed
// sample nonces and keys (.github/codeql/codeql-config.yml).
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
// Both secrets hold a "-", which base64 never writes, so a sealed reply can't
// contain them by chance and the "not in the clear" check is exact.
fn info() -> SyncHostInfo { SyncHostInfo { port: 25984, user: "offlog".into(), password: "sync-pw".into(), key: "sync-key".into() } }

#[test]
fn the_right_code_gets_the_secrets_sealed_to_it_once() {
    let state = PairingState::new(info());
    let code = state.generate_code();
    let (reply, heard) = ask(&state, &code, PAIRING_VERSION);
    assert_eq!(reply.status, 200);
    assert!(!reply.json.contains("sync-pw") && !reply.json.contains("sync-key"));
    let env: serde_json::Value = serde_json::from_str(&reply.json).unwrap();
    let cipher = Aes256Gcm::new(&Key::<Aes256Gcm>::from(derive_key(&code, &[7u8; 16], b"enc")));
    let iv: [u8; 12] = BASE64.decode(env["iv"].as_str().unwrap()).unwrap().try_into().unwrap();
    let plain = cipher.decrypt(&Nonce::from(iv), BASE64.decode(env["ciphertext"].as_str().unwrap()).unwrap().as_ref()).unwrap();
    let got: serde_json::Value = serde_json::from_slice(&plain).unwrap();
    assert_eq!((got["password"].as_str(), got["key"].as_str(), got["uuid"].as_str()), (Some("sync-pw"), Some("sync-key"), Some("pc-uuid")));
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
