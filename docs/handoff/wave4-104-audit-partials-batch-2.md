# Wave 4 — 104: Non-money audit partials, batch 2

Date: 2026-12-06 (Stockholm). Starting HEAD `7f0a2be`, clean at entry.
The runner owns the single commit and push; no Git writes.

Disposition: pass-with-limitations — local recon position, account validation, reconnect scheduling and public transport diagnostics are hardened; protected F16/F17 residuals remain unresolved.

## Steps and local evidence

1. **AUD-016 — transaction position.** `packages/rpc/src/fetcher.ts`
   retains an explicit nonnegative safe-integer transaction index (including
   zero) from the transaction response if optional full-block metadata is
   unavailable. An available block must agree, and a missing signature or
   conflicting position clears the index. `packages/stream/src/events.ts`
   adds the derived `transactionPosition` classification: missing or
   malformed metadata is `unknown-position`, never the local ordinal.
   The legacy envelope represents that classification by omission, preserving
   occurrence identities, wire compatibility and deterministic *provisional*
   replay order. `packages/indexer/src/indexer.ts` uses that classification
   before indexing; `packages/runner/src/{store,history-read}.ts` and
   `packages/cli/src/replay-journal.ts` expose unknown-position via the
   existing ordering-uncertainty reports. The protected keeper adapter is
   untouched.
   - `packages/rpc/test/transaction-position.synthetic.test.ts`:
     “AUD-016: explicit transaction metadata preserves a zero-based block position”
     (ordinary metadata regression failed first: undefined instead of 0);
     “AUD-016: matching independent block and transaction metadata retains chain position”;
     “AUD-016: unavailable or inconsistent transaction position evidence remains unknown”.
   - `packages/indexer/test/transaction-position.synthetic.test.ts`:
     “AUD-016: unknown-position is distinct from the local occurrence ordinal and block position zero”.
   - Four new tests pass; targeted RPC/stream/indexer/replay-store verification
     113 registered / 112 pass / 1 TODO / 0 fail. Registered F17 boundary
     in `packages/runner/src/store.ts` and `packages/runner/test/replay-store.synthetic.test.ts`:
     “TODO(frontier: F17) AUD-016: independent keeper admission requires established chronology, denomination and freshness”.

2. **AUD-068 — log attribution.** Reverified prior S46 implementation.
   All unprotected Pumpfun/PumpSwap parsers, detailed transaction decoders
   and migration markers require an expected active invocation frame
   before decoding log data and separately count unattributed observations.
   No new code needed in those paths; the sole remaining watcher handler
   is protected. No failing-first test can be added there without crossing
   the protected boundary; the existing registered F16 TODO remains.
   Targeted existing attribution tests: 8 registered / 7 pass / 1 TODO / 0 fail.
   - `packages/pumpfun/test/decode-transaction.test.ts`: “AUD-068: ordinary CPI data does not prevent decoding the surrounding program events”.
   - `packages/{pumpfun,pumpswap}/test/parse.test.ts`: “AUD-068: a repeated log fragment without invocation context is unattributed”.
   - `packages/pumpswap/test/decode-transaction.test.ts`: “AUD-068: an unframed data fragment is reported as unattributed”.
   - `packages/pumpswap/test/markers.test.ts`: “AUD-068: an unframed data fragment cannot establish a marker”.
   - `packages/solana/test/program-data.synthetic.test.ts`: “AUD-068: interleaved CPI traces attribute ordinary data to the active invocation”; “AUD-068: partial invocation traces lose context until a new rooted frame”.
   - `packages/pumpfun/test/watch.test.ts`: “TODO(frontier: F16) AUD-068: verified event provenance in the protected launch watcher”.

