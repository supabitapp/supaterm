use std::time::Duration;

use iroh::{
    Endpoint, EndpointId, SecretKey,
    endpoint_info::{EndpointInfo, UserData},
};
use iroh_dns::pkarr::{SignedPacket, Timestamp};

use super::{PairError, code::PairingWords, proof::EndpointKey};
use crate::{
    node::{self, Relays},
    pkarr,
};

// No `=`: iroh reads a TXT attribute only up to its second one.
const PREFIX: &str = "supaterm-pair:";
const USED: &str = "used";
const CLOSED: &str = "closed";
const TTL: u32 = 30;
const RECORD_MAX_AGE: Duration = Duration::from_secs(10 * 60);
const PUBLISH_TIMEOUT: Duration = Duration::from_secs(10);

pub fn now_seconds() -> u64 {
    Timestamp::now().as_micros() / 1_000_000
}

/// The key pair both sides derive from the words. The host signs its record
/// with it; only someone holding the words can compute where to look.
pub struct Lookup {
    secret: SecretKey,
    pub public: EndpointKey,
}

impl Lookup {
    pub async fn derive(words: &PairingWords, bucket: u64) -> Result<Self, PairError> {
        let words = words.clone();
        let seed = tokio::task::spawn_blocking(move || words.lookup_seed(bucket))
            .await
            .map_err(|e| PairError::Internal(e.to_string()))??;
        let secret = SecretKey::from_bytes(&seed);
        let public = *secret.public().as_bytes();
        Ok(Self { secret, public })
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Record {
    Waiting { id: EndpointId, relays: Relays },
    Used,
    Closed,
}

impl Record {
    fn sign(&self, lookup: &Lookup) -> Result<SignedPacket, PairError> {
        let mut info = EndpointInfo::new(lookup.secret.public());
        let state = match self {
            Self::Waiting { id, relays } => {
                info = relays
                    .iter()
                    .cloned()
                    .fold(info, EndpointInfo::with_relay_url);
                id.to_string()
            }
            Self::Used => USED.to_owned(),
            Self::Closed => CLOSED.to_owned(),
        };
        let data: UserData = format!("{PREFIX}{state}")
            .try_into()
            .map_err(|_| PairError::Lookup("record too long".into()))?;
        info.with_user_data(Some(data))
            .to_pkarr_signed_packet(&lookup.secret, TTL)
            .map_err(|e| PairError::Lookup(format!("encoding the record: {e}")))
    }

    fn parse(packet: &SignedPacket) -> Result<Self, PairError> {
        let info = EndpointInfo::from_pkarr_signed_packet(packet)
            .map_err(|e| PairError::Lookup(format!("reading the record: {e}")))?;
        let state = info
            .user_data()
            .and_then(|data| data.as_ref().strip_prefix(PREFIX).map(str::to_owned))
            .ok_or_else(|| PairError::Lookup("not a pairing record".into()))?;
        match state.as_str() {
            USED => Ok(Self::Used),
            CLOSED => Ok(Self::Closed),
            id => {
                let id = crate::node::parse_endpoint_id(id)
                    .map_err(|_| PairError::Lookup("bad endpoint id in record".into()))?;
                let relays = Relays::new(info.relay_urls().cloned())
                    .map_err(|_| PairError::Lookup("record names no relay".into()))?;
                Ok(Self::Waiting { id, relays })
            }
        }
    }
}

pub struct Client(pkarr::Client);

impl Client {
    pub fn new(url: &str, endpoint: &Endpoint) -> Result<Self, PairError> {
        let url = node::parse_lookup_url(url).map_err(|e| PairError::Lookup(e.to_string()))?;
        Ok(Self(pkarr::Client::new(endpoint, url)))
    }

    pub async fn publish(&self, lookup: &Lookup, record: &Record) -> Result<(), PairError> {
        let packet = record.sign(lookup)?;
        tokio::time::timeout(PUBLISH_TIMEOUT, self.0.publish(&packet))
            .await
            .map_err(|_| PairError::Lookup("publishing: timed out".into()))?
            .map_err(|e| PairError::Lookup(format!("publishing: {e}")))
    }

    pub async fn resolve(&self, key: &EndpointKey) -> Result<Option<Record>, PairError> {
        let public =
            iroh::PublicKey::from_bytes(key).map_err(|e| PairError::Lookup(e.to_string()))?;
        let mut watch = self
            .0
            .watch(public)
            .await
            .map_err(|e| PairError::Lookup(e.to_string()))?;
        let Some(packet) = watch
            .next()
            .await
            .map_err(|e| PairError::Lookup(e.to_string()))?
        else {
            return Ok(None);
        };
        let now = Timestamp::now().as_micros();
        let age = Duration::from_micros(now.saturating_sub(packet.timestamp().as_micros()));
        if age > RECORD_MAX_AGE {
            return Ok(None);
        }
        Record::parse(&packet).map(Some)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn lookup() -> Lookup {
        Lookup::derive(&"violin-garden-tiger-lamp".parse().unwrap(), 1234)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn records_survive_signing_and_carry_no_addresses() {
        let lookup = lookup().await;
        let id = SecretKey::from_bytes(&[7; 32]).public();
        // The longest list packages/contracts/src/relay.ts accepts: eight relays of 80 characters.
        let longest: Vec<String> = (0..8)
            .map(|n| format!("https://r{n}.example/{}/", "p".repeat(60)))
            .collect();
        assert!(longest.iter().all(|url| url.len() == 80));
        let relays = Relays::parse(&longest).unwrap();
        for record in [Record::Waiting { id, relays }, Record::Used, Record::Closed] {
            let packet = record.sign(&lookup).unwrap();
            assert_eq!(Record::parse(&packet).unwrap(), record);
            let info = EndpointInfo::from_pkarr_signed_packet(&packet).unwrap();
            assert_eq!(info.ip_addrs().count(), 0);
        }
    }
}
