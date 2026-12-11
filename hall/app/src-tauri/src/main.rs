// Окно без консоли в Windows
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tillo_kassa_app_lib::run()
}
