use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use iroh::endpoint::{BindError, Connection, RecvStream, SendStream, VarInt};
use iroh::{Endpoint, EndpointAddr, EndpointId, RelayUrl, TransportAddr, Watcher};
use n0_future::StreamExt;
use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::tcp::{ReadHalf, WriteHalf};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Notify;
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::{Instant, timeout, timeout_at};

use crate::guard::{GuardError, HostGuard};
use crate::network::{ALPN, Network};
use crate::splice::abort;

const BUFFER_BYTES: usize = 64 * 1024;
const DIAL_TIMEOUT: Duration = Duration::from_secs(5);
const DIAL_ATTEMPT: Duration = Duration::from_millis(1500);
const FAILURE_MEMO: Duration = Duration::from_secs(2);
const UPGRADE_TIMEOUT: Duration = Duration::from_secs(15);
const DIAL_ATTEMPTS: usize = 2;
const CLOSED: VarInt = VarInt::from_u32(0);
const MISDIRECTED: &[u8] =
    b"HTTP/1.1 421 Misdirected Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";

#[derive(Debug, Clone)]
pub struct Target {
    pub id: EndpointId,
    pub relay: Option<RelayUrl>,
    pub direct: Vec<SocketAddr>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Via {
    Relay,
    Direct,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Failure {
    HostOffline,
    RelayUnreachable,
}

impl Failure {
    fn response(self) -> String {
        let (status, code) = match self {
            Self::HostOffline => ("503 Service Unavailable", "host-offline"),
            Self::RelayUnreachable => ("502 Bad Gateway", "relay-unreachable"),
        };
        format!(
            "HTTP/1.1 {status}\r\nX-Supaterm-Relay-Error: {code}\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Link {
    Connected(Via),
    Disconnected(Option<Failure>),
}

#[derive(Debug)]
pub struct Dialer {
    endpoint: Endpoint,
}

impl Dialer {
    pub async fn bind(network: &Network) -> Result<Self, BindError> {
        Ok(Self {
            endpoint: network.builder().bind().await?,
        })
    }

    pub fn endpoint(&self) -> &Endpoint {
        &self.endpoint
    }

    /// Listens on loopback and carries each HTTP connection it accepts to `target`. Requests must
    /// name `authority` as their Host: the address the client was given, which is this listener's
    /// own unless something in front of it takes the connections.
    pub async fn open(
        &self,
        target: Target,
        authority: Option<String>,
        report: impl Fn(Link) + Send + Sync + 'static,
    ) -> io::Result<Gateway> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
        let origin = format!("http://{}", listener.local_addr()?);
        let authority = match authority {
            Some(authority) => authority,
            None => listener.local_addr()?.to_string(),
        };
        let relayed = target.relay.is_some();
        let mut address = EndpointAddr::new(target.id)
            .with_addrs(target.direct.into_iter().map(TransportAddr::Ip));
        if let Some(relay) = target.relay {
            address = address.with_relay_url(relay);
        }
        let tunnel = Arc::new(Tunnel {
            endpoint: self.endpoint.clone(),
            relayed,
            address,
            report: Box::new(report),
            closed: AtomicBool::new(false),
            state: tokio::sync::Mutex::new(State::Idle),
        });
        let listening = tokio::spawn(listen(listener, tunnel.clone(), authority));
        Ok(Gateway {
            origin,
            listening,
            tunnel,
        })
    }

    pub async fn close(self) {
        self.endpoint.close().await;
    }
}

pub struct Gateway {
    origin: String,
    listening: JoinHandle<()>,
    tunnel: Arc<Tunnel>,
}

impl Gateway {
    pub fn origin(&self) -> &str {
        &self.origin
    }

    pub async fn close(self) {
        self.tunnel.closed.store(true, Ordering::Relaxed);
        self.listening.abort();
        let _ = self.listening.await;
        if let State::Connected(connection) = &*self.tunnel.state.lock().await {
            connection.close(CLOSED, b"closed");
        }
    }
}

enum State {
    Idle,
    Connected(Connection),
    Failed { failure: Failure, until: Instant },
}

struct Tunnel {
    endpoint: Endpoint,
    address: EndpointAddr,
    relayed: bool,
    report: Box<dyn Fn(Link) + Send + Sync>,
    closed: AtomicBool,
    state: tokio::sync::Mutex<State>,
}

impl Tunnel {
    fn report(&self, link: Link) {
        if !self.closed.load(Ordering::Relaxed) {
            (self.report)(link);
        }
    }

    async fn open(self: &Arc<Self>) -> Result<(SendStream, RecvStream), Failure> {
        for _ in 0..DIAL_ATTEMPTS {
            let connection = self.connection().await?;
            if let Ok(stream) = connection.open_bi().await {
                return Ok(stream);
            }
            self.forget(&connection).await;
        }
        Err(Failure::HostOffline)
    }

    async fn connection(self: &Arc<Self>) -> Result<Connection, Failure> {
        let mut state = self.state.lock().await;
        match &*state {
            State::Connected(connection) if connection.close_reason().is_none() => {
                return Ok(connection.clone());
            }
            State::Failed { failure, until } if Instant::now() < *until => return Err(*failure),
            _ => {}
        }
        match self.dial().await {
            Some(connection) => {
                *state = State::Connected(connection.clone());
                tokio::spawn(self.clone().watch(connection.clone()));
                Ok(connection)
            }
            None => {
                let failure = self.failure();
                *state = State::Failed {
                    failure,
                    until: Instant::now() + FAILURE_MEMO,
                };
                self.report(Link::Disconnected(Some(failure)));
                Err(failure)
            }
        }
    }

    // A handshake that starts while the host is away retries with growing gaps, so a host that
    // returns mid-dial is found sooner by starting over than by waiting for the next retry.
    async fn dial(&self) -> Option<Connection> {
        let deadline = Instant::now() + DIAL_TIMEOUT;
        loop {
            let attempt = (Instant::now() + DIAL_ATTEMPT).min(deadline);
            let dialing = self.endpoint.connect(self.address.clone(), ALPN);
            if let Ok(Ok(connection)) = timeout_at(attempt, dialing).await {
                return Some(connection);
            }
            if Instant::now() >= deadline {
                return None;
            }
        }
    }

    async fn forget(&self, connection: &Connection) -> bool {
        let mut state = self.state.lock().await;
        let current =
            matches!(&*state, State::Connected(held) if held.stable_id() == connection.stable_id());
        if current {
            *state = State::Idle;
        }
        current
    }

    async fn watch(self: Arc<Self>, connection: Connection) {
        let mut events = connection.path_events();
        let mut reported = None;
        loop {
            let via = via(&connection);
            if reported != Some(via) {
                reported = Some(via);
                self.report(Link::Connected(via));
            }
            if events.next().await.is_none() {
                break;
            }
        }
        if self.forget(&connection).await {
            self.report(Link::Disconnected(None));
        }
    }

    // An unanswered dial cannot tell an offline host from a dead relay, so our own relay
    // connection decides which one to blame.
    fn failure(&self) -> Failure {
        let relays = self.endpoint.home_relay_status().get();
        if self.relayed && !relays.iter().any(|relay| relay.is_connected()) {
            Failure::RelayUnreachable
        } else {
            Failure::HostOffline
        }
    }
}

fn via(connection: &Connection) -> Via {
    let direct = connection
        .paths()
        .iter()
        .any(|path| path.is_selected() && path.is_ip());
    if direct { Via::Direct } else { Via::Relay }
}

async fn listen(listener: TcpListener, tunnel: Arc<Tunnel>, authority: String) {
    let authority: Arc<str> = authority.into();
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                let Ok((tcp, _)) = accepted else { continue };
                connections.spawn(serve(tunnel.clone(), authority.clone(), tcp));
            }
            Some(_) = connections.join_next() => {}
        }
    }
}

