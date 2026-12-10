// LAN discovery. Advertises this PC's embedded sync host over mDNS/DNS-SD
// so a phone never needs a typed IP; the client side browses for
// `_offlog._tcp.local.`.
//
// Never put credentials in the TXT record. mDNS is a plaintext LAN
// broadcast visible to every device on the network, trusted or not. Only
// the sync server's `uuid` (already public to anyone who knows the URL,
// since `GET /` returns it unauthenticated), the device name, and the
// pairing server's port go out — enough for a phone to find the right
// device and know where to send a pairing code, without any secret going
// over the air. pairing.rs carries the actual credential handshake.

use mdns_sd::{ServiceDaemon, ServiceEvent, ServiceInfo};
use std::time::{Duration, Instant};

const SERVICE_TYPE: &str = "_offlog._tcp.local.";

#[derive(serde::Serialize, Clone)]
pub struct OtherHost {
    pub uuid: String,
    pub name: String,
}

// `sync_host.rs` always spawns its own NyxDB sidecar, with no check for an
// existing host on the network, so two PCs on one LAN become two
// independent islands. This detects that situation so the frontend can
// warn about it; it does not change the spawn behavior (there is no
// "join as client instead" mode).
//
// Must run once at startup *before* this instance advertises itself, so
// it can only see genuinely other hosts and never a self-echo.
pub fn browse_for_others(timeout: Duration, exclude_uuid: &str) -> Vec<OtherHost> {
    let daemon = match ServiceDaemon::new() {
        Ok(d) => d,
        Err(e) => {
            log::warn!("discovery: browse_for_others failed to start daemon: {e}");
            return Vec::new();
        }
    };
    let receiver = match daemon.browse(SERVICE_TYPE) {
        Ok(r) => r,
        Err(e) => {
            log::warn!("discovery: browse_for_others failed to browse: {e}");
            return Vec::new();
        }
    };
    let mut found = Vec::new();
    let deadline = Instant::now() + timeout;
    loop {
        let remaining = match deadline.checked_duration_since(Instant::now()) {
            Some(d) if !d.is_zero() => d,
            _ => break,
        };
        match receiver.recv_timeout(remaining) {
            Ok(ServiceEvent::ServiceResolved(info)) => {
                let props = info.get_properties();
                let uuid = props.get_property_val_str("uuid").unwrap_or_default();
                if uuid.is_empty() || uuid == exclude_uuid || found.iter().any(|h: &OtherHost| h.uuid == uuid) {
                    continue;
                }
                let name = props.get_property_val_str("name").unwrap_or_else(|| info.get_fullname()).to_string();
                found.push(OtherHost { uuid: uuid.to_string(), name });
            }
            Ok(_) => continue,
            Err(_) => break, // timeout or channel closed
        }
    }
    let _ = daemon.stop_browse(SERVICE_TYPE);
    let _ = daemon.shutdown();
    found
}

pub fn advertise(port: u16, server_uuid: &str, device_name: &str, pairing_port: u16) -> Option<ServiceDaemon> {
    let daemon = match ServiceDaemon::new() {
        Ok(d) => d,
        Err(e) => {
            log::error!("discovery: failed to start mDNS daemon: {e}");
            return None;
        }
    };

    let hostname = mdns_hostname(device_name);
    let properties = txt_properties(server_uuid, device_name, pairing_port);

    let instance_name = device_name.to_string();
    let service = match ServiceInfo::new(
        SERVICE_TYPE,
        &instance_name,
        &hostname,
        "", // let mdns-sd fill in this host's local IPs automatically
        port,
        properties,
    ) {
        Ok(s) => s.enable_addr_auto(),
        Err(e) => {
            log::error!("discovery: failed to build service info: {e}");
            return None;
        }
    };

    match daemon.register(service) {
        Ok(_) => {
            log::info!("discovery: advertising {SERVICE_TYPE} as \"{instance_name}\" on port {port}");
            Some(daemon)
        }
        Err(e) => {
            log::error!("discovery: failed to register mDNS service: {e}");
            None
        }
    }
}

fn mdns_hostname(device_name: &str) -> String {
    format!("{}.local.", device_name.replace(' ', "-"))
}

// Everything the broadcast carries; nothing secret may ever be added here.
fn txt_properties(server_uuid: &str, device_name: &str, pairing_port: u16) -> std::collections::HashMap<String, String> {
    let mut properties = std::collections::HashMap::new();
    properties.insert("uuid".to_string(), server_uuid.to_string());
    properties.insert("name".to_string(), device_name.to_string());
    properties.insert("pairing_port".to_string(), pairing_port.to_string());
    properties
}

/// This PC's IPv4 addresses a phone could reach it at, the one its traffic
/// really leaves by first. Virtual adapters and VPNs can't be told apart by
/// address, so the phone tries each.
pub fn lan_addresses() -> Vec<String> {
    // Connecting a UDP socket sends nothing; it only picks the route.
    let main = std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| s.connect("192.0.2.1:9").and_then(|_| s.local_addr()))
        .ok()
        .map(|a| a.ip());
    let all = if_addrs::get_if_addrs().unwrap_or_default().into_iter().map(|i| i.ip()).collect();
    order_addresses(main, all)
}

fn order_addresses(main: Option<std::net::IpAddr>, all: Vec<std::net::IpAddr>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for ip in main.into_iter().chain(all) {
        let std::net::IpAddr::V4(v4) = ip else { continue };
        // 100.64/10 is not `is_private`, and is what Tailscale hands out.
        let shared = v4.octets()[0] == 100 && (64..128).contains(&v4.octets()[1]);
        let s = v4.to_string();
        if (v4.is_private() || shared) && !out.contains(&s) {
            out.push(s);
        }
    }
    out.truncate(4);
    out
}

#[cfg(test)]
mod tests {
    use super::order_addresses;
    use super::{mdns_hostname, txt_properties};

    #[test]
    fn the_pairing_qr_lists_reachable_addresses_main_one_first() {
        let ip = |s: &str| s.parse().unwrap();
        let all = ["127.0.0.1", "169.254.3.4", "fe80::1", "172.20.0.1", "192.168.1.20", "8.8.8.8", "100.100.1.1"].map(ip).to_vec();
        assert_eq!(order_addresses(Some(ip("192.168.1.20")), all), ["192.168.1.20", "172.20.0.1", "100.100.1.1"]);
        assert!(order_addresses(None, vec![ip("127.0.0.1")]).is_empty());
        assert_eq!(order_addresses(None, (1..9).map(|n| ip(&format!("10.0.0.{n}"))).collect()).len(), 4);
    }

    #[test]
    fn the_broadcast_carries_only_uuid_name_and_pairing_port() {
        let txt = txt_properties("u-1", "Desk PC", 5985);
        let mut keys: Vec<&str> = txt.keys().map(String::as_str).collect();
        keys.sort();
        assert_eq!(keys, ["name", "pairing_port", "uuid"]);
        assert_eq!(txt["uuid"], "u-1");
        assert_eq!(txt["name"], "Desk PC");
        assert_eq!(txt["pairing_port"], "5985");
    }

    #[test]
    fn the_mdns_hostname_has_no_spaces() {
        assert_eq!(mdns_hostname("Desk PC 2"), "Desk-PC-2.local.");
        assert_eq!(mdns_hostname("DESKTOP-AB12"), "DESKTOP-AB12.local.");
    }
}
