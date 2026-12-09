//! The engine's program. See `tinbox_engine::cli` for what it can do today.

use std::process::ExitCode;

fn main() -> ExitCode {
    let mut out = std::io::stdout().lock();
    match tinbox_engine::cli::run(std::env::args().skip(1), &mut out) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("tinbox-engine: {e}");
            ExitCode::from(match e {
                tinbox_engine::cli::CliError::Usage(_) => 2,
                _ => 1,
            })
        }
    }
}
