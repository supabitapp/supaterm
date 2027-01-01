use std::{
    net::{IpAddr, Ipv4Addr},
    sync::{
        Arc, Mutex as StdMutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use bytes::Bytes;
use iroh::{
    EndpointAddr,
    endpoint::{ConnectError, Connection, RecvStream, SendStream},
};
use n0_future::{FuturesUnordered, StreamExt};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream, tcp::OwnedReadHalf, tcp::OwnedWriteHalf},
    sync::{Mutex, Notify},
    task::JoinHandle,
};

use crate::{
    discovery::{self, Lookup, Record, Watch},
    guard::HostGuard,
    node::{Bound, Dialer, MIN_ENDPOINT_AGE, PathListener, TUNNEL_ALPN, watch_path},
    protocol::Via,
    tunnel::reset,
};

const COPY_BUFFER: usize = 64 * 1024;
#[cfg(not(test))]
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
#[cfg(test)]
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
const FAILURE_MEMORY: Duration = Duration::from_secs(2);
const NEARBY_AFTER: Duration = Duration::from_secs(1);
/// A dial takes about five round trips to the relay. A saved home 200 ms away connects in
/// about a second, and the rest is margin before the other relays are probed.
const ELSEWHERE_AFTER: Duration = Duration::from_millis(1250);
const ONLINE_GRACE: Duration = Duration::from_secs(3);
const UPGRADE_TIMEOUT: Duration = Duration::from_secs(15);
const ACCEPT_RETRY: Duration = Duration::from_millis(100);
const ANSWER_WITHIN: Duration = Duration::from_secs(2);
const ANSWER_CHECK: Duration = Duration::from_millis(20);
const ANSWER_HEAD_START: Duration = Duration::from_millis(100);
const STRANDED_CHECK: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    HostOffline,
    RelayUnreachable,
}

impl Failure {
    /// Offline hosts answer 503, not 404: a declared 404 blocks the environment.
    pub fn response(self) -> Vec<u8> {
        let (status, code) = match self {
            Self::HostOffline => ("503 Service Unavailable", "host-offline"),
            Self::RelayUnreachable => ("502 Bad Gateway", "relay-unreachable"),
        };
        format!(
            "HTTP/1.1 {status}\r\nX-Supaterm-Relay-Error: {code}\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
        )
        .into_bytes()
    }
}

struct Unanswered {
    received: u64,
    doubted_from: Instant,
}

/// QUIC keeps a connection to a host that vanished for 45 seconds, and every stream
/// opened on it meanwhile hangs. The host acknowledges whatever it is sent, so while
/// it stays quiet a new stream waits for its answer or for a fresh dial, whichever is
/// first. Streams already open keep the old connection, which may still recover.
struct Live {
    conn: Connection,
    /// Dropping the endpoint a connection was dialed on ends the connection.
    _endpoint: Arc<Bound>,
    unanswered: StdMutex<Option<Unanswered>>,
}

impl Live {
    fn received(&self) -> u64 {
        self.conn.stats().udp_rx.datagrams
    }

    fn sent(&self, patience: Duration) {
        let received = self.received();
        let doubted_from = Instant::now() + patience;
        if let Ok(mut unanswered) = self.unanswered.lock()
            && unanswered.as_ref().is_none_or(|earlier| {
                earlier.received != received || earlier.doubted_from > doubted_from
            })
        {
            *unanswered = Some(Unanswered {
                received,
                doubted_from,
            });
        }
    }

    fn quiet(&self) -> bool {
        self.unanswered.lock().is_ok_and(|unanswered| {
            unanswered.as_ref().is_some_and(|sent| {
                Instant::now() >= sent.doubted_from && sent.received == self.received()
            })
        })
    }

    async fn answered(&self) {
        while self.quiet() {
            tokio::time::sleep(ANSWER_CHECK).await;
        }
    }
}

#[derive(Default)]
struct Session {
    live: Option<(Arc<Live>, JoinHandle<()>)>,
    failed: Option<(Failure, Instant)>,
    watch: Option<Watch>,
}

/// Where a host is dialed. `nearby` holds its saved addresses, for when neither the lookup
/// nor a relay leads to it, as on a network without internet. They wait, because one that
/// no longer answers holds the relay path back.
#[derive(Clone)]
pub struct Target {
    pub addr: EndpointAddr,
    pub nearby: Option<EndpointAddr>,
    pub lookup: Option<Lookup>,
}

struct Shared {
    dialer: Dialer,
    /// Set until the next dial begins, which then ignores an earlier failure.
    network_changed: AtomicBool,
    target: StdMutex<Target>,
    reset: Arc<Notify>,
    authority: String,
    session: Mutex<Session>,
    on_path: PathListener,
}

