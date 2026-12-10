pub mod code;
pub mod proof;
pub mod rendezvous;

use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use iroh::{
    Endpoint, EndpointAddr, EndpointId, RelayUrl,
    endpoint::{ApplicationClose, Connection, ConnectionError},
};
use thiserror::Error;
use tokio::{
    sync::{Semaphore, oneshot},
    time::Instant,
};

use self::{
    code::PairingWords,
    proof::{EndpointKey, MAX_OFFER_FRAME, Tag},
    rendezvous::{Client, Lookup, Record, now_seconds},
};
use crate::{
    node::{CLOSE_BUSY, CLOSE_MISMATCH, CLOSE_OK, CLOSE_PROTOCOL, CLOSE_USED, PAIR_ALPN, close},
    protocol::{JoinFailure, OfferOutcome},
};

pub const DEFAULT_TTL: Duration = Duration::from_secs(5 * 60);
const EXPORTER_LABEL: &[u8] = b"supaterm/pair/1 exporter";
const PROOF_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_PROVING: usize = 16;
const RECORD_MAX_AGE: Duration = Duration::from_secs(10 * 60);
const FINAL_PUBLISH_TIMEOUT: Duration = Duration::from_secs(10);
const LINGER: Duration = Duration::from_secs(5);
const JOIN_DEADLINE: Duration = Duration::from_secs(30);
const DIAL_TIMEOUT: Duration = Duration::from_secs(10);
const BUSY_RETRY: Duration = Duration::from_millis(500);
const MISS_RETRY: Duration = Duration::from_secs(1);
const RESOLVE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Error)]
pub enum PairError {
    #[error("these are not pairing words")]
    InvalidWords,
    #[error("the words do not match")]
    Mismatch,
    #[error("these pairing words were already used")]
    Used,
    #[error("pairing protocol: {0}")]
    Protocol(&'static str),
    #[error("pairing stream: {0}")]
    Stream(String),
    #[error("pairing lookup: {0}")]
    Lookup(String),
    #[error("{0}")]
    Internal(String),
}

impl PairError {
    pub(crate) fn stream(error: std::io::Error) -> Self {
        Self::Stream(error.to_string())
    }
}

fn exporter(conn: &Connection) -> Result<[u8; 32], PairError> {
    let mut out = [0u8; 32];
    conn.export_keying_material(&mut out, EXPORTER_LABEL, b"")
        .map_err(|_| PairError::Protocol("keying material export failed"))?;
    Ok(out)
}

/// Pairing words the host is showing, and the payload they unlock.
pub struct Offer {
    words: PairingWords,
    lookup: Lookup,
    payload: Vec<u8>,
    client: Client,
    host: EndpointKey,
    claimed: AtomicBool,
    proving: Semaphore,
    outcome: Mutex<Option<oneshot::Sender<OfferOutcome>>>,
}

impl Offer {
    /// The record is published before the words are returned, so a joiner that
    /// finds nothing can take that as final.
    pub async fn publish(
        endpoint: &Endpoint,
        relay: RelayUrl,
        lookup_url: &str,
        payload: String,
    ) -> Result<(Arc<Self>, oneshot::Receiver<OfferOutcome>), PairError> {
        if payload.len() > MAX_OFFER_FRAME {
            return Err(PairError::Protocol("payload too long"));
        }
        let words = PairingWords::generate()?;
        let lookup = Lookup::derive(&words, code::bucket_at(now_seconds())).await?;
        let client = Client::new(lookup_url, endpoint)?;
        let id = endpoint.id();
        client
            .publish(&lookup, &Record::Waiting { id, relay })
            .await?;
        let (sender, receiver) = oneshot::channel();
        Ok((
            Arc::new(Self {
                words,
                lookup,
                payload: payload.into_bytes(),
                client,
                host: *id.as_bytes(),
                claimed: AtomicBool::new(false),
                proving: Semaphore::new(MAX_PROVING),
                outcome: Mutex::new(Some(sender)),
            }),
            receiver,
        ))
    }

