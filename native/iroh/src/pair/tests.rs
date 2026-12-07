use std::net::Ipv4Addr;

use iroh::RelayConfig;
use iroh_relay::server::{RelayConfig as RelayServerConfig, Server, ServerConfig};
use tokio::sync::mpsc;

use super::*;

const PAYLOAD: &str = "https://example.test/pair#token=one-time";
const PATIENCE: Duration = Duration::from_secs(30);
const BRIEFLY: Duration = Duration::from_secs(2);

struct Bench {
    _relay: Server,
    relays: Vec<RelayUrl>,
    network: Network,
    dialer: Endpoint,
}

impl Bench {
    async fn start() -> Self {
        let mut config = ServerConfig::default();
        config.relay = Some(RelayServerConfig::new((Ipv4Addr::LOCALHOST, 0u16)));
        let relay = Server::spawn(config).await.expect("relay starts");
        let address = relay.http_addr().expect("relay serves http");
        let url: RelayUrl = format!("http://{address}").parse().expect("relay url");
        let network = Network {
            relays: vec![RelayConfig::new(url.clone(), None)],
            direct: false,
        };
        let dialer = network.builder().bind().await.expect("dialer binds");
        Self {
            _relay: relay,
            relays: vec![url],
            network,
            dialer,
        }
    }

    async fn offer(&self, lifetime: Duration) -> Offered {
        let (sender, statuses) = mpsc::unbounded_channel();
        let offer = Offer::start(
            self.network.clone(),
            PAYLOAD.to_owned(),
            lifetime,
            move |status| {
                let _ = sender.send(status);
            },
        );
        let mut offered = Offered {
            offer,
            statuses,
            code: PairingCode::generate(),
        };
        let OfferStatus::Waiting { code, .. } = offered.status().await else {
            panic!("the offer never became reachable");
        };
        offered.code = code.parse().expect("an offered code parses");
        offered
    }

    async fn claim(&self, code: &PairingCode, find: Duration) -> Result<String, ClaimFailure> {
        claim(&self.dialer, &self.relays, code, find).await
    }

    async fn reach(&self, code: &PairingCode, find: Duration) -> Result<Connection, ClaimFailure> {
        locate(&self.dialer, &self.relays, code, find).await
    }
}

struct Offered {
    offer: Offer,
    statuses: mpsc::UnboundedReceiver<OfferStatus>,
    code: PairingCode,
}

impl Offered {
    async fn status(&mut self) -> OfferStatus {
        timeout(PATIENCE, self.statuses.recv())
            .await
            .expect("the offer reports in time")
            .expect("the offer is still running")
    }
}

fn ended(reason: OfferEnd) -> OfferStatus {
    OfferStatus::Ended { reason }
}

#[tokio::test]
async fn a_typed_code_fetches_what_the_other_device_offers_once() {
    let bench = Bench::start().await;
    let mut offered = bench.offer(CODE_LIFETIME).await;

    assert_eq!(
        bench.claim(&offered.code, FIND_TIMEOUT).await,
        Ok(PAYLOAD.to_owned())
    );
    assert_eq!(
        offered.status().await,
        OfferStatus::Claimed {
            endpoint_id: bench.dialer.id().to_string()
        }
    );
    assert_eq!(
        bench.claim(&offered.code, FIND_TIMEOUT).await,
        Err(ClaimFailure::Used)
    );
}

#[tokio::test]
async fn a_mistyped_code_finds_no_device_and_spends_nothing() {
    let bench = Bench::start().await;
    let offered = bench.offer(CODE_LIFETIME).await;

    assert_eq!(
        bench.claim(&PairingCode::generate(), BRIEFLY).await,
        Err(ClaimFailure::NotFound)
    );
    assert_eq!(
        bench.claim(&offered.code, FIND_TIMEOUT).await,
        Ok(PAYLOAD.to_owned())
    );
}

#[tokio::test]
async fn a_wrong_guess_spends_that_code_and_no_other() {
    let bench = Bench::start().await;
    let mut guessed = bench.offer(CODE_LIFETIME).await;
    let untouched = bench.offer(CODE_LIFETIME).await;

    let connection = bench.reach(&guessed.code, FIND_TIMEOUT).await.unwrap();
    assert_eq!(
        fetch(&connection, &untouched.code, bench.dialer.id()).await,
        Err(ClaimFailure::WrongCode)
    );
    assert_eq!(guessed.status().await, ended(OfferEnd::WrongCode));
    assert_eq!(
        bench.claim(&guessed.code, FIND_TIMEOUT).await,
        Err(ClaimFailure::Used)
    );
    assert_eq!(
        bench.claim(&untouched.code, FIND_TIMEOUT).await,
        Ok(PAYLOAD.to_owned())
    );
}