3. **AUD-069 — account-data read boundary.** Shared `readProgramAccountData`
   in `packages/solana/src/account-data.ts` checks expected owner and
   non-executable state before decoding RPC wire bytes, then validates the
   supported size, optional RPC space and known discriminator before the
   raw layout-specific field decoder. Direct and PDA-derived bonding curve,
   PumpSwap pool and both SPL vaults (type/state/size/mint), initial and
   refreshed LaunchLab pool, and Moonshot CLI reads use these checks in
   `packages/cli/src/commands/{curve,pool,launchlab,moonshot}.ts`.
   Holder reads already check the required metadata. The original
   audit-cited venue reads are covered in `packages/venues/src/{onchain-price,chain-prices,bonkswap}.ts`
   without changing price computations. Raw offline `--account`/`--fixture`
   inputs remain layout-only observations without owner provenance; no claim
   of qualified chain evidence or common-slot freshness.
   - `packages/cli/test/account-validation.synthetic.test.ts`:
     “AUD-069: LaunchLab and Moonshot CLI accept program-owned accounts with reported base58 encoding”
     (positive encoding regression failed first, 429 expected bytes vs 439);
     “AUD-069: CLI inspects direct and derived program-owned bonding curves”;
     “AUD-069: CLI inspects a program-owned pool with its initialized legacy and extended vaults”.
   - `packages/solana/test/account-validation.synthetic.test.ts`:
     “AUD-069: account boundary returns bytes of a supported program-owned data record”;
     “AUD-069: absent provenance and unsupported layout are rejected before field decoding”.
   - `packages/venues/test/account-validation.synthetic.test.ts`:
     “AUD-069: venue account reads honor supported program-owned layouts and reported encoding”.
     Targeted six new tests passed. No existing assertions changed here.

4. **AUD-071 — WebSocket lifecycle.** `packages/solana/src/ws.ts` now
   schedules only one pending reconnect while intent remains active, cancels
   pending timers on unsubscribe and explicit connect, and rechecks intent
   before reconnecting. The existing local unsubscribe/acknowledgement
   recovery protection remains; no edits to protected message handling or
   open callbacks.
   - `packages/solana/test/ws.test.ts`: “AUD-071: reconnect scheduling follows active subscription intent”
     (one ordinary simulated lifecycle test failed before change, 3 sockets
     instead of 2 after cancellation; now passes active and inactive controls);
     prior “AUD-071: subscription reporting follows the requested lifecycle”
     remains green. Existing F16 TODO for operation-ID correlation and
     retired-socket isolation remains registered.

5. **AUD-113 — transport diagnostics.** `packages/solana/src/read-transport-error.ts`
   exposes a host-only endpoint and a bounded provider-body summary in addition
   to typed status/code. Unknown body is null; supplied body is entirely
   redacted (not assumed free of sensitive text), with truncation indicated
   beyond a 160-character diagnostic budget. Existing public JSON metadata
   contract is unchanged. In `packages/venues/src/http.ts`, the unprotected
   `HttpError` constructor retains only the known status and sanitized host,
   with a fully redacted body; the read-only facade propagates that safe
   summary. No retry/submission logic or protected raw HTTP client edits.
   The explicit opt-in private read debug interface remains as previously
   documented, not public reporting; ordinary HTTP errors through the raw
   client have sanitized diagnostics but arbitrary non-HTTP exceptions
   still require authorized protected-path work. No real credentials or
   provider disclosure was tested.
   - `packages/solana/test/read-transport-error.synthetic.test.ts`:
     “AUD-113: shared error metadata contains only host and bounded body summary”.
   - `packages/venues/test/http.test.ts`:
     “AUD-113: HTTP diagnostic metadata is bounded and host-only”;
     “surfaces client errors immediately with a redacted body”.
   - `packages/venues/test/read-contract.synthetic.test.ts`:
     “AUD-113: read boundary preserves retry status and explicit debug access”
     now also requires the redacted body summary.
     These are ordinary diagnostic-format tests with inert synthetic URLs
     and provider text, rather than reproduction of confidential disclosure;
     no pre-fix exposure reproduction was run. The new summary field was
     absent from the prior declared contract. The direct constructor and
     facade assertions check the corrected contract.

