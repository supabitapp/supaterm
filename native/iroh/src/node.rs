use std::{
    net::{Ipv4Addr, Ipv6Addr, SocketAddr},
    time::Duration,
};

use iroh::{
    Endpoint, EndpointAddr, EndpointId, RelayMode, RelayUrl, SecretKey,
    endpoint::{Connection, IdleTimeout, QuicTransportConfig, VarInt, presets},
};
use thiserror::Error;

use crate::protocol::Via;

pub const TUNNEL_ALPN: &[u8] = b"supaterm/tunnel/1";
pub const PAIR_ALPN: &[u8] = b"supaterm/pair/1";
pub const PROBE_ALPN: &[u8] = b"supaterm/probe/1";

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
    #[error("invalid endpoint id")]
    InvalidEndpointId,
    #[error("invalid secret key")]
    InvalidSecretKey,
    #[error("invalid address {0}")]
    InvalidAddress(String),
    #[error("could not start the endpoint: {0}")]
    Bind(String),
}

pub fn parse_relay_url(value: &str) -> Result<RelayUrl, NodeError> {
    value.parse().map_err(|_| NodeError::InvalidRelayUrl)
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

pub fn parse_secret_key(value: &str) -> Result<SecretKey, NodeError> {
    decode_key(value)
        .map(|bytes| SecretKey::from_bytes(&bytes))
        .ok_or(NodeError::InvalidSecretKey)
}

pub fn endpoint_addr(
    id: EndpointId,
    relay: RelayUrl,
    direct: &[String],
) -> Result<EndpointAddr, NodeError> {
    let mut addr = EndpointAddr::new(id).with_relay_url(relay);
    for value in direct {
        let socket: SocketAddr = value
            .parse()
            .map_err(|_| NodeError::InvalidAddress(value.clone()))?;
        addr = addr.with_ip_addr(socket);
    }
    Ok(addr)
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

fn builder(relay: RelayUrl) -> iroh::endpoint::Builder {
    let builder = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::custom([relay]))
        .transport_config(transport());
    #[cfg(test)]
    let builder = builder.ca_tls_config(iroh::tls::CaTlsConfig::insecure_skip_verify());
    builder
}

pub async fn bind_client(relay: RelayUrl) -> Result<Endpoint, NodeError> {
    builder(relay)
        .bind()
        .await
        .map_err(|e| NodeError::Bind(e.to_string()))
}

/// An endpoint that only ever talks through the relay. It has no addresses of
/// its own to give out and cannot reach a peer by one.
pub async fn bind_relay_only(relay: RelayUrl, secret: SecretKey) -> Result<Endpoint, NodeError> {
    builder(relay)
        .secret_key(secret)
        .clear_ip_transports()
        .bind()
        .await
        .map_err(|e| NodeError::Bind(e.to_string()))
}

pub async fn bind_host(
    relay: RelayUrl,
    secret: SecretKey,
    alpns: Vec<Vec<u8>>,
    port: Option<u16>,
) -> Result<Endpoint, NodeError> {
    let base = || {
        builder(relay.clone())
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

pub fn selected_path(conn: &Connection) -> (Option<Via>, Option<SocketAddr>) {
    let paths = conn.paths();
    let Some(path) = paths.iter().find(|path| path.is_selected()) else {
        return (None, None);
    };
    match path.remote_addr() {
        iroh::TransportAddr::Ip(addr) => (Some(Via::Direct), Some(*addr)),
        _ if path.is_relay() => (Some(Via::Relay), None),
        _ => (None, None),
    }
}

pub fn close(conn: &Connection, code: u32, reason: &[u8]) {
    conn.close(VarInt::from_u32(code), reason);
}
