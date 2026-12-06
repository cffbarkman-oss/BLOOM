# R3-RECON-003 · Capture does not establish runner authorization for the requested cluster

Offline review specification. Profile `test`, evidence marker `{"synthetic": true}`.

The existing capture test “explicit mainnet-beta declaration still performs only the two public reads” observes two calls on a stub. Its environment contains only the capture opt-in and URL. No network is needed for this evidence.

The shared endpoint check accepts a declared mainnet cluster with generic capture enablement alone. Discovery requires the devnet declaration, but a custom host is classified by the caller. A record can therefore carry a devnet label without independent cluster binding.

**Acceptance criterion.** Require the runner mainnet-read permission before transport for any mainnet target. Restrict devnet capture to a trusted devnet endpoint or supply independent cluster evidence. Keep unknown bindings unavailable.
