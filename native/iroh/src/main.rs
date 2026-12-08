use std::collections::HashMap;
use std::process::ExitCode;
use std::time::Duration;

use iroh::{Endpoint, Watcher};
use supaterm_iroh::code::PairingCode;
use supaterm_iroh::gateway::{Dialer, Gateway, Link};
use supaterm_iroh::host::Host;
use supaterm_iroh::network::Network;
use supaterm_iroh::pair::{
    self, CODE_LIFETIME, ClaimFailure, ClaimStatus, FIND_TIMEOUT, MAX_PAYLOAD_BYTES, OfferEnd,
    OfferStatus,
};
use supaterm_iroh::protocol::{
    Claim, Command, ErrorCode, Event, GatewayStatus, NodeStatus, Offer, Open, RelayStatus, Start,
    decode_command, encode_event,
};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::timeout;

const MAX_COMMAND_BYTES: u64 = 64 * 1024;
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(2);
// Each code on offer holds a relay connection, and each claim derives keys in 64 MiB of memory.
const MAX_OFFERS: usize = 4;
const MAX_CLAIMS: usize = 4;

type Events = mpsc::UnboundedSender<Event>;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.as_slice() {
        [] => {}
        [flag] if flag == "--version" => {
            println!("supaterm-iroh {}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        _ => {
            eprintln!("usage: supaterm-iroh [--version]");
            return ExitCode::from(2);
        }
    }
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("runtime starts");
    let code = runtime.block_on(run());
    runtime.shutdown_timeout(SHUTDOWN_TIMEOUT);
    code
}

async fn run() -> ExitCode {
    let (events, outbox) = mpsc::unbounded_channel();
    let writing = tokio::spawn(write_events(outbox));
    let _ = events.send(Event::Hello);
    let code = serve(&events).await;
    let _ = events.send(Event::Status {
        status: NodeStatus::Stopped,
    });
    drop(events);
    let _ = writing.await;
    code
}

async fn write_events(mut outbox: mpsc::UnboundedReceiver<Event>) {
    let mut stdout = tokio::io::stdout();
    let mut last_status = None;
    while let Some(event) = outbox.recv().await {
        if let Event::Status { status } = &event {
            if last_status.as_ref() == Some(status) {
                continue;
            }
            last_status = Some(status.clone());
        }
        if stdout.write_all(&encode_event(&event)).await.is_err() || stdout.flush().await.is_err() {
            return;
        }
        // Tasks that outlive a timed-out shutdown still hold senders, so the last event ends this.
        if matches!(
            event,
            Event::Status {
                status: NodeStatus::Stopped
            }
        ) {
            return;
        }
    }
}

async fn read_command(
    stdin: &mut BufReader<tokio::io::Stdin>,
) -> Option<Result<Command, &'static str>> {
    loop {
        let mut line = Vec::new();
        let read = stdin
            .take(MAX_COMMAND_BYTES + 1)
            .read_until(b'\n', &mut line)
            .await
            .ok()?;
        if read == 0 {
            return None;
        }
        if line.last() != Some(&b'\n') && read as u64 > MAX_COMMAND_BYTES {
            return Some(Err("command line too long"));
        }
        let line = line.trim_ascii();
        if !line.is_empty() {
            return Some(decode_command(line));
        }
    }
}

fn reject(events: &Events, message: &str) {
    let _ = events.send(Event::Error {
        code: ErrorCode::BadCommand,
        message: message.to_owned(),
    });
}

async fn serve(events: &Events) -> ExitCode {
    let mut stdin = BufReader::new(tokio::io::stdin());
    let start = match read_command(&mut stdin).await {
        None => return ExitCode::SUCCESS,
        Some(Ok(Command::Start(start))) => *start,
        Some(Ok(_)) => {
            reject(events, "the first command must be start");
            return ExitCode::FAILURE;
        }
        Some(Err(message)) => {
            reject(events, message);
            return ExitCode::FAILURE;
        }
    };
    let mut node = match Node::start(start, events.clone()).await {
        Ok(node) => node,
        Err(message) => {
            let _ = events.send(Event::Error {
                code: ErrorCode::StartFailed,
                message,
            });
            return ExitCode::FAILURE;
        }
    };
    loop {
        tokio::select! {
            command = read_command(&mut stdin) => match command {
                None => break,
                Some(Ok(command)) => node.handle(command).await,
                Some(Err(message)) => reject(events, message),
            },
            _ = terminated() => break,
        }
    }
    let _ = timeout(SHUTDOWN_TIMEOUT, node.close()).await;
    ExitCode::SUCCESS
}