/// A loopback origin that stands in for one remote host. The local client
/// speaks plain HTTP to it; each TCP connection becomes one stream to the host.
pub struct Doorway {
    pub origin: String,
    accept: JoinHandle<()>,
    shared: Arc<Shared>,
}

/// The last request to end drops the session, after the doorway aborts them all. The
/// path watcher holds the connection too, so nothing else would close it.
impl Drop for Session {
    fn drop(&mut self) {
        if let Some((live, _)) = &self.live {
            crate::node::close(&live.conn, crate::node::CLOSE_OK, b"closed");
        }
    }
}

impl Drop for Doorway {
    fn drop(&mut self) {
        self.accept.abort();
    }
}

impl Doorway {
    /// Changes where the next dial goes. A connection in use stays.
    pub fn retarget(&self, target: Target) {
        if let Ok(mut current) = self.shared.target.lock() {
            *current = target;
        }
    }

    /// The connection may have died with the old network or while the app was suspended,
    /// so it is doubted until the host acknowledges a datagram. The host reads none.
    pub fn network_changed(&self) {
        self.shared.reset.notify_waiters();
        self.shared.network_changed.store(true, Ordering::Relaxed);
        if let Ok(session) = self.shared.session.try_lock()
            && let Some((live, _)) = &session.live
            && live.conn.send_datagram(Bytes::from_static(&[0])).is_ok()
        {
            live.sent(Duration::ZERO);
        }
    }
}

pub async fn open(
    dialer: Dialer,
    target: Target,
    preferred_port: Option<u16>,
    on_path: impl Fn(Option<Via>, Option<IpAddr>) + Send + Sync + 'static,
) -> std::io::Result<Doorway> {
    let bind = |port| TcpListener::bind((Ipv4Addr::LOCALHOST, port));
    let listener = match bind(preferred_port.unwrap_or(0)).await {
        Ok(listener) => listener,
        Err(_) => bind(0).await?,
    };
    let authority = format!("127.0.0.1:{}", listener.local_addr()?.port());
    let shared = Arc::new(Shared {
        dialer,
        network_changed: AtomicBool::new(false),
        target: StdMutex::new(target),
        reset: Arc::default(),
        authority: authority.clone(),
        session: Mutex::new(Session::default()),
        on_path: Arc::new(on_path),
    });
    let accept = tokio::spawn({
        let shared = shared.clone();
        async move {
            let mut requests = tokio::task::JoinSet::new();
            loop {
                tokio::select! {
                    accepted = listener.accept() => match accepted {
                        Ok((socket, _)) => {
                            let _ = socket.set_nodelay(true);
                            requests.spawn(handle(socket, shared.clone()));
                        }
                        // One failed accept, such as running out of file
                        // descriptors, must not close the doorway for good.
                        Err(_) => tokio::time::sleep(ACCEPT_RETRY).await,
                    },
                    Some(_) = requests.join_next() => {}
                }
            }
        }
    });
    Ok(Doorway {
        origin: format!("http://{authority}"),
        accept,
        shared,
    })
}

