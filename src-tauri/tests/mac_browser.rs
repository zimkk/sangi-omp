//! Opens real pages in the browser of the Mac app. It needs a window and the main thread, so it
//! brings its own `main`: `cargo test --test mac_browser --features browser-check`.

fn main() {
    #[cfg(target_os = "macos")]
    sangi_omp_lib::browser_check::run();
}
