use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::Duration,
};

use iroh::{Endpoint, Watcher};
use tokio::{sync::mpsc, task::JoinHandle};

use crate::{
    doorway::{self, Doorway},
    node::{
        self, CLOSE_PROTOCOL, CLOSE_USED, Dialer, PAIR_ALPN, PROBE_ALPN, Relays, TUNNEL_ALPN, close,
    },
    pair::{self, Offer},
    probe,
    protocol::{Command, Event, Ingress, JoinFailure, OfferOutcome, PROTOCOL_VERSION, RelayState},
    tunnel::{self, IngressTarget},
};

pub type Emit = Arc<dyn Fn(Event) + Send + Sync>;

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_HANDSHAKES: usize = 64;
const MAX_TUNNELS: usize = 256;
const MAX_INGRESS_STREAMS: usize = 1024;
const MAX_GUEST_SHARES: usize = 64;
const MAX_GUEST_CONNECTIONS: usize = 128;
const MAX_GUEST_STREAMS: usize = 1024;
#[cfg(not(test))]
const PROBE_EVERY: Duration = Duration::from_secs(5 * 60);
#[cfg(test)]
const PROBE_EVERY: Duration = Duration::from_secs(1);

type OfferSlot = Arc<Mutex<Option<(String, Arc<Offer>)>>>;
type Failure = Box<dyn std::error::Error + Send + Sync>;

struct Host {
    endpoint: Endpoint,
    relays: Relays,
    offer: OfferSlot,
    tasks: Vec<JoinHandle<()>>,
}

impl Host {
    async fn stop(self) {
        if let Some((_, offer)) = self.offer.lock().ok().and_then(|mut slot| slot.take()) {
            offer.finish(OfferOutcome::Cancelled);
        }
        for task in &self.tasks {
            task.abort();
        }
        self.endpoint.close().await;
    }

    /// Publishes the words and sees the offer through to its end. It runs beside
    /// the command loop, so a slow lookup service holds up no other command.
    fn offer(
        &self,
        emit: Emit,
        id: String,
        payload: String,
        lookup_url: String,
        ttl: Duration,
    ) -> impl Future<Output = ()> + use<> {
        let (endpoint, relays, slot) = (
            self.endpoint.clone(),
            self.relays.clone(),
            self.offer.clone(),
        );
        async move {
            let published = tokio::select! {
                published = Offer::publish(&endpoint, relays, &lookup_url, payload) => {
                    published.map_err(|error| error.to_string())
                }
                _ = endpoint.closed() => Err("the host stopped".to_owned()),
            };
            let (offer, outcome) = match published {
                Ok(published) => published,
                Err(message) => {
                    return emit(Event::Error {
                        id: Some(id),
                        command: "pair.offer".to_owned(),
                        message,
                    });
                }
            };
            let previous = slot
                .lock()
                .ok()
                .and_then(|mut slot| slot.replace((id.clone(), offer.clone())));
            if let Some((_, previous)) = previous {
                previous.finish(OfferOutcome::Cancelled);
            }
            endpoint.set_alpns(host_alpns(true));
            emit(Event::PairWords {
                id: id.clone(),
                words: offer.words(),
                expires_in_ms: ttl.as_millis() as u64,
            });
            let outcome = tokio::select! {
                outcome = tokio::time::timeout(ttl, outcome) => match outcome {
                    Ok(Ok(outcome)) => outcome,
                    Ok(Err(_)) => OfferOutcome::Cancelled,
                    Err(_) => OfferOutcome::Expired,
                },
                _ = endpoint.closed() => OfferOutcome::Cancelled,
            };
            if let Ok(mut slot) = slot.lock()
                && slot
                    .as_ref()
                    .is_some_and(|(_, current)| Arc::ptr_eq(current, &offer))
            {
                *slot = None;
                endpoint.set_alpns(host_alpns(false));
            }
            emit(Event::PairDone { id, outcome });
            offer.retire(outcome).await;
        }
    }
}

struct Guest {
    endpoint: Endpoint,
    task: JoinHandle<()>,
}

impl Guest {
    async fn stop(self) {
        self.task.abort();
        self.endpoint.close().await;
    }
}

struct Runtime {
    emit: Emit,
    client: Option<Dialer>,
    host: Option<Host>,
    guests: HashMap<String, Guest>,
    dials: HashMap<String, Doorway>,
    joins: HashMap<String, JoinHandle<()>>,
}

