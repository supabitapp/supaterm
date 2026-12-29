use std::{io, sync::Arc, time::Duration};

use iroh::{Endpoint, EndpointId, Watcher, endpoint_info::EndpointInfo};
use iroh_dns::pkarr::SignedPacket;
use n0_future::{FuturesUnordered, SinkExt, StreamExt};
use tokio::{net::TcpStream, sync::Notify, time::timeout};
use tokio_websockets::{
    ClientBuilder, Connector, Limits, MaybeTlsStream, Message, WebSocketStream,
};
use url::Url;

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
const REFRESH: Duration = Duration::from_secs(300);

#[derive(Clone)]
pub struct Client {
    url: Url,
    tls: Arc<Connector>,
}

impl Client {
    pub fn new(endpoint: &Endpoint, url: Url) -> Self {
        let tls = tokio_rustls::TlsConnector::from(Arc::new(endpoint.tls_config().clone()));
        Self {
            url,
            tls: Arc::new(Connector::Rustls(tls)),
        }
    }

    async fn open(&self, id: EndpointId, role: &str) -> io::Result<Socket> {
        let mut url = self.url.clone();
        url.path_segments_mut()
            .map_err(|()| io::Error::other("invalid lookup URL"))?
            .pop_if_empty()
            .push(&id.to_z32());
        url.query_pairs_mut().append_pair("role", role);
        let host = url
            .host_str()
            .ok_or_else(|| io::Error::other("missing lookup host"))?
            .trim_matches(['[', ']']);
        let port = url
            .port_or_known_default()
            .ok_or_else(|| io::Error::other("missing lookup port"))?;
        let mut dials = FuturesUnordered::new();
        for (index, addr) in tokio::net::lookup_host((host, port)).await?.enumerate() {
            dials.push(async move {
                if index != 0 {
                    tokio::time::sleep(Duration::from_millis(150 * index as u64)).await;
                }
                TcpStream::connect(addr).await
            });
        }
        let tcp = loop {
            match dials.next().await {
                Some(Ok(tcp)) => break tcp,
                Some(Err(err)) if dials.is_empty() => return Err(err),
                Some(Err(_)) => continue,
                None => return Err(io::Error::other("no lookup addresses")),
            }
        };
        tcp.set_nodelay(true)?;
        let stream = if url.scheme() == "wss" {
            self.tls.wrap(host, tcp).await.map_err(io::Error::other)?
        } else {
            MaybeTlsStream::Plain(tcp)
        };
        let socket = ClientBuilder::new()
            .uri(url.as_str())
            .map_err(io::Error::other)?
            .limits(Limits::default().max_payload_len(Some(1072)))
            .connect_on(stream)
            .await
            .map_err(io::Error::other)?;
        Ok(socket.0)
    }

    pub async fn watch(&self, id: EndpointId) -> io::Result<Subscription> {
        Ok(Subscription {
            socket: self.open(id, "watch").await?,
            id,
        })
    }

    pub async fn publish(&self, packet: &SignedPacket) -> io::Result<()> {
        self.send(&mut None, packet).await
    }

    async fn send(&self, socket: &mut Option<Socket>, packet: &SignedPacket) -> io::Result<()> {
        for _ in 0..2 {
            let writing = async {
                let mut writer = match socket.take() {
                    Some(ws) => ws,
                    None => self.open(packet.public_key(), "publish").await?,
                };
                writer
                    .send(Message::binary(packet.to_relay_payload()))
                    .await
                    .map_err(io::Error::other)?;
                let ack = receive(&mut writer).await?;
                *socket = Some(writer);
                Ok::<_, io::Error>(ack)
            };
            if let Ok(Ok(ack)) = timeout(WRITE_TIMEOUT, writing).await {
                return match ack.as_text() {
                    Some("stored") => Ok(()),
                    _ => Err(io::Error::other("publication refused")),
                };
            }
        }
        Err(io::Error::other("publication not acknowledged"))
    }
}

async fn receive(socket: &mut Socket) -> io::Result<Message> {
    loop {
        let next = match timeout(Duration::from_secs(60), socket.next()).await {
            Ok(next) => next,
            Err(_) => {
                timeout(Duration::from_secs(10), async {
                    socket
                        .send(Message::ping(Vec::new()))
                        .await
                        .map_err(io::Error::other)?;
                    Ok::<_, io::Error>(socket.next().await)
                })
                .await??
            }
        };
        let Some(frame) = next else { break };
        let frame = frame.map_err(io::Error::other)?;
        if frame.is_close() {
            break;
        }
        if !frame.is_ping() && !frame.is_pong() {
            return Ok(frame);
        }
    }
    Err(io::Error::other("lookup socket closed"))
}

pub struct Subscription {
    socket: Socket,
    id: EndpointId,
}

impl Subscription {
    pub async fn next(&mut self) -> io::Result<Option<SignedPacket>> {
        let message = receive(&mut self.socket).await?;
        if message.as_text() == Some("missing") {
            return Ok(None);
        }
        if !message.is_binary() {
            return Err(io::Error::other("unexpected lookup message"));
        }
        SignedPacket::from_relay_payload(&self.id, message.as_payload())
            .map(Some)
            .map_err(io::Error::other)
    }
}

pub fn retry_delay(failures: u32) -> Duration {
    let millis = 500u64 << failures.min(6);
    let jitter = getrandom::u32().unwrap_or_default() as u64 % millis;
    Duration::from_millis(millis + jitter)
}

pub async fn publish_home(endpoint: Endpoint, url: Url, resume: Arc<Notify>) {
    let client = Client::new(&endpoint, url);
    let mut status = endpoint.home_relay_status();
    let mut socket: Option<Socket> = None;
    let mut failures = 0;
    loop {
        let home = status
            .get()
            .into_iter()
            .find(|s| s.is_connected())
            .map(|s| s.url().clone());
        let publishing = async {
            let Some(relay) = home else {
                return std::future::pending().await;
            };
            let mut delay = Duration::ZERO;
            loop {
                if let Some(writer) = socket.as_mut() {
                    tokio::select! {
                        _ = tokio::time::sleep(delay) => (),
                        _ = receive(writer) => {
                            socket = None;
                            tokio::time::sleep(retry_delay(failures)).await;
                            failures += 1;
                        }
                    }
                } else {
                    tokio::time::sleep(delay).await;
                }
                let info = EndpointInfo::new(endpoint.id()).with_relay_url(relay.clone());
                let Ok(packet) = info.to_pkarr_signed_packet(endpoint.secret_key(), 30) else {
                    return;
                };
                match client.send(&mut socket, &packet).await {
                    Ok(()) => {
                        failures = 0;
                        delay = REFRESH;
                    }
                    Err(error) => {
                        tracing::warn!(%error, "home relay publish failed");
                        delay = retry_delay(failures);
                        failures += 1;
                    }
                }
            }
        };
        tokio::select! {
            _ = endpoint.closed() => return,
            _ = resume.notified() => socket = None,
            change = status.updated() => if change.is_err() { return },
            _ = publishing => return,
        }
    }
}
