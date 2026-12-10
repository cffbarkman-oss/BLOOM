# Wave 4 — 133: Decoder robustness rework

Date: 2026-12-06 (Stockholm). Entry `8722a4f`, branch
`frontier/round4-sol-2026-12`; changes introduced by `self` (pending runner commit).
The runner owns the single commit and push.

Disposition: pass-with-limitations — clean admission, offline fixed decoder contracts and defensive diagnostics; mutation-fuzz assurance and crash regression artifacts are not delivered.

## Steps and regression evidence

1. Preflight: `node scripts/runner-preflight.mjs` returned `clean worktree`,
   exit 0, with no unknown files before editing. S109's prior dirty-path list
   remains unknown. `scripts/decoder-contracts.mjs --check` is the fixed,
   offline alternative: runs the four new contract suites with an overall
   subprocess timeout; no corpus or output files. No failing-first runtime
   test for a new convenience command; its suites are directly registered
   under the existing `npm test` globs. `docs/decoder-fuzzing.md` describes
   admission, scope and usage.
2. The new files `packages/pumpfun/test/decoder-contracts.synthetic.test.ts`,
   `packages/pumpswap/test/decoder-contracts.synthetic.test.ts`,
   `packages/bags/test/decoder-contracts.synthetic.test.ts` and
   `packages/indexer/test/decoder-contracts.synthetic.test.ts` cover normal
   fixture layouts, typed refusals, observation attribution and
   missing-data diagnostics. See package evidence below. No new on-chain
   verification or encoder introduced.
3. The fixed tests run as part of ordinary `npm test`; the focused command
   runs only them. No 2,000/200,000-case mutation workload or artificial
   case-count padding. Overall check deadline is not a per-input proof.
4. No generated corpus or crash fixture. Read-only fixture input and
   in-memory synthetic data; no test-created working files. No crash
   discovered by the covered fixed contracts; untested inputs remain unknown.
5. `docs/decoder-fuzzing.md` records admission, methods, coverage and
   limitations. A failing-first test for prose is not applicable.

### Bags/Meteora

Suite `Bags/Meteora fixed offline decoder contracts (not fuzzing)`:

- `preserves DAMM recorded account bytes and fields across full, prefix and offset views`
- `preserves DBC recorded account bytes and fields across full, prefix and offset views`
- `recognizes the shared swap tag without asserting a program identity`
- `returns fixture-bound DBC migration identities or explicit unsupported observations`
- `returns fixture-bound DAMM initialization identities or explicit unsupported observations`

42 fixed invocations of five exports. Existing independent golden layout
assertions are unchanged. Input immutability and byte-view consistency
checked. Existing implementation passes; a failing-first test is not
applicable to the added contract coverage where no defect was established.
Package check: 31 registered, 30 passed, 1 unchanged TODO, 0 failed.
No encoder in scope.

### Indexer

Suite `synthetic indexer decoder contract`:

- `passes a complete observation to the injected decoder and preserves its result`
- `reports the missing observation time without calling the decoder or inventing an event`
- `keeps missing metadata, failed transactions, and absent decoder evidence distinct`

Failing-first: 2 pass, 1 fail (missing-time reason absent). The fix in
`packages/indexer/src/indexer.ts` records `missing-block-time` in the
unclassified reasons counter; refusal and existing event behavior unchanged.
Final package check: 24 registered, 24 passed, 0 TODO, 0 failed. Indexer
has no standalone log/transaction decoder or encoder; it delegates to a
typed decoder and the source label is caller-supplied.

### Pump.fun and PumpSwap

Suite `synthetic pump.fun decoder contracts`:
- `decodes complete recorded and synthetic layouts consistently across byte views`
- `reports typed refusals for empty and incomplete account records`
- `reports event decoder errors for ordinary incomplete event records`
- `keeps missing invocation context distinct from a decoded event`

Suite `synthetic PumpSwap decoder contracts`:
- `decodes complete recorded layouts consistently across byte views`
- `reports a typed refusal for empty or incomplete pool records`
- `reports event decoder errors for ordinary incomplete event records`
- `keeps missing invocation context distinct from a decoded swap`

Failing-first focused run: 8 registered, 5 pass, 3 fail (ordinary incomplete
event error classification in both packages and incomplete pool error
classification). `packages/pumpfun/src/events.ts` and
`packages/pumpswap/src/events.ts` normalize range failures from checked
reads into `EventDecodeError` with original diagnostic and cause.
`packages/pumpswap/src/pool.ts` returns `PoolDecodeError` for a missing
required prefix, retaining buffer-underflow diagnostic wording. Typed
refusals are at least as fail-closed; no existing test expectations changed.
Combined final package checks: 168 registered, 166 pass, 2 unchanged TODO,
0 fail. No matching account/event encoder exists; shape-only decoders do
not authenticate an on-chain owner. Existing v3/FeeConfig and CPI frame
contracts remain in the ordinary suite.

## Unresolved items

blocked: mutation-based crash search and targeted input generation (steps 1–2) — fixed offline contract coverage is delivered instead; reviewed independent aggregate assessment of decoder coverage and remediation would address the missing assurance. The specified root fixtures corpus is absent; the package-local fixture provenance is retained.

blocked: 2,000/200,000 mutation case workload and per-input bounded-time assurance (steps 2–3) — no `BARK_FUZZ_LONG` mode or arbitrary-input guarantee. Independent aggregate workload and resource-bound evidence would address these unmeasured properties.

blocked: minimized crash artifacts (step 4) — no automated crash campaign or minimized payloads provided. No new crash fixture was indicated by the fixed suite. Reviewed defensive remediation and non-sensitive verification results would address any outstanding defects identified independently.

## Scope, registers and gates to register after rebase

No audit IDs closed or independent gates promoted; all previous owner
and reviewer holds remain. No existing tests skipped, removed or weakened,
no new runtime dependencies, no changed protected regions, no funds,
transaction building, network calls or live chain evidence. New grouped
`describe` cases use the existing test globs, like S132. Existing source
count generator counts standalone declarations separately from runtime
leaf cases; no architecture edit needed. After rebase, retain the focused
`node scripts/decoder-contracts.mjs --check` command as an optional local
contract check, with the constituent suites in `npm test`; no additional
aggregate gate registration is needed.

## Verification

Baseline: S132 handoff (`8722a4f`). Focused contract check completed:
16 registered, 16 pass,
0 TODO, 0 fail. Workspace runtime and aggregate verification completed.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4231 / 4092 / 139 / 0 | 4247 / 4108 / 139 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Exact runner command (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Final exact command: exit 0 (Node v22.23.5). Locked install, build,
typecheck, workspace and system tests, offline E2E and all 73 aggregate
gates passed. Focused command `node scripts/decoder-contracts.mjs --check`
passed 16/16. Logs are outside the checkout.

The aggregate reran unit and system checks. Protection, source-policy,
commit-scope and secret-scan gates passed. No new generated test corpus
or unexpected worktree changes remain. The runner owns the post-commit
verification.
