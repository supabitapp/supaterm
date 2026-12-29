use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u32 = 1;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all_fields = "camelCase")]
pub enum Command {
    #[serde(rename = "start")]
    Start {
        relay_urls: Vec<String>,
        #[serde(default)]
        lookup_url: Option<String>,
    },
    #[serde(rename = "host.start")]
    HostStart {
        secret_key: String,
        relay_urls: Vec<String>,
        ingress: Ingress,
        #[serde(default)]
        bind_port: Option<u16>,
        #[serde(default)]
        lookup_url: Option<String>,
    },
    #[serde(rename = "host.stop")]
    HostStop,
    #[serde(rename = "share.start")]
    ShareStart {
        secret_key: String,
        relay_urls: Vec<String>,
        ingress: Ingress,
        #[serde(default)]
        lookup_url: Option<String>,
    },
    #[serde(rename = "share.stop")]
    ShareStop,
    #[serde(rename = "dial.open")]
    DialOpen {
        id: String,
        endpoint_id: String,
        relay_urls: Vec<String>,
        #[serde(default)]
        direct_addrs: Vec<String>,
        /// A loopback port to listen on when it is free, so the origin stays
        /// the same across restarts.
        #[serde(default)]
        port: Option<u16>,
        #[serde(default)]
        by_id: bool,
        /// Where the host last said it was at home, for a dial by ID to try first.
        #[serde(default)]
        home_relay_url: Option<String>,
    },
    #[serde(rename = "dial.close")]
    DialClose { id: String },
    #[serde(rename = "pair.offer")]
    PairOffer {
        id: String,
        payload: String,
        lookup_url: String,
        #[serde(default)]
        ttl_ms: Option<u64>,
    },
    #[serde(rename = "pair.join")]
    PairJoin {
        id: String,
        words: String,
        lookup_url: String,
    },
    #[serde(rename = "pair.cancel")]
    PairCancel { id: String },
    #[serde(rename = "network.change")]
    NetworkChange,
    #[serde(rename = "stop")]
    Stop,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ingress {
    pub address: String,
    pub secret: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Via {
    Relay,
    Direct,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RelayState {
    Connecting,
    Connected,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OfferOutcome {
    Paired,
    Burned,
    Expired,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum JoinFailure {
    InvalidWords,
    NotFound,
    Used,
    Closed,
    Mismatch,
    Unreachable,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all_fields = "camelCase")]
pub enum Event {
    #[serde(rename = "hello")]
    Hello { protocol: u32, version: String },
    #[serde(rename = "ready")]
    Ready { endpoint_id: String },
    #[serde(rename = "host.ready")]
    HostReady { endpoint_id: String },
    #[serde(rename = "host.relay")]
    HostRelay { state: RelayState, url: String },
    #[serde(rename = "host.addrs")]
    HostAddrs { direct: Vec<String> },
    #[serde(rename = "host.path")]
    HostPath { id: u64, via: Option<Via> },
    #[serde(rename = "host.duplicate")]
    HostDuplicate,
    #[serde(rename = "host.stopped")]
    HostStopped,
    #[serde(rename = "share.ready")]
    ShareReady { endpoint_id: String },
    #[serde(rename = "share.relay")]
    ShareRelay { state: RelayState },
    #[serde(rename = "dial.ready")]
    DialReady { id: String, origin: String },
    #[serde(rename = "dial.updated")]
    DialUpdated { id: String },
    #[serde(rename = "dial.path")]
    DialPath {
        id: String,
        via: Option<Via>,
        #[serde(skip_serializing_if = "Option::is_none")]
        peer_ip: Option<std::net::IpAddr>,
    },
    #[serde(rename = "dial.closed")]
    DialClosed { id: String },
    #[serde(rename = "pair.words")]
    PairWords {
        id: String,
        words: String,
        expires_in_ms: u64,
    },
    #[serde(rename = "pair.done")]
    PairDone { id: String, outcome: OfferOutcome },
    #[serde(rename = "pair.joined")]
    PairJoined { id: String, payload: String },
    #[serde(rename = "pair.failed")]
    PairFailed { id: String, reason: JoinFailure },
    #[serde(rename = "error")]
    Error {
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        command: String,
        message: String,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngressPreamble<'a> {
    pub secret: &'a str,
    pub endpoint_id: &'a str,
    pub connection_id: u64,
    pub via: Via,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_address: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commands_decode_from_the_wire_names() {
        let command: Command = serde_json::from_str(
            r#"{"type":"dial.open","id":"a","endpointId":"00","relayUrls":["https://r/","https://s/"],"directAddrs":["10.0.0.2:5"],"homeRelayUrl":"https://s/"}"#,
        )
        .unwrap();
        match command {
            Command::DialOpen {
                id,
                endpoint_id,
                relay_urls,
                direct_addrs,
                port,
                by_id,
                home_relay_url,
            } => {
                assert_eq!((port, by_id), (None, false));
                assert_eq!(home_relay_url.as_deref(), Some("https://s/"));
                assert_eq!(relay_urls, ["https://r/", "https://s/"]);
                assert_eq!(
                    (id.as_str(), endpoint_id.as_str(), direct_addrs.len()),
                    ("a", "00", 1)
                );
            }
            other => panic!("unexpected {other:?}"),
        }
        let host: Command = serde_json::from_str(
            r#"{"type":"host.start","secretKey":"ab","relayUrls":["https://r/"],"ingress":{"address":"127.0.0.1:1","secret":"s"}}"#,
        )
        .unwrap();
        assert!(matches!(
            host,
            Command::HostStart {
                bind_port: None,
                lookup_url: None,
                ..
            }
        ));
    }

    #[test]
    fn events_encode_with_wire_names() {
        let json = serde_json::to_string(&Event::DialPath {
            id: "a".into(),
            via: Some(Via::Direct),
            peer_ip: Some("192.168.1.8".parse().unwrap()),
        })
        .unwrap();
        assert_eq!(
            json,
            r#"{"type":"dial.path","id":"a","via":"direct","peerIp":"192.168.1.8"}"#
        );
        let json = serde_json::to_string(&Event::PairFailed {
            id: "p".into(),
            reason: JoinFailure::NotFound,
        })
        .unwrap();
        assert_eq!(
            json,
            r#"{"type":"pair.failed","id":"p","reason":"not-found"}"#
        );
        let json = serde_json::to_string(&Event::PairWords {
            id: "p".into(),
            words: "a-b-c-d".into(),
            expires_in_ms: 5,
        })
        .unwrap();
        assert_eq!(
            json,
            r#"{"type":"pair.words","id":"p","words":"a-b-c-d","expiresInMs":5}"#
        );
    }
}
