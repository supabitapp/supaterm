//! Pairing by a short code. The device that shows the code (the listener) is reachable through
//! the relay under an identity derived from the code, so the device that types it (the dialer)
//! finds it without any address. On one stream the dialer opens:
//!
//! ```text
//! dialer -> listener  PAKE(SPAKE2 message)
//! listener -> dialer  PAKE(SPAKE2 message)
//! dialer -> listener  CONFIRM
//! listener -> dialer  CONFIRM, PAYLOAD      the code is spent
//! dialer -> listener  RECEIPT
//! ```
//!
//! Nothing but those messages flows before both confirmations hold. A code gets one guess: the
//! first proof to finish ends it, with the payload if its confirmation holds and with nothing
//! otherwise. Proofs run side by side, so a dialer that guesses and stalls cannot hold up the
//! right one, and guessing in parallel buys nothing because only the first result counts. A
//! mistyped code derives another identity and reaches no device, so an honest typo spends nothing.

use std::time::Duration;

use iroh::endpoint::{Connection, ConnectionError, Incoming, RecvStream, SendStream, VarInt};
use iroh::{Endpoint, EndpointAddr, EndpointId, RelayUrl, TransportAddr, Watcher};
use serde::Serialize;
use tokio::sync::{Semaphore, oneshot};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::{Instant, sleep, sleep_until, timeout, timeout_at};

use crate::code::{PairingCode, bucket, nearby_buckets, unix_seconds};
use crate::network::Network;
use crate::proof::{CONFIRMATION_BYTES, EXPORTER_BYTES, Proof, Role, Session, SessionKey};

pub const ALPN: &[u8] = b"supaterm/pair/1";
pub const CODE_LIFETIME: Duration = Duration::from_secs(5 * 60);
pub const FIND_TIMEOUT: Duration = Duration::from_secs(10);
pub const MAX_PAYLOAD_BYTES: usize = 4096;

const EXPORTER_LABEL: &[u8] = b"EXPORTER-supaterm-pair-v1";
const PROOF_TIMEOUT: Duration = Duration::from_secs(30);
const ONLINE_TIMEOUT: Duration = Duration::from_secs(10);
const REDIAL_INTERVAL: Duration = Duration::from_millis(500);
const FAREWELL_TIMEOUT: Duration = Duration::from_secs(2);
// Only one dialer is legitimate. The rest are refused until a slot frees, at the latest when a
// proof times out.
const MAX_PROVING: usize = 16;
const MAX_PAKE_BYTES: usize = 64;

const DONE: VarInt = VarInt::from_u32(0);
const USED: VarInt = VarInt::from_u32(1);
const EXPIRED: VarInt = VarInt::from_u32(2);
const MISMATCH: VarInt = VarInt::from_u32(3);
const INTERRUPTED: VarInt = VarInt::from_u32(4);

