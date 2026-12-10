use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::Duration,
};

use iroh::{Endpoint, RelayUrl};
use n0_watcher::Watcher;
use tokio::{sync::mpsc, task::JoinHandle};

use crate::{
    doorway::{self, Doorway},
    node::{
        self, CLOSE_PROTOCOL, CLOSE_USED, NodeError, PAIR_ALPN, PROBE_ALPN, TUNNEL_ALPN, close,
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
#[cfg(not(test))]
const PROBE_EVERY: Duration = Duration::from_secs(5 * 60);
#[cfg(test)]
const PROBE_EVERY: Duration = Duration::from_secs(1);

type OfferSlot = Arc<Mutex<Option<(String, Arc<Offer>)>>>;

struct Host {
    endpoint: Endpoint,
    relay: RelayUrl,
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
}

struct Runtime {
    emit: Emit,
    client: Option<Endpoint>,
    host: Option<Host>,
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
        dials: HashMap::new(),
        joins: HashMap::new(),
    };
    while let Some(command) = commands.recv().await {
        if matches!(command, Command::Stop) {
            break;
        }
        let (name, id) = describe(&command);
        if let Err(message) = runtime.handle(command).await {
            (runtime.emit)(Event::Error {
                id,
                command: name.to_owned(),
                message,
            });
        }
    }
    runtime.shutdown().await;
}

fn describe(command: &Command) -> (&'static str, Option<String>) {
    match command {
        Command::Start { .. } => ("start", None),
        Command::HostStart { .. } => ("host.start", None),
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

fn text(error: NodeError) -> String {
    error.to_string()
}

impl Runtime {
    fn client(&self) -> Result<&Endpoint, String> {
        self.client.as_ref().ok_or_else(|| "not started".to_owned())
    }

    async fn handle(&mut self, command: Command) -> Result<(), String> {
        match command {
            Command::Start { relay_url } => {
                if self.client.is_some() {
                    return Err("already started".into());
                }
                let relay = node::parse_relay_url(&relay_url).map_err(text)?;
                let endpoint = node::bind_client(relay).await.map_err(text)?;
                (self.emit)(Event::Ready {
                    endpoint_id: endpoint.id().to_string(),
                });
                self.client = Some(endpoint);
            }
            Command::HostStart {
                secret_key,
                relay_url,
                ingress,
                bind_port,
            } => {
                self.start_host(secret_key, relay_url, ingress, bind_port)
                    .await?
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
                relay_url,
                direct_addrs,
                port,
            } => {
                let endpoint = self.client()?.clone();
                let target = node::endpoint_addr(
                    node::parse_endpoint_id(&endpoint_id).map_err(text)?,
                    node::parse_relay_url(&relay_url).map_err(text)?,
                    &direct_addrs,
                )
                .map_err(text)?;
                let emit = self.emit.clone();
                let dial = id.clone();
                let doorway = doorway::open(endpoint, target, port, move |via| {
                    emit(Event::DialPath {
                        id: dial.clone(),
                        via,
                    })
                })
                .await
                .map_err(|e| e.to_string())?;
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
            } => self.offer(id, payload, lookup_url, ttl_ms).await?,
            Command::PairJoin {
                id,
                words,
                lookup_url,
            } => {
                let endpoint = self.client()?.clone();
                let emit = self.emit.clone();
                let join = id.clone();
                self.joins.retain(|_, task| !task.is_finished());
                let task = tokio::spawn(async move {
                    emit(match pair::join(&endpoint, &words, &lookup_url).await {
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
                if let Some(endpoint) = &self.client {
                    endpoint.network_change().await;
                }
                if let Some(host) = &self.host {
                    host.endpoint.network_change().await;
                }
            }
            Command::Stop => {}
        }
        Ok(())
    }

    async fn start_host(
        &mut self,
        secret_key: String,
        relay_url: String,
        ingress: Ingress,
        bind_port: Option<u16>,
    ) -> Result<(), String> {
        let secret = node::parse_secret_key(&secret_key).map_err(text)?;
        let relay = node::parse_relay_url(&relay_url).map_err(text)?;
        let address: SocketAddr = ingress
            .address
            .parse()
            .map_err(|_| "invalid ingress address".to_owned())?;
        if !address.ip().is_loopback() {
            return Err("the ingress must be a loopback address".into());
        }
        let nonce = probe::nonce().ok_or_else(|| "no system randomness".to_owned())?;
        if let Some(host) = self.host.take() {
            host.stop().await;
        }
        let endpoint = node::bind_host(relay.clone(), secret, host_alpns(false), bind_port)
            .await
            .map_err(text)?;
        let target = Arc::new(IngressTarget {
            address,
            secret: ingress.secret,
        });
        let offer: OfferSlot = Arc::default();
        let tasks = vec![
            tokio::spawn(accept(endpoint.clone(), target, offer.clone(), nonce)),
            tokio::spawn(report_relay(endpoint.clone(), self.emit.clone())),
            tokio::spawn(report_addrs(endpoint.clone(), self.emit.clone())),
            tokio::spawn(watch_duplicates(
                endpoint.clone(),
                relay.clone(),
                nonce,
                self.emit.clone(),
            )),
        ];
        (self.emit)(Event::HostReady {
            endpoint_id: endpoint.id().to_string(),
        });
        self.host = Some(Host {
            endpoint,
            relay,
            offer,
            tasks,
        });
        Ok(())
    }

    async fn offer(
        &mut self,
        id: String,
        payload: String,
        lookup_url: String,
        ttl_ms: Option<u64>,
    ) -> Result<(), String> {
        let host = self
            .host
            .as_ref()
            .ok_or_else(|| "the host is not started".to_owned())?;
        if let Some((_, previous)) = host.offer.lock().ok().and_then(|mut slot| slot.take()) {
            previous.finish(OfferOutcome::Cancelled);
        }
        let ttl = ttl_ms.map_or(pair::DEFAULT_TTL, Duration::from_millis);
        let (offer, outcome) =
            Offer::publish(&host.endpoint, host.relay.clone(), &lookup_url, payload)
                .await
                .map_err(|e| e.to_string())?;
        if let Ok(mut slot) = host.offer.lock() {
            *slot = Some((id.clone(), offer.clone()));
        }
        host.endpoint.set_alpns(host_alpns(true));
        (self.emit)(Event::PairWords {
            id: id.clone(),
            words: offer.words(),
            expires_in_ms: ttl.as_millis() as u64,
        });
        let emit = self.emit.clone();
        let slot = host.offer.clone();
        let endpoint = host.endpoint.clone();
        tokio::spawn(async move {
            let outcome = match tokio::time::timeout(ttl, outcome).await {
                Ok(Ok(outcome)) => outcome,
                Ok(Err(_)) => OfferOutcome::Cancelled,
                Err(_) => OfferOutcome::Expired,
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
        });
        Ok(())
    }

    async fn shutdown(mut self) {
        self.dials.clear();
        for (_, task) in self.joins.drain() {
            task.abort();
        }
        if let Some(host) = self.host.take() {
            host.stop().await;
        }
        if let Some(endpoint) = self.client.take() {
            endpoint.close().await;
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

async fn accept(
    endpoint: Endpoint,
    ingress: Arc<IngressTarget>,
    offer: OfferSlot,
    nonce: probe::Nonce,
) {
    let handshakes = Arc::new(tokio::sync::Semaphore::new(MAX_HANDSHAKES));
    let tunnels = Arc::new(tokio::sync::Semaphore::new(MAX_TUNNELS));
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
        tokio::spawn(async move {
            let Ok(Ok(conn)) = tokio::time::timeout(HANDSHAKE_TIMEOUT, incoming).await else {
                return;
            };
            drop(handshake);
            match conn.alpn() {
                TUNNEL_ALPN => match tunnels.try_acquire_owned() {
                    Ok(_permit) => tunnel::serve(conn, ingress).await,
                    Err(_) => close(&conn, node::CLOSE_BUSY, b"busy"),
                },
                PROBE_ALPN => probe::answer(conn, nonce).await,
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

async fn watch_duplicates(endpoint: Endpoint, relay: RelayUrl, nonce: probe::Nonce, emit: Emit) {
    endpoint.online().await;
    loop {
        if probe::held_by_another(relay.clone(), endpoint.id(), nonce).await == Some(true) {
            emit(Event::HostDuplicate);
            return;
        }
        tokio::time::sleep(PROBE_EVERY).await;
    }
}