/// Runs until `stop` or until the command channel closes, whichever is first.
/// A parent that goes away closes the channel, so the endpoints never outlive it.
pub async fn run(mut commands: mpsc::UnboundedReceiver<Command>, emit: Emit) {
    emit(Event::Hello {
        protocol: PROTOCOL_VERSION,
        version: env!("CARGO_PKG_VERSION").to_owned(),
    });
    let mut runtime = Runtime {
        emit,
        client: None,
        host: None,
        guests: HashMap::new(),
        dials: HashMap::new(),
        joins: HashMap::new(),
    };
    while let Some(command) = commands.recv().await {
        if matches!(command, Command::Stop) {
            break;
        }
        let (name, id) = describe(&command);
        if let Err(error) = runtime.handle(command).await {
            (runtime.emit)(Event::Error {
                id,
                command: name.to_owned(),
                message: error.to_string(),
            });
        }
    }
    runtime.shutdown().await;
}

fn describe(command: &Command) -> (&'static str, Option<String>) {
    match command {
        Command::Start { .. } => ("start", None),
        Command::HostStart { .. } => ("host.start", None),
        Command::GuestOpen { id, .. } => ("guest.open", Some(id.clone())),
        Command::GuestClose { id } => ("guest.close", Some(id.clone())),
        Command::HostStop => ("host.stop", None),
        Command::DialOpen { id, .. } => ("dial.open", Some(id.clone())),
        Command::DialClose { id } => ("dial.close", Some(id.clone())),
        Command::PairOffer { id, .. } => ("pair.offer", Some(id.clone())),
        Command::PairJoin { id, .. } => ("pair.join", Some(id.clone())),
        Command::PairCancel { id } => ("pair.cancel", Some(id.clone())),
        Command::NetworkChange => ("network.change", None),
        Command::Stop => ("stop", None),
    }
}

