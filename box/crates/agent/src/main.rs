//! Agent binary. Scaffold: sync, outbox, handover and device drivers arrive in their own PRs.

fn main() {
    eprintln!(
        "tinbox-agent {} ({})",
        tinbox_agent::AGENT_VERSION,
        tinbox_agent::BOX_API_PREFIX
    );
}
