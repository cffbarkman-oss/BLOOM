# Wave 3 — 45: Deferred CLI low findings

Date: 2026-12-04

Branch: `build/wave3-2026-12`; starting commit `a50da03`, clean at entry.
The runner owns the single commit and push (`Prompt: wave3-45`).
No Git writes attempted. Scope is defensive read-only validation and reporting,
not financial computation, execution or independent review.

## Steps completed

1. Read the handoff index, wave-2 prompts 17 and 18, prompt 44, consolidated
   findings, status rows and per-ID Git history. Scoped tests were split
   across cooperating workers in disjoint files. Converted the eight
   existing deferred tests to ordinary offline regression tests. AUD-180
   and AUD-181 had no dedicated TODO registration, so added new tests.
   Regression first: holder slice 13 registered / 10 pass / 0 TODO / 3 fail;
   label/alert slice 35 / 25 / 2 / 8; basis/lag slice 17 / 15 / 0 / 2;
   serve/page/liqalert slice 4 / 0 / 0 / 4. The serve parser was extracted
   without side effects to exercise validation against its former behavior
   without running the launcher or issuing credentials. Added a launcher
   no-data-directory control after validation was installed.
2. **Holder scope:** validate each program account's requested token program,
   executable status, supported token-account type, initialized/frozen state
   and mint before aggregation. Raw fixture decoder unchanged. Report
   requested scan mode separately from achieved coverage and provenance.
   Largest-account and fixture inputs are partial; complete requires all
   scanned rows to validate and observed balances to match separately read
   supply. This is not proof of common-slot freshness; context stays unknown.
   Keep scanned/decoded/skipped and observed owner count separate, with
   unavailable counts null. Existing mock valid rows were enriched with
   required metadata and initialized account state; no assertion weakened.
3. **Labels and alert preview:** validate the serialized new label with
   the reader's parser, refuse malformed existing rows or duplicates before
   append, preserve a valid unterminated JSONL row boundary. Reject malformed
   cost inputs with all parse diagnostics and no estimate. Existing estimation
   formula unchanged. Discord and generic webhook previews show HTTPS origin
   only (scheme, host and nondefault port); invalid destination diagnostics
   omit destination text and preview bodies remain available.
4. **Serve:** pure argument parser rejects missing, unknown and duplicate
   options, blank values, non-integer or out-of-range intervals/ports before
   opening the data directory or starting services. Explicit port zero
   requests the ephemeral listener. Existing scheduler timer bounds and
   protected credential issuance and display retained byte-for-byte.
   The serve flag documentation gate reads both launcher and pure parser.
5. **Sampling:** chain-basis watch no longer makes a redundant initial read;
   each accepted point keeps its own observed legs. Unavailable observations
   produce no flat-spread sample, and are counted separately from fetch
   failures. Lag watch associates counts with their own reading, prints
   unknown for missing counts and uses the established -1 JSONL sentinel.
   Zero remains measured. Only acknowledged persisted points enter summaries.
   No pricing formula or quote parameter changed.
6. **Page and liquidity output:** page validates optional inputs and completes
   requested writes before printing any success JSON; stdout contains one
   JSON document, with progress on stderr in JSON mode. Human-readable output
   remains in the same order. SVG still requires candles. Document renderer
   and UI unchanged; multiple artifact writes are not a transaction. Liquidity
   observation sets exit 1 for no pair before selecting output format, with
   null liquidity/alert in JSON. Valid observations (including zero) retain
   exit 0 and invalid input exit 2; thresholds and baseline handling unchanged.
7. Updated command/serve metadata and regenerated references, audit inventory,
   package index, counts, frontier registry and handoff index. The historical
   FIX-STATUS and WAVE2 status entries remain intact; appended new status rows
   using the stable runner prompt trailer.

No existing non-TODO test removed, skipped, weakened or changed in expectation.

## Audit disposition

