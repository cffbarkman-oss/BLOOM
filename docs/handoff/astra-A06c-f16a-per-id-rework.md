# A06c execution and order audit remediation

Date: 2026-12-05

Gate: G8 (G1b for F17)

Disposition: pass-with-limitations — sixteen findings have local fixes and four have partial dispositions. Replacement, Q14 planners, mandatory keeper freshness and independent qualification remain open.

| Earlier result | Treatment |
| --- | --- |
| A06 stopped at the submitted-order absence receipt. | Missing evidence keeps the order pollable and blocks replacement indefinitely. |
| A06b was skipped. The runner log is unavailable. The recon import boundary, expiry assertion and approval provenance were possible causes. | The implementation imports the S86 recon fence, strengthens the expiry regression and records exact file exceptions and S83/S85 self rows. |

## Audit results

| AUD | Local result and regression evidence |
| --- | --- |
| 006 | Null lookups at heights 19 and 21 preserve the unknown state. A processed observation at 20 followed by finality at 21 lands after the expiry sweep. |
| 007 | Failed registration, transition or rename leaves the last published record intact. An ambiguous acknowledgement fences further writes until recovery. |
| 008 | A request returns a generation token. An old response cannot fill a new request in either delivery order. |
| 009 | Restart restores duplicate protection and polling. Legacy expiry histories showing submission resume reconciliation. |
| 040 | Excess debit is reported in exact input units even when output is also short. |
| 041 | Copy configuration and both sizing modes refuse at their Q14 entry points. |
| 042 | Sniper configuration, all three multi-buy distributions and migration planning refuse at their Q14 entry points. |
| 045 | Expiry takes priority over trailing state and price availability. |
| 046 | Nonpositive and nonfinite prices preserve the last valid high-water mark. Invalid recovered high-water values inhibit firing. |
| 047 | A snapshot retains the observation time and slot. Order admission requires an age limit for price and trailing triggers. Both evaluators check an explicit limit. Legacy offline replay still permits an omitted limit. |
| 052 | Validator checks finite positive trigger prices, integral basis points, fee sign and order lifetime. |
| 100 | A DCA plan needs one or more base units per tranche. |
| 101 | The maximum displayed slippage rounds upward using bigint arithmetic. |
| 106 | The adapter declares migration unsupported and reports graduation separately. |
| 151 | A provisional error remains pollable and can reconcile to confirmed success. |
| 152 | Caller-owned, reconciler and file-store histories are detached. |
| 157 | Repeated equivalent observations preserve history, update time and save count. |
| 158 | Torn JSON, invalid root types or malformed rows mark storage incomplete and refuse reconciliation and writes. |
| 159 | A mint-specific graduation requires matching mint identity. |
| 160 | Unknown, nonintegral or inconsistent clock and height evidence fails gate evaluation. |

The F17 verdict on 571d010 is **keep**. Both delivery permutations reproduce the same selected trade. A missing transaction position remains an ordering uncertainty. [F17 review](../audit/F17-REVIEW.md)

decision-needed: N1 When may a submitted but unseen order be replaced? Charlie must define acceptable F4 absence evidence.

decision-needed: Q14 Should copy trading and sniper code stay disabled or be deleted? Charlie must decide the disposition of both paths.

blocked: needs a Sol prompt to change scripts/e2e.mjs for AUD-047. Its stored-price replay requires a fire without an age limit. Migrate that caller and packages/integration/src/scenario.ts to explicit synthetic freshness limits, then require a limit on every price decision.

blocked: G8 needs Sol review of the 23 changed protected regions and an external or human frontier security signature. Synthetic tests exercise the offline models only.

blocked: G1b needs independent acceptance of the keeper-facing replay review.

Assumptions-invoked: none

ASSUME-Q14-OFF is applicable. The unconditional recon refusal consumes no assumption and selects no owner decision. Evidence uses deterministic synthetic inputs in the test profile with no random seed. Temporary stores exercise file mechanics. No devnet transaction evidence is available. The runner owns the commit and post-commit verification.

## Files and test contracts

The implementation and tests are in execution, orderentry, orders and runner. The exact recon file list is in the A06c entries of commit-scope.json. WAVE2-STATUS.md records one row per finding. regressions.json maps each row to executable tests. The change includes protected digests, the execution dependency and TypeScript reference, the lockfile, execution and order-store documentation, the F17 review and generated registers. The privacy inventory retains its execution group for the three affected storage files. Its reviewed digests cover the same local order histories and quote-entry state. The fence inventory lists all five Q14 sites. The frontier-status generator now recognizes owner question N1 directly and tests rejection of out-of-range N IDs.

| Existing assertion | New contract |
| --- | --- |
| A null poll returned pending before the deadline and expired afterward. | Both polls return unknown-pending-reconciliation. The record has replaceable false and remains in flight. |
| Copy configuration returned validation results, fixed sizing proposed 0.1 SOL, proportional sizing computed or refused, and fee ceilings returned reasons. | The same valid and invalid inputs must raise FrontierPendingError for Q14 at the exact configuration or planning site. |
| Sniper configuration returned validation results. Equal, split and custom distributions returned amounts, warnings or validation errors. Migration policy returned buy or skip. | Each original input must raise the typed Q14 refusal at its own entry point, before arithmetic or policy evaluation. |
| An empty market snapshot contained only evaluation time. | The exact empty snapshot also declares migration unsupported. Price and last event remain absent. |

The quote-entry tests pass their originating generation to the completion method. Their existing status, expiry and signing assertions remain intact.

## Verification

Baseline at 3fc9af8 from the A03c handoff: 3,884 workspace tests, 3,749 passed, 135 TODO, zero failures. System baseline 76 passed.

The focused execution, orderentry, orders and runner suites passed 187/187 tests. The 11 copy-trade and sniper refusal tests also passed separately with each test, localnet and devnet profile setting using local fixtures.

| Suite | Before | Final |
| --- | --- | --- |
| Workspace | 3,884 registered, 3,749 passed, 135 TODO | 3,908 registered, 3,773 passed, 135 TODO |
| System | 76 passed | 76 passed |

The clean install, build, typecheck, workspace suite, system suite, offline E2E and aggregate check exited 0 on Node 22.23.5. All 19 E2E steps and all 64 aggregate gates passed. The final workspace rerun recorded zero failures and zero skips. Earlier checks exposed stale generated fence and reviewed storage inventories. Both now match the source. The regression map covers all 20 assigned IDs, and the scope register contains exactly the 24 changed recon files.
