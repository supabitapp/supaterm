mod common;

use std::sync::Arc;
use std::time::Duration;

use common::{
    GATE, INGRESS_SECRET, PATIENCE, connect, exchange, fetch, get, ingress, ingress_accepting,
    network, relay,
};
use iroh::{EndpointAddr, RelayUrl, SecretKey};
use supaterm_iroh::gateway::{Dialer, Failure, Gateway, Link, Target, Via};
use supaterm_iroh::host::{Host, HostConfig, IDLE_SESSION};
use supaterm_iroh::network::ALPN;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::{Semaphore, mpsc};
use tokio::task::JoinSet;
use tokio::time::timeout;

fn secret_key(seed: u8) -> SecretKey {
    SecretKey::from_bytes(&[seed; 32])
}

async fn host(
    relay: &RelayUrl,
    direct: bool,
    key: SecretKey,
    ingress: std::net::SocketAddr,
) -> Host {
    host_idling(relay, direct, key, ingress, IDLE_SESSION).await
}

async fn host_idling(
    relay: &RelayUrl,
    direct: bool,
    key: SecretKey,
    ingress: std::net::SocketAddr,
    idle_session: Duration,
) -> Host {
    let host = Host::bind(
        &network(relay, direct),
        HostConfig {
            secret_key: key,
            ingress,
            ingress_secret: INGRESS_SECRET.to_owned(),
            idle_session,
        },
    )
    .await
    .expect("host binds");
    timeout(PATIENCE, host.endpoint().online())
        .await
        .expect("host reaches its relay");
    host
}

async fn gateway(
    dialer: &Dialer,
    key: &SecretKey,
    relay: &RelayUrl,
) -> (Gateway, mpsc::UnboundedReceiver<Link>) {
    let (links, seen) = mpsc::unbounded_channel();
    let target = Target {
        id: key.public(),
        relay: Some(relay.clone()),
        direct: Vec::new(),
    };
    let gateway = dialer
        .open(target, None, move |link| {
            let _ = links.send(link);
        })
        .await
        .expect("gateway listens");
    (gateway, seen)
}

#[tokio::test]
async fn reaches_a_host_on_a_relay_other_than_its_own() {
    let (_mine, mine) = relay().await;
    let (_theirs, theirs) = relay().await;
    let server = ingress().await;
    let key = secret_key(21);
    let _host = host(&theirs, false, key.clone(), server.address).await;
    let dialer = Dialer::bind(&network(&mine, false)).await.unwrap();
    let (gateway, mut links) = gateway(&dialer, &key, &theirs).await;

    let hello = fetch(gateway.origin(), "/hello").await;
    assert_eq!(
        (hello.status(), hello.body.as_slice()),
        (200, b"hello".as_slice())
    );
    assert_eq!(links.recv().await, Some(Link::Connected(Via::Relay)));
}

#[tokio::test]
async fn carries_checked_http_through_the_relay_and_names_the_peer_to_the_server() {
    let (_relay, url) = relay().await;
    let mut server = ingress().await;
    let key = secret_key(1);
    let _host = host(&url, false, key.clone(), server.address).await;
    let dialer = Dialer::bind(&network(&url, false)).await.unwrap();
    let (gateway, mut links) = gateway(&dialer, &key, &url).await;
    let origin = gateway.origin().to_owned();

    let mut tcp = connect(&origin).await;
    let hello = exchange(&mut tcp, &get(&origin, "/hello", ""))
        .await
        .unwrap();
    assert_eq!(
        (hello.status(), hello.body.as_slice()),
        (200, b"hello".as_slice())
    );
    assert_eq!(links.recv().await, Some(Link::Connected(Via::Relay)));

    let preamble = server.preambles.recv().await.unwrap();
    assert_eq!(preamble.version, 1);
    assert_eq!(preamble.secret, INGRESS_SECRET);
    assert_eq!(preamble.endpoint_id, dialer.endpoint().id().to_string());
    assert_eq!(preamble.remote_address, None);

    let upload = vec![7u8; 1024 * 1024];
    let mut post = format!(
        "POST /echo HTTP/1.1\r\nHost: {}\r\nContent-Length: {}\r\n\r\n",
        common::authority(&origin),
        upload.len()
    )
    .into_bytes();
    post.extend_from_slice(&upload);
    let echoed = exchange(&mut tcp, &post).await.unwrap();
    assert_eq!(echoed.body, upload);

    let head = exchange(
        &mut tcp,
        &get(
            &origin,
            "/head",
            "Cookie: session=secret\r\nX-Kept: yes\r\n",
        ),
    )
    .await
    .unwrap();
    let head = String::from_utf8(head.body).unwrap();
    assert!(
        head.contains("X-Kept: yes") && !head.to_lowercase().contains("cookie"),
        "{head}"
    );

    let mut foreign = connect(&origin).await;
    let misdirected = exchange(
        &mut foreign,
        b"GET /hello HTTP/1.1\r\nHost: evil.invalid\r\n\r\n",
    )
    .await
    .unwrap();
    assert_eq!(misdirected.status(), 421);
    assert!(server.preambles.try_recv().is_err());

    let fronted = dialer
        .open(
            Target {
                id: key.public(),
                relay: Some(url.clone()),
                direct: Vec::new(),
            },
            Some("127.0.0.1:9".to_owned()),
            |_| {},
        )
        .await
        .unwrap();
    let request = |host: &str| format!("GET /hello HTTP/1.1\r\nHost: {host}\r\n\r\n");
    let mut named = connect(fronted.origin()).await;
    let given = exchange(&mut named, request("127.0.0.1:9").as_bytes())
        .await
        .unwrap();
    assert_eq!(given.status(), 200);
    let mut own = connect(fronted.origin()).await;
    let listener = exchange(
        &mut own,
        request(common::authority(fronted.origin())).as_bytes(),
    )
    .await
    .unwrap();
    assert_eq!(listener.status(), 421);
}

