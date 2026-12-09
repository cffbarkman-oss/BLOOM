# @bark/frontier-localnet

## Purpose

Run isolated validator fixtures with an ephemeral ledger, loopback-only RPC and a ledger-derived genesis pin.

Agave's `solana-test-validator` has no RPC bind option: `--bind-address 127.0.0.1` covers gossip and TPU, while JSON-RPC, PubSub and the faucet listen on every interface (observed with the cached 2.3.13). The harness therefore starts the validator in its own user and network namespace whose only interface is loopback, and refuses to start it otherwise. JSON-RPC alone is carried out over a Unix socket in the private session directory and served on `127.0.0.1:<port>` by the harness process. PubSub and the faucet are not reachable from the host at all; airdrops go through the `requestAirdrop` RPC method.

## Public API

The root exports the evidence type. The test subpath provides `findValidator` / `start`, `mint`, `token` and `signer`. Keep the returned session inside a `try/finally` and await `stop()`. Reset closes the original session and returns a fresh session. Exhausted probes throw `ToolchainUnavailable` with per-candidate startup reasons.

## Stability

Private integration tooling. Each session owns its process group, network namespace, build output and ledger.

Needs Linux with unprivileged user namespaces, `unshare` (util-linux) and `ip` (iproute2). Where those are missing the probe throws `ToolchainUnavailable` ("network isolation unavailable" or the `unshare` error). There is no fallback that runs the validator on the host network.

## Frontier markers

G7 infrastructure review is open. The test profile admits local fixtures. Other profiles throw `OwnerDecisionPending`, and so does an unset `BARK_FRONTIER_PROFILE` in an ordinary process: only an explicit `test`, or the offline `node:test` worker, counts as the test profile.

## Tests

The workspace suite exercises selection and refusal offline. Run the loopback integration with `BARK_FRONTIER_PROFILE=test BARK_LOCALNET=1 npm run test:localnet` after building. `review-tests/programs/CLAUDE-programs-004.review.test.mjs` checks the listening sockets of a live session. See the [localnet runbook](../../docs/frontier/LOCALNET.md).

The in-memory signer belongs to the application fixture. Agave can write infrastructure identity files in the private temporary ledger. Normal session cleanup removes the ledger. An abrupt host or process loss can leave it on disk. The genesis loader checks bind the initial controller build. Session-wide program admission and independently approved toolchain digests remain open.