impl Shared {
    async fn dial(
        &self,
        target: Target,
        mut watch: Option<&mut Watch>,
    ) -> Option<(Arc<Bound>, Connection)> {
        let id = target.addr.id;
        let mut replacements = self.dialer.replacements();
        let connect = |addr| {
            let endpoint = self.dialer.endpoint();
            async move {
                let conn = endpoint.connect(addr, TUNNEL_ALPN).await?;
                Ok::<_, ConnectError>((endpoint, conn))
            }
        };
        let mut attempts = FuturesUnordered::new();
        let mut nearby = target.nearby;
        let mut fallback_relays = target.lookup.map(|lookup| lookup.relays);
        let mut current = match &fallback_relays {
            Some(relays) => discovery::saved(target.addr, relays),
            None => target.addr,
        };
        let mut record = watch.as_mut().map(|w| w.record.borrow_and_update().clone());
        if !current.is_empty() {
            attempts.push(connect(current.clone()));
        }
        let mut probes = FuturesUnordered::new();
        let probe_at = Instant::now() + ELSEWHERE_AFTER;
        let mut pending = false;
        let mut unavailable = false;
        let mut received_snapshot = false;
        let mut stranded = tokio::time::interval(STRANDED_CHECK);
        let wait = tokio::time::sleep(NEARBY_AFTER);
        tokio::pin!(wait);
        loop {
            if let Some(next) = record.take() {
                pending = next == Record::Pending;
                unavailable = next == Record::Unavailable;
                match next {
                    Record::Home(url, _) => {
                        let addr = EndpointAddr::new(id).with_relay_url(url);
                        if (current != addr || received_snapshot) && attempts.len() < 4 {
                            attempts.push(connect(addr.clone()));
                        }
                        current = addr;
                        received_snapshot = true;
                    }
                    Record::Missing => received_snapshot = true,
                    Record::Pending | Record::Unavailable => {}
                }
            }
            if unavailable
                && (attempts.is_empty() || Instant::now() >= probe_at)
                && let Some(relays) = fallback_relays.take()
            {
                probes.push(discovery::find_relay(current.clone(), relays));
            }
            if attempts.is_empty() && probes.is_empty() && !pending {
                attempts.push(connect(nearby.take()?));
            }
            tokio::select! {
                Some(dialed) = attempts.next() => {
                    if let Ok(dialed) = dialed { return Some(dialed); }
                }
                _ = stranded.tick() => self.dialer.revive(MIN_ENDPOINT_AGE).await,
                Ok(()) = replacements.changed() => {
                    if !current.is_empty() { attempts.push(connect(current.clone())); }
                }
                Some(found) = probes.next() => {
                    if let Some(addr) = found { attempts.push(connect(addr)); }
                }
                () = tokio::time::sleep_until(probe_at.into()), if unavailable && fallback_relays.is_some() => {}
                () = &mut wait, if nearby.is_some() => attempts.push(connect(nearby.take()?)),
                fresh = async {
                    let w = watch.as_mut()?;
                    w.record.changed().await.ok()?;
                    Some(w.record.borrow_and_update().clone())
                }, if watch.is_some() => record = Some(fresh?),
            }
        }
    }

    /// One dial serves every request waiting on it. A failed dial is remembered
    /// briefly, so a burst of requests to an offline host does not dial once each.
    async fn connection(&self) -> Result<Arc<Live>, Failure> {
        let mut session = self.session.lock().await;
        if let Some((live, watcher)) = &mut session.live {
            if live.conn.close_reason().is_some() {
                let _ = watcher.await;
                session.live = None;
            } else if !live.quiet() {
                let connection = live.clone();
                session.watch = None;
                session.failed = None;
                return Ok(connection);
            }
        }
        let Ok(target) = self.target.lock().map(|target| target.clone()) else {
            return Err(Failure::HostOffline);
        };
        let Session {
            live,
            watch,
            failed,
        } = &mut *session;
        let id = target.addr.id;
        match (&target.lookup, watch.as_ref()) {
            (Some(lookup), Some(w)) if w.id == id && w.relays == lookup.relays => {}
            (Some(lookup), _) => *watch = Some(lookup.clone().start(id, self.reset.clone())),
            (None, _) => *watch = None,
        }
        let network_changed = self.network_changed.swap(false, Ordering::Relaxed);
        if let Some((failure, at)) = *failed
            && !watch.as_mut().is_some_and(Watch::take_fresh_home)
            && !network_changed
            && at.elapsed() < FAILURE_MEMORY
        {
            return Err(failure);
        }
        *failed = None;
        self.dialer.revive(MIN_ENDPOINT_AGE).await;
        let dial = tokio::time::timeout(CONNECT_TIMEOUT, self.dial(target, watch.as_mut()));
        let dialed = match live {
            Some((quiet, _)) => tokio::select! {
                dialed = async {
                    tokio::time::sleep(ANSWER_HEAD_START).await;
                    dial.await
                } => dialed,
                () = quiet.answered() => { *watch=None; return Ok(quiet.clone()); },
            },
            None => dial.await,
        };
        match dialed {
            Ok(Some((endpoint, conn))) => {
                session.watch = None;
                if let Some((_, watcher)) = session.live.take() {
                    watcher.abort();
                }
                let watcher = tokio::spawn(watch_path(conn.clone(), self.on_path.clone()));
                let live = Arc::new(Live {
                    conn,
                    _endpoint: endpoint,
                    unanswered: StdMutex::default(),
                });
                session.live = Some((live.clone(), watcher));
                Ok(live)
            }
            _ => {
                // A fresh endpoint may still be choosing its relay, so give it a
                // moment before blaming the network for a host that is offline.
                let endpoint = self.dialer.endpoint();
                let online = tokio::time::timeout(ONLINE_GRACE, endpoint.online());
                let missing = watch
                    .as_ref()
                    .is_some_and(|w| *w.record.borrow() == Record::Missing);
                let failure = if missing || online.await.is_ok() {
                    Failure::HostOffline
                } else {
                    Failure::RelayUnreachable
                };
                session.failed = Some((failure, Instant::now()));
                Err(failure)
            }
        }
    }

