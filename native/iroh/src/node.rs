use std::{
    collections::HashSet,
    net::{Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};

use iroh::{
    Endpoint, EndpointAddr, EndpointId, RelayConfig, RelayMode, RelayUrl, SecretKey, TransportAddr,
    address_lookup::{PkarrPublisher, PkarrResolver},
    endpoint::{Connection, IdleTimeout, Path, QuicTransportConfig, VarInt, presets},
};
use thiserror::Error;
use tokio::sync::Mutex;
use url::Url;

use crate::protocol::Via;

pub const TUNNEL_ALPN: &[u8] = b"supaterm/tunnel/1";
pub const PAIR_ALPN: &[u8] = b"supaterm/pair/1";
pub const PROBE_ALPN: &[u8] = b"supaterm/probe/1";

/// Public by design: it keeps other iroh apps off a relay, and ships in every build.
pub const RELAY_TOKEN: &str = "supaterm-relay-1";

pub const CLOSE_OK: u32 = 0;
pub const CLOSE_PROTOCOL: u32 = 1;
pub const CLOSE_BUSY: u32 = 2;
pub const CLOSE_USED: u32 = 3;
pub const CLOSE_MISMATCH: u32 = 4;

const MAX_STREAMS: u32 = 256;
const KEEP_ALIVE: Duration = Duration::from_secs(15);
const IDLE_TIMEOUT: Duration = Duration::from_secs(45);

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
        let urls: Result<Vec<RelayUrl>, _> = values.iter().map(|value| value.parse()).collect();
        Self::new(urls.map_err(|_| NodeError::InvalidRelayUrl)?)
    }

    pub fn iter(&self) -> impl Iterator<Item = &RelayUrl> {
        self.0.iter()
    }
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

pub fn parse_lookup_url(value: Option<&str>) -> Result<Option<Url>, NodeError> {
    value
        .map(|value| value.parse().map_err(|_| NodeError::InvalidLookupUrl))
        .transpose()
}

pub fn parse_secret_key(value: &str) -> Result<SecretKey, NodeError> {
    decode_key(value)
        .map(|bytes| SecretKey::from_bytes(&bytes))
        .ok_or(NodeError::InvalidSecretKey)
}

fn relay_config(relay: RelayUrl) -> RelayConfig {
    RelayConfig::from(relay).with_auth_token(RELAY_TOKEN)
}

/// A client endpoint. iroh sends a relay its token only when the relay is in the
/// endpoint's own list, and a dial can name one that is not, so `addr` lists it
/// first. Listing a relay makes iroh measure the network again, so it is done once.
#[derive(Clone)]
pub struct Dialer {
    pub endpoint: Endpoint,
    listed: Arc<Mutex<HashSet<RelayUrl>>>,
}

impl Dialer {
    /// A dial `by_id` names neither relays nor saved addresses: the host's published
    /// record gives its home relay, so the relays it is not on never see this dial.
    /// Otherwise a saved address that no longer parses is left out, and a relay still finds the host.
    pub async fn addr(
        &self,
        id: EndpointId,
        relays: &Relays,
        direct: &[String],
        by_id: bool,
    ) -> EndpointAddr {
        let mut listed = self.listed.lock().await;
        for relay in relays.iter() {
            if listed.insert(relay.clone()) {
                self.endpoint
                    .insert_relay(relay.clone(), Arc::new(relay_config(relay.clone())))
                    .await;
            }
        }
        if by_id {
            return EndpointAddr::new(id);
        }
        let relays = relays.iter().cloned().map(TransportAddr::Relay);
        let direct = direct
            .iter()
            .filter_map(|value| value.parse::<SocketAddr>().ok())
            .map(TransportAddr::Ip);
        EndpointAddr::from_parts(id, relays.chain(direct))
    }
}

fn transport() -> QuicTransportConfig {
    QuicTransportConfig::builder()
        .max_concurrent_bidi_streams(VarInt::from_u32(MAX_STREAMS))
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
        .transport_config(transport());
    #[cfg(test)]
    let builder = builder.ca_tls_config(iroh::tls::CaTlsConfig::insecure_skip_verify());
    builder
}

pub async fn bind_client(relays: &Relays, lookup: Option<Url>) -> Result<Dialer, NodeError> {
    let mut client = builder(relays.iter().cloned());
    if let Some(url) = lookup {
        client = client.address_lookup(PkarrResolver::builder(url));
    }
    let endpoint = client
        .bind()
        .await
        .map_err(|e| NodeError::Bind(e.to_string()))?;
    Ok(Dialer {
        endpoint,
        listed: Arc::new(Mutex::new(relays.iter().cloned().collect())),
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
            Some(url) => host.address_lookup(PkarrPublisher::builder(url)),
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

pub fn path_via(path: &Path<'_>) -> (Option<Via>, Option<SocketAddr>) {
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
