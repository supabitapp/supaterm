#![allow(dead_code)]

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use iroh::{RelayConfig, RelayUrl};
use iroh_relay::server::{RelayConfig as RelayServerConfig, Server, ServerConfig};
use serde::Deserialize;
use supaterm_iroh::network::Network;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpSocket, TcpStream};
use tokio::sync::{Notify, mpsc};

pub const INGRESS_SECRET: &str = "ingress-secret-for-tests";
pub const GATE: usize = 256;
const INGRESS_ACK: u8 = 0x06;
pub const PATIENCE: Duration = Duration::from_secs(30);

pub async fn relay() -> (Server, RelayUrl) {
    let mut config = ServerConfig::default();
    config.relay = Some(RelayServerConfig::new((Ipv4Addr::LOCALHOST, 0u16)));
    let server = Server::spawn(config).await.expect("relay starts");
    let address = server.http_addr().expect("relay serves http");
    (
        server,
        format!("http://{address}").parse().expect("relay url"),
    )
}

pub fn network(relay: &RelayUrl, direct: bool) -> Network {
    Network {
        relays: vec![RelayConfig::new(relay.clone(), None)],
        direct,
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preamble {
    pub version: u32,
    pub secret: String,
    pub endpoint_id: String,
    pub remote_address: Option<String>,
}

pub struct Ingress {
    pub address: SocketAddr,
    pub preambles: mpsc::UnboundedReceiver<Preamble>,
}

/// Stands in for the Supaterm server: reads the ingress preamble, then speaks enough HTTP/1.1
/// to answer the requests these tests send.
pub async fn ingress() -> Ingress {
    ingress_accepting(1024, Duration::ZERO).await
}

/// An ingress whose accept queue holds `backlog` connections and that takes one every `pace`.
pub async fn ingress_accepting(backlog: u32, pace: Duration) -> Ingress {
    let socket = TcpSocket::new_v4().unwrap();
    socket.bind((Ipv4Addr::LOCALHOST, 0).into()).unwrap();
    let listener = socket.listen(backlog).unwrap();
    let address = listener.local_addr().unwrap();
    let (seen, preambles) = mpsc::unbounded_channel();
    let gate = Arc::new(Gate::default());
    tokio::spawn(async move {
        while let Ok((tcp, _)) = listener.accept().await {
            tokio::spawn(answer(tcp, seen.clone(), gate.clone()));
            tokio::time::sleep(pace).await;
        }
    });
    Ingress { address, preambles }
}

#[derive(Default)]
struct Gate {
    waiting: AtomicUsize,
    full: Notify,
}

async fn answer(tcp: TcpStream, seen: mpsc::UnboundedSender<Preamble>, gate: Arc<Gate>) {
    let mut tcp = BufReader::new(tcp);
    let mut line = String::new();
    if tcp.read_line(&mut line).await.is_err() {
        return;
    }
    let Ok(preamble) = serde_json::from_str(&line) else {
        return;
    };
    if tcp.write_all(&[INGRESS_ACK]).await.is_err() {
        return;
    }
    let _ = seen.send(preamble);
    while let Some((head, body)) = read_request(&mut tcp).await {
        let target = head.split(' ').nth(1).unwrap_or_default().to_owned();
        let reply = match target.as_str() {
            "/hello" => b"hello".to_vec(),
            "/echo" => body,
            "/head" => head.into_bytes(),
            "/gate" => {
                let released = gate.full.notified();
                if gate.waiting.fetch_add(1, Ordering::SeqCst) + 1 >= GATE {
                    gate.full.notify_waiters();
                } else {
                    released.await;
                }
                b"released".to_vec()
            }
            "/ws" => {
                let _ = tcp
                    .write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n")
                    .await;
                let mut bytes = [0u8; 4096];
                while let Ok(count) = tcp.read(&mut bytes).await {
                    if count == 0 || tcp.write_all(&bytes[..count]).await.is_err() {
                        break;
                    }
                }
                return;
            }
            _ => Vec::new(),
        };
        let header = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", reply.len());
        if tcp.write_all(header.as_bytes()).await.is_err() || tcp.write_all(&reply).await.is_err() {
            return;
        }
    }
}

async fn read_head(tcp: &mut BufReader<TcpStream>) -> Option<String> {
    let mut head = String::new();
    loop {
        let before = head.len();
        if tcp.read_line(&mut head).await.ok()? == 0 {
            return None;
        }
        if head.len() - before == 2 {
            return Some(head);
        }
    }
}

fn content_length(head: &str) -> usize {
    head.lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, value)| value.trim().parse().ok())
        .unwrap_or(0)
}

async fn read_request(tcp: &mut BufReader<TcpStream>) -> Option<(String, Vec<u8>)> {
    let head = read_head(tcp).await?;
    let mut body = vec![0u8; content_length(&head)];
    tcp.read_exact(&mut body).await.ok()?;
    Some((head, body))
}

pub struct Response {
    pub head: String,
    pub body: Vec<u8>,
}

impl Response {
    pub fn status(&self) -> u16 {
        self.head
            .split(' ')
            .nth(1)
            .and_then(|status| status.parse().ok())
            .unwrap_or(0)
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.head
            .lines()
            .filter_map(|line| line.split_once(':'))
            .find(|(candidate, _)| candidate.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.trim())
    }
}

pub fn authority(origin: &str) -> &str {
    origin.strip_prefix("http://").expect("loopback origin")
}

pub async fn connect(origin: &str) -> BufReader<TcpStream> {
    BufReader::new(
        TcpStream::connect(authority(origin))
            .await
            .expect("gateway accepts"),
    )
}

pub async fn exchange(tcp: &mut BufReader<TcpStream>, request: &[u8]) -> Option<Response> {
    tcp.write_all(request).await.ok()?;
    let head = read_head(tcp).await?;
    let mut body = vec![0u8; content_length(&head)];
    tcp.read_exact(&mut body).await.ok()?;
    Some(Response { head, body })
}

pub fn get(origin: &str, path: &str, headers: &str) -> Vec<u8> {
    format!(
        "GET {path} HTTP/1.1\r\nHost: {}\r\n{headers}\r\n",
        authority(origin)
    )
    .into_bytes()
}

pub async fn fetch(origin: &str, path: &str) -> Response {
    exchange(&mut connect(origin).await, &get(origin, path, ""))
        .await
        .expect("gateway answers")
}
