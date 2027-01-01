use std::{
    collections::HashSet,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::{Arc, Mutex as StdMutex, Weak},
    time::Duration,
};

use futures_lite::StreamExt;
use iroh::{
    Endpoint, EndpointAddr, EndpointId, RelayConfig, RelayMode, RelayUrl, SecretKey, TransportAddr,
    Watcher,
    endpoint::{Connection, IdleTimeout, Path, QuicTransportConfig, VarInt, presets},
};
use thiserror::Error;
use tokio::{
    sync::{Mutex, watch},
    time::Instant,
};
use url::Url;

use crate::protocol::Via;

pub const TUNNEL_ALPN: &[u8] = b"supaterm/tunnel/1";
pub const PAIR_ALPN: &[u8] = b"supaterm/pair/1";
pub const PROBE_ALPN: &[u8] = b"supaterm/probe/1";
pub const GUEST_ALPN: &[u8] = b"supaterm/guest/1";

/// Public by design: it keeps other iroh apps off a relay, and ships in every build.
pub const RELAY_TOKEN: &str = "supaterm-relay-1";

pub const CLOSE_OK: u32 = 0;
pub const CLOSE_PROTOCOL: u32 = 1;
pub const CLOSE_BUSY: u32 = 2;
pub const CLOSE_USED: u32 = 3;
pub const CLOSE_MISMATCH: u32 = 4;

const MAX_STREAMS: u32 = 256;
/// One guest cannot take every stream the others share.
const MAX_STREAMS_PER_GUEST: u32 = 32;
const KEEP_ALIVE: Duration = Duration::from_secs(15);
const IDLE_TIMEOUT: Duration = Duration::from_secs(45);
/// How long a new endpoint gets to reach a relay before a dial may replace it. Counted from its
/// bind, not from when it lost the relay.
#[cfg(not(test))]
pub const MIN_ENDPOINT_AGE: Duration = Duration::from_secs(10);
#[cfg(test)]
pub const MIN_ENDPOINT_AGE: Duration = Duration::from_secs(1);
/// A network change is evidence that the relay's retry delay is stale, so it waits only long
/// enough to treat a burst of them as one.
pub const MIN_ENDPOINT_AGE_ON_NETWORK_CHANGE: Duration = Duration::from_secs(1);

#[derive(Debug, Error)]
pub enum NodeError {
    #[error("invalid relay URL")]
    InvalidRelayUrl,
    #[error("no relay URL")]
    NoRelay,
    #[error("invalid endpoint id")]
    InvalidEndpointId,
    #[error("invalid secret key")]
    InvalidSecretKey,
    #[error("invalid lookup URL")]
    InvalidLookupUrl,
    #[error("could not start the endpoint: {0}")]
    Bind(String),
}

/// The relays a host can be found on. Never empty.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Relays(Vec<RelayUrl>);

impl Relays {
    pub fn new(urls: impl IntoIterator<Item = RelayUrl>) -> Result<Self, NodeError> {
        let relays: Vec<RelayUrl> = urls.into_iter().collect();
        if relays.is_empty() {
            return Err(NodeError::NoRelay);
        }
        Ok(Self(relays))
    }

    pub fn parse(values: &[String]) -> Result<Self, NodeError> {
        Self::new(parse_relay_urls(values)?)
    }

    pub fn iter(&self) -> impl Iterator<Item = &RelayUrl> {
        self.0.iter()
    }
}

pub fn parse_relay_urls(values: &[String]) -> Result<Vec<RelayUrl>, NodeError> {
    values
        .iter()
        .map(|value| value.parse().map_err(|_| NodeError::InvalidRelayUrl))
        .collect()
}

fn decode_key(value: &str) -> Option<[u8; 32]> {
    data_encoding::HEXLOWER_PERMISSIVE
        .decode(value.as_bytes())
        .ok()?
        .try_into()
        .ok()
}

pub fn parse_endpoint_id(value: &str) -> Result<EndpointId, NodeError> {
    decode_key(value)
        .and_then(|bytes| EndpointId::from_bytes(&bytes).ok())
        .ok_or(NodeError::InvalidEndpointId)
}

pub fn parse_lookup_url(value: &str) -> Result<Url, NodeError> {
    let mut url = Url::parse(value).map_err(|_| NodeError::InvalidLookupUrl)?;
    let scheme = match url.scheme() {
        "ws" | "http" => "ws",
        "wss" | "https" => "wss",
        _ => return Err(NodeError::InvalidLookupUrl),
    };
    url.set_scheme(scheme)
        .map_err(|_| NodeError::InvalidLookupUrl)?;
    Ok(url)
}

pub fn parse_secret_key(value: &str) -> Result<SecretKey, NodeError> {
    decode_key(value)
        .map(|bytes| SecretKey::from_bytes(&bytes))
        .ok_or(NodeError::InvalidSecretKey)
}

