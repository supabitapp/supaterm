use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use iroh::{RelayUrl, SecretKey};
use iroh_relay::server::{Access, AccessControl, ClientRequest};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::mpsc,
};

use crate::{node, protocol::Command, runtime};

const WAIT: Duration = Duration::from_secs(20);

struct Helper {
    commands: mpsc::UnboundedSender<Command>,
    events: mpsc::UnboundedReceiver<Value>,
}

impl Helper {
    fn spawn() -> Self {
        let (commands, received) = mpsc::unbounded_channel();
        let (sender, events) = mpsc::unbounded_channel();
        tokio::spawn(runtime::run(
            received,
            Arc::new(move |event| {
                let _ = sender.send(serde_json::to_value(&event).unwrap());
            }),
        ));
        Self { commands, events }
    }

    fn send(&self, command: Value) {
        self.commands
            .send(serde_json::from_value(command).unwrap())
            .unwrap();
    }

    async fn next(&mut self, kind: &str) -> Value {
        tokio::time::timeout(WAIT, async {
            loop {
                let event = self.events.recv().await.expect("the helper stopped");
                if event["type"] == kind {
                    return event;
                }
                assert_ne!(event["type"], "error", "{event}");
            }
        })
        .await
        .unwrap_or_else(|_| panic!("no {kind} event"))
    }
}

struct Ingress {
    address: String,
    preambles: mpsc::UnboundedReceiver<Value>,
    heads: mpsc::UnboundedReceiver<String>,
}

const INGRESS_SECRET: &str = "ingress-secret";

/// Reads an HTTP head up to its blank line. Returns it with its Content-Length, or
/// `None` when the peer hangs up first.
async fn read_head(reader: &mut BufReader<TcpStream>) -> Option<(String, usize)> {
    let mut head = String::new();
    let mut length = 0;
    loop {
        let mut field = String::new();
        if reader.read_line(&mut field).await.unwrap() == 0 {
            return None;
        }
        if let Some(value) = field.to_ascii_lowercase().strip_prefix("content-length:") {
            length = value.trim().parse().unwrap();
        }
        head.push_str(&field);
        if field == "\r\n" {
            return Some((head, length));
        }
    }
}

/// Stands in for the server's private listener: one preamble line, then HTTP.
async fn ingress() -> Ingress {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap().to_string();
    let (preamble_sender, preambles) = mpsc::unbounded_channel();
    let (head_sender, heads) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            let preambles = preamble_sender.clone();
            let heads = head_sender.clone();
            tokio::spawn(async move {
                let mut reader = BufReader::new(socket);
                let mut line = String::new();
                reader.read_line(&mut line).await.unwrap();
                let _ = preambles.send(serde_json::from_str(&line).unwrap());
                let Some((head, length)) = read_head(&mut reader).await else {
                    return;
                };
                let _ = heads.send(head.clone());
                if head.to_ascii_lowercase().contains("upgrade:") {
                    reader
                        .get_mut()
                        .write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: echo\r\nConnection: Upgrade\r\n\r\n")
                        .await
                        .unwrap();
                    let mut buffer = [0u8; 1024];
                    loop {
                        let n = reader.read(&mut buffer).await.unwrap_or(0);
                        if n == 0 {
                            return;
                        }
                        let mut echoed = b"echo:".to_vec();
                        echoed.extend_from_slice(&buffer[..n]);
                        reader.get_mut().write_all(&echoed).await.unwrap();
                    }
                }
                let mut body = vec![0u8; length];
                reader.read_exact(&mut body).await.unwrap();
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                reader
                    .get_mut()
                    .write_all(response.as_bytes())
                    .await
                    .unwrap();
                reader.get_mut().write_all(&body).await.unwrap();
                reader.get_mut().shutdown().await.unwrap();
            });
        }
    });
    Ingress {
        address,
        preambles,
        heads,
    }
}

