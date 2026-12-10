# Wave 3 — 40: Function-scoped protected regions

Date: 2026-12-04

Branch: `build/wave3-2026-12`, starting commit `245cc88`. Initial tree
clean. The runner owns the one commit (`Prompt: wave3-40`) and push;
no Git writes were attempted.

## Steps completed

1. **Baseline.** [Protected regions](../audit/protected-regions.json)
   records 89 uniquely named source regions covering all 41 catalog
   entries with `moneyMoving: true` (including every cited source,
   test and documentation file). Old audit line numbers were resolved
   against current symbols. Whole-path digests separately retain all
   12 package/directory/file constraints, including the empty apps and
   frontier-package wildcard scopes. A region's SHA-256 normalizes
   only CRLF to LF; symbol, method, test, branch and exact anchored
   script/document ranges are identified independently of line
   offsets. Whole-path digests bind sorted nonignored tracked and
   prospective file names and raw bytes. The runner's scope rule
   remains authoritative; the gate is not permission to change
   protected logic. F17 (AUD-016, retained `571d010`) is unchanged.
2. **Gate.** `node scripts/check-protected.mjs` checks unique
   selectors, all money-moving finding/file mappings, required
   whole-path scopes and matching digests. A changed digest fails
   unless [protected-changes.md](../audit/protected-changes.md) records
   the exact region/new hash, an existing commit, a nonempty reason
   and `frontier review: pending`. Missing/ambiguous regions and
   malformed approvals fail closed. No exception rows were added.
   Five synthetic fixture tests cover adjacent changes, whitespace
   normalization, missing/ambiguous selectors, coverage, digest-bound
   exceptions, whole-scope changes and relocatable named selectors.
   The gate and its tests run in the existing offline CI aggregate;
   verification documents were regenerated. Exact-line secret-scan
   allowlist entries are limited to false positives on the new
   SHA-256 fingerprints and existing test-title metadata.
3. **Pure move.** `main.ts` decreased from 1,528 to 318 lines. Its
   usage, parser, flag/error semantics, RPC construction and dispatch
   ordering/catch boundary remain; its protected `runQuote` and
   entire quote dispatch region match their original source hashes.
   Other command bodies now live in 22 `src/commands/<command>.ts`
   modules with one shared helper/type module. The Jupiter V1
   read-only basis function moved verbatim; the V2 and provider
   files did not change. The 18 copied existing function declarations
   and 22 extracted dispatch block bodies were also compared directly
   against the starting commit and were byte-identical. The command
   reference's flag scan includes nested modules rather than dropping
   their flag coverage. No UI, fee/curve/fill/claim/migration maths,
   transaction building, signing or provider implementation changed.
4. **Snapshot comparison.** The opt-in snapshot mode of
   `scripts/cli-check.mjs` preserves all existing assertions and
   captures each documented command's command-specific `--help`
   (including legacy errors), plus fixture invocations and the
   existing harness cases. A synthetic launcher prevents external
   fetch/websocket activity, pins time and telemetry correlation
   context using the existing logger helper, and supplies empty or
   unavailable responses for live-only commands. No quote execution,
   real keys or network calls. The first attempted comparison exposed
   an unpinned random correlation ID in the unchanged project-index
   route; all other outputs matched. The baseline was rebuilt from
   the starting source and both runs repeated with the same clock,
   request context and absolute fixture directory. No application
   behavior was changed to accommodate the snapshots. The final raw
   before/after JSON captures (argv, stdout, stderr, exit status)
   compared byte-for-byte equal with `cmp`; the fixture directory
   contents also compared equal with `diff -qr`. The
   [synthetic snapshot evidence](../audit/cli-move-snapshot.synthetic.json)
   records the equal raw digests and per-case output hashes for 120
   cases covering all 33 documented commands. Only fixture/repo path
   prefixes are substituted in the portable per-case digests. The
   digest evidence is for the move, not a future prohibition on
   intentional, separately tested CLI behavior fixes.
5. **Status truth.** Appended a scope-only section in
   [WAVE2-STATUS](../audit/WAVE2-STATUS.md); retained all historical
   dispositions, source rows and commit references, and the generated
   catalog and [OPEN inventory](../audit/OPEN.md) remain unchanged.

To repeat the synthetic capture, use a fresh absolute fixture directory
and the same directory path on the two builds (move the first run's
fixture directory aside before repeating):

```sh
node --import ./scripts/cli-snapshot.synthetic.mjs scripts/cli-check.mjs --snapshot /tmp/bark-wave3-40-fixtures /tmp/cli-before.synthetic.json
# Rebuild and run at the same fixture path with output /tmp/cli-after.synthetic.json.
cmp /tmp/cli-before.synthetic.json.raw /tmp/cli-after.synthetic.json.raw
```

## Audit disposition

No finding was newly fixed. Each table row retains the catalog's
pre-prompt status and last recorded commit; an em dash denotes no
recorded fix commit. The scope change itself is identified by the
runner trailer `Prompt: wave3-40`. The catalog links every remaining
money-moving ID to its historical disposition; this prompt preserves
all their regions and adds no closure. Eligible work below remains
subject to the scope rule and the F16/further frontier restrictions.