fn relay_config(relay: RelayUrl) -> RelayConfig {
    RelayConfig::from(relay).with_auth_token(RELAY_TOKEN)
}

type Listed = Arc<Mutex<HashSet<RelayUrl>>>;

/// An endpoint that says goodbye to its hosts once nothing dials or holds a connection on it.
pub struct Bound(Endpoint);

impl std::ops::Deref for Bound {
    type Target = Endpoint;

    fn deref(&self) -> &Endpoint {
        &self.0
    }
}

impl Drop for Bound {
    fn drop(&mut self) {
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            let endpoint = self.0.clone();
            runtime.spawn(async move { endpoint.close().await });
        }
    }
}

/// The client's endpoint. iroh sends a relay its token only when the relay is in the
/// endpoint's own list, and a dial can name one that is not, so `addr` lists it
/// first. Listing a relay makes iroh measure the network again, so it is done once.
#[derive(Clone)]
pub struct Dialer {
    current: Arc<watch::Sender<Arc<Bound>>>,
    /// Endpoints that were replaced and may still carry connections.
    replaced: Arc<StdMutex<Vec<Weak<Bound>>>>,
    bound_at: Arc<Mutex<Instant>>,
    listed: Listed,
    pub lookup: Option<crate::pkarr::Client>,
}

impl Dialer {
    pub fn endpoint(&self) -> Arc<Bound> {
        self.current.borrow().clone()
    }

    pub fn replacements(&self) -> watch::Receiver<Arc<Bound>> {
        self.current.subscribe()
    }

    /// The current endpoint and every replaced one still in use.
    pub fn endpoints(&self) -> Vec<Arc<Bound>> {
        let mut endpoints = vec![self.endpoint()];
        if let Ok(mut replaced) = self.replaced.lock() {
            replaced.retain(|endpoint| endpoint.strong_count() > 0);
            endpoints.extend(replaced.iter().filter_map(Weak::upgrade));
        }
        endpoints
    }

    pub async fn network_changed(&self) {
        self.revive(MIN_ENDPOINT_AGE_ON_NETWORK_CHANGE).await;
        for endpoint in self.endpoints() {
            endpoint.network_change().await;
        }
    }

    /// Replaces an endpoint that lost its relay. iroh retries a relay after a delay that grows
    /// past 16 seconds and cannot be cut short, so after an outage every host would wait it out
    /// on a network that works. Open connections keep the endpoint they were dialed on.
    pub async fn revive(&self, min_age: Duration) {
        let mut bound_at = self.bound_at.lock().await;
        if bound_at.elapsed() < min_age {
            return;
        }
        let online = self
            .endpoint()
            .home_relay_status()
            .get()
            .iter()
            .any(|relay| relay.is_connected());
        let listed = self.listed.lock().await;
        if online || listed.is_empty() {
            return;
        }
        if let Ok(endpoint) = builder(listed.iter().cloned()).bind().await {
            *bound_at = Instant::now();
            let previous = self.current.send_replace(Arc::new(Bound(endpoint)));
            if let Ok(mut replaced) = self.replaced.lock() {
                replaced.push(Arc::downgrade(&previous));
            }
        }
    }

    pub async fn list(&self, relays: &Relays) {
        let mut listed = self.listed.lock().await;
        for relay in relays.iter() {
            if listed.insert(relay.clone()) {
                self.endpoint()
                    .insert_relay(relay.clone(), Arc::new(relay_config(relay.clone())))
                    .await;
            }
        }
    }

    /// A saved address that no longer parses is left out. A relay still finds the host.
    pub async fn addr(&self, id: EndpointId, relays: &Relays, direct: &[String]) -> EndpointAddr {
        self.list(relays).await;
        let relays = relays.iter().cloned().map(TransportAddr::Relay);
        EndpointAddr::from_parts(id, relays.chain(direct_addrs(direct)))
    }
}

/// A host's saved addresses alone, or `None` when none of them parses.
pub fn nearby(id: EndpointId, direct: &[String]) -> Option<EndpointAddr> {
    let addr = EndpointAddr::from_parts(id, direct_addrs(direct));
    (!addr.is_empty()).then_some(addr)
}

fn direct_addrs(direct: &[String]) -> impl Iterator<Item = TransportAddr> + '_ {
    direct
        .iter()
        .filter_map(|value| value.parse::<SocketAddr>().ok())
        .map(TransportAddr::Ip)
}

fn transport(max_streams: u32) -> QuicTransportConfig {
    QuicTransportConfig::builder()
        .max_concurrent_bidi_streams(VarInt::from_u32(max_streams))
        .max_concurrent_uni_streams(VarInt::from_u32(0))
        .keep_alive_interval(KEEP_ALIVE)
        .max_idle_timeout(Some(
            IdleTimeout::try_from(IDLE_TIMEOUT).expect("idle timeout fits a QUIC varint"),
        ))
        .build()
}

