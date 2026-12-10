use std::time::Duration;

use iroh::{EndpointAddr, EndpointId, RelayUrl, SecretKey, endpoint::Connection};

use crate::node::{CLOSE_OK, PROBE_ALPN, bind_relay_only, close};

pub type Nonce = [u8; 16];

const TIMEOUT: Duration = Duration::from_secs(10);

pub fn nonce() -> Option<Nonce> {
    let mut nonce = [0u8; 16];
    getrandom::fill(&mut nonce).ok()?;
    Some(nonce)
}

pub async fn answer(conn: Connection, nonce: Nonce) {
    if let Ok((mut send, _recv)) = conn.accept_bi().await
        && send.write_all(&nonce).await.is_ok()
        && send.finish().is_ok()
    {
        let _ = tokio::time::timeout(TIMEOUT, conn.closed()).await;
    }
    close(&conn, CLOSE_OK, b"done");
}

/// Asks the relay for this host's identity from a throwaway endpoint and reads
/// back the launch nonce. The relay routes an identity to whichever machine
/// registered it last and tells the other nothing, so another nonce means a
/// second machine is running with a copy of this host's key.
///
/// `None` when nobody answered: that says nothing either way.
pub async fn held_by_another(relay: RelayUrl, host: EndpointId, own: Nonce) -> Option<bool> {
    let mut seed = [0u8; 32];
    getrandom::fill(&mut seed).ok()?;
    let endpoint = bind_relay_only(relay.clone(), SecretKey::from_bytes(&seed))
        .await
        .ok()?;
    let asked = async {
        let addr = EndpointAddr::new(host).with_relay_url(relay);
        let conn = endpoint.connect(addr, PROBE_ALPN).await.ok()?;
        let (mut send, mut recv) = conn.open_bi().await.ok()?;
        send.write_all(&[0]).await.ok()?;
        send.finish().ok()?;
        let mut answered = [0u8; 16];
        recv.read_exact(&mut answered).await.ok()?;
        close(&conn, CLOSE_OK, b"done");
        Some(answered != own)
    };
    let result = tokio::time::timeout(TIMEOUT, asked).await.ok().flatten();
    endpoint.close().await;
    result
}