## Audit status and limitations

AUD-069 is closed within the specified account-data read scope.
AUD-016 remains frontier (F17), and AUD-068, AUD-071 and AUD-113 remain
partial. The status source and regression map record the local findings;
AUD-068 references the prior implementation rather than claiming a new
fix commit. The audit status script regenerates OPEN and findings.

blocked: AUD-016 protected keeper-facing market adapter (F17) — remove only after an explicitly authorized scope and independent review of chronology, denomination and freshness admission, including unknown-position refusals; local synthetic reports are not qualification evidence.
blocked: AUD-068 protected PumpLaunchWatcher.handle (F16) — remove with explicit protected-region scope authorization and independent watcher attribution/counter contract validation.
blocked: AUD-071 protected LogsSubscriber.handleMessage/open (F16) — remove with authorized pending request/operation correlation, numeric subscribe-ack validation and retired-socket isolation review. Local cancellation and active-only timer scheduling do not qualify those callbacks.
blocked: AUD-113 protected JsonHttpClient non-HTTP exception path, protected WebSocket callback diagnostics and transaction-adjacent CLI reporting (F16) — remove with authorized read-vs-effect diagnostic review and a verified bounded sanitized error boundary without changing submission behavior. Explicitly private debug diagnostics are not a public logging contract.

No owner decision assumed, no new dependencies, money mathematics,
money-moving behavior, protected-region changes, signing, sending, network
tests, UI or actual provider/key material. New test fixtures are synthetic
and do not qualify live evidence. Code/test evidence only, not an independent
review or production-readiness claim.

### Existing test expectations

- The existing `packages/venues/test/http.test.ts` test “surfaces client errors immediately with the body”
  previously required `error.body` to match /unauthorized/. The renamed
  “surfaces client errors immediately with a redacted body” requires the
  exact redaction marker, same HTTP error class/status and immediate single
  attempt; additionally verifies the exact host-only message and host.
  Raw provider text is no longer a public diagnostic as required by AUD-113.
- The existing read-facade debug/status test adds an assertion for the safe
  body summary; all previous assertions remain.
- No other existing test expectations changed. No test deleted, skipped,
  weakened or disabled.

### Files and registers

The step sections list all implementation and test files.
`docs/rpc-client.md` and `docs/replay-contract.md` explain the revised
diagnostic/ordering contracts. `docs/audit/WAVE2-STATUS.md` and
`docs/audit/regressions.json` record the new status and passing regressions;
generated audit inventory, package index, counts, frontier TODO registry,
review-surface, handoff INDEX and frontier STATUS accompany the source work.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4058 / 3923 / 135 / 0 | 4072 / 3936 / 136 / 0 |
| System (included in workspace) | 80 / 80 / 0 / 0 | 80 / 80 / 0 / 0 |

Baseline from prior S103 final verified handoff.
Full runner command (runner-owned fetch omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The first full run passed locked install, build, typecheck, workspace runtime,
system, all 19 offline E2E steps and the aggregate gates through SQL migrations.
The privacy inventory gate detected three stale reviewed fingerprints. Reviewed
only the changed in-memory stream timer (canceled on inactive intent), nonstore
transport diagnostic summary, and market-data HTTP error construction (no new
store or retained raw public provider body). Updated only those three existing
rows in `docs/privacy-data-map.md` using the inventory script candidate output;
all groups, retention policy and gate logic remain unchanged. Inventory check
then passed (41 groups, 516 reviewed evidence files).

**Final full verification: exit 0.** The complete second runner command passed:
locked install, build, typecheck, 4,072 workspace tests (3,936 passing, 136 TODO,
zero failed/skipped/cancelled), 80/80 system tests, 19/19 offline E2E steps and
all 69 aggregate gates. The protected-region gate passed all 89 regions and
27 whole-path protections; scope, privacy, audit-regression, secret-scan,
OpenAPI, client-drift and generated-register checks also passed. The runner
independently verifies post-commit.