#[cfg(unix)]
async fn terminated() {
    use tokio::signal::unix::{SignalKind, signal};
    let (Ok(mut interrupt), Ok(mut terminate)) = (
        signal(SignalKind::interrupt()),
        signal(SignalKind::terminate()),
    ) else {
        return std::future::pending().await;
    };
    tokio::select! {
        _ = interrupt.recv() => {}
        _ = terminate.recv() => {}
    }
}

#[cfg(not(unix))]
async fn terminated() {
    if tokio::signal::ctrl_c().await.is_err() {
        std::future::pending::<()>().await;
    }
}

struct Node {
    network: Network,
    events: Events,
    host: Option<(Host, JoinHandle<()>)>,
    dialer: Option<Dialer>,
    gateways: HashMap<String, Gateway>,
    offers: HashMap<String, pair::Offer>,
    claims: HashMap<String, JoinHandle<()>>,
}

impl Node {
    async fn start(start: Start, events: Events) -> Result<Self, String> {
        if start.verbose {
            tracing_subscriber::fmt()
                .with_writer(std::io::stderr)
                .with_env_filter(
                    tracing_subscriber::EnvFilter::try_from_default_env()
                        .unwrap_or_else(|_| "iroh=info,supaterm_iroh=debug".into()),
                )
                .init();
        }
        let _ = events.send(Event::Status {
            status: NodeStatus::Starting,
        });
        let host = match start.host {
            Some(config) => {
                let host = Host::bind(&start.network, config)
                    .await
                    .map_err(|error| error.to_string())?;
                let watching = tokio::spawn(watch_host(host.endpoint().clone(), events.clone()));
                Some((host, watching))
            }
            None => {
                let _ = events.send(Event::Status {
                    status: NodeStatus::Running {
                        endpoint_id: None,
                        relays: Vec::new(),
                        direct_addresses: Vec::new(),
                    },
                });
                None
            }
        };
        Ok(Self {
            network: start.network,
            events,
            host,
            dialer: None,
            gateways: HashMap::new(),
            offers: HashMap::new(),
            claims: HashMap::new(),
        })
    }

    async fn handle(&mut self, command: Command) {
        match command {
            Command::Start(_) => reject(&self.events, "node already started"),
            Command::Open(open) => self.open(open).await,
            Command::Offer(offer) => self.offer(offer),
            Command::Claim(claim) => self.claim(claim).await,
            Command::Close { id } => {
                if let Some(gateway) = self.gateways.remove(&id) {
                    gateway.close().await;
                    self.gateway(id, GatewayStatus::Closed);
                } else if let Some(offer) = self.offers.remove(&id) {
                    tokio::spawn(offer.close());
                } else if let Some(claim) = self.claims.remove(&id) {
                    claim.abort();
                }
            }
            Command::NetworkChange => {
                if let Some((host, _)) = &self.host {
                    host.endpoint().network_change().await;
                }
                if let Some(dialer) = &self.dialer {
                    dialer.endpoint().network_change().await;
                }
            }
        }
    }

    fn gateway(&self, id: String, gateway: GatewayStatus) {
        let _ = self.events.send(Event::Gateway { id, gateway });
    }

    fn in_use(&self, id: &str) -> bool {
        self.gateways.contains_key(id)
            || self.offers.contains_key(id)
            || self.claims.contains_key(id)
    }

    async fn dialer(&mut self) -> Result<&Dialer, String> {
        match &mut self.dialer {
            Some(dialer) => Ok(dialer),
            dialer => Ok(dialer.insert(
                Dialer::bind(&self.network)
                    .await
                    .map_err(|error| error.to_string())?,
            )),
        }
    }

    fn offer(&mut self, offer: Offer) {
        if self.in_use(&offer.id) {
            return reject(&self.events, "id already in use");
        }
        let (events, id) = (self.events.clone(), offer.id.clone());
        let report = move |offer| {
            let _ = events.send(Event::Offer {
                id: id.clone(),
                offer,
            });
        };
        let open = self.offers.values().filter(|offer| !offer.is_finished());
        let fits = (1..=MAX_PAYLOAD_BYTES).contains(&offer.payload.len());
        if !fits || open.count() >= MAX_OFFERS {
            return report(OfferStatus::Ended {
                reason: OfferEnd::Unavailable,
            });
        }
        let started =
            pair::Offer::start(self.network.clone(), offer.payload, CODE_LIFETIME, report);
        self.offers.insert(offer.id, started);
    }