fn builder(relays: impl IntoIterator<Item = RelayUrl>) -> iroh::endpoint::Builder {
    let builder = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Custom(
            relays.into_iter().map(relay_config).collect(),
        ))
        .transport_config(transport(MAX_STREAMS));
    #[cfg(test)]
    let builder = builder.ca_tls_config(iroh::tls::CaTlsConfig::insecure_skip_verify());
    builder
}

pub async fn bind_client(relays: &[RelayUrl], lookup: Option<Url>) -> Result<Dialer, NodeError> {
    let listed: Listed = Arc::new(Mutex::new(relays.iter().cloned().collect()));
    let client = builder(relays.iter().cloned());
    let endpoint = client
        .bind()
        .await
        .map_err(|e| NodeError::Bind(e.to_string()))?;
    Ok(Dialer {
        lookup: lookup.map(|url| crate::pkarr::Client::new(&endpoint, url)),
        current: Arc::new(watch::Sender::new(Arc::new(Bound(endpoint)))),
        replaced: Arc::default(),
        bound_at: Arc::new(Mutex::new(Instant::now())),
        listed,
    })
}

/// An endpoint that only ever talks through the relay. It has no addresses of
/// its own to give out and cannot reach a peer by one.
pub async fn bind_relay_only(relay: RelayUrl) -> Result<Endpoint, NodeError> {
    builder([relay])
        .clear_ip_transports()
        .bind()
        .await
        .map_err(|e| NodeError::Bind(e.to_string()))
}

pub async fn bind_host(
    relays: &Relays,
    secret: SecretKey,
    alpns: Vec<Vec<u8>>,
    port: Option<u16>,
) -> Result<Endpoint, NodeError> {
    let base = || {
        builder(relays.iter().cloned())
            .secret_key(secret.clone())
            .alpns(alpns.clone())
    };
    // Windows shows a firewall prompt for a UDP socket bound to a chosen port and
    // none for one the system picks. It blocks unsolicited packets either way
    // until the user allows the program, so a stable port buys nothing there.
    if let Some(port) = port.filter(|_| !cfg!(windows)) {
        let fixed = base()
            .clear_ip_transports()
            .bind_addr(SocketAddr::from((Ipv4Addr::UNSPECIFIED, port)))
            .and_then(|b| b.bind_addr(SocketAddr::from((Ipv6Addr::UNSPECIFIED, port))));
        if let Ok(fixed) = fixed
            && let Ok(endpoint) = fixed.bind().await
        {
            return Ok(endpoint);
        }
        tracing::warn!(port, "the fixed UDP port is taken; binding any port");
    }
    base()
        .bind()
        .await
        .map_err(|e| NodeError::Bind(e.to_string()))
}

/// The endpoint guest links name. Anyone holding a link can dial it, so it has no IP
/// transport: there is no address of the host for iroh to send them.
pub async fn bind_share(relays: &Relays, secret: SecretKey) -> Result<Endpoint, NodeError> {
    builder(relays.iter().cloned())
        .transport_config(transport(MAX_STREAMS_PER_GUEST))
        .clear_ip_transports()
        .secret_key(secret)
        .alpns(vec![GUEST_ALPN.to_vec()])
        .bind()
        .await
        .map_err(|e| NodeError::Bind(e.to_string()))
}

pub type PathListener = Arc<dyn Fn(Option<Via>, Option<IpAddr>) + Send + Sync>;

pub async fn watch_path(conn: Connection, on_path: PathListener) {
    let mut paths = conn.paths_stream();
    let mut reported = (None, None);
    while let Some(snapshot) = paths.next().await {
        let (via, addr) = snapshot
            .iter()
            .find(|path| path.is_selected())
            .map_or((None, None), |path| path_via(&path));
        let next = (via, addr.map(|addr| addr.ip().to_canonical()));
        if next != reported {
            reported = next;
            on_path(next.0, next.1);
        }
    }
    if reported.0.is_some() {
        on_path(None, None);
    }
}

fn path_via(path: &Path<'_>) -> (Option<Via>, Option<SocketAddr>) {
    match path.remote_addr() {
        iroh::TransportAddr::Ip(addr) => (Some(Via::Direct), Some(*addr)),
        _ if path.is_relay() => (Some(Via::Relay), None),
        _ => (None, None),
    }
}

pub fn selected_path(conn: &Connection) -> (Option<Via>, Option<SocketAddr>) {
    conn.paths()
        .iter()
        .find(|path| path.is_selected())
        .map_or((None, None), |path| path_via(&path))
}

pub fn close(conn: &Connection, code: u32, reason: &[u8]) {
    conn.close(VarInt::from_u32(code), reason);
}
