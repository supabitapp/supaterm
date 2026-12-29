//! A guest's end of a share link, compiled to WebAssembly. A page cannot open a socket to the
//! owner's machine, so its requests travel as HTTP inside an iroh connection through a relay.

use std::{sync::Arc, time::Duration};

use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::{Request, body::Incoming, client::conn::http1};
use hyper_util::rt::TokioIo;
use iroh::{
    Endpoint, EndpointAddr, EndpointId, RelayConfig, RelayMode, RelayUrl, TransportAddr,
    endpoint::{Connection, IdleTimeout, QuicTransportConfig, VarInt, presets},
    endpoint_info::EndpointInfo,
};
use tokio::sync::{Mutex, Notify};
use wasm_bindgen::prelude::*;

// The same values as `native/iroh/src/node.rs`, which runs the other end.
const GUEST_ALPN: &[u8] = b"supaterm/guest/1";
const RELAY_TOKEN: &str = "supaterm-relay-1";
const KEEP_ALIVE: Duration = Duration::from_secs(15);
const IDLE_TIMEOUT: Duration = Duration::from_secs(45);

fn failure(error: impl std::fmt::Display) -> JsValue {
    js_sys::Error::new(&error.to_string()).into()
}

async fn resolve(
    base: &str,
    id: EndpointId,
    allowed: &[RelayUrl],
) -> Result<EndpointAddr, JsValue> {
    use n0_future::StreamExt;
    use ws_stream_wasm::{WsMessage, WsMeta};
    let mut url = url::Url::parse(base).map_err(failure)?;
    let scheme = match url.scheme() {
        "https" | "wss" => "wss",
        "http" | "ws" => "ws",
        _ => return Err(failure("invalid lookup URL")),
    };
    url.set_scheme(scheme)
        .map_err(|_| failure("invalid lookup URL"))?;
    url.path_segments_mut()
        .map_err(|_| failure("invalid lookup URL"))?
        .pop_if_empty()
        .push(&id.to_z32());
    url.query_pairs_mut().append_pair("role", "watch");
    let (_socket, mut stream) = WsMeta::connect(url.as_str(), None).await.map_err(failure)?;
    while let Some(message) = stream.next().await {
        match message {
            WsMessage::Text(value) if value == "missing" => continue,
            WsMessage::Binary(bytes) => {
                let packet = iroh_dns::pkarr::SignedPacket::from_relay_payload(&id, &bytes)
                    .map_err(failure)?;
                let info = EndpointInfo::from_pkarr_signed_packet(&packet).map_err(failure)?;
                let mut relays = info.relay_urls();
                if let Some(relay) = relays.next()
                    && allowed.contains(relay)
                    && relays.next().is_none()
                {
                    return Ok(EndpointAddr::new(id).with_relay_url(relay.clone()));
                }
                return Err(failure("invalid home relay"));
            }
            _ => return Err(failure("invalid relay record")),
        }
    }
    Err(failure("lookup closed"))
}

#[wasm_bindgen]
pub struct GuestTunnel {
    endpoint: Endpoint,
    connection: Connection,
}

/// Connects to the endpoint a share link names. With `lookup_url` the owner's current relay is
/// looked up; without it every relay in `relay_urls` is tried.
#[wasm_bindgen]
pub async fn connect(
    endpoint_id: String,
    relay_urls: Vec<String>,
    lookup_url: Option<String>,
) -> Result<GuestTunnel, JsValue> {
    let id: EndpointId = endpoint_id.parse().map_err(failure)?;
    let relays: Vec<RelayUrl> = relay_urls
        .iter()
        .map(|url| url.parse())
        .collect::<Result<_, _>>()
        .map_err(failure)?;
    let configured = relays
        .iter()
        .cloned()
        .map(|url| Arc::new(RelayConfig::from(url).with_auth_token(RELAY_TOKEN)))
        .collect();
    let transport = QuicTransportConfig::builder()
        .keep_alive_interval(KEEP_ALIVE)
        .max_concurrent_bidi_streams(VarInt::from_u32(0))
        .max_concurrent_uni_streams(VarInt::from_u32(0))
        .max_idle_timeout(Some(IdleTimeout::try_from(IDLE_TIMEOUT).map_err(failure)?))
        .build();
    let builder = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Custom(configured))
        .transport_config(transport);
    let address = match lookup_url {
        Some(url) => n0_future::time::timeout(Duration::from_secs(8), resolve(&url, id, &relays))
            .await
            .map_err(failure)??,
        None => EndpointAddr::from_parts(id, relays.into_iter().map(TransportAddr::Relay)),
    };
    let endpoint = builder.bind().await.map_err(failure)?;
    match endpoint.connect(address, GUEST_ALPN).await {
        Ok(connection) => Ok(GuestTunnel {
            endpoint,
            connection,
        }),
        Err(error) => {
            endpoint.close().await;
            Err(failure(error))
        }
    }
}