#[tokio::test]
async fn a_dialer_that_guesses_and_leaves_has_spent_the_code() {
    let bench = Bench::start().await;
    let mut offered = bench.offer(CODE_LIFETIME).await;

    let connection = bench.reach(&offered.code, FIND_TIMEOUT).await.unwrap();
    let (mut send, mut recv) = connection.open_bi().await.unwrap();
    let session = session(&connection, bench.dialer.id(), connection.remote_id()).unwrap();
    let (_proof, message) = Proof::start(Role::Dialer, &offered.code, &session);
    write_frame(&mut send, Frame::Pake, &message).await.unwrap();
    read_frame(&mut recv, Frame::Pake, MAX_PAKE_BYTES)
        .await
        .expect("the listener answers the guess");
    connection.close(DONE, b"gone");

    assert_eq!(offered.status().await, ended(OfferEnd::WrongCode));
    assert_eq!(
        bench.claim(&offered.code, FIND_TIMEOUT).await,
        Err(ClaimFailure::Used)
    );
}

#[tokio::test]
async fn junk_and_silence_before_a_guess_leave_the_code_open() {
    let bench = Bench::start().await;
    let offered = bench.offer(CODE_LIFETIME).await;

    let noisy = bench.reach(&offered.code, FIND_TIMEOUT).await.unwrap();
    let (mut send, _recv) = noisy.open_bi().await.unwrap();
    send.write_all(b"GET / HTTP/1.1\r\n\r\n").await.unwrap();
    timeout(PATIENCE, noisy.closed())
        .await
        .expect("the listener drops a dialer that sends junk");
    let silent = bench.reach(&offered.code, FIND_TIMEOUT).await.unwrap();
    silent.close(DONE, b"gone");

    assert_eq!(
        bench.claim(&offered.code, FIND_TIMEOUT).await,
        Ok(PAYLOAD.to_owned())
    );
}

#[tokio::test]
async fn a_crowd_of_silent_dialers_delays_a_claim_without_spending_the_code() {
    let bench = Bench::start().await;
    let offered = bench.offer(CODE_LIFETIME).await;

    let mut crowd = Vec::new();
    for _ in 0..MAX_PROVING {
        crowd.push(bench.reach(&offered.code, FIND_TIMEOUT).await.unwrap());
    }
    assert_eq!(
        bench.claim(&offered.code, BRIEFLY).await,
        Err(ClaimFailure::NotFound)
    );
    for connection in crowd {
        connection.close(DONE, b"gone");
    }
    assert_eq!(
        bench.claim(&offered.code, FIND_TIMEOUT).await,
        Ok(PAYLOAD.to_owned())
    );
}

#[tokio::test]
async fn a_code_that_ran_out_or_was_withdrawn_finds_no_device() {
    let bench = Bench::start().await;

    let mut expiring = bench.offer(Duration::from_millis(300)).await;
    assert_eq!(expiring.status().await, ended(OfferEnd::Expired));
    timeout(PATIENCE, expiring.statuses.recv())
        .await
        .expect("an expired offer stops");
    assert_eq!(
        bench.claim(&expiring.code, BRIEFLY).await,
        Err(ClaimFailure::NotFound)
    );

    let withdrawn = bench.offer(CODE_LIFETIME).await;
    withdrawn.offer.close().await;
    assert_eq!(
        bench.claim(&withdrawn.code, BRIEFLY).await,
        Err(ClaimFailure::NotFound)
    );
}

#[tokio::test]
async fn a_device_without_a_relay_cannot_offer_a_code() {
    let (sender, mut statuses) = mpsc::unbounded_channel();
    let _offer = Offer::start(
        Network::default(),
        PAYLOAD.to_owned(),
        CODE_LIFETIME,
        move |status| {
            let _ = sender.send(status);
        },
    );
    assert_eq!(statuses.recv().await, Some(ended(OfferEnd::Unavailable)));
}
