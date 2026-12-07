use std::net::SocketAddr;
use std::str::FromStr;
use std::time::Duration;

use data_encoding::BASE64URL_NOPAD;
use iroh::{EndpointId, RelayConfig, RelayUrl, SecretKey};
use iroh_relay::RelayQuicConfig;
use serde::{Deserialize, Serialize};

use crate::gateway::{Failure, Target, Via};
use crate::host::HostConfig;
use crate::network::Network;
use crate::pair::{CODE_LIFETIME, ClaimStatus, MAX_PAYLOAD_BYTES, OfferStatus};

pub const PROTOCOL_VERSION: u32 = 1;
const MAX_RELAYS: usize = 8;
const MAX_DIRECT_ADDRESSES: usize = 16;
const MAX_ID_BYTES: usize = 128;
const MIN_SECRET_BYTES: usize = 16;
const MAX_SECRET_BYTES: usize = 512;
const MAX_CODE_BYTES: usize = 256;

pub enum Command {
    Start(Box<Start>),
    Open(Open),
    Offer(Offer),
    Claim(Claim),
    Close { id: String },
    NetworkChange,
}

pub struct Start {
    pub network: Network,
    pub host: Option<HostConfig>,
    pub verbose: bool,
}

pub struct Open {
    pub id: String,
    pub target: Target,
    pub port: u16,
}

pub struct Offer {
    pub id: String,
    pub payload: String,
    pub lifetime: Duration,
}

pub struct Claim {
    pub id: String,
    pub code: String,
}

#[derive(Deserialize)]
struct WireLine {
    version: u32,
    #[serde(flatten)]
    command: WireCommand,
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
enum WireCommand {
    Start {
        relays: Vec<WireRelay>,
        direct: bool,
        host: Option<WireHost>,
        #[serde(default)]
        verbose: bool,
    },
    Open {
        id: String,
        endpoint_id: String,
        relay_url: Option<String>,
        #[serde(default)]
        direct_addresses: Vec<String>,
        #[serde(default)]
        port: u16,
    },
    Offer {
        id: String,
        payload: String,
        ttl_ms: Option<u64>,
    },
    Claim {
        id: String,
        code: String,
    },
    Close {
        id: String,
    },
    NetworkChange,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireRelay {
    url: String,
    quic_port: Option<u16>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireHost {
    secret_key: String,
    ingress_address: String,
    ingress_secret: String,
}

pub fn decode_command(line: &[u8]) -> Result<Command, &'static str> {
    let line: WireLine = serde_json::from_slice(line).map_err(|_| "command is not valid")?;
    if line.version != PROTOCOL_VERSION {
        return Err("unsupported protocol version");
    }
    match line.command {
        WireCommand::Start {
            relays,
            direct,
            host,
            verbose,
        } => {
            if relays.len() > MAX_RELAYS {
                return Err("too many relays");
            }
            let relays = relays
                .into_iter()
                .map(|relay| {
                    let quic = relay.quic_port.map(RelayQuicConfig::new);
                    Ok(RelayConfig::new(relay_url(&relay.url)?, quic))
                })
                .collect::<Result<_, &'static str>>()?;
            Ok(Command::Start(Box::new(Start {
                network: Network { relays, direct },
                host: host.map(host_config).transpose()?,
                verbose,
            })))
        }
        WireCommand::Open {
            id,
            endpoint_id,
            relay_url: relay,
            direct_addresses,
            port,
        } => {
            if direct_addresses.len() > MAX_DIRECT_ADDRESSES {
                return Err("too many direct addresses");
            }
            let target = Target {
                id: EndpointId::from_str(&endpoint_id).map_err(|_| "endpointId is not a key")?,
                relay: relay.as_deref().map(relay_url).transpose()?,
                direct: direct_addresses
                    .iter()
                    .map(|address| address.parse())
                    .collect::<Result<_, _>>()
                    .map_err(|_| "directAddresses must be ip:port")?,
            };
            Ok(Command::Open(Open {
                id: command_id(id)?,
                target,
                port,
            }))
        }
        WireCommand::Offer {
            id,
            payload,
            ttl_ms,
        } => {
            if payload.is_empty() || payload.len() > MAX_PAYLOAD_BYTES {
                return Err("payload must be 1-4096 bytes");
            }
            let lifetime = ttl_ms.map_or(CODE_LIFETIME, Duration::from_millis);
            if lifetime.is_zero() || lifetime > CODE_LIFETIME {
                return Err("ttlMs must be 1-300000");
            }
            Ok(Command::Offer(Offer {
                id: command_id(id)?,
                payload,
                lifetime,
            }))
        }
        WireCommand::Claim { id, code } => {
            if code.len() > MAX_CODE_BYTES {
                return Err("code is too long");
            }
            Ok(Command::Claim(Claim {
                id: command_id(id)?,
                code,
            }))
        }
        WireCommand::Close { id } => Ok(Command::Close {
            id: command_id(id)?,
        }),
        WireCommand::NetworkChange => Ok(Command::NetworkChange),
    }
}

fn command_id(id: String) -> Result<String, &'static str> {
    if id.is_empty() || id.len() > MAX_ID_BYTES {
        return Err("id must be 1-128 bytes");
    }
    Ok(id)
}

// Plain HTTP reaches a relay only on this machine, where development relays run.
fn relay_url(value: &str) -> Result<RelayUrl, &'static str> {
    let url = RelayUrl::from_str(value).map_err(|_| "relay url is not valid")?;
    let local = matches!(url.host_str(), Some("127.0.0.1" | "[::1]" | "localhost"));
    match url.scheme() {
        "https" => Ok(url),
        "http" if local => Ok(url),
        _ => Err("relay url must be https"),
    }
}