#[wasm_bindgen]
impl GuestTunnel {
    /// Sends one request on a stream of its own. `headers` alternates names and values.
    pub async fn request(
        &self,
        method: String,
        path: String,
        headers: Vec<String>,
        body: Vec<u8>,
    ) -> Result<GuestResponse, JsValue> {
        let (send, recv) = self.connection.open_bi().await.map_err(failure)?;
        let io = TokioIo::new(tokio::io::join(recv, send));
        let (mut sender, exchange) = http1::handshake(io).await.map_err(failure)?;
        // Drives the exchange until the response body has been read or dropped.
        wasm_bindgen_futures::spawn_local(async move {
            let _ = exchange.await;
        });
        let mut request = Request::builder()
            .method(method.as_str())
            .uri(path)
            .header("host", "guest")
            .header("connection", "close");
        for header in headers.chunks_exact(2) {
            request = request.header(&header[0], &header[1]);
        }
        let request = request
            .body(Full::new(Bytes::from(body)))
            .map_err(failure)?;
        let response = sender.send_request(request).await.map_err(failure)?;
        let header = |name: &str| {
            let value = response.headers().get(name)?;
            value.to_str().ok().map(str::to_owned)
        };
        Ok(GuestResponse {
            status: response.status().as_u16(),
            content_type: header("content-type"),
            content_encoding: header("content-encoding"),
            body: Mutex::new(Some(response.into_body())),
            cancelled: Notify::new(),
        })
    }

    /// Resolves once the connection is gone, whoever ended it.
    pub async fn closed(&self) {
        self.connection.clone().closed().await;
    }

    pub async fn close(self) {
        self.connection.close(VarInt::from_u32(0), b"");
        self.endpoint.close().await;
    }
}

/// Dropping the body ends the exchange, and with it the stream to the host.
#[wasm_bindgen]
pub struct GuestResponse {
    status: u16,
    content_type: Option<String>,
    content_encoding: Option<String>,
    body: Mutex<Option<Incoming>>,
    cancelled: Notify,
}

#[wasm_bindgen]
impl GuestResponse {
    #[wasm_bindgen(getter)]
    pub fn status(&self) -> u16 {
        self.status
    }

    #[wasm_bindgen(getter, js_name = contentType)]
    pub fn content_type(&self) -> Option<String> {
        self.content_type.clone()
    }

    #[wasm_bindgen(getter, js_name = contentEncoding)]
    pub fn content_encoding(&self) -> Option<String> {
        self.content_encoding.clone()
    }

    /// The next piece of the body, or nothing once it has ended or was cancelled.
    pub async fn read(&self) -> Result<Option<Vec<u8>>, JsValue> {
        let mut slot = self.body.lock().await;
        while let Some(body) = slot.as_mut() {
            let frame = tokio::select! {
                frame = body.frame() => frame,
                () = self.cancelled.notified() => None,
            };
            match frame {
                Some(Ok(frame)) => {
                    if let Ok(data) = frame.into_data() {
                        return Ok(Some(data.to_vec()));
                    }
                }
                Some(Err(error)) => {
                    *slot = None;
                    return Err(failure(error));
                }
                None => *slot = None,
            }
        }
        Ok(None)
    }

    /// Ends the exchange now, a read in progress included.
    pub fn cancel(&self) {
        match self.body.try_lock() {
            Ok(mut body) => *body = None,
            Err(_) => self.cancelled.notify_one(),
        }
    }
}
