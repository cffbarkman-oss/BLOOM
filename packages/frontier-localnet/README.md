# @bark/frontier-localnet

## Purpose

Run isolated validator fixtures with an ephemeral ledger, loopback RPC and a ledger-derived genesis pin.

## Public API

The root exports the evidence type. The test subpath provides `findValidator` / `start`, `mint`, `token` and `signer`. Keep the returned session inside a `try/finally` and await `stop()`. Reset closes the original session and returns a fresh session. Exhausted probes throw `ToolchainUnavailable` with per-candidate startup reasons.

## Stability

Private integration tooling. Each session owns its process group, build output and ledger.

## Frontier markers

G7 infrastructure review is open. The test profile admits local fixtures. Other profiles throw `OwnerDecisionPending`.

## Tests

The workspace suite exercises selection and refusal offline. Run the loopback integration with `BARK_LOCALNET=1 npm run test:localnet` after building. See the [localnet runbook](../../docs/frontier/LOCALNET.md).

The in-memory signer belongs to the application fixture. Agave can write infrastructure identity files in the private temporary ledger. Normal session cleanup removes the ledger. An abrupt host or process loss can leave it on disk. The genesis loader checks bind the initial controller build. Session-wide program admission and independently approved toolchain digests remain open.
