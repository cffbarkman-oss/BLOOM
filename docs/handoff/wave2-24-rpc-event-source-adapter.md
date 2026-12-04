# Wave 2 — prompt 24: RPC event source adapter

Branch `build/wave2-2026-12`, starting at `c34db31` (clean worktree).
The runner owns the single commit and push; no Git writes performed.
This handoff records **code written and tests passing**, not independent
review, provider qualification or production readiness.

## Steps completed

1. Added `RpcEventSource` in `@bark/projection`, explicitly constructed
   with `BARK_RPC_URL` and a public observation address. Missing/invalid
   configuration fails before I/O. Only an explicit refresh starts a
   request; imports, construction and snapshot reads are offline. Default
   endpoints are local loopback and the HTTPS devnet host; unknown or
   mainnet HTTPS endpoints require `BARK_RPC_ALLOW_MAINNET=1`. The static
   relay-domain exclusion cannot be overridden. Redirects are refused.
   Chain names are endpoint hints, not provider/genesis attestation.
2. Added the strict read-only entrypoint in the existing `@bark/rpc`
   fetcher, reusing its injected transport and shared sanitized error.
   Exact five-method allow-list: getSignaturesForAddress, getTransaction,
   getBlock, getSlot, getAccountInfo. Other methods (including
   sendTransaction, simulateTransaction and requestAirdrop) fail before
   I/O. Response envelopes must have the expected protocol and id.
   Legacy RPC fetcher semantics remain unchanged.
3. Finalized is the default. Confirmed requires both an explicit request
   and `BARK_RPC_ALLOW_CONFIRMED=1`; configured scope is immutable on
   the source. The request commitment is retained on observations and
   intervals and is not independent finality proof. Lower explicit
   confirmation in a finalized signature-list response is rejected.
4. Bounded recent-window signature and optional account polling, monotonic
   request spacing, configurable bounded exponential retries, per-attempt
   deadline for fetch and response body, coalesced concurrent refresh,
   and detached snapshots. Failure/null/inconsistent reads produce
   unavailable intervals (null bounds when the slot is unknown).
   Unlisted internal slots are unknown and history extent is always
   unknown. Block position is never invented; successful empty lists
   remain partial, not proof of no history. Failed records can be read
   again on a later refresh.
5. Added the manual `scripts/record-rpc.mjs` recorder. It uses the same
   adapter and transport, forces localnet/devnet only, and exclusively
   creates a new `.synthetic.json` file. Its output has a strict
   method-specific structure: identifiers are consistently aliased;
   URLs, headers, provider text/errors, logs, amounts, instructions,
   arbitrary opaque data and original account bytes are not copied.
   Account bytes are fabricated and missing/failure states retained.
   Output is a structural synthetic replay, not genuine evidence. The
   committed test response fixture is hand-written; the recorder itself
   was tested entirely with fake transport and temporary files, never
   run against a real endpoint.
6. Added 19 passing offline regressions: ten adapter and replay tests,
   four recorder tests, five RPC entrypoint tests, covering config/host
   admission, commitment, request shapes/method rejection, response
   identity, redaction, gaps/nulls, ordering/metadata consistency,
   ownership, retries/coalescing, deadlines and recording guards.
   No existing test was deleted, skipped, weakened or changed.
7. Added environment and projection documentation for manual localnet
   (`solana-test-validator`) and devnet reads, recording and the mainnet
   opt-in restriction. Added the precise devnet documentation-host
   exception to the existing URL inventory, with reason; the URL gate
   itself is unchanged. No mainnet read or live recording in verification.

### EventSource seam and deferred evidence policy

The pre-existing `EventSource` accepted only synthetic `FixtureEvent`
snapshots. It now has generic event/provenance parameters with the
original defaults unchanged. The RPC implementation is an
`EventSource<RpcEvent, false>` supplying provider-shaped transaction
metadata and optional raw account snapshots; `read()` is synchronous
over the last completed refresh. It cannot be passed as a synthetic
fixture source to `projectEvents`. The original runtime guard is
retained and regression-tested. Real/provider-shaped observations
are not labelled synthetic, even when the transport is a replay.
No project/mint identity, venue, trade, payment, migration, settlement
or safety inference from the RPC shapes is invented. Q09 admission,
identity, completeness, evidence/freshness and allowed real-data use
are still open. Q08 durable ingestion/backfill remains open. No vendor
SDK or new external runtime dependency; one existing workspace
dependency (`@bark/rpc`) and its TypeScript reference added.