struct Lookup {
    url: String,
    requests: mpsc::UnboundedReceiver<(&'static str, String, Vec<u8>)>,
}

impl Lookup {
    /// Waits for the host with `seed` to publish a record that names `relay`.
    async fn published(&mut self, seed: [u8; 32], relay: &RelayUrl) {
        let key = SecretKey::from_bytes(&seed).public().to_z32();
        let relay = relay.to_string();
        let names = |record: &[u8]| record.windows(relay.len()).any(|w| w == relay.as_bytes());
        tokio::time::timeout(WAIT, async {
            while !matches!(
                self.requests.recv().await,
                Some((method, published, record)) if method == "publish" && published == key && names(&record)
            ) {}
        })
        .await
        .expect("the host never published its home relay");
    }

    /// Starts a host on `relay` that publishes its home relay here.
    async fn host(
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
    async fn dial(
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

    fn asked_for(&mut self, seed: [u8; 32]) -> bool {
        let key = SecretKey::from_bytes(&seed).public().to_z32();
        std::iter::from_fn(|| self.requests.try_recv().ok())
            .any(|(method, asked, _)| method == "watch" && asked == key)
    }
}

async fn lookup() -> Lookup {
    use n0_future::{SinkExt, StreamExt};
    use tokio::sync::watch;
    use tokio_websockets::{Message, ServerBuilder};

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/pkarr", listener.local_addr().unwrap());
    let records = Arc::new(Mutex::new(
        HashMap::<String, watch::Sender<Option<Vec<u8>>>>::new(),
    ));
    let (request, requests) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            let records = records.clone();
            let request = request.clone();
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
                            let _ = request.send(("publish", key.clone(), body));
                            if ws.send(Message::text("stored")).await.is_err() {
                                break;
                            }
                        }
                    }
                    Some("role=watch") => {
                        let _ = request.send(("watch", key, Vec::new()));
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
    Lookup { url, requests }
}

fn hex(bytes: &[u8]) -> String {
    data_encoding::HEXLOWER.encode(bytes)
}

fn urls(relays: &[&RelayUrl]) -> Vec<String> {
    relays.iter().map(|relay| relay.to_string()).collect()
}

/// Starts a host on these relays. The last value is the relay it made its home.
async fn host_on(
    relays: &[&RelayUrl],
    seed: [u8; 32],
    ingress: &Ingress,
) -> (Helper, String, String) {
    let mut helper = Helper::spawn();
    helper.send(json!({
        "type": "host.start",
        "secretKey": hex(&seed),
        "relayUrls": urls(relays),
        "ingress": { "address": ingress.address, "secret": INGRESS_SECRET },
    }));
    let ready = helper.next("host.ready").await;
    let id = ready["endpointId"].as_str().unwrap().to_owned();
    assert_eq!(id, SecretKey::from_bytes(&seed).public().to_string());
    let home = helper.next("host.relay").await["url"]
        .as_str()
        .unwrap()
        .to_owned();
    (helper, id, home)
}

async fn host(relay: &RelayUrl, seed: [u8; 32], ingress: &Ingress) -> (Helper, String) {
    let (helper, id, _) = host_on(&[relay], seed, ingress).await;
    (helper, id)
}

async fn client(relay: &RelayUrl) -> (Helper, String) {
    let mut helper = Helper::spawn();
    helper.send(json!({ "type": "start", "relayUrls": urls(&[relay]) }));
    let id = helper.next("ready").await["endpointId"]
        .as_str()
        .unwrap()
        .to_owned();
    (helper, id)
}

async fn dial(helper: &mut Helper, relays: &[&RelayUrl], host: &str) -> String {
    helper.send(json!({
        "type": "dial.open",
        "id": "dial",
        "endpointId": host,
        "relayUrls": urls(relays),
        "directAddrs": ["an address saved by a newer build"],
    }));
    helper.next("dial.ready").await["origin"]
        .as_str()
        .unwrap()
        .to_owned()
}

async fn exchange(origin: &str, request: &str) -> String {
    let authority = origin.strip_prefix("http://").unwrap();
    let mut socket = TcpStream::connect(authority).await.unwrap();
    socket
        .write_all(request.replace("{host}", authority).as_bytes())
        .await
        .unwrap();
    let mut response = String::new();
    tokio::time::timeout(WAIT, socket.read_to_string(&mut response))
        .await
        .expect("no response")
        .unwrap();
    response
}

// packages/shared/src/iroh/protocol.test.ts pins the same seed to the same ID, so
// the address a client saved and the endpoint a host runs cannot drift apart.
#[test]
fn a_seed_gives_the_endpoint_id_a_relay_address_carries() {
    let seed: Vec<u8> = (0u8..32).collect();
    let key = crate::node::parse_secret_key(&hex(&seed)).unwrap();
    assert_eq!(
        key.public().to_string(),
        "03a107bff3ce10be1d70dd18e74bc09967e4d6309ba50d5f1ddc8664125531b8"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_request_through_the_doorway_reaches_the_ingress_as_one_named_client() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let mut ingress = ingress().await;
    let (mut host, host_id) = host(&relay, [11; 32], &ingress).await;
    let (mut client, client_id) = client(&relay).await;
    let origin = dial(&mut client, &[&relay], &host_id).await;

    let response = exchange(
        &origin,
        "POST /api/echo HTTP/1.1\r\nHost: {host}\r\nCookie: stray=1\r\nContent-Length: 5\r\n\r\nhello",
    )
    .await;
    assert!(response.starts_with("HTTP/1.1 200 OK\r\n"), "{response}");
    assert!(response.ends_with("\r\n\r\nhello"), "{response}");

    let preamble = ingress.preambles.recv().await.unwrap();
    assert_eq!(preamble["secret"], INGRESS_SECRET);
    assert_eq!(preamble["endpointId"], client_id);
    let path = host.next("host.path").await;
    assert_eq!(path["id"], preamble["connectionId"]);
    assert!(["relay", "direct"].contains(&path["via"].as_str().unwrap()));
    assert!(["relay", "direct"].contains(&preamble["via"].as_str().unwrap()));
    let head = ingress.heads.recv().await.unwrap();
    assert!(head.starts_with("POST /api/echo HTTP/1.1\r\n"), "{head}");
    assert!(!head.to_ascii_lowercase().contains("cookie"), "{head}");

    let path = client.next("dial.path").await;
    if path["via"] == "relay" {
        assert!(path.get("peerIp").is_none());
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_direct_dial_reports_the_selected_peer_until_it_closes() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let host = iroh::Endpoint::builder(iroh::endpoint::presets::Minimal)
        .relay_mode(iroh::RelayMode::Disabled)
        .clear_ip_transports()
        .bind_addr((std::net::Ipv4Addr::LOCALHOST, 0))
        .unwrap()
        .alpns(vec![crate::node::TUNNEL_ALPN.to_vec()])
        .bind()
        .await
        .unwrap();
    let peer = host.bound_sockets()[0];
    let (mut client, _) = client(&relay).await;
    client.send(json!({
        "type": "dial.open", "id": "direct", "endpointId": host.id().to_string(),
        "relayUrls": urls(&[&relay]), "directAddrs": [peer.to_string()],
    }));
    let ready = client.next("dial.ready").await;
    let authority = ready["origin"]
        .as_str()
        .unwrap()
        .strip_prefix("http://")
        .unwrap();
    for _ in 0..2 {
        let mut socket = TcpStream::connect(authority).await.unwrap();
        socket
            .write_all(format!("GET / HTTP/1.1\r\nHost: {authority}\r\n\r\n").as_bytes())
            .await
            .unwrap();
        let conn =
            tokio::time::timeout(WAIT, async { host.accept().await.unwrap().await.unwrap() })
                .await
                .unwrap();
        let path = client.next("dial.path").await;
        assert_eq!(path["via"], "direct");
        assert_eq!(path["peerIp"], peer.ip().to_string());
        crate::node::close(&conn, crate::node::CLOSE_OK, b"finished");
        let ended = client.next("dial.path").await;
        assert!(ended["via"].is_null());
        assert!(ended.get("peerIp").is_none());
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_host_is_reached_on_whichever_named_relay_it_made_its_home() {
    let (_map, elsewhere, _first) = iroh::test_utils::run_relay_server().await.unwrap();
    let (_map, home, _second) = iroh::test_utils::run_relay_server().await.unwrap();
    let ingress = ingress().await;
    let (_host, host_id) = host(&home, [18; 32], &ingress).await;
    for named in [[&elsewhere, &home], [&home, &elsewhere]] {
        let (mut client, _) = client(&elsewhere).await;
        let origin = dial(&mut client, &named, &host_id).await;
        let response = exchange(&origin, "GET /api/x HTTP/1.1\r\nHost: {host}\r\n\r\n").await;
        assert!(response.starts_with("HTTP/1.1 200 OK\r\n"), "{response}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_relay_that_admits_only_supaterm_carries_a_dial_whichever_relay_the_client_started_on() {
    #[derive(Debug)]
    struct SupatermOnly;

    impl AccessControl for SupatermOnly {
        async fn on_connect(&self, request: &ClientRequest) -> Access {
            if request.auth_token().as_deref() == Some(crate::node::RELAY_TOKEN) {
                Access::Allow
            } else {
                Access::Deny { reason: None }
            }
        }
    }

    let (_map, elsewhere, _first) = iroh::test_utils::run_relay_server().await.unwrap();
    let (_map, guarded, _second) =
        iroh::test_utils::run_relay_server_with_access(true, Arc::new(SupatermOnly))
            .await
            .unwrap();
    let ingress = ingress().await;
    let (_host, host_id) = host(&guarded, [19; 32], &ingress).await;
    for (started, relay) in [
        ("the guarded relay", &guarded),
        ("another relay", &elsewhere),
    ] {
        let (mut client, _) = client(relay).await;
        let origin = dial(&mut client, &[&guarded], &host_id).await;
        let response = exchange(&origin, "GET /api/x HTTP/1.1\r\nHost: {host}\r\n\r\n").await;
        assert!(
            response.starts_with("HTTP/1.1 200 OK\r\n"),
            "a client started on {started}: {response}"
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_dial_by_id_finds_the_host_through_lookup_and_leaves_its_other_relays_alone() {
    #[derive(Debug, Clone, Default)]
    struct Seen(Arc<Mutex<Vec<String>>>);

    impl AccessControl for Seen {
        async fn on_connect(&self, request: &ClientRequest) -> Access {
            self.0
                .lock()
                .unwrap()
                .push(request.endpoint_id().to_string());
            Access::Allow
        }
    }

    let mut lookup = lookup().await;
    let (_map, home, _first) = iroh::test_utils::run_relay_server().await.unwrap();
    let seen = Seen::default();
    let (_map, elsewhere, _second) =
        iroh::test_utils::run_relay_server_with_access(true, Arc::new(seen.clone()))
            .await
            .unwrap();
    let ingress = ingress().await;
    let (_host, host_id) = lookup.host(&home, [20; 32], &ingress).await;
    let (_client, client_id, origin) = lookup
        .dial(&home, &host_id, &[&home, &elsewhere], true, None)
        .await;
    let response = exchange(&origin, "GET /api/x HTTP/1.1\r\nHost: {host}\r\n\r\n").await;
    assert!(response.starts_with("HTTP/1.1 200 OK\r\n"), "{response}");
    assert!(
        !seen.0.lock().unwrap().contains(&client_id),
        "the client reached a relay the host is not on"
    );

    lookup.url = "http://127.0.0.1:1/pkarr".to_owned();
    let (_again, _, origin) = lookup
        .dial(&home, &host_id, &[&home, &elsewhere], true, None)
        .await;
    let response = exchange(&origin, "GET /api/x HTTP/1.1\r\nHost: {host}\r\n\r\n").await;
    assert!(
        response.starts_with("HTTP/1.1 200 OK\r\n"),
        "a host found before needs the lookup service again: {response}"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_publication_wakes_a_failed_dial_without_another_lookup() {
    let mut lookup = lookup().await;
    let (_, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let seed = [94; 32];
    let id = SecretKey::from_bytes(&seed).public().to_string();
    let (mut client, _, origin) = lookup.dial(&relay, &id, &[&relay], true, None).await;
    let get = "GET /api/x HTTP/1.1\r\nHost: {host}\r\n\r\n";
    let first = exchange(&origin, get).await;
    assert!(first.starts_with("HTTP/1.1 503"), "{first}");
    assert!(lookup.asked_for(seed));
    let ingress = ingress().await;
    let (host, _) = lookup.host(&relay, seed, &ingress).await;
    assert_eq!(client.next("dial.updated").await["id"], "dial");
    assert!(exchange(&origin, get).await.starts_with("HTTP/1.1 200"));
    assert!(!lookup.asked_for(seed));
    host.send(json!({"type":"network.change"}));
    lookup.published(seed, &relay).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_unavailable_lookup_uses_only_listed_relays_with_or_without_a_saved_home() {
    let (_map, home, _first) = iroh::test_utils::run_relay_server().await.unwrap();
    let (_map, elsewhere, _second) = iroh::test_utils::run_relay_server().await.unwrap();
    let ingress = ingress().await;
    let mut lookup = lookup().await;
    lookup.url = "http://127.0.0.1:1/pkarr".to_owned();
    for (seed, listed, saved, answers) in [
        ([23; 32], vec![&home], Some(&home), true),
        ([24; 32], vec![&elsewhere], Some(&home), false),
        ([95; 32], vec![&elsewhere, &home], None, true),
    ] {
        let (_host, host_id) = host(&home, seed, &ingress).await;
        let (_client, _, origin) = lookup
            .dial(&elsewhere, &host_id, &listed, true, saved)
            .await;
        let response = exchange(&origin, "GET /api/x HTTP/1.1\r\nHost: {host}\r\n\r\n").await;
        assert_eq!(
            response.starts_with("HTTP/1.1 200 OK\r\n"),
            answers,
            "{response}"
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_dial_by_id_reaches_a_nearby_host_without_lookup_or_relay() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let ingress = ingress().await;
    let seed = [25; 32];
    let host_id = SecretKey::from_bytes(&seed).public().to_string();
    let mut host = Helper::spawn();
    host.send(json!({
        "type": "host.start",
        "secretKey": hex(&seed),
        "relayUrls": urls(&[&relay]),
        "ingress": { "address": ingress.address, "secret": INGRESS_SECRET },
    }));
    // Not after host.ready: the addresses can come before it, and `next` drops what it skips.
    let addrs = loop {
        let addrs = host.next("host.addrs").await["direct"].clone();
        if addrs.as_array().is_some_and(|addrs| !addrs.is_empty()) {
            break addrs;
        }
    };
    let unreachable = "https://127.0.0.1:1/";
    let mut client = Helper::spawn();
    client.send(json!({
        "type": "start",
        "relayUrls": [unreachable],
        "lookupUrl": "http://127.0.0.1:1/pkarr",
    }));
    client.next("ready").await;
    // The client learns the addresses only once the doorway is open.
    let mut origins = Vec::new();
    for addrs in [json!([]), addrs] {
        client.send(json!({
            "type": "dial.open",
            "id": "dial",
            "endpointId": host_id,
            "relayUrls": [unreachable],
            "byId": true,
            "homeRelayUrl": unreachable,
            "directAddrs": addrs,
        }));
        origins.push(client.next("dial.ready").await["origin"].clone());
    }
    assert_eq!(origins[0], origins[1]);
    let origin = origins[0].as_str().unwrap();
    let response = exchange(origin, "GET /api/x HTTP/1.1\r\nHost: {host}\r\n\r\n").await;
    assert!(response.starts_with("HTTP/1.1 200 OK\r\n"), "{response}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_host_that_vanished_and_came_back_is_reached_before_its_old_connection_times_out() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let ingress = ingress().await;
    let port = std::net::UdpSocket::bind("0.0.0.0:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let start = json!({
        "type": "host.start",
        "secretKey": hex(&[22; 32]),
        "relayUrls": urls(&[&relay]),
        "ingress": { "address": ingress.address, "secret": INGRESS_SECRET },
        "bindPort": port,
    });
    // Its runtime ends without the host saying goodbye, as when a machine loses power.
    let machine = tokio::runtime::Runtime::new().unwrap();
    let (host_id, vanishing) = machine
        .spawn({
            let start = start.clone();
            async move {
                let mut host = Helper::spawn();
                host.send(start);
                let id = host.next("host.ready").await["endpointId"]
                    .as_str()
                    .unwrap()
                    .to_owned();
                host.next("host.relay").await;
                (id, host)
            }
        })
        .await
        .unwrap();
    let (mut client, _) = client(&relay).await;
    let origin = dial(&mut client, &[&relay], &host_id).await;
    let request = "GET /api/x HTTP/1.1\r\nHost: {host}\r\n\r\n";
    let response = exchange(&origin, request).await;
    assert!(response.starts_with("HTTP/1.1 200 OK\r\n"), "{response}");

    tokio::task::spawn_blocking(move || machine.shutdown_timeout(Duration::from_secs(5)))
        .await
        .unwrap();
    let mut returned = Helper::spawn();
    returned.send(start);
    returned.next("host.relay").await;
    client.send(json!({ "type": "network.change" }));
    client.send(json!({ "type": "dial.close", "id": "handled" }));
    client.next("dial.closed").await;
    let response = exchange(&origin, request).await;
    assert!(response.starts_with("HTTP/1.1 200 OK\r\n"), "{response}");
    drop(vanishing);
}

#[tokio::test(flavor = "multi_thread")]
async fn only_a_dial_by_id_asks_the_lookup_service_and_only_a_listed_relay_is_trusted() {
    let mut lookup = lookup().await;
    let (_map, home, _first) = iroh::test_utils::run_relay_server().await.unwrap();
    let (_map, elsewhere, _second) = iroh::test_utils::run_relay_server().await.unwrap();
    let ingress = ingress().await;
    let seed = [21; 32];
    let (_host, host_id) = lookup.host(&home, seed, &ingress).await;
    for (case, relay, by_id, answers) in [
        ("naming the relay", &home, false, true),
        (
            "by ID with a route that omits the home relay",
            &elsewhere,
            true,
            false,
        ),
    ] {
        let (_client, _, origin) = lookup.dial(relay, &host_id, &[relay], by_id, None).await;
        let response = exchange(&origin, "GET /api/x HTTP/1.1\r\nHost: {host}\r\n\r\n").await;
        assert_eq!(
            response.starts_with("HTTP/1.1 200 OK\r\n"),
            answers,
            "{case}: {response}"
        );
        assert_eq!(lookup.asked_for(seed), by_id, "{case}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_request_for_another_host_never_leaves_the_machine() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let mut ingress = ingress().await;
    let (_host, host_id) = host(&relay, [12; 32], &ingress).await;
    let (mut client, _) = client(&relay).await;
    let origin = dial(&mut client, &[&relay], &host_id).await;

    let response = exchange(&origin, "GET /api/x HTTP/1.1\r\nHost: evil.example\r\n\r\n").await;
    assert!(response.is_empty());
    assert!(ingress.preambles.try_recv().is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn an_upgraded_connection_carries_bytes_both_ways() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let ingress = ingress().await;
    let (_host, host_id) = host(&relay, [13; 32], &ingress).await;
    let (mut client, _) = client(&relay).await;
    let origin = dial(&mut client, &[&relay], &host_id).await;

    let authority = origin.strip_prefix("http://").unwrap();
    let mut socket = TcpStream::connect(authority).await.unwrap();
    socket
        .write_all(
            format!("GET /ws HTTP/1.1\r\nHost: {authority}\r\nUpgrade: echo\r\nConnection: Upgrade\r\n\r\nearly")
                .as_bytes(),
        )
        .await
        .unwrap();
    let mut received = Vec::new();
    let mut buffer = [0u8; 1024];
    let expected = b"\r\n\r\necho:early";
    while !received.ends_with(expected) {
        let n = tokio::time::timeout(WAIT, socket.read(&mut buffer))
            .await
            .expect("no upgrade")
            .unwrap();
        assert_ne!(n, 0, "{}", String::from_utf8_lossy(&received));
        received.extend_from_slice(&buffer[..n]);
    }
    assert!(received.starts_with(b"HTTP/1.1 101 "));
    socket.write_all(b"\x00binary\xff").await.unwrap();
    let mut echoed = Vec::new();
    while echoed.len() < 13 {
        let n = tokio::time::timeout(WAIT, socket.read(&mut buffer))
            .await
            .expect("no echo")
            .unwrap();
        assert_ne!(n, 0);
        echoed.extend_from_slice(&buffer[..n]);
    }
    assert_eq!(echoed, b"echo:\x00binary\xff");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_doorway_keeps_its_port_when_asked_and_moves_when_it_is_taken() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let (mut client, _) = client(&relay).await;
    let host = SecretKey::from_bytes(&[18; 32]).public().to_string();
    let taken = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let free = {
        let probe = TcpListener::bind("127.0.0.1:0").await.unwrap();
        probe.local_addr().unwrap().port()
    };
    for (id, port, expected) in [
        ("kept", free, Some(free)),
        ("moved", taken.local_addr().unwrap().port(), None),
    ] {
        client.send(json!({
            "type": "dial.open",
            "id": id,
            "endpointId": host,
            "relayUrls": urls(&[&relay]),
            "port": port,
        }));
        let origin = client.next("dial.ready").await["origin"]
            .as_str()
            .unwrap()
            .to_owned();
        match expected {
            Some(port) => assert_eq!(origin, format!("http://127.0.0.1:{port}")),
            None => assert_ne!(origin, format!("http://127.0.0.1:{port}")),
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_offline_host_answers_503_and_says_why() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let (mut client, _) = client(&relay).await;
    let absent = SecretKey::from_bytes(&[14; 32]).public().to_string();
    let origin = dial(&mut client, &[&relay], &absent).await;

    let request = "GET /api/x HTTP/1.1\r\nHost: {host}\r\n\r\n";
    let first = exchange(&origin, request).await;
    assert!(first.starts_with("HTTP/1.1 503 "), "{first}");
    assert!(
        first.contains("X-Supaterm-Relay-Error: host-offline\r\n"),
        "{first}"
    );
    let started = std::time::Instant::now();
    let second = exchange(&origin, request).await;
    assert!(
        second.contains("X-Supaterm-Relay-Error: host-offline\r\n"),
        "{second}"
    );
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "the failure was not remembered"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn pairing_words_hand_over_the_payload_once() {
    let lookup = lookup().await;
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let ingress = ingress().await;
    let (mut host, _) = host(&relay, [15; 32], &ingress).await;
    let lookup = lookup().await;
    let mut client = Helper::spawn();
    client.send(json!({ "type": "start", "relayUrls": [] }));
    client.next("ready").await;

    host.send(json!({
        "type": "pair.offer",
        "id": "offer",
        "payload": "https://pair.example/#token=abc",
        "lookupUrl": lookup.url,
    }));
    let words = host.next("pair.words").await["words"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(words.split('-').count(), 4);

    client.send(
        json!({ "type": "pair.join", "id": "join", "words": words, "lookupUrl": lookup.url }),
    );
    let joined = client.next("pair.joined").await;
    assert_eq!(joined["payload"], "https://pair.example/#token=abc");
    assert_eq!(host.next("pair.done").await["outcome"], "paired");

    client.send(
        json!({ "type": "pair.join", "id": "again", "words": words, "lookupUrl": lookup.url }),
    );
    let failed = client.next("pair.failed").await;
    assert_eq!(
        (&failed["id"], &failed["reason"]),
        (&json!("again"), &json!("used"))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_lookup_service_that_never_answers_holds_up_no_other_command() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let ingress = ingress().await;
    let (mut host, _) = host(&relay, [16; 32], &ingress).await;
    let silent = TcpListener::bind("127.0.0.1:0").await.unwrap();

    host.send(json!({
        "type": "pair.offer",
        "id": "offer",
        "payload": "https://pair.example/#token=abc",
        "lookupUrl": format!("http://{}/pkarr", silent.local_addr().unwrap()),
    }));
    host.send(json!({ "type": "host.stop" }));

    let (mut stopped, mut refused) = (false, false);
    while !(stopped && refused) {
        let event = tokio::time::timeout(WAIT, host.events.recv())
            .await
            .expect("no event")
            .expect("the helper stopped");
        stopped |= event["type"] == "host.stopped";
        if event["type"] == "error" {
            assert_eq!(
                (&event["id"], &event["message"]),
                (&json!("offer"), &json!("the host stopped"))
            );
            refused = true;
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn words_nobody_is_showing_find_nothing() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let (mut client, _) = client(&relay).await;
    client.send(json!({
        "type": "pair.join",
        "id": "join",
        "words": "violin garden tiger lamp",
        "lookupUrl": "memory:empty",
    }));
    assert_eq!(client.next("pair.failed").await["reason"], "not-found");
    client.send(json!({ "type": "pair.join", "id": "typo", "words": "violin garden tiger", "lookupUrl": "memory:empty" }));
    assert_eq!(client.next("pair.failed").await["reason"], "invalid-words");
}

#[tokio::test(flavor = "multi_thread")]
async fn cancelled_words_tell_a_joiner_they_are_closed() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let ingress = ingress().await;
    let (mut host, _) = host(&relay, [16; 32], &ingress).await;
    let (mut client, _) = client(&relay).await;
    host.send(json!({ "type": "pair.offer", "id": "offer", "payload": "p", "lookupUrl": "memory:cancel" }));
    let words = host.next("pair.words").await["words"]
        .as_str()
        .unwrap()
        .to_owned();
    host.send(json!({ "type": "pair.cancel", "id": "offer" }));
    assert_eq!(host.next("pair.done").await["outcome"], "cancelled");
    tokio::time::sleep(Duration::from_millis(200)).await;
    client.send(
        json!({ "type": "pair.join", "id": "join", "words": words, "lookupUrl": "memory:cancel" }),
    );
    assert_eq!(client.next("pair.failed").await["reason"], "closed");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_older_of_two_hosts_sharing_a_key_is_told() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let ingress = ingress().await;
    let (mut older, _) = host(&relay, [17; 32], &ingress).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    let (mut newer, _) = host(&relay, [17; 32], &ingress).await;
    older.next("host.duplicate").await;
    let quiet = tokio::time::timeout(Duration::from_secs(3), newer.next("host.duplicate")).await;
    assert!(quiet.is_err(), "the newer host was told too");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_host_is_told_of_a_newer_copy_at_home_on_another_of_its_relays() {
    let (_map, first, _a) = iroh::test_utils::run_relay_server().await.unwrap();
    let (_map, second, _b) = iroh::test_utils::run_relay_server().await.unwrap();
    let ingress = ingress().await;
    let (mut older, _, home) = host_on(&[&first, &second], [19; 32], &ingress).await;
    let other = if home == first.to_string() {
        &second
    } else {
        &first
    };
    let (_newer, _) = host(other, [19; 32], &ingress).await;
    older.next("host.duplicate").await;
}

/// Whoever holds a share link can dial it, so the endpoint must take guests only and must never
/// give them an address of the host.
#[tokio::test(flavor = "multi_thread")]
async fn a_share_carries_guests_through_the_relay_and_refuses_every_other_protocol() {
    let (_map, relay, _server) = iroh::test_utils::run_relay_server().await.unwrap();
    let mut ingress = ingress().await;
    let mut helper = Helper::spawn();
    helper.send(json!({
        "type": "share.start",
        "secretKey": hex(&[21; 32]),
        "relayUrls": urls(&[&relay]),
        "ingress": { "address": ingress.address, "secret": INGRESS_SECRET },
    }));
    let id = helper.next("share.ready").await["endpointId"]
        .as_str()
        .unwrap()
        .to_owned();
    while helper.next("share.relay").await["state"] != "connected" {}

    let relays = node::Relays::new([relay.clone()]).unwrap();
    let guest = node::bind_client(std::slice::from_ref(&relay), None)
        .await
        .unwrap();
    let share = guest
        .addr(node::parse_endpoint_id(&id).unwrap(), &relays, &[])
        .await;
    let connection = guest
        .endpoint
        .connect(share.clone(), node::GUEST_ALPN)
        .await
        .unwrap();
    let (mut send, mut recv) = connection.open_bi().await.unwrap();
    send.write_all(b"POST /api/guest/stop HTTP/1.1\r\nContent-Length: 2\r\n\r\nhi")
        .await
        .unwrap();
    let response = tokio::time::timeout(WAIT, recv.read_to_end(1024))
        .await
        .expect("no response")
        .unwrap();
    assert!(String::from_utf8(response).unwrap().ends_with("hi"));
    let preamble = ingress.preambles.recv().await.unwrap();
    assert_eq!(preamble["endpointId"], guest.endpoint.id().to_string());
    assert_eq!(preamble["via"], "relay");
    assert!(connection.paths().iter().all(|path| path.is_relay()));

    for alpn in [node::TUNNEL_ALPN, node::PAIR_ALPN, node::PROBE_ALPN] {
        assert!(guest.endpoint.connect(share.clone(), alpn).await.is_err());
    }
}
