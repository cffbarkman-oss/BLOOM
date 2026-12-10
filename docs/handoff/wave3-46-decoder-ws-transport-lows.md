# Wave 3 — 46: Decoder, WebSocket and transport lows

Date: 2026-12-04

Branch `build/wave3-2026-12`, base `706cff5`, clean at entry.
The runner owns the single commit and push (`Prompt: wave3-46`).
No Git writes attempted. This handoff records code and test status, not
independent review or production readiness.

## Steps completed

1. Read the handoff index, wave-2 prompts 17 and 19, consolidated audit,
   FIX-STATUS/WAVE2-STATUS and per-ID Git history. Checked each protected
   region before work. Converted deferred contract tests where the boundary
   allowed it; retained residual F16 TODO tests where full fixes are protected.
   Cooperating workers edited disjoint decoder, socket and transport files.
2. AUD-068: attribute event log data only to the expected active invocation
   frame; report unattributed data separately from context-attributed observations.
   This is not independent verification of RPC/chain authenticity.
   Preserve the existing validated CPI fallback and occurrence accounting.
   The watcher itself remains unchanged.
3. AUD-070: use unsigned little-endian DataView lengths with the actual
   buffer view's byte offset/length. Check decoder caps and available bytes
   before reading vectors; preserve the valid zero/max-length and existing
   live-capture controls. The original synthetic boundary fixture cites
   the locally documented MIT SDK 4.3.1 IDL; no SDK source copied, dependency
   added or fee-selection/transaction logic changed.
4. AUD-071: track the local requested subscription state separately from
   the acknowledgement value. Cancellation clears local intent before
   sending the request, prevents repeated unsubscribe and prevents the
   canceled pending open from subscribing. Numeric validity is required for
   subscribed reporting. The protected receive/open methods are unchanged.
5. AUD-113: introduce a read-only HTTP facade translating exceptions to the
   existing shared `ReadTransportError` (numeric code, status and host,
   unknown status when unavailable). Route non-quote venue market/token
   reads through it, preserve 404/no-token behavior and explicit-only debug
   detail. The protected raw HTTP client, quote and transaction behavior
   remain unchanged.
6. AUD-164: recheck elapsed budget immediately before invoking the reader;
   keep the inclusive exact-end contract. Await started reads and report
   late completion even for rejected/unavailable observations. Sink time
   does not count as read time. Preserve accepted point and failure counts
   and print a separate late-read count in CLI watch notes. Provider timeout
   and cancellation remain owned by the read adapter; the wave-2
   cancellation TODO is superseded by this prompt's explicit await-and-report
   contract, not a claim that arbitrary provider requests can be canceled.
7. Updated status rows and generated inventory, package/count documentation,
   frontier registry and handoff index.

## Audit disposition

| ID | Status | Reason | Commit |
| --- | --- | --- | --- |
| AUD-068 | Partial — STOP F16 | Parser and marker provenance enforced; protected watcher still decodes independently. | `Prompt: wave3-46` |
| AUD-070 | Fixed | Checked unsigned V3 and fee-config vector lengths; existing caps and valid layouts preserved. | `Prompt: wave3-46` |
| AUD-071 | Partial — STOP F16 | Local requested state stays canceled; full acknowledgement/request and retired-socket correlation is protected. | `Prompt: wave3-46` |
| AUD-113 | Partial — STOP F16 | Read-only market-data errors sanitized; raw protected transport and transaction-adjacent reporting remain open. | `Prompt: wave3-46` |
| AUD-164 | Fixed | Read-start window and separate late completion reporting, including CLI run notes. | `Prompt: wave3-46` |
| AUD-073 | Open — document only F16 | Explicitly deferred shared numeric conversion; exact decimal-string regression and TODO unchanged. | — |

## STOP notes and open frontier work

**Disposition: STOP F16 — AUD-068, AUD-071, AUD-113, AUD-073.**
Full remediation would require changing a protected region or shared
transaction-path behavior. `PumpLaunchWatcher`, `LogsSubscriber.handleMessage`,
`LogsSubscriber.open`, and `JsonHttpClient` remain protected; the identified
residuals are not claimed closed. The F17 KEEP decision (AUD-016,
`571d010`) and all protection records remain intact.

Open TODOs: [frontier registry](../frontier-todos.md),
[watcher](../../packages/pumpfun/test/watch.test.ts),
[WebSocket](../../packages/solana/test/ws.test.ts),
[read transport](../../packages/venues/test/read-contract.synthetic.test.ts),
[units](../../packages/solana/test/units.test.ts).
No new network tests, runtime dependencies, signing, financial computations,
UI or changes to the protection manifest.

## Changed files

