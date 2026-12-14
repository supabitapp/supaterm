use std::{
    cmp::Ordering,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use iroh::{EndpointAddr, EndpointId, RelayUrl, endpoint::Connection};

use crate::node::{CLOSE_OK, PROBE_ALPN, bind_relay_only, close};

/// When a host started, then random bytes. A copy that started later compares greater.
pub type Stamp = [u8; 24];

const TIMEOUT: Duration = Duration::from_secs(10);

pub fn stamp() -> Option<Stamp> {
    let started = SystemTime::now().duration_since(UNIX_EPOCH).ok()?;
    let mut stamp = [0u8; 24];
    stamp[..8].copy_from_slice(&(started.as_millis() as u64).to_be_bytes());
    getrandom::fill(&mut stamp[8..]).ok()?;
    Some(stamp)
}

pub async fn answer(conn: Connection, stamp: Stamp) {
    let exchange = async {
        let (mut send, _recv) = conn.accept_bi().await.ok()?;
        send.write_all(&stamp).await.ok()?;
        send.finish().ok()?;
        conn.closed().await;
        Some(())
    };
    let _ = tokio::time::timeout(TIMEOUT, exchange).await;
    close(&conn, CLOSE_OK, b"done");
}

/// Whether a host gives its identity up to the copy that answered a probe.
///
/// A relay routes an identity to whichever copy registered last, and iroh only
/// logs the notice the relay sends the other, so any copy answering on this
/// host's home relay has taken its place. A copy at home on another relay
/// leaves both reachable, and there the one that started first gives way, so
/// the two never stop each other.
pub fn gives_way(answered: Ordering, on_home_relay: bool) -> bool {
    match answered {
        Ordering::Greater => true,
        Ordering::Less => on_home_relay,
        Ordering::Equal => false,
    }
}

/// Asks one relay for this host's identity from a throwaway endpoint and reads
/// back the stamp of whoever answers there, compared with this host's own.
///
/// `None` when nobody answered: that says nothing either way.
pub async fn answering(relay: RelayUrl, host: EndpointId, own: Stamp) -> Option<Ordering> {
    let endpoint = bind_relay_only(relay.clone()).await.ok()?;
    let asked = async {
        let addr = EndpointAddr::new(host).with_relay_url(relay);
        let conn = endpoint.connect(addr, PROBE_ALPN).await.ok()?;
        let (mut send, mut recv) = conn.open_bi().await.ok()?;
        send.write_all(&[0]).await.ok()?;
        send.finish().ok()?;
        let mut answered: Stamp = [0u8; 24];
        recv.read_exact(&mut answered).await.ok()?;
        close(&conn, CLOSE_OK, b"done");
        Some(answered.cmp(&own))
    };
    let result = tokio::time::timeout(TIMEOUT, asked).await.ok().flatten();
    endpoint.close().await;
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_copies_on_different_relays_never_both_give_way() {
        for on_home_relay in [false, true] {
            assert!(gives_way(Ordering::Greater, on_home_relay));
            assert!(!gives_way(Ordering::Equal, on_home_relay));
        }
        assert!(gives_way(Ordering::Less, true));
        assert!(!gives_way(Ordering::Less, false));
    }
}
