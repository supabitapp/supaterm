use std::{
    net::SocketAddr,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
};

use futures_lite::StreamExt;
use iroh::endpoint::{Connection, RecvStream, SendStream, VarInt};
use tokio::{io::AsyncWriteExt, net::TcpStream, sync::Semaphore};

use crate::{
    node::selected_path,
    protocol::{Event, IngressPreamble, Via},
    runtime::Emit,
};

const COPY_BUFFER: usize = 64 * 1024;

pub struct IngressTarget {
    pub address: SocketAddr,
    pub secret: String,
    pub emit: Emit,
}

/// Hands every stream of one client connection to the server's private
/// listener. The server authenticates each request; this only carries bytes.
/// `streams` bounds the listener sockets all connections hold together.
pub async fn serve(conn: Connection, ingress: Arc<IngressTarget>, streams: Arc<Semaphore>) {
    let endpoint_id = conn.remote_id().to_string();
    static NEXT_ID: AtomicU64 = AtomicU64::new(1);
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let mut paths = conn.paths_stream();
    let mut reported = None;
    loop {
        let (send, recv) = tokio::select! {
            Some(_) = paths.next() => {
                let (via, _) = selected_path(&conn);
                if via != reported {
                    reported = via;
                    (ingress.emit)(Event::HostPath { id, via });
                }
                continue;
            }
            stream = conn.accept_bi() => match stream {
                Ok(pair) => pair,
                Err(_) => break,
            }
        };
        let Ok(permit) = streams.clone().try_acquire_owned() else {
            reset(send, recv);
            continue;
        };
        let (via, remote) = selected_path(&conn);
        let ingress = ingress.clone();
        let endpoint_id = endpoint_id.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let preamble = IngressPreamble {
                secret: &ingress.secret,
                endpoint_id: &endpoint_id,
                connection_id: id,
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
    if reported.is_some() {
        (ingress.emit)(Event::HostPath { id, via: None });
    }
}

pub fn reset(mut send: SendStream, mut recv: RecvStream) {
    let _ = send.reset(VarInt::from_u32(0));
    let _ = recv.stop(VarInt::from_u32(0));
}

/// Copies both ways until each side has ended. An end on one side is passed on
/// as an end, so a half-closed HTTP exchange still completes. An error on
/// either side tears both down.
pub async fn splice(mut tcp: TcpStream, send: SendStream, recv: RecvStream) {
    let mut stream = tokio::io::join(recv, send);
    let copied =
        tokio::io::copy_bidirectional_with_sizes(&mut tcp, &mut stream, COPY_BUFFER, COPY_BUFFER);
    if copied.await.is_err() {
        let (recv, send) = stream.into_inner();
        reset(send, recv);
    }
}
