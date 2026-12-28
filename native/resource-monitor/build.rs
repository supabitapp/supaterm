fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/process_identities.c");
        println!("cargo:rerun-if-changed=src/desktop_restart.c");
        cc::Build::new()
            .file("src/process_identities.c")
            .file("src/desktop_restart.c")
            .compile("process_identities");
    }
}