fn host_config(host: WireHost) -> Result<HostConfig, &'static str> {
    let secret: [u8; 32] = BASE64URL_NOPAD
        .decode(host.secret_key.as_bytes())
        .ok()
        .and_then(|bytes| bytes.try_into().ok())
        .ok_or("secretKey must be 32 base64url bytes")?;
    let ingress: SocketAddr = host
        .ingress_address
        .parse()
        .ok()
        .filter(|address: &SocketAddr| address.ip().is_loopback() && address.port() != 0)
        .ok_or("ingressAddress must be a loopback ip:port")?;
    if !valid_secret(&host.ingress_secret) {
        return Err("ingressSecret must be 16-512 characters of [A-Za-z0-9._~+/=-]");
    }
    Ok(HostConfig {
        secret_key: SecretKey::from_bytes(&secret),
        ingress,
        ingress_secret: host.ingress_secret,
    })
}

fn valid_secret(secret: &str) -> bool {
    (MIN_SECRET_BYTES..=MAX_SECRET_BYTES).contains(&secret.len())
        && secret
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._~+/=-".contains(&byte))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    Hello,
    Status { status: NodeStatus },
    Gateway { id: String, gateway: GatewayStatus },
    Offer { id: String, offer: OfferStatus },
    Claim { id: String, claim: ClaimStatus },
    Error { code: ErrorCode, message: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum NodeStatus {
    Starting,
    Running {
        endpoint_id: Option<String>,
        relays: Vec<RelayStatus>,
        direct_addresses: Vec<String>,
    },
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RelayStatus {
    pub url: String,
    pub connected: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum GatewayStatus {
    Listening { origin: String },
    Connected { via: Via },
    Disconnected { failure: Option<Failure> },
    Closed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ErrorCode {
    BadCommand,
    StartFailed,
    OpenFailed,
}

#[derive(Serialize)]
struct EventLine<'a> {
    version: u32,
    #[serde(flatten)]
    event: &'a Event,
}

pub fn encode_event(event: &Event) -> Vec<u8> {
    let mut line = serde_json::to_vec(&EventLine {
        version: PROTOCOL_VERSION,
        event,
    })
    .expect("events serialize");
    line.push(b'\n');
    line
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pair::{ClaimFailure, OfferEnd};

    const KEY: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const ID: &str = "3b6a27bcceb6a42d62a3a8d02a6f0d73653215771de243a63ac048a18b59da29";

    fn start(relay: &str, host: &str) -> String {
        format!(r#"{{"version":1,"type":"start","relays":[{relay}],"direct":true,"host":{host}}}"#)
    }

    fn host(ingress: &str, secret: &str) -> String {
        format!(
            r#"{{"secretKey":"{KEY}","ingressAddress":"{ingress}","ingressSecret":"{secret}"}}"#
        )
    }

    fn rejected(line: &str) -> &'static str {
        decode_command(line.as_bytes()).err().expect(line)
    }

    #[test]
    fn decodes_a_host_start_with_the_identity_the_relay_address_names() {
        let line = start(
            r#"{"url":"https://iroh.supaterm.com","quicPort":7842}"#,
            &host("127.0.0.1:4100", "abcdefghijklmnop"),
        );
        let Ok(Command::Start(start)) = decode_command(line.as_bytes()) else {
            panic!("start did not decode");
        };
        let host = start.host.expect("host");
        assert_eq!(host.secret_key.public().to_string(), ID);
        assert_eq!(host.ingress.port(), 4100);
        assert_eq!(
            start.network.relays[0].quic.as_ref().map(|quic| quic.port),
            Some(7842)
        );
        assert!(start.network.direct);
    }

    #[test]
    fn refuses_commands_that_would_leave_this_machine_unprotected() {
        let ok = host("127.0.0.1:4100", "abcdefghijklmnop");
        assert_eq!(
            rejected(&start(r#"{"url":"http://relay.example.com"}"#, "null")),
            "relay url must be https"
        );
        assert!(
            decode_command(start(r#"{"url":"http://127.0.0.1:3340"}"#, "null").as_bytes()).is_ok()
        );
        assert_eq!(
            rejected(&start("", &host("192.168.1.5:4100", "abcdefghijklmnop"))),
            "ingressAddress must be a loopback ip:port"
        );
        assert_eq!(
            rejected(&start("", &host("127.0.0.1:4100", "short"))),
            "ingressSecret must be 16-512 characters of [A-Za-z0-9._~+/=-]"
        );
        assert_eq!(
            rejected(&start("", &ok).replace("\"version\":1", "\"version\":2")),
            "unsupported protocol version"
        );
        assert_eq!(
            rejected(r#"{"version":1,"type":"open","id":"a","endpointId":"nope","relayUrl":null}"#),
            "endpointId is not a key"
        );
        assert_eq!(
            rejected(&format!(
                r#"{{"version":1,"type":"open","id":"","endpointId":"{ID}","relayUrl":null}}"#
            )),
            "id must be 1-128 bytes"
        );
    }

    #[test]
    fn decodes_an_offer_within_a_codes_lifetime_and_a_claim_as_typed() {
        let offer = |rest: &str| format!(r#"{{"version":1,"type":"offer","id":"a"{rest}}}"#);
        let Ok(Command::Offer(decoded)) =
            decode_command(offer(r#","payload":"https://x.test/pair#token=t""#).as_bytes())
        else {
            panic!("offer did not decode");
        };
        assert_eq!(decoded.payload, "https://x.test/pair#token=t");
        assert_eq!(decoded.lifetime, CODE_LIFETIME);
        let Ok(Command::Offer(brief)) =
            decode_command(offer(r#","payload":"p","ttlMs":1500"#).as_bytes())
        else {
            panic!("offer did not decode");
        };
        assert_eq!(brief.lifetime, Duration::from_millis(1500));
        assert_eq!(
            rejected(&offer(r#","payload":"p","ttlMs":300001"#)),
            "ttlMs must be 1-300000"
        );
        assert_eq!(
            rejected(&offer(r#","payload":"p","ttlMs":0"#)),
            "ttlMs must be 1-300000"
        );
        assert_eq!(
            rejected(&offer(r#","payload":"""#)),
            "payload must be 1-4096 bytes"
        );
        assert_eq!(
            rejected(&offer(&format!(r#","payload":"{}""#, "p".repeat(4097)))),
            "payload must be 1-4096 bytes"
        );
        let Ok(Command::Claim(claim)) = decode_command(
            br#"{"version":1,"type":"claim","id":"b","code":" Violin garden-TIGER lamp zoo "}"#,
        ) else {
            panic!("claim did not decode");
        };
        assert_eq!(claim.code, " Violin garden-TIGER lamp zoo ");
    }

    #[test]
    fn events_carry_the_wire_names_the_server_decodes() {
        let line = |event| String::from_utf8(encode_event(&event)).unwrap();
        assert_eq!(line(Event::Hello), "{\"version\":1,\"type\":\"hello\"}\n");
        assert_eq!(
            line(Event::Gateway {
                id: "a".into(),
                gateway: GatewayStatus::Disconnected {
                    failure: Some(Failure::HostOffline)
                }
            }),
            "{\"version\":1,\"type\":\"gateway\",\"id\":\"a\",\"gateway\":{\"state\":\"disconnected\",\"failure\":\"host-offline\"}}\n"
        );
        assert_eq!(
            line(Event::Offer {
                id: "a".into(),
                offer: OfferStatus::Waiting {
                    code: "violin-garden-tiger-lamp-zoo".into(),
                    expires_in_ms: 300_000
                }
            }),
            "{\"version\":1,\"type\":\"offer\",\"id\":\"a\",\"offer\":{\"state\":\"waiting\",\"code\":\"violin-garden-tiger-lamp-zoo\",\"expiresInMs\":300000}}\n"
        );
        assert_eq!(
            line(Event::Offer {
                id: "a".into(),
                offer: OfferStatus::Ended {
                    reason: OfferEnd::WrongCode
                }
            }),
            "{\"version\":1,\"type\":\"offer\",\"id\":\"a\",\"offer\":{\"state\":\"ended\",\"reason\":\"wrong-code\"}}\n"
        );
        assert_eq!(
            line(Event::Offer {
                id: "a".into(),
                offer: OfferStatus::Claimed {
                    endpoint_id: ID.into()
                }
            }),
            format!(
                "{{\"version\":1,\"type\":\"offer\",\"id\":\"a\",\"offer\":{{\"state\":\"claimed\",\"endpointId\":\"{ID}\"}}}}\n"
            )
        );
        assert_eq!(
            line(Event::Claim {
                id: "b".into(),
                claim: ClaimStatus::Failed {
                    reason: ClaimFailure::NotFound
                }
            }),
            "{\"version\":1,\"type\":\"claim\",\"id\":\"b\",\"claim\":{\"state\":\"failed\",\"reason\":\"not-found\"}}\n"
        );
        assert_eq!(
            line(Event::Status {
                status: NodeStatus::Running {
                    endpoint_id: Some(ID.into()),
                    relays: vec![RelayStatus {
                        url: "https://iroh.supaterm.com/".into(),
                        connected: true
                    }],
                    direct_addresses: vec![]
                }
            }),
            format!(
                "{{\"version\":1,\"type\":\"status\",\"status\":{{\"state\":\"running\",\"endpointId\":\"{ID}\",\"relays\":[{{\"url\":\"https://iroh.supaterm.com/\",\"connected\":true}}],\"directAddresses\":[]}}}}\n"
            )
        );
    }
}
