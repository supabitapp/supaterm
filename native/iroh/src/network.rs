use std::time::Duration;

use iroh::endpoint::{Builder, IdleTimeout, QuicTransportConfig, VarInt, presets};
use iroh::{Endpoint, RelayConfig, RelayMap, RelayMode};

pub const ALPN: &[u8] = b"supaterm/http/1";
pub const MAX_STREAMS: u32 = 256;
const KEEP_ALIVE: Duration = Duration::from_secs(15);
const IDLE_TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Debug, Clone, Default)]
pub struct Network {
    pub relays: Vec<RelayConfig>,
    /// Whether peers may reach this endpoint over IP paths, or only through a relay.
    pub direct: bool,
}

impl Network {
    pub(crate) fn builder(&self) -> Builder {
        let transport = QuicTransportConfig::builder()
            .max_concurrent_bidi_streams(VarInt::from_u32(MAX_STREAMS))
            .max_concurrent_uni_streams(VarInt::from_u32(0))
            .keep_alive_interval(KEEP_ALIVE)
            .max_idle_timeout(Some(
                IdleTimeout::try_from(IDLE_TIMEOUT).expect("idle timeout fits a QUIC varint"),
            ))
            .build();
        let relay_mode = if self.relays.is_empty() {
            RelayMode::Disabled
        } else {
            RelayMode::Custom(RelayMap::from_iter(self.relays.iter().cloned()))
        };
        let builder = Endpoint::builder(presets::Minimal)
            .relay_mode(relay_mode)
            .transport_config(transport);
        if self.direct {
            builder
        } else {
            builder.clear_ip_transports()
        }
    }
}