#[tokio::test]
async fn an_upgrade_becomes_an_opaque_stream_in_both_directions() {
    let (_relay, url) = relay().await;
    let server = ingress().await;
    let key = secret_key(2);
    let _host = host(&url, false, key.clone(), server.address).await;
    let dialer = Dialer::bind(&network(&url, false)).await.unwrap();
    let (gateway, _links) = gateway(&dialer, &key, &url).await;
    let origin = gateway.origin().to_owned();

    let mut tcp = connect(&origin).await;
    let upgraded = exchange(&mut tcp, &get(&origin, "/ws", "Upgrade: websocket\r\n"))
        .await
        .unwrap();
    assert_eq!(upgraded.status(), 101);
    for frame in [
        b"not http at all\r\n\r\n".as_slice(),
        &[0u8, 255, 13, 10, 13, 10],
    ] {
        tcp.write_all(frame).await.unwrap();
        let mut echoed = vec![0u8; frame.len()];
        timeout(PATIENCE, tcp.read_exact(&mut echoed))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(echoed, frame);
    }
}

#[tokio::test]
async fn holds_as_many_requests_open_at_once_as_the_old_tunnel_did() {
    let (_relay, url) = relay().await;
    let server = ingress().await;
    let key = secret_key(3);
    let _host = host(&url, false, key.clone(), server.address).await;
    let dialer = Dialer::bind(&network(&url, false)).await.unwrap();
    let (gateway, _links) = gateway(&dialer, &key, &url).await;
    let origin = gateway.origin().to_owned();

    let connecting = Arc::new(Semaphore::new(32));
    let mut requests = JoinSet::new();
    for _ in 0..GATE + 20 {
        let (origin, connecting) = (origin.clone(), connecting.clone());
        requests.spawn(async move {
            let turn = connecting.acquire().await.unwrap();
            let mut tcp = connect(&origin).await;
            drop(turn);
            exchange(&mut tcp, &get(&origin, "/gate", ""))
                .await
                .unwrap()
                .body
        });
    }
    let released = timeout(PATIENCE, requests.join_all())
        .await
        .expect("256 requests were in flight together");
    assert!(released.iter().all(|body| body == b"released"));
}

#[tokio::test]
async fn never_queues_more_connections_than_a_slow_server_can_hold() {
    let (_relay, url) = relay().await;
    let server = ingress_accepting(64, Duration::from_millis(2)).await;
    let key = secret_key(8);
    let _host = host(&url, true, key.clone(), server.address).await;
    let dialer = Dialer::bind(&network(&url, true)).await.unwrap();
    let (gateway, _links) = gateway(&dialer, &key, &url).await;
    let origin = gateway.origin().to_owned();

    let connecting = Arc::new(Semaphore::new(32));
    let mut requests = JoinSet::new();
    for _ in 0..200 {
        let (origin, connecting) = (origin.clone(), connecting.clone());
        requests.spawn(async move {
            let turn = connecting.acquire().await.unwrap();
            let mut tcp = connect(&origin).await;
            drop(turn);
            exchange(&mut tcp, &get(&origin, "/hello", ""))
                .await
                .map(|answer| answer.status())
        });
    }
    let answers = timeout(PATIENCE, requests.join_all()).await.unwrap();
    assert_eq!(
        answers
            .iter()
            .filter(|status| **status == Some(200))
            .count(),
        200
    );
}

