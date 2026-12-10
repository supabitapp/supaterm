use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use spake2::{Ed25519Group, Identity, Password, Spake2};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use zeroize::Zeroizing;

use super::{PairError, code::PairingWords};

pub const LABEL: &str = "supaterm/pair/1";
const DIALER_LABEL: &[u8] = b"dialer-confirm";
const LISTENER_LABEL: &[u8] = b"listener-confirm";
const MAX_PAKE_FRAME: usize = 128;
const MAX_CONFIRM_FRAME: usize = 64;
pub const MAX_OFFER_FRAME: usize = 8 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Tag {
    Pake = 1,
    Confirm = 2,
    Offer = 3,
}

pub type EndpointKey = [u8; 32];
pub type SessionKey = Zeroizing<[u8; 32]>;

/// Both endpoint ids and this connection's TLS exporter. A confirmation made
/// over it holds only on this connection between these two keys.
pub fn transcript(listener: &EndpointKey, dialer: &EndpointKey, exporter: &[u8; 32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(LABEL.len() + 96);
    out.extend_from_slice(LABEL.as_bytes());
    out.extend_from_slice(listener);
    out.extend_from_slice(dialer);
    out.extend_from_slice(exporter);
    out
}

pub async fn write_frame(
    send: &mut (impl AsyncWrite + Unpin),
    tag: Tag,
    payload: &[u8],
) -> Result<(), PairError> {
    let length = u16::try_from(payload.len()).map_err(|_| PairError::Protocol("frame too long"))?;
    let mut frame = Vec::with_capacity(3 + payload.len());
    frame.push(tag as u8);
    frame.extend_from_slice(&length.to_be_bytes());
    frame.extend_from_slice(payload);
    send.write_all(&frame).await.map_err(PairError::stream)
}

pub async fn read_frame(
    recv: &mut (impl AsyncRead + Unpin),
    tag: Tag,
    max: usize,
) -> Result<Zeroizing<Vec<u8>>, PairError> {
    let mut head = [0u8; 3];
    recv.read_exact(&mut head)
        .await
        .map_err(PairError::stream)?;
    let length = usize::from(u16::from_be_bytes([head[1], head[2]]));
    if head[0] != tag as u8 || length > max {
        return Err(PairError::Protocol("unexpected frame"));
    }
    let mut payload = Zeroizing::new(vec![0u8; length]);
    recv.read_exact(&mut payload)
        .await
        .map_err(PairError::stream)?;
    Ok(payload)
}

fn start(
    words: &PairingWords,
    listener: &EndpointKey,
    dialer: &EndpointKey,
    as_listener: bool,
) -> (Spake2<Ed25519Group>, Vec<u8>) {
    let text = words.text();
    let password = Password::new(text.as_bytes());
    let a = Identity::new(dialer);
    let b = Identity::new(listener);
    if as_listener {
        Spake2::<Ed25519Group>::start_b(&password, &a, &b)
    } else {
        Spake2::<Ed25519Group>::start_a(&password, &a, &b)
    }
}

fn keyed(key: &[u8], label: &[u8], data: &[u8]) -> Hmac<Sha256> {
    let mut mac =
        <Hmac<Sha256> as KeyInit>::new_from_slice(key).expect("HMAC takes any key length");
    mac.update(label);
    mac.update(&[0]);
    mac.update(data);
    mac
}

fn session_key(
    spake: Spake2<Ed25519Group>,
    peer: &[u8],
    transcript: &[u8],
) -> Result<SessionKey, PairError> {
    let shared = Zeroizing::new(spake.finish(peer).map_err(|_| PairError::Mismatch)?);
    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(
        &keyed(&shared, b"session", transcript)
            .finalize()
            .into_bytes(),
    );
    Ok(key)
}

fn tag_for(key: &SessionKey, label: &[u8]) -> Vec<u8> {
    keyed(key.as_slice(), label, &[])
        .finalize()
        .into_bytes()
        .to_vec()
}

fn tag_matches(key: &SessionKey, label: &[u8], tag: &[u8]) -> bool {
    keyed(key.as_slice(), label, &[]).verify_slice(tag).is_ok()
}

/// The joiner's side. Names the words by their lookup key, proves it holds
/// them, and checks the host does too before reading anything else.
pub async fn dial(
    send: &mut (impl AsyncWrite + Unpin),
    recv: &mut (impl AsyncRead + Unpin),
    words: &PairingWords,
    lookup: &EndpointKey,
    transcript: &[u8],
    listener: &EndpointKey,
    dialer: &EndpointKey,
) -> Result<(), PairError> {
    let (spake, message) = start(words, listener, dialer, false);
    let mut first = Vec::with_capacity(32 + message.len());
    first.extend_from_slice(lookup);
    first.extend_from_slice(&message);
    write_frame(send, Tag::Pake, &first).await?;
    let reply = read_frame(recv, Tag::Pake, MAX_PAKE_FRAME).await?;
    let key = session_key(spake, &reply, transcript)?;
    write_frame(send, Tag::Confirm, &tag_for(&key, DIALER_LABEL)).await?;
    let confirm = read_frame(recv, Tag::Confirm, MAX_CONFIRM_FRAME).await?;
    if !tag_matches(&key, LISTENER_LABEL, &confirm) {
        return Err(PairError::Mismatch);
    }
    Ok(())
}

/// Reads the joiner's first frame and checks it names these words. A stranger
/// who sends anything else has not had a guess, so the words stay usable.
pub async fn named(
    recv: &mut (impl AsyncRead + Unpin),
    lookup: &EndpointKey,
) -> Result<Zeroizing<Vec<u8>>, PairError> {
    let first = read_frame(recv, Tag::Pake, MAX_PAKE_FRAME).await?;
    if first.len() < 32 {
        return Err(PairError::Protocol("short pake frame"));
    }
    let (named, message) = first.split_at(32);
    if named != lookup {
        return Err(PairError::Used);
    }
    Ok(Zeroizing::new(message.to_vec()))
}

/// Answers a joiner that named these words. Any failure from here on spends
/// them: the joiner has had its one guess.
pub async fn confirm(
    send: &mut (impl AsyncWrite + Unpin),
    recv: &mut (impl AsyncRead + Unpin),
    words: &PairingWords,
    message: &[u8],
    transcript: &[u8],
    listener: &EndpointKey,
    dialer: &EndpointKey,
) -> Result<SessionKey, PairError> {
    let (spake, reply) = start(words, listener, dialer, true);
    write_frame(send, Tag::Pake, &reply).await?;
    let key = session_key(spake, message, transcript)?;
    let confirm = read_frame(recv, Tag::Confirm, MAX_CONFIRM_FRAME).await?;
    if !tag_matches(&key, DIALER_LABEL, &confirm) {
        return Err(PairError::Mismatch);
    }
    Ok(key)
}

pub async fn offer(
    send: &mut (impl AsyncWrite + Unpin),
    key: &SessionKey,
    payload: &[u8],
) -> Result<(), PairError> {
    write_frame(send, Tag::Confirm, &tag_for(key, LISTENER_LABEL)).await?;
    write_frame(send, Tag::Offer, payload).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const LISTENER: EndpointKey = [1; 32];
    const DIALER: EndpointKey = [2; 32];
    const LOOKUP: EndpointKey = [3; 32];

    fn words(text: &str) -> PairingWords {
        text.parse().unwrap()
    }

    async fn exchange(
        dialer_words: &str,
        listener_words: &str,
        dialer_exporter: [u8; 32],
        listener_exporter: [u8; 32],
        named_lookup: EndpointKey,
    ) -> (Result<Vec<u8>, PairError>, Result<(), PairError>) {
        let (dialer_io, listener_io) = tokio::io::duplex(4096);
        let (mut dialer_recv, mut dialer_send) = tokio::io::split(dialer_io);
        let (mut listener_recv, mut listener_send) = tokio::io::split(listener_io);
        let dialer_words = words(dialer_words);
        let listener_words = words(listener_words);
        let dialing = async {
            dial(
                &mut dialer_send,
                &mut dialer_recv,
                &dialer_words,
                &named_lookup,
                &transcript(&LISTENER, &DIALER, &dialer_exporter),
                &LISTENER,
                &DIALER,
            )
            .await?;
            let offered = read_frame(&mut dialer_recv, Tag::Offer, MAX_OFFER_FRAME).await?;
            Ok(offered.to_vec())
        };
        let listening = async move {
            let message = named(&mut listener_recv, &LOOKUP).await?;
            let key = confirm(
                &mut listener_send,
                &mut listener_recv,
                &listener_words,
                &message,
                &transcript(&LISTENER, &DIALER, &listener_exporter),
                &LISTENER,
                &DIALER,
            )
            .await?;
            offer(&mut listener_send, &key, b"the offer").await
        };
        tokio::join!(dialing, listening)
    }

    #[tokio::test]
    async fn the_same_words_on_the_same_connection_hand_over_the_offer() {
        let (dialed, listened) = exchange(
            "violin-garden-tiger-lamp",
            "violin-garden-tiger-lamp",
            [9; 32],
            [9; 32],
            LOOKUP,
        )
        .await;
        listened.unwrap();
        assert_eq!(dialed.unwrap(), b"the offer".to_vec());
    }

    #[tokio::test]
    async fn wrong_words_fail_before_any_offer_is_sent() {
        let (dialed, listened) = exchange(
            "violin-garden-tiger-lake",
            "violin-garden-tiger-lamp",
            [9; 32],
            [9; 32],
            LOOKUP,
        )
        .await;
        assert!(matches!(listened, Err(PairError::Mismatch)));
        assert!(dialed.is_err());
    }

    #[tokio::test]
    async fn a_proof_does_not_carry_over_to_another_connection() {
        let (dialed, listened) = exchange(
            "violin-garden-tiger-lamp",
            "violin-garden-tiger-lamp",
            [9; 32],
            [8; 32],
            LOOKUP,
        )
        .await;
        assert!(matches!(listened, Err(PairError::Mismatch)));
        assert!(dialed.is_err());
    }

    #[tokio::test]
    async fn naming_other_words_is_refused_without_spending_these() {
        let (dialed, listened) = exchange(
            "violin-garden-tiger-lamp",
            "violin-garden-tiger-lamp",
            [9; 32],
            [9; 32],
            [4; 32],
        )
        .await;
        assert!(matches!(listened, Err(PairError::Used)));
        assert!(dialed.is_err());
    }
}