| ID | Status | Reason | Commit |
| --- | --- | --- | --- |
| AUD-069 | Partial | Assigned holder callers validated. Remaining non-holder curve, pool and venue-price caller validation is outside explicit holder scope. | `Prompt: wave3-45` |
| AUD-089 | Fixed | Shared reader schema before write; refuse invalid files and preserve row framing | `Prompt: wave3-45` |
| AUD-096 | Fixed | Origin-only webhook/Discord previews in both formats | `Prompt: wave3-45` |
| AUD-097 | Fixed | Startup flag arity, uniqueness and ranges before side effects | `Prompt: wave3-45` |
| AUD-141 | Fixed | Report achieved coverage and provenance, not requested scan mode | `Prompt: wave3-45` |
| AUD-146 | Fixed | Unavailable legs stay unmeasured; point-local leg association | `Prompt: wave3-45` |
| AUD-147 | Fixed | Malformed label sources refuse estimates | `Prompt: wave3-45` |
| AUD-165 | Fixed | Current unknown event count remains unknown | `Prompt: wave3-45` |
| AUD-180 | Fixed | Single JSON stdout result after artifact writes | `Prompt: wave3-45` |
| AUD-181 | Fixed | Format-independent observation outcome exit status | `Prompt: wave3-45` |

## Changed files

- `packages/cli/src/commands/{alerts,basis,holders,label,lag,liqalert,page}.ts`,
  `packages/cli/src/holders.ts`.
- `packages/cli/test/{alerts,basis-series,holders,label-audit,label-export,lag}.test.ts`,
  `packages/cli/test/output-contract.synthetic.test.ts`,
  `packages/cli/test/fixtures/series-watch.synthetic.ts`.
- `packages/market-intel/{src/full-holders.ts,test/full-holders.test.ts}`,
  `packages/solana/src/rpc.ts` (RPC result type only).
- `packages/runner/test/scheduler.test.ts`, `scripts/{serve,serve-args,serve-doc}.mjs`.
- `docs/commands.{json,md}`, `docs/serve-flags.{json,md}`, `docs/serve.md`.
- Audit status rows and generated inventory, generated counts/package
  documentation and frontier registry, handoff index and this handoff.

No runtime dependency or lockfile change; no pricing decision, signing,
transaction construction, live provider calls, UI changes, protected paths
or protected region modifications.

## Verification

Before counts from [prompt 44](wave3-44-cli-exact-inputs.md). The 8 TODO
conversions and 11 new registrations yield 19 additional passing tests.
Targeted holder regressions 13/13 passed, Solana and market-intel
146 registered / 144 passed / 2 existing TODO / 0 fail; label/alert
35 / 33 / 2 / 0; basis/lag and related shape tests 30/30 passed;
serve/page/liqalert 5/5 passed. New tests use offline inputs only, including
scripted fetch responses and fake clocks. No existing check changed to
skip a test.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,652 / 2,566 / 86 / 0 | 2,663 / 2,585 / 78 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate | 45/45 | 45/45 |

Exact runner verification command (runner-owned fetch omitted):

~~~sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
~~~

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Locked install, build, typecheck, both runtime suites, 19/19 offline E2E
steps and all 45 aggregate gates passed. Protected-region validation
confirmed all 89 regions and 12 whole-path protections. The generated
audit inventory now records 120 fixed, 29 open, 16 partial, 21
document-only and 1 frontier (187 total). A separate workspace count
confirmation also exited 0 with exactly 2,663 registrations, 2,585
passing, 78 TODO, zero failed, cancelled or skipped. `git diff --check`
passed. The runner independently verifies and records the commit.

## STOP notes and open frontier work

No STOP condition encountered in the assigned CLI/holder scope. AUD-069
is recorded as partial globally rather than claiming validation of
out-of-scope non-holder callers (`commands/curve.ts`, `commands/pool.ts`,
`venues/src/onchain-price.ts`, `venues/src/chain-prices.ts`,
`venues/src/bonkswap.ts`). No protected boundary was touched for these
changes. The adjacent earlier AUD-132/133 holder adapter TODO and AUD-010/130
liquidity adapter TODO were not assigned here and remain in the
[frontier TODO registry](../frontier-todos.md), now 169 markers (177 before).
The prior AUD-048 provider region, AUD-126 serve credential regions, F17
KEEP (AUD-016, `571d010`), protected paths and protection records remain
untouched. No new frontier stub required for this scoped work.
Code written and tests passing do not establish independent review or
production readiness.
