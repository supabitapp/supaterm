use std::sync::Arc;

use supaterm_iroh::{protocol::Command, runtime};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    sync::mpsc,
};

fn main() -> std::process::ExitCode {
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!("{}", env!("CARGO_PKG_VERSION"));
        return std::process::ExitCode::SUCCESS;
    }
    if let Ok(filter) = std::env::var("SUPATERM_IROH_LOG") {
        tracing_subscriber::fmt()
            .with_env_filter(filter)
            .with_writer(std::io::stderr)
            .init();
    }
    let Ok(runtime) = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    else {
        return std::process::ExitCode::FAILURE;
    };
    runtime.block_on(serve());
    // The read of stdin holds a blocking thread a plain drop would wait on.
    runtime.shutdown_background();
    std::process::ExitCode::SUCCESS
}

/// Commands arrive as JSON lines on stdin and events leave as JSON lines on
/// stdout. Secrets come in on stdin only, and the process ends when stdin does.
async fn serve() {
    let (commands, received) = mpsc::unbounded_channel::<Command>();
    let (events, mut outgoing) = mpsc::unbounded_channel::<String>();
    let writer = tokio::spawn(async move {
        let mut stdout = tokio::io::stdout();
        while let Some(mut line) = outgoing.recv().await {
            line.push('\n');
            if stdout.write_all(line.as_bytes()).await.is_err() || stdout.flush().await.is_err() {
                break;
            }
        }
    });
    let reader = tokio::spawn(async move {
        let mut lines = BufReader::new(tokio::io::stdin()).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if line.trim().is_empty() {
                continue;
            }
            match serde_json::from_str::<Command>(&line) {
                Ok(command) => {
                    if commands.send(command).is_err() {
                        break;
                    }
                }
                Err(error) => tracing::warn!(%error, "ignoring a malformed command"),
            }
        }
    });
    runtime::run(
        received,
        Arc::new(move |event| {
            if let Ok(line) = serde_json::to_string(&event) {
                let _ = events.send(line);
            }
        }),
    )
    .await;
    reader.abort();
    let _ = tokio::time::timeout(std::time::Duration::from_secs(1), writer).await;
}
