use std::sync::atomic::{AtomicBool, Ordering};
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex},
    time::Duration,
};

use iroh::{EndpointAddr, EndpointId, RelayUrl, endpoint_info::EndpointInfo};
use iroh_dns::pkarr::SignedPacket;
use n0_future::{FuturesUnordered, StreamExt};
use tokio::{
    sync::{Notify, watch},
    task::JoinHandle,
    time::{Instant, timeout},
};

use crate::{
    node::{self, PROBE_ALPN, Relays},
    pkarr::{Client, retry_delay},
};

struct CachedHome {
    url: RelayUrl,
    seen: Instant,
}

static FOUND: LazyLock<Mutex<HashMap<EndpointId, CachedHome>>> = LazyLock::new(Default::default);
const RECORD_LIFETIME: Duration = Duration::from_secs(60 * 60);
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Clone)]
pub struct Lookup {
    pub client: Client,
    pub relays: Relays,
    pub updated: Arc<dyn Fn() + Send + Sync>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Record {
    Pending,
    Missing,
    Home(RelayUrl, u64),
    Unavailable,
}

pub struct Watch {
    pub id: EndpointId,
    pub relays: Relays,
    pub record: watch::Receiver<Record>,
    updated: Arc<AtomicBool>,
    task: JoinHandle<()>,
}

impl Watch {
    pub fn take_fresh_home(&mut self) -> bool {
        let record = self.record.borrow_and_update();
        let updated = self.updated.swap(false, Ordering::Relaxed);
        (updated || record.has_changed()) && matches!(*record, Record::Home(..))
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.task.abort();
    }
}

pub fn saved(addr: EndpointAddr, relays: &Relays) -> EndpointAddr {
    if addr.is_empty()
        && let Ok(found) = FOUND.lock()
        && let Some(home) = found.get(&addr.id)
        && home.seen.elapsed() < RECORD_LIFETIME
        && relays.iter().any(|listed| listed == &home.url)
    {
        return EndpointAddr::new(addr.id).with_relay_url(home.url.clone());
    }
    addr
}

impl Lookup {
    pub fn start(self, id: EndpointId, reset: Arc<Notify>) -> Watch {
        let (tx, record) = watch::channel(Record::Pending);
        let relays = self.relays.clone();
        let updated = Arc::new(AtomicBool::new(false));
        let wake = updated.clone();
        let task = tokio::spawn(async move {
            let mut failures = 0;
            loop {
                tokio::select! {
                    _ = reset.notified() => {
                        failures = 0;
                        continue;
                    }
                    _ = self.listen(id, &tx, &mut failures, &wake) => {}
                }
                if matches!(*tx.borrow(), Record::Pending | Record::Missing) {
                    tx.send_replace(Record::Unavailable);
                }
                tokio::select! {
                    _ = reset.notified() => failures = 0,
                    _ = tokio::time::sleep(retry_delay(failures)) => failures += 1,
                }
            }
        });
        Watch {
            id,
            relays,
            record,
            updated,
            task,
        }
    }

    async fn listen(
        &self,
        id: EndpointId,
        tx: &watch::Sender<Record>,
        failures: &mut u32,
        wake: &AtomicBool,
    ) -> Option<()> {
        let (mut socket, mut packet) = timeout(LOOKUP_TIMEOUT, async {
            let mut socket = self.client.watch(id).await.ok()?;
            let first = socket.next().await.ok()?;
            Some((socket, first))
        })
        .await
        .ok()??;
        loop {
            let next = match packet {
                Some(packet) => self.home(id, &packet),
                None => {
                    if let Ok(mut found) = FOUND.lock() {
                        found.remove(&id);
                    }
                    Record::Missing
                }
            };
            if *tx.borrow() != next {
                let home = matches!(next, Record::Home(..));
                let previous = tx.send_replace(next);
                if home && previous != Record::Pending {
                    wake.store(true, Ordering::Relaxed);
                    (self.updated)();
                }
            }
            *failures = 0;
            packet = socket.next().await.ok()?;
        }
    }

    fn home(&self, id: EndpointId, packet: &SignedPacket) -> Record {
        let url = EndpointInfo::from_pkarr_signed_packet(packet)
            .ok()
            .and_then(|info| {
                let mut urls = info.relay_urls();
                let url = urls.next()?;
                (urls.next().is_none() && self.relays.iter().any(|listed| listed == url))
                    .then(|| url.clone())
            });
        let Some(url) = url else {
            return Record::Missing;
        };
        let stamp = packet.timestamp().as_micros();
        if let Ok(mut found) = FOUND.lock() {
            found.insert(
                id,
                CachedHome {
                    url: url.clone(),
                    seen: Instant::now(),
                },
            );
        }
        Record::Home(url, stamp)
    }
}

pub async fn find_relay(dialed: EndpointAddr, relays: Relays) -> Option<EndpointAddr> {
    let id = dialed.id;
    let mut probes = FuturesUnordered::new();
    for relay in relays.iter().cloned() {
        if dialed.relay_urls().any(|url| url == &relay) {
            continue;
        }
        probes.push(async move {
            let probe = node::bind_relay_only(relay.clone()).await.ok()?;
            let addr = EndpointAddr::new(id).with_relay_url(relay);
            let connection = probe.connect(addr.clone(), PROBE_ALPN).await.ok()?;
            node::close(&connection, node::CLOSE_OK, b"probe");
            Some(addr)
        });
    }
    while let Some(result) = probes.next().await {
        if result.is_some() {
            return result;
        }
    }
    None
}