async fn serve(tunnel: Arc<Tunnel>, authority: Arc<str>, mut tcp: TcpStream) {
    let _ = tcp.set_nodelay(true);
    let mut guard = HostGuard::new(&*authority);
    let mut buffer = vec![0u8; BUFFER_BYTES];
    let mut head = Vec::new();
    while head.is_empty() {
        let count = match tcp.read(&mut buffer).await {
            Ok(count) if count > 0 => count,
            _ => return,
        };
        if let Err(error) = guard.push(&buffer[..count], &mut head) {
            if error == GuardError::MisdirectedHost {
                let _ = tcp.write_all(MISDIRECTED).await;
            }
            return;
        }
    }
    let (mut send, mut recv) = match tunnel.open().await {
        Ok(stream) => stream,
        Err(failure) => {
            let _ = tcp.write_all(failure.response().as_bytes()).await;
            let _ = tcp.shutdown().await;
            return;
        }
    };
    let exchange = Exchange {
        guard: Mutex::new(guard),
        settled: Notify::new(),
    };
    let (tcp_read, tcp_write) = tcp.split();
    let joined = tokio::try_join!(
        exchange.requests(tcp_read, &mut send, buffer, head),
        exchange.responses(&mut recv, tcp_write),
    );
    if joined.is_err() {
        abort(&mut send, &mut recv);
    }
}

struct Exchange {
    guard: Mutex<HostGuard>,
    settled: Notify,
}

impl Exchange {
    fn guard(&self) -> std::sync::MutexGuard<'_, HostGuard> {
        self.guard
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    async fn requests(
        &self,
        mut tcp: ReadHalf<'_>,
        send: &mut SendStream,
        mut buffer: Vec<u8>,
        mut checked: Vec<u8>,
    ) -> io::Result<()> {
        loop {
            send.write_all(&checked).await?;
            checked.clear();
            if self.guard().awaiting_upgrade() {
                timeout(UPGRADE_TIMEOUT, self.settled.notified())
                    .await
                    .map_err(|_| io::Error::from(io::ErrorKind::TimedOut))?;
                self.guard()
                    .push(&[], &mut checked)
                    .map_err(io::Error::other)?;
                continue;
            }
            let count = tcp.read(&mut buffer).await?;
            if count == 0 {
                self.guard().finish().map_err(io::Error::other)?;
                return send.finish().map_err(io::Error::other);
            }
            self.guard()
                .push(&buffer[..count], &mut checked)
                .map_err(io::Error::other)?;
        }
    }

    async fn responses(&self, recv: &mut RecvStream, mut tcp: WriteHalf<'_>) -> io::Result<()> {
        let mut buffer = vec![0u8; BUFFER_BYTES];
        loop {
            let Some(count) = recv.read(&mut buffer).await.map_err(io::Error::other)? else {
                if self.guard().awaiting_upgrade() {
                    return Err(io::ErrorKind::UnexpectedEof.into());
                }
                return tcp.shutdown().await;
            };
            {
                let mut guard = self.guard();
                if guard.awaiting_upgrade() {
                    guard
                        .observe_response(&buffer[..count])
                        .map_err(io::Error::other)?;
                    if !guard.awaiting_upgrade() {
                        self.settled.notify_one();
                    }
                }
            }
            tcp.write_all(&buffer[..count]).await?;
        }
    }
}