impl Runtime {
    fn client(&self) -> Result<&Dialer, &'static str> {
        self.client.as_ref().ok_or("not started")
    }

    async fn handle(&mut self, command: Command) -> Result<(), Failure> {
        match command {
            Command::Start {
                relay_urls,
                lookup_url,
            } => {
                if self.client.is_some() {
                    return Err("already started".into());
                }
                let lookup = lookup_url.as_deref().map(node::parse_lookup_url);
                let dialer =
                    node::bind_client(&Relays::parse(&relay_urls)?, lookup.transpose()?).await?;
                (self.emit)(Event::Ready {
                    endpoint_id: dialer.endpoint.id().to_string(),
                });
                self.client = Some(dialer);
            }
            Command::HostStart {
                secret_key,
                relay_urls,
                ingress,
                bind_port,
                lookup_url,
            } => {
                self.start_host(secret_key, relay_urls, ingress, bind_port, lookup_url)
                    .await?
            }
            Command::GuestOpen {
                id,
                secret_key,
                relay_url,
                ingress,
            } => self.start_guest(id, secret_key, relay_url, ingress).await?,
            Command::GuestClose { id } => {
                if let Some(guest) = self.guests.remove(&id) {
                    tokio::spawn(guest.stop());
                }
            }
            Command::HostStop => {
                if let Some(host) = self.host.take() {
                    host.stop().await;
                }
                (self.emit)(Event::HostStopped);
            }
            Command::DialOpen {
                id,
                endpoint_id,
                relay_urls,
                direct_addrs,
                port,
                by_id,
            } => {
                let dialer = self.client()?.clone();
                let host = node::parse_endpoint_id(&endpoint_id)?;
                let relays = Relays::parse(&relay_urls)?;
                let target = if by_id {
                    dialer.addr_by_id(host, &relays).await
                } else {
                    dialer.addr(host, &relays, &direct_addrs).await
                };
                let emit = self.emit.clone();
                let dial = id.clone();
                let doorway = doorway::open(dialer.endpoint, target, port, move |via, peer_ip| {
                    emit(Event::DialPath {
                        id: dial.clone(),
                        via,
                        peer_ip,
                    })
                })
                .await?;
                (self.emit)(Event::DialReady {
                    id: id.clone(),
                    origin: doorway.origin.clone(),
                });
                self.dials.insert(id, doorway);
            }
            Command::DialClose { id } => {
                self.dials.remove(&id);
                (self.emit)(Event::DialClosed { id });
            }
            Command::PairOffer {
                id,
                payload,
                lookup_url,
                ttl_ms,
            } => {
                let host = self.host.as_ref().ok_or("the host is not started")?;
                let ttl = ttl_ms.map_or(pair::DEFAULT_TTL, Duration::from_millis);
                tokio::spawn(host.offer(self.emit.clone(), id, payload, lookup_url, ttl));
            }
            Command::PairJoin {
                id,
                words,
                lookup_url,
            } => {
                let dialer = self.client()?.clone();
                let emit = self.emit.clone();
                let join = id.clone();
                self.joins.retain(|_, task| !task.is_finished());
                let task = tokio::spawn(async move {
                    emit(match pair::join(&dialer, &words, &lookup_url).await {
                        Ok(payload) => Event::PairJoined { id: join, payload },
                        Err(reason) => Event::PairFailed { id: join, reason },
                    });
                });
                self.joins.insert(id, task);
            }
            Command::PairCancel { id } => {
                if let Some(task) = self.joins.remove(&id) {
                    if !task.is_finished() {
                        task.abort();
                        (self.emit)(Event::PairFailed {
                            id,
                            reason: JoinFailure::Cancelled,
                        });
                    }
                } else if let Some(host) = &self.host
                    && let Ok(slot) = host.offer.lock()
                    && let Some((offered, offer)) = slot.as_ref()
                    && *offered == id
                {
                    offer.finish(OfferOutcome::Cancelled);
                }
            }
            Command::NetworkChange => {
                for guest in self.guests.values() {
                    guest.endpoint.network_change().await;
                }
                if let Some(dialer) = &self.client {
                    dialer.endpoint.network_change().await;
                }
                if let Some(host) = &self.host {
                    host.endpoint.network_change().await;
                }
            }
            Command::Stop => {}
        }
        Ok(())
    }

    fn ingress_target(&self, ingress: Ingress) -> Result<Arc<IngressTarget>, Failure> {
        let address: SocketAddr = ingress
            .address
            .parse()
            .map_err(|_| "invalid ingress address")?;
        if !address.ip().is_loopback() {
            return Err("the ingress must be a loopback address".into());
        }
        Ok(Arc::new(IngressTarget {
            address,
            secret: ingress.secret,
            emit: self.emit.clone(),
        }))
    }

    async fn start_guest(
        &mut self,
        id: String,
        secret_key: String,
        relay_url: String,
        ingress: Ingress,
    ) -> Result<(), Failure> {
        if self.guests.contains_key(&id) {
            return Err("guest endpoint already running".into());
        }
        if self.guests.len() >= MAX_GUEST_SHARES {
            (self.emit)(Event::GuestLimit { id });
            return Ok(());
        }
        let target = self.ingress_target(ingress)?;
        let endpoint =
            node::bind_guest(relay_url.parse()?, node::parse_secret_key(&secret_key)?).await?;
        let task = tokio::spawn(accept_guest(id.clone(), endpoint.clone(), target));
        self.guests.insert(id, Guest { endpoint, task });
        Ok(())
    }

    async fn start_host(
        &mut self,
        secret_key: String,
        relay_urls: Vec<String>,
        ingress: Ingress,
        bind_port: Option<u16>,
        lookup_url: Option<String>,
    ) -> Result<(), Failure> {
        let secret = node::parse_secret_key(&secret_key)?;
        let relays = Relays::parse(&relay_urls)?;
        let lookup = lookup_url
            .as_deref()
            .map(node::parse_lookup_url)
            .transpose()?;
        let target = self.ingress_target(ingress)?;
        let stamp = probe::stamp().ok_or("no system clock or randomness")?;
        if let Some(host) = self.host.take() {
            host.stop().await;
        }
        let endpoint =
            node::bind_host(&relays, secret, host_alpns(false), bind_port, lookup).await?;
        let offer: OfferSlot = Arc::default();
        let tasks = vec![
            tokio::spawn(accept(endpoint.clone(), target, offer.clone(), stamp)),
            tokio::spawn(report_relay(endpoint.clone(), self.emit.clone())),
            tokio::spawn(report_addrs(endpoint.clone(), self.emit.clone())),
            tokio::spawn(watch_duplicates(
                endpoint.clone(),
                relays.clone(),
                stamp,
                self.emit.clone(),
            )),
        ];
        (self.emit)(Event::HostReady {
            endpoint_id: endpoint.id().to_string(),
        });
        self.host = Some(Host {
            endpoint,
            relays,
            offer,
            tasks,
        });
        Ok(())
    }

    async fn shutdown(mut self) {
        self.dials.clear();
        for (_, guest) in self.guests.drain() {
            guest.stop().await;
        }
        for (_, task) in self.joins.drain() {
            task.abort();
        }
        if let Some(host) = self.host.take() {
            host.stop().await;
        }
        if let Some(dialer) = self.client.take() {
            dialer.endpoint.close().await;
        }
    }
}

fn host_alpns(pairing: bool) -> Vec<Vec<u8>> {
    let mut alpns = vec![TUNNEL_ALPN.to_vec(), PROBE_ALPN.to_vec()];
    if pairing {
        alpns.push(PAIR_ALPN.to_vec());
    }
    alpns
}

