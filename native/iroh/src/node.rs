use std::{
    collections::{HashMap, HashSet},
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::{Arc, LazyLock},
    time::Duration,
};

use futures_lite::StreamExt;
use iroh::{
    Endpoint, EndpointAddr, EndpointId, RelayConfig, RelayMode, RelayUrl, SecretKey, TransportAddr,
    address_lookup::{
        AddrFilter, AddressLookup, AddressLookupBuilder, AddressLookupBuilderError, EndpointInfo,
        Error as LookupError, Item, PkarrPublisher, PkarrRelayClient,
    },
    endpoint::{Connection, IdleTimeout, Path, QuicTransportConfig, VarInt, presets},
};
use n0_future::boxed::BoxStream;
use thiserror::Error;
use tokio::sync::{Mutex, Notify};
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
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(2);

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
    value.parse().map_err(|_| NodeError::InvalidLookupUrl)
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
/// The hosts to look up, each with who to tell when a lookup finds it elsewhere.
type DialedById = Arc<std::sync::Mutex<HashMap<EndpointId, Arc<Notify>>>>;

/// The relay each host was last found on. A phone ends its transport while it is in
/// the background, so this outlives the endpoint that asked.
static FOUND: LazyLock<std::sync::Mutex<HashMap<EndpointId, EndpointInfo>>> =
    LazyLock::new(Default::default);

/// A client endpoint. iroh sends a relay its token only when the relay is in the
/// endpoint's own list, and a dial can name one that is not, so `addr` lists it
/// first. Listing a relay makes iroh measure the network again, so it is done once.
#[derive(Clone)]
pub struct Dialer {
    pub endpoint: Endpoint,
    listed: Listed,
    by_id: DialedById,
}

/// iroh looks a peer up on every dial that has no path yet. Only hosts dialed by ID
/// are looked up, a slow answer is abandoned, and a relay this client does not list
/// is refused, since it would get no token. A host found before is dialed where it was
/// while the lookup says whether it moved.
#[derive(Debug)]
struct HostLookup {
    url: Url,
    listed: Listed,
    by_id: DialedById,
}

#[derive(Debug)]
struct HostResolver {
    client: PkarrRelayClient,
    listed: Listed,
    by_id: DialedById,
}

impl AddressLookupBuilder for HostLookup {
    fn into_address_lookup(
        self,
        endpoint: &Endpoint,
    ) -> Result<impl AddressLookup, AddressLookupBuilderError> {
        let dns = endpoint.dns_resolver()?.clone();
        Ok(HostResolver {
            client: PkarrRelayClient::new(self.url, endpoint.tls_config().clone(), dns),
            listed: self.listed,
            by_id: self.by_id,
        })
    }
}

fn lookup_failed(error: std::io::Error) -> LookupError {
    LookupError::from_err_any("supaterm", error)
}

async fn on_listed_relays(info: EndpointInfo, listed: Listed) -> Result<Item, LookupError> {
    let listed = listed.lock().await;
    if info.relay_urls().all(|relay| listed.contains(relay)) {
        Ok(Item::new(info, "supaterm", None))
    } else {
        Err(lookup_failed(std::io::Error::other(
            "the record names an unlisted relay",
        )))
    }
}

async fn look_up(
    client: PkarrRelayClient,
    id: EndpointId,
    listed: Listed,
    moved: Arc<Notify>,
) -> Result<Item, LookupError> {
    let packet = tokio::time::timeout(LOOKUP_TIMEOUT, client.resolve(id))
        .await
        .map_err(|_| lookup_failed(std::io::ErrorKind::TimedOut.into()))?
        .map_err(|error| lookup_failed(std::io::Error::other(error)))?;
    let info = EndpointInfo::from_pkarr_signed_packet(&packet)
        .map_err(|error| lookup_failed(std::io::Error::other(error)))?;
    let item = on_listed_relays(info.clone(), listed).await?;
    if let Ok(mut found) = FOUND.lock()
        && let Some(before) = found.insert(id, info.clone())
        && !before.relay_urls().eq(info.relay_urls())
    {
        moved.notify_waiters();
    }
    Ok(item)
}

