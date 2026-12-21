use futures_util::{
    future::{AbortHandle, Abortable},
    stream::{self, LocalBoxStream, StreamExt},
};
use iroh::{
    Endpoint, EndpointAddr, RelayConfig, RelayMode, RelayUrl, SecretKey,
    endpoint::{Connection, WriteError, presets},
};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Guest {
    endpoint: Endpoint,
    connection: Connection,
}

#[wasm_bindgen]
pub async fn connect(relay: String, host: String, key: Vec<u8>) -> Result<Guest, JsError> {
    let relay: RelayUrl = relay.parse()?;
    let target = EndpointAddr::new(host.parse()?).with_relay_url(relay.clone());
    let config = RelayConfig::from(relay).with_auth_token("supaterm-relay-1");
    let endpoint = Endpoint::builder(presets::Minimal)
        .secret_key(SecretKey::from_bytes(
            &key.try_into().map_err(|_| JsError::new("invalid key"))?,
        ))
        .relay_mode(RelayMode::Custom([config].into_iter().collect()))
        .bind()
        .await?;
    let connection = endpoint.connect(target, b"supaterm/guest/1").await?;
    Ok(Guest {
        endpoint,
        connection,
    })
}

#[wasm_bindgen]
impl Guest {
    pub async fn request(&self, data: Vec<u8>) -> Result<Reply, JsError> {
        let (mut send, recv) = self.connection.open_bi().await?;
        match send.write_all(&data).await {
            Ok(()) => send.finish()?,
            // The host answered without reading the rest.
            Err(WriteError::Stopped(_)) => {}
            Err(error) => return Err(error.into()),
        }
        let (handle, registration) = AbortHandle::new_pair();
        let chunks = stream::try_unfold(recv, |mut recv| async move {
            let bytes = recv.read_chunk(65536).await.map_err(JsError::from)?;
            Ok(bytes.map(|chunk| (chunk.to_vec(), recv)))
        });
        Ok(Reply {
            chunks: Abortable::new(chunks, registration).boxed_local(),
            handle,
        })
    }

    pub async fn close(&self) {
        self.endpoint.close().await;
    }
}

#[wasm_bindgen]
pub struct Reply {
    chunks: LocalBoxStream<'static, Result<Vec<u8>, JsError>>,
    handle: AbortHandle,
}

#[wasm_bindgen]
pub struct Cancel(AbortHandle);

#[wasm_bindgen]
impl Cancel {
    pub fn abort(self) {
        self.0.abort();
    }
}

#[wasm_bindgen]
impl Reply {
    pub fn cancellation(&self) -> Cancel {
        Cancel(self.handle.clone())
    }

    pub async fn read(&mut self) -> Result<Option<Vec<u8>>, JsError> {
        self.chunks.next().await.transpose()
    }
}
