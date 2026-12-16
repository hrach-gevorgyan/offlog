// The one port Offlog itself opens to the network (pairing.rs answers it). It
// stays open while the app runs, so any device on the Wi-Fi can connect: every
// connection has a deadline, and there are few of them, in all and per device,
// so none can tie up the app. HTTP is only as much as the phone's fetch() needs.
use std::io::{Error, ErrorKind, Read, Write};
use std::net::{IpAddr, TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MAX_HEAD: usize = 8 * 1024;
const MAX_BODY: usize = 4096;
// A real request is a few hundred bytes and arrives in milliseconds.
const DEADLINE: Duration = Duration::from_secs(10);
const MAX_CONNECTIONS: usize = 16;
// A phone's browser engine opens a spare connection or two.
const MAX_PER_DEVICE: usize = 4;

pub struct Request {
    pub method: String,
    pub path: String,
    pub body: String,
    /// This PC's address as the caller reached it.
    pub local_ip: IpAddr,
}

pub struct Reply {
    pub status: u16,
    pub json: String,
    /// Runs once the reply has gone out; not when the caller went away first.
    pub sent: Option<Box<dyn FnOnce() + Send>>,
}

impl Reply {
    pub fn empty(status: u16) -> Self {
        Reply { status, json: String::new(), sent: None }
    }
    pub fn json(json: String) -> Self {
        Reply { status: 200, json, sent: None }
    }
}

pub type Handler = Arc<dyn Fn(Request) -> Reply + Send + Sync>;

type Open = Arc<Mutex<Vec<IpAddr>>>;

// One connection's place in the count, given back however its thread ends.
struct Place(Open, IpAddr);

impl Place {
    fn take(open: &Open, from: IpAddr) -> Option<Place> {
        let mut all = open.lock().unwrap_or_else(|e| e.into_inner());
        if all.len() >= MAX_CONNECTIONS || all.iter().filter(|ip| **ip == from).count() >= MAX_PER_DEVICE {
            return None;
        }
        all.push(from);
        Some(Place(open.clone(), from))
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let mut all = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(i) = all.iter().position(|ip| *ip == self.1) {
            all.swap_remove(i);
        }
    }
}

/// Answers on a free port, on its own thread, for the app's lifetime.
pub fn serve(handler: Handler) -> std::io::Result<u16> {
    let listener = TcpListener::bind("0.0.0.0:0")?;
    let port = listener.local_addr()?.port();
    let open: Open = Arc::default();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else {
                std::thread::sleep(Duration::from_millis(50)); // out of sockets, say
                continue;
            };
            let Ok(from) = stream.peer_addr() else { continue };
            // Over the limit: dropping the stream closes it.
            let Some(place) = Place::take(&open, from.ip()) else { continue };
            let handler = handler.clone();
            let _ = std::thread::Builder::new().spawn(move || {
                let _place = place;
                let _ = answer(stream, &handler);
            });
        }
    });
    Ok(port)
}

