//! The agent's program. See `tinbox_agent::cli` for what it can do today.

use std::process::ExitCode;

use tinbox_agent::cli::{self, CliError};

fn main() -> ExitCode {
    let mut out = std::io::stdout().lock();
    let mut input = std::io::stdin().lock();
    match cli::run(std::env::args().skip(1), &mut input, &mut out) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("tinbox-agent: {e}");
            ExitCode::from(match e {
                CliError::Usage(_) => 2,
                _ => 1,
            })
        }
    }
}
