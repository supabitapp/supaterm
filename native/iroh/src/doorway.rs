use std::{
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, Mutex as StdMutex},
    time::{Duration, Instant},
};

use iroh::{
    Endpoint, EndpointAddr,
    endpoint::{Connection, RecvStream, SendStream},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream, tcp::OwnedReadHalf, tcp::OwnedWriteHalf},
    sync::{Mutex, Notify},
    task::JoinHandle,
};

use crate::{
    guard::HostGuard,
    node::{TUNNEL_ALPN, selected_path},
    protocol::Via,
    tunnel::reset,
};

const COPY_BUFFER: usize = 64 * 1024;
#[cfg(not(test))]
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
#[cfg(test)]
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
const FAILURE_MEMORY: Duration = Duration::from_secs(2);
const ONLINE_GRACE: Duration = Duration::from_secs(3);
const UPGRADE_TIMEOUT: Duration = Duration::from_secs(15);
const PATH_POLL: Duration = Duration::from_secs(1);
const ACCEPT_RETRY: Duration = Duration::from_millis(100);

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

type PathListener = Arc<dyn Fn(Option<Via>) + Send + Sync>;

#[derive(Default)]
struct Session {
    conn: Option<Connection>,
    failed: Option<(Failure, Instant)>,
}

struct Shared {
    endpoint: Endpoint,
    target: EndpointAddr,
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

impl Drop for Doorway {
    fn drop(&mut self) {
        self.accept.abort();
        if let Ok(mut session) = self.shared.session.try_lock()
            && let Some(conn) = session.conn.take()
        {
            crate::node::close(&conn, crate::node::CLOSE_OK, b"closed");
        }
    }
}

pub async fn open(
    endpoint: Endpoint,
    target: EndpointAddr,
    preferred_port: Option<u16>,
    on_path: impl Fn(Option<Via>) + Send + Sync + 'static,
) -> std::io::Result<Doorway> {
    let any_port = SocketAddr::from((Ipv4Addr::LOCALHOST, 0));
    let listener = match preferred_port {
        Some(port) => {
            match TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))).await {
                Ok(listener) => listener,
                Err(_) => TcpListener::bind(any_port).await?,
            }
        }
        None => TcpListener::bind(any_port).await?,
    };
    let authority = format!("127.0.0.1:{}", listener.local_addr()?.port());
    let shared = Arc::new(Shared {
        endpoint,
        target,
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
    /// One dial serves every request waiting on it. A failed dial is remembered
    /// briefly, so a burst of requests to an offline host does not dial once each.
    async fn connection(&self) -> Result<Connection, Failure> {
        let mut session = self.session.lock().await;
        if let Some(conn) = &session.conn {
            if conn.close_reason().is_none() {
                return Ok(conn.clone());
            }
            session.conn = None;
        }
        if let Some((failure, at)) = session.failed {
            if at.elapsed() < FAILURE_MEMORY {
                return Err(failure);
            }
            session.failed = None;
        }
        let dial = self.endpoint.connect(self.target.clone(), TUNNEL_ALPN);
        match tokio::time::timeout(CONNECT_TIMEOUT, dial).await {
            Ok(Ok(conn)) => {
                session.conn = Some(conn.clone());
                tokio::spawn(watch_path(conn.clone(), self.on_path.clone()));
                Ok(conn)
            }
            _ => {
                // A fresh endpoint may still be choosing its relay, so give it a
                // moment before blaming the network for a host that is offline.
                let online = tokio::time::timeout(ONLINE_GRACE, self.endpoint.online());
                let failure = if online.await.is_ok() {
                    Failure::HostOffline
                } else {
                    Failure::RelayUnreachable
                };
                session.failed = Some((failure, Instant::now()));
                Err(failure)
            }
        }
    }

    async fn forget(&self, stale: &Connection) {
        let mut session = self.session.lock().await;
        if session
            .conn
            .as_ref()
            .is_some_and(|conn| conn.stable_id() == stale.stable_id())
        {
            session.conn = None;
        }
    }

    async fn stream(&self) -> Result<(SendStream, RecvStream), Failure> {
        let conn = self.connection().await?;
        if let Ok(streams) = conn.open_bi().await {
            return Ok(streams);
        }
        self.forget(&conn).await;
        let conn = self.connection().await?;
        conn.open_bi().await.map_err(|_| Failure::HostOffline)
    }
}

async fn watch_path(conn: Connection, on_path: PathListener) {
    let mut reported = None;
    loop {
        let (via, _) = selected_path(&conn);
        if via != reported && via.is_some() {
            reported = via;
            on_path(via);
        }
        tokio::select! {
            _ = conn.closed() => break,
            _ = tokio::time::sleep(PATH_POLL) => {}
        }
    }
    on_path(None);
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
    let (mut send, recv) = match shared.stream().await {
        Ok(streams) => streams,
        Err(failure) => {
            let _ = socket.write_all(&failure.response()).await;
            let _ = socket.shutdown().await;
            return;
        }
    };
    if send.write_all(&head).await.is_err() {
        reset(send, recv);
        return;
    }
    let (tcp_read, tcp_write) = socket.into_split();
    let guard = Arc::new(StdMutex::new(guard));
    let resolved = Arc::new(Notify::new());
    let clean = {
        let requests = forward_requests(tcp_read, &mut send, guard.clone(), resolved.clone());
        let responses = forward_responses(recv, tcp_write, guard, resolved);
        tokio::pin!(requests, responses);
        let (mut requests_done, mut responses_done) = (false, false);
        loop {
            tokio::select! {
                ok = &mut requests, if !requests_done => {
                    requests_done = true;
                    if !ok { break false; }
                }
                ok = &mut responses, if !responses_done => {
                    responses_done = true;
                    if !ok { break false; }
                }
            }
            if requests_done && responses_done {
                break true;
            }
        }
    };
    if !clean {
        let _ = send.reset(iroh::endpoint::VarInt::from_u32(0));
    }
}

async fn forward_requests(
    mut tcp: OwnedReadHalf,
    send: &mut SendStream,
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
        if !output.is_empty() && send.write_all(&output).await.is_err() {
            return false;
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
