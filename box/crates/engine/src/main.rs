//! Engine binary. Scaffold: the playout loop, decoder and output arrive in their own PRs.

fn main() {
    eprintln!(
        "tinbox-engine {} (control protocol {})",
        tinbox_engine::ENGINE_VERSION,
        tinbox_engine::CONTROL_PROTOCOL_VERSION
    );
}
