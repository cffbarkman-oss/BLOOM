# Wave 3 — 44: Exact CLI imports and baseline preservation

Date: 2026-12-04

Branch: `build/wave3-2026-12`; starting commit `c8878f5`, clean at
entry. The runner owns the one commit and push (`Prompt: wave3-44`).
No Git writes attempted.

## Steps completed

1. **Regression first.** Read the handoff index, preceding scope/status
   handoffs, each audit finding and both status tables, and queried
   finding-specific Git history. None of the three findings had a
   recorded fix. Added offline synthetic regressions at the CLI and
   read-model boundaries, initially reproducing the validation errors
   and the unintended baseline replacement. One test-only type error
   in the launch fixture's dynamic overrides was corrected before the
   successful shared red build. The focused pre-fix results were:
   - AUD-172: 20 registered, 16 pass, 4 fail, including the unsafe
     numeric amount, absent raise, wrong type and composer guards.
   - AUD-173: 12 registered, 2 pass, 10 fail, including both import
     commands and the calculator direction guard.
   - AUD-174: 7 registered, 0 pass, 7 fail; the torn state with no
     reading was overwritten. Additional edge cases were added after
     the original red run.
   - Two additional CLI numeric-token tests failed before the source
     spelling check, despite the safe-integer check after JSON decoding.
2. **Exact input boundary.** Shared `parseExactAmount` in the CLI
   checks declared decimal precision and nonnegative decimal syntax
   before using Solana's existing exact **string** parser. Both
   file formats already specify integer base units (decimals=0).
   Exact quoted strings preserve bigint precision; legacy numeric
   values must be plain nonnegative decimal integer tokens in the
   safe range. A validation-only shadow parse quotes number tokens
   while preserving quoted strings, so fractional literals that
   round to safe integers during JSON decoding are also refused.
   This works without newer Node-specific reviver APIs. Nonzero
   decimal scales require strings. No shared unit conversion change
   (AUD-073 remains F16).
3. **AUD-172.** Require a positive target; validate raised amount and
   reserve BPS if supplied. Omitted raised evidence produces
   `phase: unavailable` (text and JSON), with launch phase still in
   the missing list; explicit zero remains a known zero. No config
   retains the prior no-phase contract. Missing reserve evidence is
   not assigned a zero default. The full typed tokenpage composer
   validates its required launch observations before the unchanged
   read-only phase comparison. No launch package changes.
4. **AUD-173.** Shared whole-file validation for both CLI fill imports:
   exact positive base/nonnegative quote, nonempty ID/wallet/mint,
   direction explicitly buy or sell, finite nonnegative timestamp
   within safe numeric range, and valid optional order/identity
   metadata. A malformed row rejects the entire file with exit 2
   and its physical line/field, with no partial ranking or card.
   Direct calculator input checks direction before existing
   processing. FIFO, ordering, cost and PnL computation unchanged.
5. **AUD-174.** Shared locked load distinguishes missing, valid,
   unreadable and partial persisted state. Invalid root, malformed
   rows and explicitly invalid peak values are not silently treated
   as valid; legacy absent peak support remains. Both entry points
   diagnose `baseline unreadable` and refuse replacement by default.
   Explicit `--recover-baseline` permits salvaging valid rows; only
   after an accepted observation may staged new state replace the
   original, after preserving its original bytes in a unique sibling
   recovery archive and reporting the location. A read I/O failure
   is not recoverable by resetting. No accepted observation means
   no file creation, replacement or quarantine. Existing lock and
   cooldown behavior retained; existing no-pair exit behavior remains
   scope for AUD-181. Ambiguous missing/flag-shaped recovery option
   arguments are refused rather than authorizing replacement.
6. **Docs and status.** Updated the launch and liquidity contracts
   and CLI command metadata, regenerated CLI docs and gate-checked
   audit inventory and counts. Appended three local fixed rows to
   [WAVE2-STATUS](../audit/WAVE2-STATUS.md); historical FIX-STATUS
   remains unchanged. The regenerated inventory is 111 fixed, 36
   open, 18 partial, 21 document-only and 1 frontier (187 total).

No existing test skipped, removed, weakened or changed in expectation.

## Audit disposition

| ID | Status | Reason | Commit |
| --- | --- | --- | --- |
| AUD-172 | Fixed | Exact launch input validation; missing raise reported unavailable; complete page composer guards | `Prompt: wave3-44` |
| AUD-173 | Fixed | Shared checked fill import and enum guard before unchanged calculation | `Prompt: wave3-44` |
| AUD-174 | Fixed | Locked preservation with explicit, observation-gated recovery and byte-for-byte archive | `Prompt: wave3-44` |

## Files changed

- `packages/cli/src/exact-amount.ts`, `packages/cli/src/chart-page.ts`,
  `packages/cli/src/main.ts`, `packages/cli/src/commands/{page,fill-input,leaderboard,pnlcard,liqalert}.ts`.
- `packages/cli/test/{exact-amount,launch-config,fill-input,liquidity-state-preservation}.synthetic.test.ts`.
- `packages/tokenpage/{src/page.ts,test/page.test.ts}`,
  `packages/pnl/{src/pnl.ts,test/fill-input.synthetic.test.ts}`.
- `packages/alerts/src/{liquidity-watch,liquidity-state-file}.ts`,
  `packages/alerts/test/liquidity-watch.test.ts`,
  `scripts/liquidity-watch.mjs`.
- `docs/commands.json`, generated `docs/commands.md`,
  `docs/token-page-cli.md`, `docs/recon/liquidity-drop-alert.md`.
- Audit status rows and generated inventory, generated counts/package
  index/claims and project documentation, handoff index and this handoff.

No dependency or lockfile changes, protected region or path changes,
money-moving code, on-chain actions, or UI changes.

## Verification

Baseline from [prompt 43](wave3-43-server-surface-tokenpage.md).
Added 34 runtime registrations: four shared parser cases, six
AUD-172 cases, thirteen AUD-173 cases and eleven AUD-174 cases.
Generated source declaration count increased from 2,606 to 2,630
(ten additional runtime registrations inside the dual-command loop,
not matched by the top-level declaration counter).
Focused regressions and affected CLI/PnL/tokenpage/alerts package
tests passed. The final count combines the prior workspace
registration count with the new registrations; no old registration
was removed or changed to a TODO/skip.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,618 / 2,532 / 86 / 0 | 2,652 / 2,566 / 86 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate | 45/45 | 45/45 |

Exact runner verification command (without runner-owned fetch):

~~~sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
~~~

**Final full verification: exit 0.** On Node v22.23.5 / npm 10.9.9,
locked install, build, typecheck, the complete workspace and system
suites, 19/19 offline E2E steps and all 45 aggregate gates passed.
The aggregate includes a second full runtime suite. The protected
regions check validated all 89 regions and 12 whole-path protections,
and the existing frontier registry remains unchanged.
`git diff --check` passed. The runner independently verifies and
records the commit.

## STOP notes and open frontier work

No STOP condition encountered in implementation. No new frontier
stub or TODO test required. Existing [frontier TODO registry](../frontier-todos.md)
and [F13 independent review](../frontier/README.md#f13-independent-security-review)
remain open. AUD-073's shared numeric conversion is not changed; F17
KEEP (AUD-016, `571d010`), protected paths and protection records are
untouched. Code written and tests passing do not establish independent
review or production readiness.
