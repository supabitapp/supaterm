use super::{Helper, INGRESS_SECRET, Ingress, WAIT, hex, urls};
use iroh::{RelayUrl, SecretKey};
use serde_json::json;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tokio::{net::TcpListener, sync::mpsc};

pub(super) struct Lookup {
    pub(super) url: String,
    pub(super) publications: mpsc::UnboundedReceiver<(String, Vec<u8>)>,
    watches: mpsc::UnboundedReceiver<String>,
}

impl Lookup {
    /// Waits for the host with `seed` to publish a record that names `relay`.
    pub(super) async fn published(&mut self, seed: [u8; 32], relay: &RelayUrl) {
        let key = SecretKey::from_bytes(&seed).public().to_z32();
        let relay = relay.to_string();
        let names = |record: &[u8]| record.windows(relay.len()).any(|w| w == relay.as_bytes());
        tokio::time::timeout(WAIT, async {
            while !matches!(
                self.publications.recv().await,
                Some((published, record)) if published == key && names(&record)
            ) {}
        })
        .await
        .expect("the host never published its home relay");
    }

    /// Starts a host on `relay` that publishes its home relay here.
    pub(super) async fn host(
        &mut self,
        relay: &RelayUrl,
        seed: [u8; 32],
        ingress: &Ingress,
    ) -> (Helper, String) {
        let mut host = Helper::spawn();
        host.send(json!({
            "type": "host.start",
            "secretKey": hex(&seed),
            "relayUrls": urls(&[relay]),
            "ingress": { "address": ingress.address, "secret": INGRESS_SECRET },
            "lookupUrl": self.url,
        }));
        let id = host.next("host.ready").await["endpointId"]
            .as_str()
            .unwrap()
            .to_owned();
        self.published(seed, relay).await;
        (host, id)
    }

    /// Starts a client on `relay` that looks hosts up here, and opens a doorway to `host`.
    pub(super) async fn dial(
        &self,
        relay: &RelayUrl,
        host: &str,
        relays: &[&RelayUrl],
        by_id: bool,
        home: Option<&RelayUrl>,
    ) -> (Helper, String, String) {
        let mut client = Helper::spawn();
        client.send(json!({ "type": "start", "relayUrls": urls(&[relay]), "lookupUrl": self.url }));
        let id = client.next("ready").await["endpointId"]
            .as_str()
            .unwrap()
            .to_owned();
        client.send(json!({
            "type": "dial.open",
            "id": "dial",
            "endpointId": host,
            "relayUrls": urls(relays),
            "byId": by_id,
            "homeRelayUrl": home.map(ToString::to_string),
        }));
        let origin = client.next("dial.ready").await["origin"]
            .as_str()
            .unwrap()
            .to_owned();
        (client, id, origin)
    }

    pub(super) fn watches(&mut self, seed: [u8; 32]) -> usize {
        let key = SecretKey::from_bytes(&seed).public().to_z32();
        std::iter::from_fn(|| self.watches.try_recv().ok())
            .filter(|asked| *asked == key)
            .count()
    }
}

pub(super) async fn lookup() -> Lookup {
    use n0_future::{SinkExt, StreamExt};
    use tokio::sync::watch;
    use tokio_websockets::{Message, ServerBuilder};

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/pkarr", listener.local_addr().unwrap());
    let records = Arc::new(Mutex::new(
        HashMap::<String, watch::Sender<Option<Vec<u8>>>>::new(),
    ));
    let (published, publications) = mpsc::unbounded_channel();
    let (watched, watches) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            let records = records.clone();
            let published = published.clone();
            let watched = watched.clone();
            tokio::spawn(async move {
                let Ok((head, mut ws)) = ServerBuilder::new().accept(socket).await else {
                    return;
                };
                let key = head
                    .uri()
                    .path()
                    .strip_prefix("/pkarr/")
                    .unwrap()
                    .to_owned();
                let record = records
                    .lock()
                    .unwrap()
                    .entry(key.clone())
                    .or_insert_with(|| watch::channel(None).0)
                    .clone();
                match head.uri().query() {
                    Some("role=publish") => {
                        while let Some(Ok(msg)) = ws.next().await {
                            if !msg.is_binary() {
                                break;
                            }
                            let body = msg.as_payload().to_vec();
                            record.send_replace(Some(body.clone()));
                            let _ = published.send((key.clone(), body));
                            if ws.send(Message::text("stored")).await.is_err() {
                                break;
                            }
                        }
                    }
                    Some("role=watch") => {
                        let _ = watched.send(key);
                        let mut rx = record.subscribe();
                        loop {
                            let msg = rx
                                .borrow_and_update()
                                .clone()
                                .map(Message::binary)
                                .unwrap_or_else(|| Message::text("missing"));
                            if ws.send(msg).await.is_err() {
                                break;
                            }
                            tokio::select! {
                                _ = ws.next() => break,
                                changed = rx.changed() => if changed.is_err() { break },
                            }
                        }
                    }
                    _ => panic!("unexpected lookup role"),
                }
            });
        }
    });
    Lookup {
        url,
        publications,
        watches,
    }
}
