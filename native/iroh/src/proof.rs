use hmac::{Hmac, KeyInit, Mac};
use iroh::EndpointId;
use sha2::Sha256;
use spake2::{Ed25519Group, Identity, Password, Spake2};
use zeroize::Zeroizing;

use crate::code::PairingCode;

pub(crate) const EXPORTER_BYTES: usize = 32;
pub(crate) const CONFIRMATION_BYTES: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Role {
    /// Typed the code and dialed.
    Dialer,
    /// Shows the code and answers.
    Listener,
}

impl Role {
    fn label(self) -> &'static [u8] {
        match self {
            Self::Dialer => b"dialer-confirm",
            Self::Listener => b"listener-confirm",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Mismatch;

/// Who is proving the code to whom, and on which connection. The exporter is unique to one QUIC
/// connection, so a proof made on it holds nowhere else.
pub(crate) struct Session<'a> {
    pub label: &'a [u8],
    pub dialer: EndpointId,
    pub listener: EndpointId,
    pub exporter: [u8; EXPORTER_BYTES],
}

/// One side of a SPAKE2 exchange over the code. Neither message tells an observer anything about
/// the code, and a peer holding a different code ends with a different key.
pub(crate) struct Proof {
    spake: Spake2<Ed25519Group>,
    transcript: Zeroizing<Vec<u8>>,
}

impl Proof {
    pub(crate) fn start(role: Role, code: &PairingCode, session: &Session<'_>) -> (Self, Vec<u8>) {
        let password = Password::new(code.text().as_bytes());
        let dialer = Identity::new(session.dialer.as_bytes());
        let listener = Identity::new(session.listener.as_bytes());
        let (spake, message) = match role {
            Role::Dialer => Spake2::<Ed25519Group>::start_a(&password, &dialer, &listener),
            Role::Listener => Spake2::<Ed25519Group>::start_b(&password, &dialer, &listener),
        };
        let mut transcript = Zeroizing::new(Vec::with_capacity(
            session.label.len() + 64 + EXPORTER_BYTES,
        ));
        transcript.extend_from_slice(session.label);
        transcript.extend_from_slice(session.listener.as_bytes());
        transcript.extend_from_slice(session.dialer.as_bytes());
        transcript.extend_from_slice(&session.exporter);
        (Self { spake, transcript }, message)
    }

    pub(crate) fn finish(self, message: &[u8]) -> Result<SessionKey, Mismatch> {
        let shared = Zeroizing::new(self.spake.finish(message).map_err(|_| Mismatch)?);
        let mut key = Zeroizing::new([0u8; 32]);
        key.copy_from_slice(
            &mac(&shared, b"session", &self.transcript)
                .finalize()
                .into_bytes(),
        );
        Ok(SessionKey(key))
    }
}

pub(crate) struct SessionKey(Zeroizing<[u8; 32]>);

impl SessionKey {
    pub(crate) fn confirmation(&self, from: Role) -> [u8; CONFIRMATION_BYTES] {
        mac(self.0.as_ref(), from.label(), &[])
            .finalize()
            .into_bytes()
            .into()
    }

    pub(crate) fn confirms(&self, from: Role, confirmation: &[u8]) -> bool {
        mac(self.0.as_ref(), from.label(), &[])
            .verify_slice(confirmation)
            .is_ok()
    }
}

fn mac(key: &[u8], label: &[u8], data: &[u8]) -> Hmac<Sha256> {
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(key).expect("hmac takes any key");
    mac.update(label);
    mac.update(&[0]);
    mac.update(data);
    mac
}

#[cfg(test)]
mod tests {
    use iroh::SecretKey;

    use super::*;

    const LABEL: &[u8] = b"test/pair";

    fn id(seed: u8) -> EndpointId {
        SecretKey::from_bytes(&[seed; 32]).public()
    }

    fn session(exporter: u8) -> Session<'static> {
        Session {
            label: LABEL,
            dialer: id(1),
            listener: id(2),
            exporter: [exporter; EXPORTER_BYTES],
        }
    }

    fn code(text: &str) -> PairingCode {
        text.parse().expect(text)
    }

    /// What each side concludes about the other: (dialer accepts listener, listener accepts dialer).
    fn exchange(
        dialer: (&PairingCode, Session<'_>),
        listener: (&PairingCode, Session<'_>),
    ) -> (bool, bool) {
        let (dialing, offered) = Proof::start(Role::Dialer, dialer.0, &dialer.1);
        let (listening, answered) = Proof::start(Role::Listener, listener.0, &listener.1);
        let dialer_key = dialing.finish(&answered).expect("dialer key");
        let listener_key = listening.finish(&offered).expect("listener key");
        (
            dialer_key.confirms(Role::Listener, &listener_key.confirmation(Role::Listener)),
            listener_key.confirms(Role::Dialer, &dialer_key.confirmation(Role::Dialer)),
        )
    }

    #[test]
    fn the_same_code_on_one_connection_confirms_both_ways() {
        let code = code("violin-garden-tiger-lamp-zoo");
        assert_eq!(
            exchange((&code, session(7)), (&code, session(7))),
            (true, true)
        );
    }

    #[test]
    fn a_different_code_confirms_neither_way() {
        let code = code("violin-garden-tiger-lamp-zoo");
        let guess = self::code("violin-garden-tiger-lamp-zone");
        assert_eq!(
            exchange((&guess, session(7)), (&code, session(7))),
            (false, false)
        );
    }

    #[test]
    fn a_proof_holds_only_between_these_keys_on_this_connection() {
        let code = code("violin-garden-tiger-lamp-zoo");
        let elsewhere = (&code, session(8));
        assert_eq!(exchange((&code, session(7)), elsewhere), (false, false));
        let other_dialer = Session {
            dialer: id(3),
            ..session(7)
        };
        assert_eq!(
            exchange((&code, other_dialer), (&code, session(7))),
            (false, false)
        );
        let other_label = Session {
            label: b"test/pair/2",
            ..session(7)
        };
        assert_eq!(
            exchange((&code, session(7)), (&code, other_label)),
            (false, false)
        );
    }

    #[test]
    fn one_sides_confirmation_does_not_stand_in_for_the_others() {
        let code = code("violin-garden-tiger-lamp-zoo");
        let (dialing, offered) = Proof::start(Role::Dialer, &code, &session(7));
        let (listening, answered) = Proof::start(Role::Listener, &code, &session(7));
        let dialer_key = dialing.finish(&answered).expect("dialer key");
        let listener_key = listening.finish(&offered).expect("listener key");
        let echoed = dialer_key.confirmation(Role::Dialer);
        assert!(listener_key.confirms(Role::Dialer, &echoed));
        assert!(!dialer_key.confirms(Role::Listener, &echoed));
    }

    #[test]
    fn a_malformed_message_counts_as_a_wrong_code() {
        let code = code("violin-garden-tiger-lamp-zoo");
        let (listening, _) = Proof::start(Role::Listener, &code, &session(7));
        assert_eq!(listening.finish(b"junk").err(), Some(Mismatch));
        let (listening, own) = Proof::start(Role::Listener, &code, &session(7));
        assert_eq!(listening.finish(&own).err(), Some(Mismatch));
    }
}
