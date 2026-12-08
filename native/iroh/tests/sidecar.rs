mod common;

use std::process::Stdio;

use common::{INGRESS_SECRET, PATIENCE, fetch, ingress, relay};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::time::timeout;

const KEY: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const ID: &str = "3b6a27bcceb6a42d62a3a8d02a6f0d73653215771de243a63ac048a18b59da29";

struct Sidecar {
    child: Child,
    stdin: Option<ChildStdin>,
    events: Lines<BufReader<ChildStdout>>,
}

impl Sidecar {
    fn spawn() -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_supaterm-iroh"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .expect("sidecar starts");
        let stdin = child.stdin.take();
        let events = BufReader::new(child.stdout.take().unwrap()).lines();
        Self {
            child,
            stdin,
            events,
        }
    }

    async fn send(&mut self, command: Value) {
        let mut line = command.to_string().into_bytes();
        line.push(b'\n');
        self.stdin.as_mut().unwrap().write_all(&line).await.unwrap();
    }

    async fn event(&mut self) -> Value {
        let line = timeout(PATIENCE, self.events.next_line())
            .await
            .expect("sidecar reports in time")
            .unwrap()
            .expect("sidecar is still running");
        serde_json::from_str(&line).unwrap()
    }

    async fn until(&mut self, wanted: impl Fn(&Value) -> bool) -> Value {
        loop {
            let event = self.event().await;
            if wanted(&event) {
                return event;
            }
        }
    }
}

#[tokio::test]
async fn a_host_and_a_client_sidecar_carry_a_request_and_stop_when_their_parent_lets_go() {
    let (_relay, url) = relay().await;
    let server = ingress().await;
    let relays = json!([{ "url": url.to_string() }]);

    let mut host = Sidecar::spawn();
    assert_eq!(host.event().await, json!({ "version": 1, "type": "hello" }));
    host.send(json!({
        "version": 1,
        "type": "start",
        "relays": relays,
        "direct": false,
        "host": {
            "secretKey": KEY,
            "ingressAddress": server.address.to_string(),
            "ingressSecret": INGRESS_SECRET,
        },
    }))
    .await;
    let online = host
        .until(|event| event["status"]["relays"][0]["connected"] == true)
        .await;
    assert_eq!(online["status"]["endpointId"], ID);

    let mut client = Sidecar::spawn();
    client
        .send(json!({ "version": 1, "type": "start", "relays": relays, "direct": false, "host": null }))
        .await;
    client
        .send(json!({ "version": 1, "type": "open", "id": "a", "endpointId": ID, "relayUrl": url.to_string() }))
        .await;
    let listening = client
        .until(|event| event["gateway"]["state"] == "listening")
        .await;
    let origin = listening["gateway"]["origin"].as_str().unwrap().to_owned();
    assert_eq!(fetch(&origin, "/hello").await.body, b"hello");
    assert_eq!(
        client.until(|event| event["type"] == "gateway").await,
        json!({ "version": 1, "type": "gateway", "id": "a", "gateway": { "state": "connected", "via": "relay" } })
    );

    client
        .send(
            json!({ "version": 1, "type": "open", "id": "a", "endpointId": ID, "relayUrl": null }),
        )
        .await;
    assert_eq!(client.event().await["code"], "bad-command");
    client
        .send(json!({ "version": 1, "type": "close", "id": "a" }))
        .await;
    assert_eq!(
        client.until(|event| event["type"] == "gateway").await["gateway"]["state"],
        "closed"
    );

    for mut sidecar in [client, host] {
        drop(sidecar.stdin.take());
        let last = sidecar
            .until(|event| event["status"]["state"] == "stopped")
            .await;
        assert_eq!(last["type"], "status");
        let exit = timeout(PATIENCE, sidecar.child.wait())
            .await
            .unwrap()
            .unwrap();
        assert!(exit.success());
    }
}

#[tokio::test]
async fn a_code_one_sidecar_offers_is_claimed_by_another_exactly_once() {
    let (_relay, url) = relay().await;
    let start = json!({
        "version": 1,
        "type": "start",
        "relays": [{ "url": url.to_string() }],
        "direct": false,
        "host": null,
    });
    let payload = "https://example.test/pair#token=one-time";

    let mut offering = Sidecar::spawn();
    offering.send(start.clone()).await;
    offering
        .send(json!({ "version": 1, "type": "offer", "id": "o", "payload": payload }))
        .await;
    let waiting = offering.until(|event| event["type"] == "offer").await;
    assert_eq!(waiting["offer"]["state"], "waiting");
    let code = waiting["offer"]["code"].as_str().unwrap().to_owned();
    assert_eq!(code.split('-').count(), 5);

    offering
        .send(json!({ "version": 1, "type": "offer", "id": "big", "payload": "p".repeat(4097) }))
        .await;
    assert_eq!(
        offering.until(|event| event["id"] == "big").await["offer"],
        json!({ "state": "ended", "reason": "unavailable" })
    );

    let mut claiming = Sidecar::spawn();
    claiming.send(start).await;
    claiming
        .send(json!({ "version": 1, "type": "claim", "id": "typo", "code": "not a code" }))
        .await;
    assert_eq!(
        claiming.until(|event| event["type"] == "claim").await,
        json!({ "version": 1, "type": "claim", "id": "typo", "claim": { "state": "failed", "reason": "invalid-code" } })
    );
    claiming
        .send(json!({ "version": 1, "type": "claim", "id": "c", "code": code.to_uppercase().replace('-', " ") }))
        .await;
    assert_eq!(
        claiming.until(|event| event["type"] == "claim").await,
        json!({ "version": 1, "type": "claim", "id": "c", "claim": { "state": "received", "payload": payload } })
    );
    let claimed = offering.until(|event| event["type"] == "offer").await;
    assert_eq!(claimed["offer"]["state"], "claimed");

    claiming
        .send(json!({ "version": 1, "type": "claim", "id": "again", "code": code }))
        .await;
    assert_eq!(
        claiming.until(|event| event["type"] == "claim").await["claim"],
        json!({ "state": "failed", "reason": "used" })
    );

    offering
        .send(json!({ "version": 1, "type": "close", "id": "o" }))
        .await;
    offering
        .send(json!({ "version": 1, "type": "offer", "id": "o", "payload": payload }))
        .await;
    let reoffered = offering.until(|event| event["type"] == "offer").await;
    assert_eq!(reoffered["offer"]["state"], "waiting");
    assert_ne!(reoffered["offer"]["code"], code);
}

#[tokio::test]
async fn refuses_to_run_without_a_start_command() {
    let mut sidecar = Sidecar::spawn();
    sidecar.event().await;
    sidecar
        .send(json!({ "version": 1, "type": "close", "id": "a" }))
        .await;
    assert_eq!(
        sidecar.event().await["message"],
        "the first command must be start"
    );
    let exit = timeout(PATIENCE, sidecar.child.wait())
        .await
        .unwrap()
        .unwrap();
    assert!(!exit.success());
}
