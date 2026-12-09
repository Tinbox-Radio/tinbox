//! `tinbox-analyze <file>...` prints one line of JSON per file: the contract's `AudioAnalysis`.
//!
//! Exit code 0: every file has a line (a file that does not decode has one too, with
//! `"kind":"unreadable"`). 1: at least one file could not be read; its message is on stderr
//! and the other files still have their lines. 2: wrong usage.

use std::{
    env,
    io::{self, Write},
    path::Path,
    process::ExitCode,
};

use tinbox_analyze::analyze_file;

const USAGE: &str = "usage: tinbox-analyze <audio file>...";

fn main() -> ExitCode {
    let files: Vec<String> = env::args().skip(1).collect();
    match files.first().map(String::as_str) {
        None | Some("-h" | "--help") => {
            eprintln!("{USAGE}");
            return ExitCode::from(2);
        }
        Some("--version") => {
            println!("tinbox-analyze {}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        Some(_) => {}
    }

    let mut out = io::stdout().lock();
    let mut failed = false;
    for file in &files {
        let line = analyze_file(Path::new(file))
            .map_err(|e| e.to_string())
            .and_then(|analysis| serde_json::to_string(&analysis).map_err(|e| e.to_string()));
        match line {
            Ok(line) => {
                if writeln!(out, "{line}").is_err() {
                    // Nobody is reading any more (a closed pipe); there is nothing left to do.
                    return ExitCode::FAILURE;
                }
            }
            Err(message) => {
                eprintln!("{file}: {message}");
                failed = true;
            }
        }
    }
    if failed {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}