- `README.md`
- `docs/architecture.md`
- `docs/audit/OPEN.md`
- `docs/audit/WAVE2-STATUS.md`
- `docs/audit/findings.json`
- `docs/claims.md` (generated test counts)
- `docs/frontier-todos.md`
- `docs/handoff/INDEX.md`
- `docs/package-index.md`
- `docs/research/bark-map.md`
- `docs/state-of-the-project.md`
- `docs/transaction-decoding.md`
- `docs/pumpswap-decoding.md`
- `docs/graduation-markers.md`
- `packages/cli/src/series-cli.ts`
- `packages/cli/test/commands.test.ts`
- `packages/cli/test/json-output.test.ts`
- `packages/cli/test/series-cli.test.ts`
- `packages/integration/test/project-index.synthetic.test.ts`
- `packages/pumpfun/src/decode-transaction.ts`
- `packages/pumpfun/src/parse.ts`
- `packages/pumpfun/src/v3.ts`
- `packages/pumpfun/test/decode-transaction.test.ts`
- `packages/pumpfun/test/parse.test.ts`
- `packages/pumpfun/test/reasons.test.ts`
- `packages/pumpfun/test/settlement.test.ts`
- `packages/pumpfun/test/v3.test.ts`
- `packages/pumpfun/test/watch.test.ts`
- `packages/pumpswap/src/decode-transaction.ts`
- `packages/pumpswap/src/markers.ts`
- `packages/pumpswap/src/parse.ts`
- `packages/pumpswap/test/decode-transaction.test.ts`
- `packages/pumpswap/test/markers.test.ts`
- `packages/pumpswap/test/parse.test.ts`
- `packages/series/src/index.ts`
- `packages/series/test/sampler.test.ts`
- `packages/solana/src/index.ts`
- `packages/solana/src/ws.ts`
- `packages/solana/test/ws.test.ts`
- `packages/venues/src/backpack.ts`
- `packages/venues/src/birdeye.ts`
- `packages/venues/src/dexscreener.ts`
- `packages/venues/src/fomo.ts`
- `packages/venues/src/goplus.ts`
- `packages/venues/src/http.ts`
- `packages/venues/src/jupiter.ts`
- `packages/venues/src/pumpfun.ts`
- `packages/venues/src/pyth.ts`
- `packages/venues/test/read-contract.synthetic.test.ts`
- `scripts/e2e.mjs`
- `docs/handoff/wave3-46-decoder-ws-transport-lows.md`
- `packages/pumpfun/test/fixtures/v3-lengths.synthetic.json`
- `packages/pumpfun/test/program-frame.synthetic.ts`
- `packages/pumpswap/test/program-frame.synthetic.ts`
- `packages/solana/src/program-data.ts`
- `packages/solana/test/program-data.synthetic.test.ts`

## Verification

Baseline from prompt 45's executed workspace suite. The targeted red
and green evidence was collected before full verification:
- Invocation context slice: 58 registered / 53 passed / 0 TODO / 5 failed
  before the fix; final decoder and shared context slice 67 / 66 / 1 / 0.
  Seven additional passing tests; the protected watcher TODO remains.
- V3 length suite: 8 / 7 / 0 / 1 before the fix; decoder and existing
  captured fee-config controls 11 / 11 / 0 / 0 afterward.
- WebSocket lifecycle: 7 / 5 / 1 / 1 red; Solana slice 46 / 44 / 2 / 0
  green before the invocation tests were added.
- Shared HTTP read contract: 8 / 7 / 0 / 1 red; venue suite 176 / 175 / 1 / 0
  green.
- Sampler: 12 / 8 / 0 / 4 red (the new field was also absent in the type);
  final series suite 24 / 24 / 0 / 0.

Existing positive captured payload, duplicate-count, fallback, truncation,
revert, and valuation assertions remain; the positive log fixtures now
include **synthetic** invocation frames, not retroactively claimed observed
provenance. The duplicate-log control includes one attributed occurrence
and a repeated unframed fragment; a separate new test requires both bare
fragments to remain unattributed. Existing slow-read sample assertions are
retained with the additional late-count assertion.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,663 / 2,585 / 78 / 0 | 2,679 / 2,603 / 76 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate | 45/45 | 45/45 |

Exact runner verification command (runner-owned fetch omitted):

~~~sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
~~~

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Locked install, build, typecheck, both runtime suites, 19/19 offline E2E
steps and all 45 aggregate gates passed. Protected-region verification
confirmed all 89 regions and 12 whole-path protections. The generated
audit inventory records 122 fixed, 27 open, 17 partial, 20 document-only
and 1 frontier (187 total). The registry now contains 168 markers (169
before); the resolved length and sampler TODOs were converted to tests,
and a specific socket source marker was added. No existing non-TODO
test was removed, skipped or weakened. `git diff --check` passed.
The runner independently verifies and records the commit.

A separate workspace count confirmation exited 0: exactly 2,679 registered,
2,603 passed, 76 TODO, zero failed, cancelled or skipped, as recorded above.
