//! The engine's program. See `tinbox_engine::cli` for what it can do today.
//!
//! Only this file touches the process itself: the signals that tell it to stop and the
//! environment that says who started it.

use std::{
    io::Write,
    process::ExitCode,
    sync::{Arc, atomic::AtomicBool},
};

use signal_hook::consts::{SIGINT, SIGTERM};
use tinbox_engine::cli::{self, CliError};
use tinbox_system::Supervisor;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut out = std::io::stdout().lock();
    // Only `run` goes on until it is told to stop; every other command ends by itself,
    // and a signal ends it as it ends any program.
    let outcome = if args.first().is_some_and(|command| command == "run") {
        as_a_service(args, &mut out)
    } else {
        cli::run(args, &mut out)
    };
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("tinbox-engine: {e}");
            ExitCode::from(match e {
                CliError::Usage(_) => 2,
                _ => 1,
            })
        }
    }
}

/// `run`, stopped by SIGTERM (systemd, `kill`) or SIGINT (a keyboard), and watched by
/// the system that started it when that is systemd.
fn as_a_service(args: Vec<String>, out: &mut dyn Write) -> Result<(), CliError> {
    let stop = Arc::new(AtomicBool::new(false));
    for signal in [SIGTERM, SIGINT] {
        signal_hook::flag::register(signal, Arc::clone(&stop)).map_err(CliError::Run)?;
    }
    cli::run_watched(args, out, &stop, &Supervisor::from_env())
}