    pub fn words(&self) -> String {
        self.words.text().to_string()
    }

    pub fn finish(&self, outcome: OfferOutcome) {
        if let Some(sender) = self.outcome.lock().ok().and_then(|mut slot| slot.take()) {
            let _ = sender.send(outcome);
        }
    }

    /// Replaces the record so a later joiner hears why nothing is waiting.
    pub async fn retire(&self, outcome: OfferOutcome) {
        let record = match outcome {
            OfferOutcome::Paired | OfferOutcome::Burned => Record::Used,
            OfferOutcome::Expired | OfferOutcome::Cancelled => Record::Closed,
        };
        let publish = self.client.publish(&self.lookup, &record);
        if !matches!(
            tokio::time::timeout(FINAL_PUBLISH_TIMEOUT, publish).await,
            Ok(Ok(()))
        ) {
            tracing::debug!("the final pairing record was not published");
        }
    }

    pub async fn serve(self: Arc<Self>, conn: Connection) {
        let Ok(_permit) = self.proving.try_acquire() else {
            return close(&conn, CLOSE_BUSY, b"busy");
        };
        let deadline = Instant::now() + PROOF_TIMEOUT;
        let remote = *conn.remote_id().as_bytes();
        let naming = async {
            let transcript = proof::transcript(&self.host, &remote, &exporter(&conn)?);
            let (send, mut recv) = conn
                .accept_bi()
                .await
                .map_err(|e| PairError::Stream(e.to_string()))?;
            let message = proof::named(&mut recv, &self.lookup.public).await?;
            Ok::<_, PairError>((send, recv, message, transcript))
        };
        let (mut send, mut recv, message, transcript) =
            match tokio::time::timeout_at(deadline, naming).await {
                Ok(Ok(named)) => named,
                Ok(Err(PairError::Used)) => return close(&conn, CLOSE_USED, b"used"),
                _ => return close(&conn, CLOSE_PROTOCOL, b"protocol"),
            };
        // Only the first joiner to name these words gets to prove them. A
        // second one neither gets a guess nor interrupts the first.
        if self.claimed.swap(true, Ordering::AcqRel) {
            return close(&conn, CLOSE_USED, b"used");
        }
        let proving = async {
            let key = proof::confirm(
                &mut send,
                &mut recv,
                &self.words,
                &message,
                &transcript,
                &self.host,
                &remote,
            )
            .await?;
            proof::offer(&mut send, &key, &self.payload).await?;
            send.finish()
                .map_err(|_| PairError::Protocol("stream closed"))
        };
        match tokio::time::timeout_at(deadline, proving).await {
            Ok(Ok(())) => {
                let _ = tokio::time::timeout(LINGER, conn.closed()).await;
                self.finish(OfferOutcome::Paired);
            }
            _ => {
                close(&conn, CLOSE_MISMATCH, b"mismatch");
                self.finish(OfferOutcome::Burned);
            }
        }
    }
}

enum Attempt {
    Busy,
    Failed(JoinFailure),
}

fn closed_as(conn: &Connection) -> Option<u32> {
    match conn.close_reason()? {
        ConnectionError::ApplicationClosed(ApplicationClose { error_code, .. }) => {
            u32::try_from(error_code.into_inner()).ok()
        }
        _ => None,
    }
}

async fn attempt(
    endpoint: &Endpoint,
    words: &PairingWords,
    lookup: &EndpointKey,
    host: EndpointId,
    relay: RelayUrl,
) -> Result<String, Attempt> {
    let addr = EndpointAddr::new(host).with_relay_url(relay);
    let conn = match tokio::time::timeout(DIAL_TIMEOUT, endpoint.connect(addr, PAIR_ALPN)).await {
        Ok(Ok(conn)) => conn,
        _ => return Err(Attempt::Failed(JoinFailure::Unreachable)),
    };
    let local = *endpoint.id().as_bytes();
    let remote = *host.as_bytes();
    let exchange = async {
        let transcript = proof::transcript(&remote, &local, &exporter(&conn)?);
        let (mut send, mut recv) = conn
            .open_bi()
            .await
            .map_err(|e| PairError::Stream(e.to_string()))?;
        proof::dial(
            &mut send,
            &mut recv,
            words,
            lookup,
            &transcript,
            &remote,
            &local,
        )
        .await?;
        let payload = proof::read_frame(&mut recv, Tag::Offer, MAX_OFFER_FRAME).await?;
        String::from_utf8(payload.to_vec()).map_err(|_| PairError::Protocol("payload is not text"))
    };
    let result = tokio::time::timeout(PROOF_TIMEOUT, exchange).await;
    let outcome = match result {
        Ok(Ok(payload)) => Ok(payload),
        Ok(Err(PairError::Mismatch)) => Err(Attempt::Failed(JoinFailure::Mismatch)),
        _ => Err(match closed_as(&conn) {
            Some(CLOSE_BUSY) => Attempt::Busy,
            Some(CLOSE_USED) => Attempt::Failed(JoinFailure::Used),
            Some(CLOSE_MISMATCH) => Attempt::Failed(JoinFailure::Mismatch),
            _ => Attempt::Failed(JoinFailure::Unreachable),
        }),
    };
    close(&conn, CLOSE_OK, b"done");
    outcome
}

/// Finds the host showing these words and proves them to it. Returns the
/// payload the host hands over once both sides have confirmed.
pub async fn join(
    endpoint: &Endpoint,
    text: &str,
    lookup_url: &str,
) -> Result<String, JoinFailure> {
    let words: PairingWords = text.parse().map_err(|_| JoinFailure::InvalidWords)?;
    let client = Client::new(lookup_url, endpoint).map_err(|_| JoinFailure::Unreachable)?;
    let deadline = Instant::now() + JOIN_DEADLINE;
    let bucket = code::bucket_at(now_seconds());
    let buckets = [Some(bucket), bucket.checked_sub(1), bucket.checked_add(1)];
    let mut lookups: Vec<Lookup> = Vec::new();
    let mut misses = 0;
    loop {
        let mut found = None;
        for (index, bucket) in buckets.into_iter().flatten().enumerate() {
            if lookups.len() <= index {
                let lookup = Lookup::derive(&words, bucket)
                    .await
                    .map_err(|_| JoinFailure::Unreachable)?;
                lookups.push(lookup);
            }
            let lookup = &lookups[index];
            let resolving = client.resolve(&lookup.public, RECORD_MAX_AGE);
            match tokio::time::timeout(RESOLVE_TIMEOUT, resolving).await {
                Ok(Ok(Some(record))) => {
                    found = Some((lookup.public, record));
                    break;
                }
                Ok(Ok(None)) => {}
                _ => return Err(JoinFailure::Unreachable),
            }
        }
        match found {
            Some((lookup, Record::Waiting { id, relay })) => {
                match attempt(endpoint, &words, &lookup, id, relay).await {
                    Ok(payload) => return Ok(payload),
                    Err(Attempt::Busy) if Instant::now() < deadline => {
                        tokio::time::sleep(BUSY_RETRY).await;
                    }
                    Err(Attempt::Busy) => return Err(JoinFailure::Unreachable),
                    Err(Attempt::Failed(reason)) => return Err(reason),
                }
            }
            Some((_, Record::Used)) => return Err(JoinFailure::Used),
            Some((_, Record::Closed)) => return Err(JoinFailure::Closed),
            None => {
                misses += 1;
                if misses >= 2 {
                    return Err(JoinFailure::NotFound);
                }
                tokio::time::sleep(MISS_RETRY).await;
            }
        }
    }
}
