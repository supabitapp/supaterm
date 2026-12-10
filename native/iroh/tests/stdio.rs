use std::{
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
    sync::mpsc,
    time::Duration,
};

#[test]
fn stop_ends_the_process_while_its_parent_still_holds_stdin() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_supaterm-iroh"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let mut hello = String::new();
    BufReader::new(child.stdout.take().unwrap())
        .read_line(&mut hello)
        .unwrap();
    assert!(hello.contains(r#""type":"hello""#), "{hello}");

    stdin.write_all(b"{\"type\":\"stop\"}\n").unwrap();
    stdin.flush().unwrap();

    let (exited, exit) = mpsc::channel();
    let waiter = std::thread::spawn(move || {
        let status = child.wait();
        let _ = exited.send(());
        status
    });
    let stopped = exit.recv_timeout(Duration::from_secs(20)).is_ok();
    drop(stdin);
    assert!(waiter.join().unwrap().unwrap().success());
    assert!(stopped, "the helper outlived stop until stdin closed");
}