| Audit ID | Status | Last recorded commit | Reason / remaining eligible scope |
| --- | --- | --- | --- |
| AUD-069 | Open | — | Account-read validation in curve, pool and holders modules is no longer file-blocked. |
| AUD-089 | Open | — | Label writer validation unblocked. |
| AUD-096 | Open | — | Alert preview output validation unblocked. |
| AUD-141 | Partial | 7498586 | Read-only holder coverage propagation unblocked. |
| AUD-146 | Partial | 7498586 | Basis read observation/coverage wiring unblocked; no Jupiter order changes. |
| AUD-147 | Open | — | Label input validation unblocked. |
| AUD-165 | Open | — | Lag current observation adapter unblocked. |
| AUD-172 | Open | — | Page read input/observation validation unblocked; no authoritative curve/fee maths. |
| AUD-173 | Open | — | CLI fill-input validation unblocked; no fill/PnL calculations. |
| AUD-174 | Open | — | Liquidity baseline file handling unblocked. |
| AUD-180 | Open | — | Page JSON output contract unblocked. |
| AUD-181 | Open | — | Liquidity CLI exit status unblocked. |
| AUD-071 | Open | — | Partial unblocking: subscribe/unsubscribe outside protected regions; acknowledgement handling overlaps AUD-149 in handleMessage and remains F16. |
| AUD-097 | Partial | 7498586 | Serve startup validation outside AUD-126 ranges unblocked. |
| AUD-185 | Open | — | Serve read-only venue snapshot integration outside AUD-126 ranges unblocked. |
| AUD-010 | Partial | bbcc18f | Read-only liquidity CLI integration eligible. |
| AUD-021 | Partial | b114359 | Read-only denomination provenance adapter eligible; computation remains restricted. |
| AUD-030 | Partial | bbcc18f | Label export path validation eligible. |
| AUD-033 | Partial | b114359 | Read-only capture/leaderboard JSON adapters eligible; quote remains protected. |
| AUD-053 | Partial | bbcc18f | Read-only import validation eligible; FIFO and valuation maths remain restricted. |
| AUD-064 | Partial | b114359 | Read-only CLI reporting validation eligible. |
| AUD-066 | Partial | bbcc18f | Read-only alert dry-run adapter eligible. |
| AUD-113 | Partial | de8cb41 | Read-only CLI error diagnostics eligible; shared HTTP protected, F16. |
| AUD-130 | Partial | bbcc18f | Read-only liquidity/venue identity diagnostics eligible. |
| AUD-132 | Partial | bbcc18f | Read-only holder identity integration eligible. |
| AUD-133 | Partial | bbcc18f | Read-only holder input validation eligible. |
| AUD-134 | Partial | bbcc18f | Read-only CLI label diagnostics eligible. |
| AUD-153 | Partial | bbcc18f | Read-only alert replay adapter eligible. |
| AUD-164 | Partial | de8cb41 | Read-only CLI cancellation wiring eligible; protected provider internals remain F16. |
| AUD-048 | Document-only | — | F16; V2 order parser/rendering and runQuote/dispatch protected; hashes unchanged. |
| AUD-102 | Open | — | F16; provider expiry boundaries unchanged. |
| AUD-103 | Open | — | F16; provider quote rendering unchanged. |
| AUD-126 | Open | — | F16; credential issuance/display ranges unchanged. |
| AUD-149 | Open | — | F16; watcher and websocket dispatch method regions unchanged. |
| AUD-068 | Open | — | F16; watcher provenance overlaps protected regions. |
| AUD-016 | Frontier | d008e1b | F17 retained; original AUD-016 commit 571d010 remains; frontier review pending. |

Existing [frontier TODO registry](../frontier-todos.md) and TODO tests
remain in place. No new frontier action or implementation stub was
needed for this mechanical move. Existing F16 deferrals are not
removed; historical status truth is retained.

## Files changed

- `packages/cli/src/main.ts`, new `packages/cli/src/commands/`
  (alerts, basis, believe, capture, curve, demo, holders, label, lag,
  launchlab, leaderboard, liqalert, moonshot, origin, page, pnlcard,
  pool, prices, resolve, risk, sentiment, shared, watch).
- `scripts/check-protected.mjs`, `scripts/check-protected.synthetic.test.mjs`,
  `scripts/check-all.mjs`, `scripts/commands-doc.mjs`,
  `scripts/cli-check.mjs`, `scripts/cli-snapshot.synthetic.mjs`.
- `docs/audit/protected-regions.json`, `docs/audit/protected-changes.md`,
  `docs/audit/cli-move-snapshot.synthetic.json`, `docs/audit/WAVE2-STATUS.md`,
  `config/secret-scan-allowlist.json`.
- `docs/verification.json`, generated `docs/verification.md`, generated
  `docs/handoff/INDEX.md`, this handoff.

No other moneyMoving file or whole protected path was changed.
No dependencies, lockfile, existing tests, or package interfaces
were removed, weakened, skipped or changed in expectation.

## Verification

Baseline from [prompt 39](wave3-39-audit-status-truth.md); no workspace
runtime test declarations changed. New integrity regression tests
run as script-gate tests. Both 120-case CLI snapshots matched.
The original CLI harness assertions run unchanged in normal mode.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,582 / 2,496 / 86 / 0 | 2,582 / 2,496 / 86 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| New protected-region script tests | 0 / 0 / 0 / 0 | 5 / 5 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 41/41 | 42/42 |

Final runner command (without the runner-owned fetch):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final command: exit 0.** Install, build, typecheck, all workspace
and system tests, 19/19 offline E2E steps and all 42 aggregate gates
passed on Node v22.23.5 / npm 10.9.9. Both workspace and system
summaries report zero skipped or cancelled tests; the 86 explicit
workspace TODOs remain. Targeted CLI runtime tests also passed
(185 registered / 165 pass / 20 TODO / 0 fail). The final protected
inventory confirms that `packages/cli/src/main.ts` is the only
moneyMoving-cited file changed and no absolutely protected paths
were touched. `git diff --check` passed.

## STOP notes

No protected textual change was needed, and the fully controlled
before/after snapshots are identical. No STOP condition encountered.
Existing overlaps (e.g. AUD-071 acknowledgement handling) remain
frontier restricted, not new implementation work in this prompt.
Code written and tests passing do not establish independent review or
production readiness.
