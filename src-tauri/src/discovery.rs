//! The ThermoBox servers of the local network, for the login page: « address:port », the page asks
//! each who it is.
//!
//! - [announced]: those that announce themselves (mDNS, service `_thermobox._tcp`). Asked from an
//!   ordinary port, each answers directly: nothing to listen to.
//! - [search]: when the user asks for it, port 8080 of the addresses next to this computer's (a
//!   server in Docker is not heard).

use std::collections::BTreeSet;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const PORT: u16 = 8080;
const GROUP: SocketAddrV4 = SocketAddrV4::new(Ipv4Addr::new(224, 0, 0, 251), 5353);
const SERVICE: [&str; 3] = ["_thermobox", "_tcp", "local"];

fn addresses() -> BTreeSet<Ipv4Addr> {
    if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.ip() {
            IpAddr::V4(a) if !a.is_loopback() && !a.is_link_local() => Some(a),
            _ => None,
        })
        .collect()
}

fn announced(wait: Duration) -> BTreeSet<SocketAddrV4> {
    let question = question();
    let sockets: Vec<UdpSocket> = addresses()
        .into_iter()
        .filter_map(|a| {
            let s = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::DGRAM, None).ok()?;
            s.set_multicast_if_v4(&a).ok()?;
            s.bind(&SocketAddr::from((a, 0)).into()).ok()?;
            let s: UdpSocket = s.into();
            s.set_read_timeout(Some(Duration::from_millis(100))).ok()?;
            Some(s)
        })
        .collect();
    let mut found = BTreeSet::new();
    let start = Instant::now();
    let mut asked = 0;
    let mut buffer = [0u8; 9000];
    while !sockets.is_empty() && start.elapsed() < wait {
        // Asked again halfway: a packet is easily lost over Wi-Fi
        if asked == 0 || (asked == 1 && start.elapsed() > wait / 2) {
            asked += 1;
            for s in &sockets {
                let _ = s.send_to(&question, GROUP);
            }
        }
        for s in &sockets {
            while let Ok((n, SocketAddr::V4(from))) = s.recv_from(&mut buffer) {
                if let Some(port) = port_of(&buffer[..n]) {
                    found.insert(SocketAddrV4::new(*from.ip(), port));
                }
            }
        }
    }
    found
}

fn search() -> BTreeSet<SocketAddrV4> {
    let mut at = Vec::new();
    // A private network only: never addresses of the Internet
    for a in addresses().into_iter().filter(|a| a.is_private()).take(4) {
        let [x, y, z, _] = a.octets();
        at.extend((1..255).map(|n| SocketAddrV4::new(Ipv4Addr::new(x, y, z, n), PORT)));
    }
    let (next, found) = (AtomicUsize::new(0), Mutex::new(BTreeSet::new()));
    std::thread::scope(|s| {
        for _ in 0..64.min(at.len()) {
            s.spawn(|| {
                while let Some(a) = at.get(next.fetch_add(1, Ordering::Relaxed)) {
                    if TcpStream::connect_timeout(&SocketAddr::V4(*a), Duration::from_millis(500)).is_ok() {
                        if let Ok(mut f) = found.lock() {
                            f.insert(*a);
                        }
                    }
                }
            });
        }
    });
    found.into_inner().unwrap_or_default()
}

/// The servers of the local network; [search]: every address is tried. This computer too, whose
/// server may listen to it alone.
#[tauri::command]
pub async fn nearby_servers(search: bool) -> Vec<String> {
    let work = move || {
        let mut found = if search { self::search() } else { announced(Duration::from_millis(1200)) };
        found.insert(SocketAddrV4::new(Ipv4Addr::LOCALHOST, PORT));
        found.into_iter().map(|a| a.to_string()).collect()
    };
    tauri::async_runtime::spawn_blocking(work).await.unwrap_or_default()
}

// ------------------------------------------------------------------ DNS

/// « Who offers `_thermobox._tcp.local`? »
fn question() -> Vec<u8> {
    let mut q = vec![0x54, 0x42, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    for l in SERVICE {
        q.push(l.len() as u8);
        q.extend(l.bytes());
    }
    q.extend([0, 0, 12, 0, 1]);
    q
}

/// The port of the SRV record of an answer about ThermoBox.
fn port_of(p: &[u8]) -> Option<u16> {
    let u16_at = |i: usize| Some(u16::from_be_bytes([*p.get(i)?, *p.get(i + 1)?]));
    if u16_at(2)? & 0x8000 == 0 {
        return None;
    }
    let questions = u16_at(4)?;
    let records = u16_at(6)?.checked_add(u16_at(8)?)?.checked_add(u16_at(10)?)?;
    let mut i = 12;
    for _ in 0..questions {
        i = name(p, i)?.1 + 4;
    }
    for _ in 0..records {
        let (labels, at) = name(p, i)?;
        let (kind, length) = (u16_at(at)?, u16_at(at + 8)? as usize);
        let ours = labels.len() == 4 && labels[1..].iter().zip(SERVICE).all(|(a, b)| a.eq_ignore_ascii_case(b));
        if kind == 33 && ours {
            return u16_at(at + 14);
        }
        i = at + 10 + length;
    }
    None
}

/// The name written at `i`, and where what follows it begins.
fn name(p: &[u8], mut i: usize) -> Option<(Vec<String>, usize)> {
    let (mut labels, mut end, mut jumps) = (Vec::new(), None, 0);
    loop {
        let n = *p.get(i)? as usize;
        match n {
            0 => return Some((labels, end.unwrap_or(i + 1))),
            1..=63 => {
                labels.push(String::from_utf8_lossy(p.get(i + 1..i + 1 + n)?).into_owned());
                i += n + 1;
            }
            0xC0.. => {
                jumps += 1;
                if jumps > 20 {
                    return None;
                }
                end.get_or_insert(i + 2);
                i = (n & 0x3F) << 8 | *p.get(i + 1)? as usize;
            }
            _ => return None,
        }
    }
}