    async fn claim(&mut self, claim: Claim) {
        if self.in_use(&claim.id) {
            return reject(&self.events, "id already in use");
        }
        let (events, id) = (self.events.clone(), claim.id.clone());
        let report = move |claim| {
            let _ = events.send(Event::Claim { id, claim });
        };
        let running = self.claims.values().filter(|claim| !claim.is_finished());
        if running.count() >= MAX_CLAIMS {
            return report(ClaimStatus::Failed {
                reason: ClaimFailure::Busy,
            });
        }
        let relays = self
            .network
            .relays
            .iter()
            .map(|relay| relay.url.clone())
            .collect::<Vec<_>>();
        let found = match claim.code.parse::<PairingCode>() {
            Ok(code) => match self.dialer().await {
                Ok(dialer) => Ok((code, dialer.endpoint().clone())),
                Err(message) => {
                    let _ = self.events.send(Event::Error {
                        code: ErrorCode::OpenFailed,
                        message,
                    });
                    Err(ClaimFailure::RelayUnreachable)
                }
            },
            Err(_) => Err(ClaimFailure::InvalidCode),
        };
        let task = tokio::spawn(async move {
            let claimed = match found {
                Ok((code, endpoint)) => pair::claim(&endpoint, &relays, &code, FIND_TIMEOUT).await,
                Err(reason) => Err(reason),
            };
            report(match claimed {
                Ok(payload) => ClaimStatus::Received { payload },
                Err(reason) => ClaimStatus::Failed { reason },
            });
        });
        self.claims.insert(claim.id, task);
    }

    async fn open(&mut self, open: Open) {
        if self.in_use(&open.id) {
            return reject(&self.events, "id already in use");
        }
        let (events, id) = (self.events.clone(), open.id.clone());
        let opened = async {
            let dialer = self.dialer().await?;
            dialer
                .open(open.target, open.authority, move |link| {
                    let gateway = match link {
                        Link::Connected(via) => GatewayStatus::Connected { via },
                        Link::Disconnected(failure) => GatewayStatus::Disconnected { failure },
                    };
                    let _ = events.send(Event::Gateway {
                        id: id.clone(),
                        gateway,
                    });
                })
                .await
                .map_err(|error| error.to_string())
        }
        .await;
        match opened {
            Ok(gateway) => {
                let origin = gateway.origin().to_owned();
                self.gateways.insert(open.id.clone(), gateway);
                self.gateway(open.id, GatewayStatus::Listening { origin });
            }
            Err(message) => {
                let _ = self.events.send(Event::Error {
                    code: ErrorCode::OpenFailed,
                    message,
                });
                self.gateway(open.id, GatewayStatus::Closed);
            }
        }
    }

    async fn close(self) {
        for claim in self.claims.into_values() {
            claim.abort();
        }
        let mut closing = JoinSet::new();
        for offer in self.offers.into_values() {
            closing.spawn(offer.close());
        }
        for gateway in self.gateways.into_values() {
            closing.spawn(gateway.close());
        }
        if let Some((host, watching)) = self.host {
            watching.abort();
            closing.spawn(host.close());
        }
        while closing.join_next().await.is_some() {}
        if let Some(dialer) = self.dialer {
            dialer.close().await;
        }
    }
}

async fn watch_host(endpoint: Endpoint, events: Events) {
    let mut relays = endpoint.home_relay_status();
    let mut address = endpoint.watch_addr();
    loop {
        let status = NodeStatus::Running {
            endpoint_id: Some(endpoint.id().to_string()),
            relays: relays
                .get()
                .iter()
                .map(|relay| RelayStatus {
                    url: relay.url().to_string(),
                    connected: relay.is_connected(),
                })
                .collect(),
            direct_addresses: address.get().ip_addrs().map(ToString::to_string).collect(),
        };
        if events.send(Event::Status { status }).is_err() {
            return;
        }
        let changed = tokio::select! {
            changed = relays.updated() => changed.is_ok(),
            changed = address.updated() => changed.is_ok(),
        };
        if !changed {
            return;
        }
    }
}