async fn accept_guest(id: String, endpoint: Endpoint, target: Arc<IngressTarget>) {
    endpoint.online().await;
    (target.emit)(Event::GuestReady {
        id,
        endpoint_id: endpoint.id().to_string(),
    });
    let slots = Arc::new(tokio::sync::Semaphore::new(MAX_GUEST_CONNECTIONS));
    let streams = Arc::new(tokio::sync::Semaphore::new(MAX_GUEST_STREAMS));
    while let Some(incoming) = endpoint.accept().await {
        let Ok(permit) = slots.clone().try_acquire_owned() else {
            incoming.refuse();
            continue;
        };
        let target = target.clone();
        let streams = streams.clone();
        tokio::spawn(async move {
            let _permit = permit;
            if let Ok(Ok(conn)) = tokio::time::timeout(HANDSHAKE_TIMEOUT, incoming).await
                && conn.alpn() == node::GUEST_ALPN
            {
                tunnel::serve(conn, target, streams).await;
            }
        });
    }
}

async fn accept(
    endpoint: Endpoint,
    ingress: Arc<IngressTarget>,
    offer: OfferSlot,
    stamp: probe::Stamp,
) {
    let handshakes = Arc::new(tokio::sync::Semaphore::new(MAX_HANDSHAKES));
    let tunnels = Arc::new(tokio::sync::Semaphore::new(MAX_TUNNELS));
    let streams = Arc::new(tokio::sync::Semaphore::new(MAX_INGRESS_STREAMS));
    while let Some(incoming) = endpoint.accept().await {
        // A sender must prove it receives at its source address before it can
        // hold a handshake slot, so spoofed packets cannot fill them.
        if !incoming.remote_addr_validated() {
            if let Err(error) = incoming.retry() {
                error.into_incoming().refuse();
            }
            continue;
        }
        let Ok(handshake) = handshakes.clone().try_acquire_owned() else {
            incoming.refuse();
            continue;
        };
        let ingress = ingress.clone();
        let offer = offer.clone();
        let tunnels = tunnels.clone();
        let streams = streams.clone();
        tokio::spawn(async move {
            let Ok(Ok(conn)) = tokio::time::timeout(HANDSHAKE_TIMEOUT, incoming).await else {
                return;
            };
            match conn.alpn() {
                TUNNEL_ALPN => {
                    drop(handshake);
                    match tunnels.try_acquire_owned() {
                        Ok(_permit) => tunnel::serve(conn, ingress, streams).await,
                        Err(_) => close(&conn, node::CLOSE_BUSY, b"busy"),
                    }
                }
                // A probe or a pairing attempt is short and comes from anyone, so
                // it holds its handshake slot until it ends.
                PROBE_ALPN => probe::answer(conn, stamp).await,
                PAIR_ALPN => {
                    let current = offer
                        .lock()
                        .ok()
                        .and_then(|slot| slot.as_ref().map(|(_, offer)| offer.clone()));
                    match current {
                        Some(offer) => offer.serve(conn).await,
                        None => close(&conn, CLOSE_USED, b"not pairing"),
                    }
                }
                _ => close(&conn, CLOSE_PROTOCOL, b"unknown alpn"),
            }
        });
    }
}

async fn report_relay(endpoint: Endpoint, emit: Emit) {
    let mut watcher = endpoint.home_relay_status();
    let mut reported = None;
    loop {
        let current = watcher.get().into_iter().next().map(|relay| {
            let state = if relay.is_connected() {
                RelayState::Connected
            } else {
                RelayState::Connecting
            };
            (state, relay.url().to_string())
        });
        if current != reported {
            if let Some((state, url)) = current.clone() {
                emit(Event::HostRelay { state, url });
            }
            reported = current;
        }
        if watcher.updated().await.is_err() {
            break;
        }
    }
}

async fn report_addrs(endpoint: Endpoint, emit: Emit) {
    let mut watcher = endpoint.watch_addr();
    let mut reported: Option<Vec<String>> = None;
    loop {
        let mut direct: Vec<String> = watcher
            .get()
            .ip_addrs()
            .map(|addr| addr.to_string())
            .collect();
        direct.sort();
        if reported.as_ref() != Some(&direct) {
            emit(Event::HostAddrs {
                direct: direct.clone(),
            });
            reported = Some(direct);
        }
        if watcher.updated().await.is_err() {
            break;
        }
    }
}

/// A copy of this host's key can be at home on another of its relays, where the
/// relay this host uses would never route to it. So every relay is asked.
async fn watch_duplicates(endpoint: Endpoint, relays: Relays, stamp: probe::Stamp, emit: Emit) {
    endpoint.online().await;
    loop {
        let home = endpoint.addr().relay_urls().next().cloned();
        for relay in relays.iter() {
            let answered = probe::answering(relay.clone(), endpoint.id(), stamp).await;
            if answered.is_some_and(|copy| probe::gives_way(copy, home.as_ref() == Some(relay))) {
                emit(Event::HostDuplicate);
                return;
            }
        }
        tokio::time::sleep(PROBE_EVERY).await;
    }
}