    async fn stream(&self) -> Result<(Arc<Live>, SendStream, RecvStream), Failure> {
        let live = self.connection().await?;
        if let Ok((send, recv)) = live.conn.open_bi().await {
            return Ok((live, send, recv));
        }
        let live = self.connection().await?;
        let (send, recv) = live
            .conn
            .open_bi()
            .await
            .map_err(|_| Failure::HostOffline)?;
        Ok((live, send, recv))
    }
}

async fn handle(mut socket: TcpStream, shared: Arc<Shared>) {
    let mut guard = HostGuard::new(&shared.authority);
    let mut buffer = vec![0u8; COPY_BUFFER];
    let head = loop {
        match socket.read(&mut buffer).await {
            Ok(0) | Err(_) => return,
            Ok(n) => {
                if guard.push(&buffer[..n]).is_err() {
                    return;
                }
                let output = guard.take_output();
                if !output.is_empty() {
                    break output;
                }
            }
        }
    };
    let (live, mut send, recv) = match shared.stream().await {
        Ok(streams) => streams,
        Err(failure) => {
            let _ = socket.write_all(&failure.response()).await;
            let _ = socket.shutdown().await;
            return;
        }
    };
    live.sent(ANSWER_WITHIN);
    if send.write_all(&head).await.is_err() {
        reset(send, recv);
        return;
    }
    let (tcp_read, tcp_write) = socket.into_split();
    let guard = Arc::new(StdMutex::new(guard));
    let resolved = Arc::new(Notify::new());
    let requests = forward_requests(tcp_read, &mut send, &live, guard.clone(), resolved.clone());
    let responses = forward_responses(recv, tcp_write, guard, resolved);
    let requests = async { requests.await.then_some(()).ok_or(()) };
    let responses = async { responses.await.then_some(()).ok_or(()) };
    let clean = tokio::try_join!(requests, responses).is_ok();
    if !clean {
        let _ = send.reset(iroh::endpoint::VarInt::from_u32(0));
    }
}

async fn forward_requests(
    mut tcp: OwnedReadHalf,
    send: &mut SendStream,
    live: &Live,
    guard: Arc<StdMutex<HostGuard>>,
    resolved: Arc<Notify>,
) -> bool {
    let mut buffer = vec![0u8; COPY_BUFFER];
    loop {
        if guard.lock().is_ok_and(|guard| guard.awaiting_upgrade()) {
            if tokio::time::timeout(UPGRADE_TIMEOUT, resolved.notified())
                .await
                .is_err()
            {
                return false;
            }
            let Ok(held) = guard.lock().map(|mut guard| guard.take_output()) else {
                return false;
            };
            if !held.is_empty() && send.write_all(&held).await.is_err() {
                return false;
            }
            continue;
        }
        let output = match tcp.read(&mut buffer).await {
            Ok(0) => {
                let finished = guard.lock().is_ok_and(|guard| guard.finish().is_ok());
                return finished && send.finish().is_ok();
            }
            Ok(n) => {
                let Ok(mut guard) = guard.lock() else {
                    return false;
                };
                if guard.push(&buffer[..n]).is_err() {
                    return false;
                }
                guard.take_output()
            }
            Err(_) => return false,
        };
        if !output.is_empty() {
            live.sent(ANSWER_WITHIN);
            if send.write_all(&output).await.is_err() {
                return false;
            }
        }
    }
}

async fn forward_responses(
    mut recv: RecvStream,
    mut tcp: OwnedWriteHalf,
    guard: Arc<StdMutex<HostGuard>>,
    resolved: Arc<Notify>,
) -> bool {
    let mut buffer = vec![0u8; COPY_BUFFER];
    loop {
        match recv.read(&mut buffer).await {
            Ok(Some(n)) => {
                {
                    let Ok(mut guard) = guard.lock() else {
                        return false;
                    };
                    if guard.awaiting_upgrade() {
                        if guard.observe_response(&buffer[..n]).is_err() {
                            return false;
                        }
                        if !guard.awaiting_upgrade() {
                            resolved.notify_one();
                        }
                    }
                }
                if tcp.write_all(&buffer[..n]).await.is_err() {
                    return false;
                }
            }
            Ok(None) => {
                if guard.lock().is_ok_and(|guard| guard.awaiting_upgrade()) {
                    return false;
                }
                return tcp.shutdown().await.is_ok();
            }
            Err(_) => return false,
        }
    }
}
