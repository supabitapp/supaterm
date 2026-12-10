use std::{net::SocketAddr, sync::Arc};

use iroh::endpoint::{Connection, RecvStream, SendStream, VarInt};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
};

use crate::{
    node::selected_path,
    protocol::{IngressPreamble, Via},
};

const COPY_BUFFER: usize = 64 * 1024;

pub struct IngressTarget {
    pub address: SocketAddr,
    pub secret: String,
}

/// Hands every stream of one client connection to the server's private
/// listener. The server authenticates each request; this only carries bytes.
pub async fn serve(conn: Connection, ingress: Arc<IngressTarget>) {
    let endpoint_id = conn.remote_id().to_string();
    while let Ok((send, recv)) = conn.accept_bi().await {
        let (via, remote) = selected_path(&conn);
        let ingress = ingress.clone();
        let endpoint_id = endpoint_id.clone();
        tokio::spawn(async move {
            let preamble = IngressPreamble {
                secret: &ingress.secret,
                endpoint_id: &endpoint_id,
                via: via.unwrap_or(Via::Relay),
                remote_address: remote.map(|addr| addr.ip().to_string()),
            };
            let Ok(mut line) = serde_json::to_vec(&preamble) else {
                return;
            };
            line.push(b'\n');
            let Ok(mut tcp) = TcpStream::connect(ingress.address).await else {
                reset(send, recv);
                return;
            };
            let _ = tcp.set_nodelay(true);
            if tcp.write_all(&line).await.is_err() {
                reset(send, recv);
                return;
            }
            splice(tcp, send, recv).await;
        });
    }
}

pub fn reset(mut send: SendStream, mut recv: RecvStream) {
    let _ = send.reset(VarInt::from_u32(0));
    let _ = recv.stop(VarInt::from_u32(0));
}

/// Copies both ways until each side has ended. An end on one side is passed on
/// as an end, so a half-closed HTTP exchange still completes. An error on
/// either side tears both down.
pub async fn splice(tcp: TcpStream, mut send: SendStream, mut recv: RecvStream) {
    let (mut tcp_read, mut tcp_write) = tcp.into_split();
    let clean = {
        let outbound = async {
            let mut buffer = vec![0u8; COPY_BUFFER];
            loop {
                match tcp_read.read(&mut buffer).await {
                    Ok(0) => return send.finish().is_ok(),
                    Ok(n) => {
                        if send.write_all(&buffer[..n]).await.is_err() {
                            return false;
                        }
                    }
                    Err(_) => return false,
                }
            }
        };
        let inbound = async {
            let mut buffer = vec![0u8; COPY_BUFFER];
            loop {
                match recv.read(&mut buffer).await {
                    Ok(Some(n)) => {
                        if tcp_write.write_all(&buffer[..n]).await.is_err() {
                            return false;
                        }
                    }
                    Ok(None) => return tcp_write.shutdown().await.is_ok(),
                    Err(_) => return false,
                }
            }
        };
        tokio::pin!(outbound, inbound);
        let (mut outbound_done, mut inbound_done) = (false, false);
        loop {
            tokio::select! {
                ok = &mut outbound, if !outbound_done => {
                    outbound_done = true;
                    if !ok { break false; }
                }
                ok = &mut inbound, if !inbound_done => {
                    inbound_done = true;
                    if !ok { break false; }
                }
            }
            if outbound_done && inbound_done {
                break true;
            }
        }
    };
    if !clean {
        reset(send, recv);
    }
}
