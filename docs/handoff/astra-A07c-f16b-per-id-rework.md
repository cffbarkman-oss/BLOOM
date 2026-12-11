# A07c F16 part-two remediation

Date: 2026-12-05

Gate: G8

Disposition: pass-with-limitations — eighteen IDs have offline changes. Two script fixes, one E2E assertion, owner policy and independent review remain outstanding.

| Prior result | Rework |
| --- | --- |
| A07 stopped on the Q03 fee basis. | The existing divisible fee example runs only in an explicit test profile. The public split otherwise calls the recon Q03 fence. |
| A07b stopped at the AUD-044 test contract. | N9 was approved on 5 December. The updated contract denies sellability while distinguishing missing attribution. The remaining eighteen IDs received individual dispositions. |

| Finding | Local disposition |
| --- | --- |
| AUD-044 | Unattributed custom errors remain high severity and unsellable. Sol owns the E2E truthiness assertion. |
| AUD-048 | Separate fee subtotal and payer-aware native-funded requirement, including ExactOut maximum input. |
| AUD-049 | A single write attempt returns unknown on transport ambiguity. F4 retains exposure. Replacement policy awaits N1. |
| AUD-050 | Explicit test profile characterizes the existing split. All other profiles refuse pending Q03. |
| AUD-073 | Decimal strings are required at both the TypeScript and runtime SOL conversion boundaries. |
| AUD-086 | Validated key metadata, detached scopes and fixed-width digest comparison. |
| AUD-087 | Prune expired challenges on issue, confirm, snapshot and recovery. |
| AUD-099 | Assign separate pool and receiver inventories and verify both against input. |
| AUD-102 | Share the inclusive last-valid height and display missing bounds as unknown. |
| AUD-103 | Label slippage in maximum input or minimum output base units with the corresponding mint. |
| AUD-104 | Wallet compatibility and instruction encoders require exact decoded public-key width. |
| AUD-105 | Bound discrete schedule previews and validate integral rates and period counts. Production economics await Q03. |
| AUD-110 | An omitted verification clock reads current Unix seconds. |
| AUD-111 | Reject invalid observation duration, nonfinite usage and unsupported signature counts. |
| AUD-112 | Use centi-bps names and preserve the one-million denominator and integer rebates. |
| AUD-114 | A Sol prompt must change scripts/verify-chain.mjs to persist only allowlisted evidence. |
| AUD-126 | A Sol prompt must change scripts/serve.mjs to remove credential output. |
| AUD-149 | Report malformed event layout and continue decoding subsequent events. |
| AUD-168 | Only schedule backoff between remaining read attempts. |
| AUD-183 | Authenticate domain, chat, unique issuance and bounded time window. Activation awaits Q02 and external review. |

decision-needed: Q02 Which wallet binding model may operate after independent authorization review?

decision-needed: Q03 Which fee basis, residual recipient and schedule may be used outside characterization?

decision-needed: N1 What authoritative evidence permits replacement after an ambiguous submission?

blocked: needs a Sol prompt to change scripts/e2e.mjs for AUD-044. Replace its truthiness assertion with explicit unattributed, high-severity and unsellable assertions.

blocked: needs a Sol prompt to change scripts/verify-chain.mjs for AUD-114. Require a reviewed evidence-field allowlist and an offline redaction test.

blocked: needs a Sol prompt to change scripts/serve.mjs for AUD-126. Remove routine credential printing and verify captured startup output.

blocked: G8 needs Sol review of each protected region and the AUD-044 semantics, plus independent external auth review of binding persistence, concurrent consumption and restart replay. The runner owns post-commit verification.

Assumptions-invoked: ASSUME-Q02-EXTERNAL-WALLET, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q06-UNASSIGNED, ASSUME-Q08-ACID-STORE

## Test contracts and files

The named AUD-044 test previously asserted that an untraced custom error was a honeypot. It now asserts the literal unattributed state, an explicit false sellability flag, the original revert verdict, custom-code detail, high severity and an unattributed sentence. A separate direct SPL program failure requires matching program, top-level instruction index and runtime failure code. Nested calls remain unattributed.

The SOL conversion test now supplies the same 1.25 value as an exact decimal string. Its bigint assertion is identical. The prior numeric-semantics TODO now requires a runtime refusal for numeric input. Cashback tests now use centi-bps field names with the original numerical assertions. Existing binding and fee tests explicitly select the test profile. These tests use injected clocks and transports, ephemeral test identities and local storage. No new key, seed or signed fixture was persisted.

The exact recon source, test and manifest paths are in the A07c entries of commit-scope.json. The frontier-reconcile test exercises an unresolved F4 journal across restart. WAVE2-STATUS.md records all twenty IDs. regressions.json maps fixed and partial rows to compiled tests. AUTH-THREATS.md and the recon binding and cashback guides describe the revised contracts. Protected-change rows cover the registered scopes. Generated counts, fence inventory and frontier and audit registers accompany these changes.

Evidence is offline and synthetic in the test profile, including the F4 journal, native-balance estimate and fee arithmetic. The watcher test also reuses an existing captured event. No provider qualification, devnet transaction, G8 approval or funds movement was observed. No additional randomized seed was selected.

## Verification

Baseline from A06c was 3,908 workspace tests, 3,773 passed and 135 TODO, with 76 system tests passed.

The baseline focused run failed 16 of 17 assertions as expected, including both attribution cases. The passing baseline assertion was the existing exact decimal-string characterization. Isolated checks of AUD-050, AUD-105, AUD-112 and AUD-168 also failed on the original sources and passed on the revised sources. The scope-policy suite exercised stored identities with zero granted scopes and all 16 cases passed. The six added runtime dependencies are existing MIT workspaces, recorded in DEPENDENCIES.md. The frontier integration uses development dependencies only.

The schedule preview caps materialized periods at 100,000 as a computational bound. Q03 still controls fee policy. Missing payer evidence yields an unknown native balance requirement. The replay guard retains message digests and request IDs for the test process. F4 retains the unresolved exposure across journal restart. Outside the test profile the venue refuses before transport.

| Suite | Before | After |
| --- | --- | --- |
| Workspace tests | 3,908 registered / 3,773 pass / 135 TODO / 0 fail | 3,929 registered / 3,795 pass / 134 TODO / 0 fail |
| System tests | 76 pass | 76 pass |

The AUD-073 numeric-input TODO is now a passing refusal test. There were no skipped or cancelled workspace tests.

The required clean install, build, typecheck, workspace tests, system tests, offline E2E and aggregate check exited 0 on Node 22.23.5. All 19 E2E steps and all 64 aggregate gates passed. The protected register contains 39 A07c self rows, and all 50 modified recon files have exact scope exceptions. The full audit regression check resolved 617 distinct passing test references. Post-commit verification belongs to the runner.