impl AddressLookup for HostResolver {
    fn resolve(&self, id: EndpointId) -> Option<BoxStream<Result<Item, LookupError>>> {
        let moved = self.by_id.lock().ok()?.get(&id)?.clone();
        let looked_up = n0_future::stream::once_future(look_up(
            self.client.clone(),
            id,
            self.listed.clone(),
            moved,
        ));
        Some(match FOUND.lock().ok()?.get(&id).cloned() {
            Some(info) => {
                let before = on_listed_relays(info, self.listed.clone());
                Box::pin(n0_future::stream::once_future(before).chain(looked_up))
            }
            None => Box::pin(looked_up),
        })
    }
}

impl Dialer {
    async fn list(&self, relays: &Relays) {
        let mut listed = self.listed.lock().await;
        for relay in relays.iter() {
            if listed.insert(relay.clone()) {
                self.endpoint
                    .insert_relay(relay.clone(), Arc::new(relay_config(relay.clone())))
                    .await;
            }
        }
    }

    /// A saved address that no longer parses is left out. A relay still finds the host.
    pub async fn addr(&self, id: EndpointId, relays: &Relays, direct: &[String]) -> EndpointAddr {
        self.list(relays).await;
        if let Ok(mut dialed) = self.by_id.lock() {
            dialed.remove(&id);
        }
        let relays = relays.iter().cloned().map(TransportAddr::Relay);
        EndpointAddr::from_parts(id, relays.chain(direct_addrs(direct)))
    }

    /// Names neither relays nor saved addresses: the host's record gives its home relay.
    /// Naming other relays sends the dial to each, and a saved address that no longer
    /// answers holds the relay path back by about a second.
    ///
    /// `home` is where the host last said it was, which outranks an older lookup and is
    /// all there is after a restart. The notice comes when a lookup finds the host elsewhere.
    pub async fn addr_by_id(
        &self,
        id: EndpointId,
        relays: &Relays,
        home: Option<RelayUrl>,
    ) -> (EndpointAddr, Arc<Notify>) {
        self.list(relays).await;
        if let Some(home) = home
            && let Ok(mut found) = FOUND.lock()
        {
            found.insert(id, EndpointInfo::new(id).with_relay_url(home));
        }
        let moved = match self.by_id.lock() {
            Ok(mut dialed) => dialed.entry(id).or_default().clone(),
            Err(_) => Arc::default(),
        };
        (EndpointAddr::new(id), moved)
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
    let by_id = DialedById::default();
    let client = builder(relays.iter().cloned());
    let client = match lookup {
        Some(url) => client.address_lookup(HostLookup {
            url,
            listed: listed.clone(),
            by_id: by_id.clone(),
        }),
        None => client,
    };
    let endpoint = client
        .bind()
        .await
        .map_err(|e| NodeError::Bind(e.to_string()))?;
    Ok(Dialer {
        endpoint,
        listed,
        by_id,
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
    lookup: Option<Url>,
) -> Result<Endpoint, NodeError> {
    let base = || {
        let host = builder(relays.iter().cloned())
            .secret_key(secret.clone())
            .alpns(alpns.clone());
        match lookup.clone() {
            Some(url) => host
                .address_lookup(PkarrPublisher::builder(url).addr_filter(AddrFilter::relay_only())),
            None => host,
        }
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
pub async fn bind_share(
    relays: &Relays,
    secret: SecretKey,
    lookup: Option<Url>,
) -> Result<Endpoint, NodeError> {
    let share = builder(relays.iter().cloned())
        .transport_config(transport(MAX_STREAMS_PER_GUEST))
        .clear_ip_transports()
        .secret_key(secret)
        .alpns(vec![GUEST_ALPN.to_vec()]);
    match lookup {
        Some(url) => {
            share.address_lookup(PkarrPublisher::builder(url).addr_filter(AddrFilter::relay_only()))
        }
        None => share,
    }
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
