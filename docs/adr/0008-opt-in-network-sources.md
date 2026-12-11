# ADR 0008 — Off-by-default network ingestion sources

## Status

Accepted for the server's optional indexing wiring, the projection RPC
source, public capture and offline verification. This is a scoped
decision, not a claim that every legacy network-capable command has
the same configuration or that any provider has been qualified.

## Context

Read-side testing and replay must be reproducible without external
providers. Missing configuration or incomplete provider observations are
not proof of empty history or healthy ingestion. Live provider access
also brings data-use, availability and freshness questions.

## Decision

The default serve path has no indexer unless a fetcher is explicitly
supplied. The projection `RpcEventSource` requires explicit configuration
and an explicit refresh before making network requests; its constructor
and snapshot reads are offline. This adapter uses a read-only method
allow-list, finalized commitment by default, scoped opt-ins for
non-default hosts and confirmed reads, and bounded transport behavior.
Keep the transaction capture utility explicitly opt-in and separate.
The E2E default is offline and the test suite uses local fixtures and
injected transports. Do not run live mode as part of verification.

## Consequences

- Without a fetcher, health reports that the indexer is absent, not that
  a provider is healthy. Missing or partial observations remain unknown;
  requested commitment is not independent finality proof.
- Use localnet/devnet for authorized manual development. A configuration
  flag is not owner or provider-qualification approval. Provider identity,
  history coverage and allowed real-data use remain Q09; durable
  ingestion/integration remains Q08.
- Legacy CLI and explicit live scripts have separate behavior, including
  existing public RPC defaults on network-requiring commands. The
  [environment](../env.md) and [projection](../projection.md) references
  identify flag scope; don't assume the projection restrictions cover
  unrelated consumers.
- The [offline replay](../runbooks/replay.md) path refuses RPC replay
  until admission policy is qualified. Do not substitute network data
  for synthetic test fixtures or expose credentials in logs.

## Source commits

- `d6bb02e` — optional fetcher in the serve entry point; see [serve](../serve.md).
- `d26cca0` — [wave 2 prompt 24](../handoff/wave2-24-rpc-event-source-adapter.md)
  established the projection adapter and default-inactive contract.
- `632b133` — [wave 3 prompt 53](../handoff/wave3-53-verify-ingest-read-paths.md)
  re-verified projection default inactivity with a throwing fetch stub.
- `bf82224` — [wave 3 prompt 58](../handoff/wave3-58-recorded-tx-fixtures.md)
  established opt-in public capture.
- `2727583` — [wave 3 prompt 76](../handoff/wave3-76-ingest-replay-tooling.md)
  preserved the RPC replay denial.
