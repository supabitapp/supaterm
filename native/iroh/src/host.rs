use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use iroh::endpoint::{BindError, Connection, Incoming, RecvStream, SendStream, VarInt};
use iroh::{Endpoint, SecretKey, TransportAddr};
use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::Semaphore;
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::{sleep, timeout};

use crate::network::{ALPN, Network};
use crate::protocol::PROTOCOL_VERSION;
use crate::splice::{abort, splice};

const MAX_SESSIONS: usize = 64;
// A loopback listener queues as few as 128 unaccepted connections, and a client can open every
// stream it is allowed in one burst. Connections count as pending until the server answers.
const MAX_PENDING_INGRESS: usize = 32;
const INGRESS_ACK: u8 = 0x06;
const IDLE: VarInt = VarInt::from_u32(2);
const INGRESS_TIMEOUT: Duration = Duration::from_secs(5);
// Anyone who knows this host's id can connect before the server authenticates them, so a
// connection carrying no stream gives its session back instead of holding it for good.
pub const IDLE_SESSION: Duration = Duration::from_secs(60);

#[derive(Clone)]
pub struct HostConfig {
    pub secret_key: SecretKey,
    pub ingress: SocketAddr,
    pub ingress_secret: String,
    pub idle_session: Duration,
}

/// The first line of every ingress connection, so the server can tell a tunnelled peer from a
/// local one before any request bytes arrive.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Preamble<'a> {
    version: u32,
    secret: &'a str,
    endpoint_id: String,
    remote_address: Option<String>,
}

struct Ingress {
    address: SocketAddr,
    secret: String,
    pending: Semaphore,
    idle_session: Duration,
}

#[derive(Debug)]
pub struct Host {
    endpoint: Endpoint,
    accepting: JoinHandle<()>,
}

impl Host {
    pub async fn bind(network: &Network, config: HostConfig) -> Result<Self, BindError> {
        let endpoint = network
            .builder()
            .secret_key(config.secret_key)
            .alpns(vec![ALPN.to_vec()])
            .bind()
            .await?;
        let ingress = Arc::new(Ingress {
            address: config.ingress,
            secret: config.ingress_secret,
            pending: Semaphore::new(MAX_PENDING_INGRESS),
            idle_session: config.idle_session,
        });
        let accepting = tokio::spawn(accept(endpoint.clone(), ingress));
        Ok(Self {
            endpoint,
            accepting,
        })
    }

    pub fn endpoint(&self) -> &Endpoint {
        &self.endpoint
    }

    pub async fn close(self) {
        self.accepting.abort();
        self.endpoint.close().await;
    }
}

async fn accept(endpoint: Endpoint, ingress: Arc<Ingress>) {
    let sessions = Arc::new(Semaphore::new(MAX_SESSIONS));
    while let Some(incoming) = endpoint.accept().await {
        let Ok(session) = sessions.clone().try_acquire_owned() else {
            incoming.refuse();
            continue;
        };
        let ingress = ingress.clone();
        tokio::spawn(async move {
            serve(incoming, ingress).await;
            drop(session);
        });
    }
}

async fn serve(incoming: Incoming, ingress: Arc<Ingress>) {
    let Ok(connection) = incoming.await else {
        return;
    };
    let mut streams = JoinSet::new();
    loop {
        tokio::select! {
            accepted = connection.accept_bi() => match accepted {
                Ok((send, recv)) => {
                    streams.spawn(forward(connection.clone(), send, recv, ingress.clone()));
                }
                Err(_) => return,
            },
            Some(_) = streams.join_next() => {}
            _ = sleep(ingress.idle_session), if streams.is_empty() => {
                return connection.close(IDLE, b"idle");
            }
        }
    }
}

async fn forward(
    connection: Connection,
    mut send: SendStream,
    mut recv: RecvStream,
    ingress: Arc<Ingress>,
) {
    let preamble = Preamble {
        version: PROTOCOL_VERSION,
        secret: &ingress.secret,
        endpoint_id: connection.remote_id().to_string(),
        remote_address: direct_remote(&connection),
    };
    match open_ingress(&ingress, &preamble).await {
        Some(tcp) => splice(tcp, send, recv).await,
        None => abort(&mut send, &mut recv),
    }
}

async fn open_ingress(ingress: &Ingress, preamble: &Preamble<'_>) -> Option<TcpStream> {
    let mut line = serde_json::to_vec(preamble).ok()?;
    line.push(b'\n');
    let opening = async {
        let _turn = ingress
            .pending
            .acquire()
            .await
            .map_err(std::io::Error::other)?;
        let mut tcp = TcpStream::connect(ingress.address).await?;
        tcp.set_nodelay(true)?;
        tcp.write_all(&line).await?;
        if tcp.read_u8().await? != INGRESS_ACK {
            return Err(std::io::ErrorKind::InvalidData.into());
        }
        Ok::<_, std::io::Error>(tcp)
    };
    timeout(INGRESS_TIMEOUT, opening).await.ok()?.ok()
}

fn direct_remote(connection: &Connection) -> Option<String> {
    connection
        .paths()
        .iter()
        .find(|path| path.is_selected())
        .and_then(|path| match path.remote_addr() {
            TransportAddr::Ip(address) => Some(address.ip().to_canonical().to_string()),
            _ => None,
        })
}