#[derive(Clone, Copy)]
enum Frame {
    Pake = 1,
    Confirm = 2,
    Payload = 3,
    Receipt = 4,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum OfferStatus {
    Waiting { code: String },
    Claimed,
    Ended { reason: OfferEnd },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum OfferEnd {
    Expired,
    /// Someone reached this code and failed to prove it. That was its one guess.
    WrongCode,
    /// The code was proven, and the connection ended before the payload arrived.
    Interrupted,
    /// No relay is configured or reachable, so no device could find this one.
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum ClaimStatus {
    Received { payload: String },
    Failed { reason: ClaimFailure },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ClaimFailure {
    InvalidCode,
    /// No device is waiting with this code: it was mistyped, cancelled, or ran out.
    NotFound,
    /// The code already went to a device, or someone spent it on a wrong guess.
    Used,
    Expired,
    WrongCode,
    Interrupted,
    RelayUnreachable,
    /// This device is already looking up as many codes as it can at once.
    Busy,
}

/// A code on offer. It ends when a device claims it, when someone spends it on a wrong guess,
/// when its lifetime runs out, or when it is closed.
pub struct Offer {
    cancel: oneshot::Sender<()>,
    task: JoinHandle<()>,
}

impl Offer {
    /// Makes a code and waits for a device to claim `payload` with it. `report` hears `Waiting`
    /// once the code can be found, then `Claimed` or `Ended` exactly once.
    pub fn start(
        network: Network,
        payload: String,
        lifetime: Duration,
        report: impl Fn(OfferStatus) + Send + Sync + 'static,
    ) -> Self {
        let (cancel, cancelled) = oneshot::channel();
        let task = tokio::spawn(offer(network, payload, lifetime, cancelled, report));
        Self { cancel, task }
    }

    pub fn is_finished(&self) -> bool {
        self.task.is_finished()
    }

    pub async fn close(self) {
        let _ = self.cancel.send(());
        let _ = self.task.await;
    }
}

async fn offer(
    network: Network,
    payload: String,
    lifetime: Duration,
    cancelled: oneshot::Receiver<()>,
    report: impl Fn(OfferStatus),
) {
    if network.relays.is_empty() {
        return report(OfferStatus::Ended {
            reason: OfferEnd::Unavailable,
        });
    }
    let code = PairingCode::generate();
    let key = rendezvous_key(&code, bucket(unix_seconds())).await;
    let reachable = Network {
        relays: network.relays,
        direct: false,
    };
    let Ok(endpoint) = reachable
        .builder()
        .secret_key(key)
        .alpns(vec![ALPN.to_vec()])
        .bind()
        .await
    else {
        return report(OfferStatus::Ended {
            reason: OfferEnd::Unavailable,
        });
    };
    tokio::select! {
        _ = listen(&endpoint, &code, payload.as_bytes(), lifetime, &report) => {}
        _ = cancelled => {}
    }
    endpoint.close().await;
}

async fn listen(
    endpoint: &Endpoint,
    code: &PairingCode,
    payload: &[u8],
    lifetime: Duration,
    report: &impl Fn(OfferStatus),
) {
    if timeout(ONLINE_TIMEOUT, endpoint.online()).await.is_err() {
        return report(OfferStatus::Ended {
            reason: OfferEnd::Unavailable,
        });
    }
    let expires_at = Instant::now() + lifetime;
    report(OfferStatus::Waiting {
        code: code.to_string(),
    });
    let mut attempts = JoinSet::new();
    let proven = loop {
        tokio::select! {
            _ = sleep_until(expires_at) => break None,
            incoming = endpoint.accept() => match incoming {
                Some(incoming) if attempts.len() < MAX_PROVING => {
                    attempts.spawn(prove(incoming, code.clone(), endpoint.id()));
                }
                Some(incoming) => incoming.refuse(),
                None => break Some(Err(OfferEnd::Unavailable)),
            },
            Some(attempt) = attempts.join_next() => match attempt {
                Ok(Ok(proven)) => break Some(Ok(proven)),
                Ok(Err(Unproven::AfterTheGuess)) => break Some(Err(OfferEnd::WrongCode)),
                Ok(Err(Unproven::BeforeTheGuess)) | Err(_) => {}
            },
        }
    };
    let status = match proven {
        None => OfferStatus::Ended {
            reason: OfferEnd::Expired,
        },
        Some(Err(reason)) => OfferStatus::Ended { reason },
        Some(Ok(proven)) if Instant::now() >= expires_at => {
            proven.connection.close(EXPIRED, b"expired");
            OfferStatus::Ended {
                reason: OfferEnd::Expired,
            }
        }
        Some(Ok(proven)) => {
            if deliver(proven, payload).await {
                OfferStatus::Claimed
            } else {
                OfferStatus::Ended {
                    reason: OfferEnd::Interrupted,
                }
            }
        }
    };
    report(status);
    loop {
        tokio::select! {
            _ = sleep_until(expires_at) => return,
            incoming = endpoint.accept() => match incoming {
                Some(incoming) if attempts.len() < MAX_PROVING => {
                    attempts.spawn(turn_away(incoming));
                }
                Some(incoming) => incoming.refuse(),
                None => return,
            },
            Some(attempt) = attempts.join_next() => {
                if let Ok(Ok(proven)) = attempt {
                    proven.connection.close(USED, b"used");
                }
            }
        }
    }
}

struct Proven {
    connection: Connection,
    send: SendStream,
    recv: RecvStream,
    key: SessionKey,
}

/// Whether a failed proof cost the code. Before the dialer's SPAKE2 message arrives it has
/// guessed nothing, so junk, silence and a dropped connection leave the code open. After it,
/// every failure is a spent guess.
enum Unproven {
    BeforeTheGuess,
    AfterTheGuess,
}

async fn prove(
    incoming: Incoming,
    code: PairingCode,
    listener: EndpointId,
) -> Result<Proven, Unproven> {
    let deadline = Instant::now() + PROOF_TIMEOUT;
    let guessing = async {
        let connection = incoming.await.ok()?;
        let (send, mut recv) = connection.accept_bi().await.ok()?;
        let message = read_frame(&mut recv, Frame::Pake, MAX_PAKE_BYTES).await?;
        Some((connection, send, recv, message))
    };
    let (connection, mut send, mut recv, message) = timeout_at(deadline, guessing)
        .await
        .ok()
        .flatten()
        .ok_or(Unproven::BeforeTheGuess)?;
    let confirming = async {
        let session = session(&connection, connection.remote_id(), listener)?;
        let (proof, reply) = Proof::start(Role::Listener, &code, &session);
        write_frame(&mut send, Frame::Pake, &reply).await?;
        let key = proof.finish(&message).ok()?;
        let confirmation = read_frame(&mut recv, Frame::Confirm, CONFIRMATION_BYTES).await?;
        key.confirms(Role::Dialer, &confirmation).then_some(key)
    };
    match timeout_at(deadline, confirming).await.ok().flatten() {
        Some(key) => Ok(Proven {
            connection,
            send,
            recv,
            key,
        }),
        None => {
            connection.close(MISMATCH, b"wrong code");
            Err(Unproven::AfterTheGuess)
        }
    }
}

async fn turn_away(incoming: Incoming) -> Result<Proven, Unproven> {
    if let Ok(Ok(connection)) = timeout(PROOF_TIMEOUT, incoming).await {
        connection.close(USED, b"used");
    }
    Err(Unproven::BeforeTheGuess)
}

async fn deliver(proven: Proven, payload: &[u8]) -> bool {
    let Proven {
        connection,
        mut send,
        mut recv,
        key,
    } = proven;
    let delivering = async {
        let confirmation = key.confirmation(Role::Listener);
        write_frame(&mut send, Frame::Confirm, &confirmation).await?;
        write_frame(&mut send, Frame::Payload, payload).await?;
        read_frame(&mut recv, Frame::Receipt, 0).await
    };
    let delivered = timeout(PROOF_TIMEOUT, delivering)
        .await
        .ok()
        .flatten()
        .is_some();
    if delivered {
        connection.close(DONE, b"paired");
    } else {
        connection.close(INTERRUPTED, b"interrupted");
    }
    delivered
}

/// Finds the device showing `code` through `relays` and returns what it offers.
pub async fn claim(
    endpoint: &Endpoint,
    relays: &[RelayUrl],
    code: &PairingCode,
    find: Duration,
) -> Result<String, ClaimFailure> {
    let connection = locate(endpoint, relays, code, find).await?;
    fetch(&connection, code, endpoint.id()).await
}

async fn locate(
    endpoint: &Endpoint,
    relays: &[RelayUrl],
    code: &PairingCode,
    find: Duration,
) -> Result<Connection, ClaimFailure> {
    let deadline = Instant::now() + find;
    let relays: Vec<_> = relays.iter().cloned().map(TransportAddr::Relay).collect();
    let mut dialing = JoinSet::new();
    for bucket in nearby_buckets(unix_seconds()) {
        let (endpoint, code, relays) = (endpoint.clone(), code.clone(), relays.clone());
        dialing.spawn(async move {
            let listener = rendezvous_key(&code, bucket).await.public();
            let address = EndpointAddr::new(listener).with_addrs(relays);
            loop {
                match endpoint.connect(address.clone(), ALPN).await {
                    Ok(connection) => return connection,
                    Err(_) => sleep(REDIAL_INTERVAL).await,
                }
            }
        });
    }
    loop {
        match timeout_at(deadline, dialing.join_next()).await {
            Ok(Some(Ok(connection))) => return Ok(connection),
            Ok(Some(Err(_))) => {}
            Ok(None) | Err(_) => break,
        }
    }
    let online = endpoint
        .home_relay_status()
        .get()
        .iter()
        .any(|relay| relay.is_connected());
    Err(if online {
        ClaimFailure::NotFound
    } else {
        ClaimFailure::RelayUnreachable
    })
}

async fn fetch(
    connection: &Connection,
    code: &PairingCode,
    dialer: EndpointId,
) -> Result<String, ClaimFailure> {
    let exchange = async {
        let (mut send, mut recv) = connection.open_bi().await.ok()?;
        let session = session(connection, dialer, connection.remote_id())?;
        let (proof, message) = Proof::start(Role::Dialer, code, &session);
        write_frame(&mut send, Frame::Pake, &message).await?;
        let reply = read_frame(&mut recv, Frame::Pake, MAX_PAKE_BYTES).await?;
        let Ok(key) = proof.finish(&reply) else {
            return Some(Err(ClaimFailure::WrongCode));
        };
        write_frame(&mut send, Frame::Confirm, &key.confirmation(Role::Dialer)).await?;
        let confirmation = read_frame(&mut recv, Frame::Confirm, CONFIRMATION_BYTES).await?;
        if !key.confirms(Role::Listener, &confirmation) {
            return Some(Err(ClaimFailure::WrongCode));
        }
        let payload = read_frame(&mut recv, Frame::Payload, MAX_PAYLOAD_BYTES).await?;
        let payload = String::from_utf8(payload).ok()?;
        write_frame(&mut send, Frame::Receipt, &[]).await?;
        Some(Ok(payload))
    };
    let outcome = match timeout(PROOF_TIMEOUT, exchange).await {
        Ok(Some(outcome)) => outcome,
        Ok(None) => Err(refusal(connection).unwrap_or(ClaimFailure::Interrupted)),
        Err(_) => Err(ClaimFailure::Interrupted),
    };
    if outcome.is_ok() {
        let _ = timeout(FAREWELL_TIMEOUT, connection.closed()).await;
    }
    connection.close(DONE, b"done");
    outcome
}

fn refusal(connection: &Connection) -> Option<ClaimFailure> {
    let Some(ConnectionError::ApplicationClosed(close)) = connection.close_reason() else {
        return None;
    };
    match close.error_code {
        code if code == USED => Some(ClaimFailure::Used),
        code if code == EXPIRED => Some(ClaimFailure::Expired),
        code if code == MISMATCH => Some(ClaimFailure::WrongCode),
        _ => None,
    }
}

// Each derivation fills 64 MiB and outlives a cancelled offer or claim, so the permit stays with
// the blocking work until it is done.
static DERIVATIONS: Semaphore = Semaphore::const_new(4);

async fn rendezvous_key(code: &PairingCode, bucket: u64) -> iroh::SecretKey {
    let code = code.clone();
    let permit = DERIVATIONS.acquire().await.expect("never closed");
    tokio::task::spawn_blocking(move || {
        let key = code.rendezvous_key(bucket);
        drop(permit);
        key
    })
    .await
    .expect("key derivation does not panic")
}

fn session(
    connection: &Connection,
    dialer: EndpointId,
    listener: EndpointId,
) -> Option<Session<'static>> {
    let mut exporter = [0u8; EXPORTER_BYTES];
    connection
        .export_keying_material(&mut exporter, EXPORTER_LABEL, b"")
        .ok()?;
    Some(Session {
        label: ALPN,
        dialer,
        listener,
        exporter,
    })
}

async fn write_frame(send: &mut SendStream, frame: Frame, body: &[u8]) -> Option<()> {
    let length = u16::try_from(body.len()).ok()?;
    let mut bytes = Vec::with_capacity(3 + body.len());
    bytes.push(frame as u8);
    bytes.extend_from_slice(&length.to_be_bytes());
    bytes.extend_from_slice(body);
    send.write_all(&bytes).await.ok()
}

async fn read_frame(recv: &mut RecvStream, frame: Frame, max: usize) -> Option<Vec<u8>> {
    let mut head = [0u8; 3];
    recv.read_exact(&mut head).await.ok()?;
    let length = usize::from(u16::from_be_bytes([head[1], head[2]]));
    if head[0] != frame as u8 || length > max {
        return None;
    }
    let mut body = vec![0u8; length];
    recv.read_exact(&mut body).await.ok()?;
    Some(body)
}

#[cfg(test)]
mod tests;
