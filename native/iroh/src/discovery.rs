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
    time::timeout,
};

use crate::{
    node::{self, PROBE_ALPN, Relays},
    pkarr::{Client, retry_delay},
};

static FOUND: LazyLock<Mutex<HashMap<EndpointId, (u64, RelayUrl)>>> =
    LazyLock::new(Default::default);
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
    Home(RelayUrl),
    Unavailable,
}

pub struct Watch {
    pub id: EndpointId,
    pub relays: Relays,
    pub record: watch::Receiver<Record>,
    task: JoinHandle<()>,
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.task.abort();
    }
}

pub fn saved(id: EndpointId, relays: &Relays, home: Option<RelayUrl>) -> EndpointAddr {
    let relay = home.or_else(|| FOUND.lock().ok()?.get(&id).map(|(_, url)| url.clone()));
    let addr = EndpointAddr::new(id);
    match relay {
        Some(url) if relays.iter().any(|listed| listed == &url) => addr.with_relay_url(url),
        _ => addr,
    }
}

impl Lookup {
    pub fn start(self, id: EndpointId, reset: Arc<Notify>) -> Watch {
        let (tx, record) = watch::channel(Record::Pending);
        let relays = self.relays.clone();
        let task = tokio::spawn(async move {
            let mut latest = None;
            let mut failures = 0;
            loop {
                tokio::select! {
                    _ = reset.notified() => {
                        failures = 0;
                        continue;
                    }
                    _ = self.listen(id, &tx, &mut latest, &mut failures) => {}
                }
                tx.send_if_modified(|r| {
                    if matches!(r, Record::Unavailable | Record::Home(_)) {
                        return false;
                    }
                    *r = Record::Unavailable;
                    true
                });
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
            task,
        }
    }

    async fn listen(
        &self,
        id: EndpointId,
        tx: &watch::Sender<Record>,
        latest: &mut Option<u64>,
        failures: &mut u32,
    ) -> Option<()> {
        let (mut socket, mut packet) = timeout(LOOKUP_TIMEOUT, async {
            let mut socket = self.client.watch(id).await.ok()?;
            let first = socket.next().await.ok()?;
            Some((socket, first))
        })
        .await
        .ok()??;
        loop {
            if let Some((stamp, url)) = packet.and_then(|packet| {
                self.home(&packet)
                    .map(|url| (packet.timestamp().as_micros(), url))
            }) {
                let accepted = FOUND.lock().ok().is_some_and(|mut found| {
                    if found.get(&id).is_some_and(|(seen, _)| *seen > stamp) {
                        return false;
                    }
                    found.insert(id, (stamp, url.clone()));
                    true
                });
                if accepted {
                    let newer = latest.is_none_or(|seen| stamp > seen);
                    *latest = Some(stamp);
                    let notify = newer && *tx.borrow() != Record::Pending;
                    tx.send_if_modified(|current| {
                        if !newer && matches!(current, Record::Home(_)) {
                            return false;
                        }
                        *current = Record::Home(url);
                        true
                    });
                    if notify {
                        (self.updated)();
                    }
                } else {
                    tx.send_replace(Record::Missing);
                }
            } else {
                tx.send_replace(Record::Missing);
            }
            *failures = 0;
            packet = socket.next().await.ok()?;
        }
    }

    fn home(&self, packet: &SignedPacket) -> Option<RelayUrl> {
        let info = EndpointInfo::from_pkarr_signed_packet(packet).ok()?;
        let mut urls = info.relay_urls();
        let url = urls.next()?;
        (urls.next().is_none() && self.relays.iter().any(|listed| listed == url))
            .then(|| url.clone())
    }
}

pub async fn find_relay(id: EndpointId, relays: Relays) -> Option<EndpointAddr> {
    let mut probes = FuturesUnordered::new();
    for relay in relays.iter().cloned() {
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
