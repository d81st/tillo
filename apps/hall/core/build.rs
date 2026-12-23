//! Экран кассира вшивается в программу, а у программы для Windows — своё имя, номер сборки и значок.

fn main() {
    // Собрали экран заново — собрать заново и программу, даже если список файлов другой
    println!("cargo:rerun-if-changed=../app/dist");
    println!("cargo:rerun-if-env-changed=TILLO_VERSION");
    println!("cargo:rerun-if-changed=../app/src-tauri/icons/icon.ico");
    let version = std::env::var("TILLO_VERSION").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_owned());
    println!("cargo:rustc-env=TILLO_VERSION={version}");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let mut about = winresource::WindowsResource::new();
    about
        .set_icon("../app/src-tauri/icons/icon.ico")
        .set("ProductName", "Касса Tillo")
        .set("FileDescription", "Касса Tillo")
        .set("CompanyName", "Tillo")
        .set("ProductVersion", &version)
        .set("FileVersion", &version);
    if let Err(e) = about.compile() {
        println!("cargo:warning=значок и описание программы не вшиты: {e}");
    }
}
