use std::io;

use iroh::endpoint::{RecvStream, SendStream, VarInt};
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::net::TcpStream;

const BUFFER_BYTES: usize = 64 * 1024;
const ABORTED: VarInt = VarInt::from_u32(1);

pub(crate) fn abort(send: &mut SendStream, recv: &mut RecvStream) {
    let _ = send.reset(ABORTED);
    let _ = recv.stop(ABORTED);
}

/// Joins a TCP connection to a QUIC stream until both directions end, carrying half-closes across.
pub(crate) async fn splice(tcp: TcpStream, mut send: SendStream, mut recv: RecvStream) {
    let (tcp_read, mut tcp_write) = tcp.into_split();
    let outbound = async {
        let mut reader = BufReader::with_capacity(BUFFER_BYTES, tcp_read);
        tokio::io::copy_buf(&mut reader, &mut send).await?;
        send.finish().map_err(io::Error::other)
    };
    let inbound = async {
        let mut reader = BufReader::with_capacity(BUFFER_BYTES, &mut recv);
        tokio::io::copy_buf(&mut reader, &mut tcp_write).await?;
        tcp_write.shutdown().await
    };
    let joined = tokio::try_join!(outbound, inbound);
    if joined.is_err() {
        abort(&mut send, &mut recv);
    }
}