## Audit / frontier status

No audit ID is newly closed by this prompt. Read the audit money-moving
inventory, FIX-STATUS, WAVE2-STATUS and relevant prior commit history
before editing the read seam. These related dispositions are unchanged:

| ID | Disposition | Reason |
| --- | --- | --- |
| AUD-001 | Previously fixed | Transient poll failure fix (`b5578b9`); legacy poll semantics untouched. |
| AUD-005 | Previously fixed | Null transaction retry fix (`da9f04b`); new adapter also records unavailable and refetches on a later round. |
| AUD-121 | Previously fixed (wave 2 prompt 19) | Typed RPC response/transport errors preserved; new strict envelope and result regressions cover the new port only. |
| AUD-155 | Previously fixed (wave 2 prompt 19) | Existing serialized RPC poll retained; new source coalesces its own refreshes. |
| AUD-113 | Remains partial — F16 | New port uses the shared sanitized diagnostics without debug detail and redacts recorder output; protected transport/CLI remediation remains outside scope. |
| AUD-164 | Remains partial — F16 | New source has its own per-read deadline and cancellation; protected CLI/provider-wide cancellation wiring remains open. |

No protected or money-moving file changed; F17 KEEP and runner
`market.ts` remain untouched. No transaction building, signing,
broadcast, simulation, wallet/keys, money-critical maths, UI or vendor
SDK. No new frontier stub needed for this isolated read boundary.
Existing fail-closed frontier TODOs and their tests remain unchanged:
[frontier TODO registry](../frontier-todos.md), [F4 reconciliation](../frontier/reconciliation.md),
[F6 qualification](../frontier/meteora-raydium-transactions.md),
[F14 policy](../frontier/compliance.md), and [F16 audit boundaries](../audit/FIX-STATUS.md).
See the [frontier decision register](../frontier/README.md) for Q08/Q09.

## Changed files

- `packages/projection/src/sources/rpc.ts` (new), `src/source.ts`,
  `src/index.ts`, `package.json`, `tsconfig.json`.
- `packages/projection/test/rpc-source.synthetic.test.ts`,
  `rpc-record.synthetic.test.ts`, `fixtures/rpc-window.synthetic.json` (new).
- `packages/rpc/src/fetcher.ts`, `test/read-only.synthetic.test.ts` (new).
- `scripts/record-rpc.mjs` (new).
- `.env.example`, `docs/env.md`, `docs/projection.md`,
  `docs/url-allowlist.json`, `package-lock.json`.
- Generated package index/counts: `README.md`, `docs/architecture.md`,
  `docs/package-index.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md`.
- This handoff.

## Verification and counts

Baseline is [prompt 23's verified handoff](wave2-23-harden-gap-sweep.md).
The affected-package run (RPC and projection) registered **112 / 112 pass /
0 TODO / 0 fail** after correcting one new test's type narrowing.
Regenerated source declarations and index with `node scripts/index.mjs`.
All 73 pre-existing TODOs retained.

The final exact runner command exited **0**:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

| Suite | Before | After (runner output) |
| --- | --- | --- |
| Workspace | 2,220 registered / 2,147 pass / 73 TODO / 0 fail | 2,239 registered / 2,166 pass / 73 TODO / 0 fail |
| System (included in workspace) | 37 registered / 37 pass / 0 TODO / 0 fail | 37 registered / 37 pass / 0 TODO / 0 fail |
| E2E offline | 18/18 | 18/18 |
| Aggregate offline gates | 27/27 | 27/27 |

Zero skipped or cancelled tests. First full verify reached the selftest
gate and exposed the new devnet host missing from the documentation URL
inventory; added the specifically justified exception and reran the
complete required command, which passed all 27 gates. No gate changed.

## STOP notes

None. No unrelated uncommitted changes; coordinated task-local edits
only. No git writes. No tests use a network endpoint, real payloads,
keys or secrets. The runner owns the commit and push.