#[tokio::test]
async fn says_which_side_is_missing_when_a_dial_goes_unanswered() {
    let (_relay, url) = relay().await;
    let dialer = Dialer::bind(&network(&url, false)).await.unwrap();
    timeout(PATIENCE, dialer.endpoint().online()).await.unwrap();
    let (offline, mut links) = gateway(&dialer, &secret_key(4), &url).await;
    for _ in 0..2 {
        let answer = fetch(offline.origin(), "/hello").await;
        assert_eq!(
            (answer.status(), answer.header("x-supaterm-relay-error")),
            (503, Some("host-offline"))
        );
    }
    assert_eq!(
        links.recv().await,
        Some(Link::Disconnected(Some(Failure::HostOffline)))
    );

    let dead: RelayUrl = "http://127.0.0.1:9".parse().unwrap();
    let stranded = Dialer::bind(&network(&dead, false)).await.unwrap();
    let (unreachable, _links) = gateway(&stranded, &secret_key(4), &dead).await;
    let answer = fetch(unreachable.origin(), "/hello").await;
    assert_eq!(
        (answer.status(), answer.header("x-supaterm-relay-error")),
        (502, Some("relay-unreachable"))
    );
}

#[tokio::test]
async fn reaches_a_host_that_comes_online_while_a_request_waits() {
    let (_relay, url) = relay().await;
    let server = ingress().await;
    let key = secret_key(7);
    let dialer = Dialer::bind(&network(&url, false)).await.unwrap();
    timeout(PATIENCE, dialer.endpoint().online()).await.unwrap();
    let (gateway, _links) = gateway(&dialer, &key, &url).await;
    let origin = gateway.origin().to_owned();
    let waiting = tokio::spawn(async move { fetch(&origin, "/hello").await.status() });
    tokio::time::sleep(Duration::from_millis(3200)).await;
    let _host = host(&url, false, key.clone(), server.address).await;
    assert_eq!(waiting.await.unwrap(), 200);
}

#[tokio::test]
async fn finds_the_host_again_after_it_restarts_with_the_same_identity() {
    let (_relay, url) = relay().await;
    let server = ingress().await;
    let key = secret_key(5);
    let first = host(&url, false, key.clone(), server.address).await;
    let dialer = Dialer::bind(&network(&url, false)).await.unwrap();
    let (gateway, mut links) = gateway(&dialer, &key, &url).await;
    assert_eq!(fetch(gateway.origin(), "/hello").await.status(), 200);
    assert_eq!(links.recv().await, Some(Link::Connected(Via::Relay)));

    first.close().await;
    assert_eq!(
        timeout(PATIENCE, links.recv()).await.unwrap(),
        Some(Link::Disconnected(None))
    );
    let _second = host(&url, false, key.clone(), server.address).await;
    assert_eq!(fetch(gateway.origin(), "/hello").await.status(), 200);
    assert_eq!(links.recv().await, Some(Link::Connected(Via::Relay)));
}

#[tokio::test]
async fn moves_to_a_direct_path_and_tells_the_server_the_peer_address() {
    let (_relay, url) = relay().await;
    let mut server = ingress().await;
    let key = secret_key(6);
    let _host = host(&url, true, key.clone(), server.address).await;
    let dialer = Dialer::bind(&network(&url, true)).await.unwrap();
    let (gateway, mut links) = gateway(&dialer, &key, &url).await;
    assert_eq!(fetch(gateway.origin(), "/hello").await.status(), 200);
    timeout(PATIENCE, async {
        while links.recv().await != Some(Link::Connected(Via::Direct)) {}
    })
    .await
    .expect("peers on one machine reach each other directly");

    timeout(PATIENCE, async {
        loop {
            assert_eq!(fetch(gateway.origin(), "/hello").await.status(), 200);
            while let Ok(preamble) = server.preambles.try_recv() {
                if preamble.remote_address.is_some() {
                    return;
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("the host reports the peer's address once the path is direct");
}

#[tokio::test]
async fn gives_back_a_session_that_carries_no_stream() {
    let (_relay, relay) = relay().await;
    let server = ingress().await;
    let key = secret_key(21);
    let _host = host_idling(
        &relay,
        false,
        key.clone(),
        server.address,
        Duration::from_millis(300),
    )
    .await;
    let dialer = Dialer::bind(&network(&relay, false))
        .await
        .expect("dialer binds");
    let address = EndpointAddr::new(key.public()).with_relay_url(relay.clone());
    let connect = || async {
        timeout(PATIENCE, dialer.endpoint().connect(address.clone(), ALPN))
            .await
            .expect("the host answers in time")
            .expect("the host accepts")
    };

    let busy = connect().await;
    let (mut send, _recv) = busy.open_bi().await.expect("stream opens");
    send.write_all(b"GET /hello HTTP/1.1\r\n")
        .await
        .expect("request starts");
    let idle = connect().await;

    timeout(PATIENCE, idle.closed())
        .await
        .expect("the host drops a connection that opens no stream");
    assert!(busy.close_reason().is_none());
}