fn answer(mut stream: TcpStream, handler: &Handler) -> std::io::Result<()> {
    let until = Instant::now() + DEADLINE;
    let local_ip = stream.local_addr()?.ip();
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    let mut reply = match read_request(&mut stream, until, local_ip) {
        Ok(Ok(request)) if request.method == "OPTIONS" => Reply::empty(204),
        Ok(Ok(request)) => handler(request),
        Ok(Err(status)) => Reply::empty(status),
        Err(e) => return Err(e),
    };
    // The CORS headers go on every reply, errors too: without them a WebView's
    // fetch() reports "Failed to fetch", as if the PC were unreachable. `*` is
    // safe: no cookies are involved, and the pairing code is what protects this.
    let head = format!(
        "HTTP/1.1 {} Offlog\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: POST\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        reply.status,
        reply.json.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(reply.json.as_bytes())?;
    stream.flush()?;
    stream.shutdown(std::net::Shutdown::Write)?;
    // Until the other side closes: closing first with bytes unread resets the
    // connection, which can take the reply with it.
    let mut rest = [0u8; 512];
    while read_before(&mut stream, until, &mut rest)? > 0 {}
    // Closed in order, so the whole reply arrived. A connection that broke or
    // went silent left above: writing alone would succeed with Wi-Fi gone.
    if let Some(sent) = reply.sent.take() {
        sent();
    }
    Ok(())
}

fn read_before(stream: &mut TcpStream, until: Instant, buf: &mut [u8]) -> std::io::Result<usize> {
    let left = until.saturating_duration_since(Instant::now());
    if left.is_zero() {
        return Err(Error::from(ErrorKind::TimedOut));
    }
    stream.set_read_timeout(Some(left))?;
    stream.read(buf)
}

// The inner Err is a status to answer with; the outer one ends the connection.
fn read_request(stream: &mut TcpStream, until: Instant, local_ip: IpAddr) -> std::io::Result<Result<Request, u16>> {
    let mut got: Vec<u8> = Vec::new();
    let mut buf = [0u8; 1024];
    let head_end = loop {
        if let Some(i) = got.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        if got.len() > MAX_HEAD {
            return Ok(Err(431));
        }
        match read_before(stream, until, &mut buf)? {
            0 => return Err(Error::from(ErrorKind::UnexpectedEof)),
            n => got.extend_from_slice(&buf[..n]),
        }
    };
    let head = String::from_utf8_lossy(&got[..head_end]).into_owned();
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or_default().split(' ');
    let (Some(method), Some(path)) = (first.next(), first.next()) else { return Ok(Err(400)) };
    let mut length = 0usize;
    for (name, value) in lines.filter_map(|l| l.split_once(':')) {
        if name.eq_ignore_ascii_case("content-length") {
            match value.trim().parse() {
                Ok(n) => length = n,
                Err(_) => return Ok(Err(400)),
            }
        }
    }
    // Refused before it is read.
    if length > MAX_BODY {
        return Ok(Err(413));
    }
    let mut body = got.split_off(head_end + 4);
    while body.len() < length {
        match read_before(stream, until, &mut buf)? {
            0 => return Err(Error::from(ErrorKind::UnexpectedEof)),
            n => body.extend_from_slice(&buf[..n]),
        }
    }
    body.truncate(length);
    let Ok(body) = String::from_utf8(body) else { return Ok(Err(400)) };
    Ok(Ok(Request { method: method.to_string(), path: path.to_string(), body, local_ip }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn echo() -> u16 {
        serve(Arc::new(|r: Request| Reply::json(format!("{} {} {} {}", r.method, r.path, r.body, r.local_ip)))).unwrap()
    }
    fn send(port: u16, text: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.write_all(text.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    }

    #[test]
    fn answers_a_request_and_always_allows_the_webview_to_read_it() {
        let port = echo();
        let ok = send(port, "POST /pair HTTP/1.1\r\nHost: x\r\ncontent-length: 2\r\n\r\nhi");
        assert!(ok.starts_with("HTTP/1.1 200 "), "{ok}");
        assert!(ok.ends_with("\r\n\r\nPOST /pair hi 127.0.0.1"), "{ok}");
        for (text, status) in [
            ("OPTIONS /pair HTTP/1.1\r\n\r\n".to_string(), 204),
            ("nonsense\r\n\r\n".to_string(), 400),
            ("POST /pair HTTP/1.1\r\nContent-Length: x\r\n\r\n".to_string(), 400),
            ("POST /pair HTTP/1.1\r\nContent-Length: 5000\r\n\r\n".to_string(), 413),
            (format!("POST /pair HTTP/1.1\r\nA: {}", "a".repeat(9000)), 431),
        ] {
            let out = send(port, &text);
            assert!(out.starts_with(&format!("HTTP/1.1 {status} ")), "{status}: {out}");
            assert!(out.contains("Access-Control-Allow-Origin: *"));
        }
    }

    #[test]
    fn a_body_that_arrives_in_pieces_is_put_together() {
        let mut s = TcpStream::connect(("127.0.0.1", echo())).unwrap();
        for part in ["POST /p HT", "TP/1.1\r\nContent-Length: 4\r\n\r", "\nab", "cd"] {
            s.write_all(part.as_bytes()).unwrap();
            std::thread::sleep(Duration::from_millis(20));
        }
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        assert!(out.ends_with("POST /p abcd 127.0.0.1"), "{out}");
    }

    #[test]
    fn idle_connections_are_limited_and_their_places_given_back() {
        let open: Open = Arc::default();
        let (a, b): (IpAddr, IpAddr) = ("10.0.0.1".parse().unwrap(), "10.0.0.2".parse().unwrap());
        let held: Vec<_> = (0..MAX_PER_DEVICE).map(|_| Place::take(&open, a).unwrap()).collect();
        assert!(Place::take(&open, a).is_none());
        assert!(Place::take(&open, b).is_some(), "another device still gets in");
        drop(held);
        assert!(Place::take(&open, a).is_some());
        let all: Vec<_> = (0..MAX_CONNECTIONS).map(|i| Place::take(&open, IpAddr::from([10, 1, 0, i as u8])).unwrap()).collect();
        assert!(Place::take(&open, b).is_none());
        drop(all);
        assert!(open.lock().unwrap().is_empty());
    }

    #[test]
    fn the_sent_hook_does_not_run_when_nothing_could_be_sent() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let sent = Arc::new(AtomicUsize::new(0));
        let count = sent.clone();
        let port = serve(Arc::new(move |_| {
            let count = count.clone();
            Reply { status: 200, json: "{}".into(), sent: Some(Box::new(move || { count.fetch_add(1, Ordering::SeqCst); })) }
        }))
        .unwrap();
        // Cut off before the request is complete.
        drop({
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            s.write_all(b"POST /pair HTTP/1.1\r\nContent-Length: 9\r\n\r\nab").unwrap();
            s
        });
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(sent.load(Ordering::SeqCst), 0);
        // Said only once the phone has the whole reply and hangs up, not when
        // the bytes merely left here.
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.write_all(b"POST /pair HTTP/1.1\r\n\r\n").unwrap();
        let _ = s.read_to_string(&mut String::new());
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(sent.load(Ordering::SeqCst), 0);
        drop(s);
        for _ in 0..100 {
            if sent.load(Ordering::SeqCst) == 1 {
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("the hook never ran");
    }
}
