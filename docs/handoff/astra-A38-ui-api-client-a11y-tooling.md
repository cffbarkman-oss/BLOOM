# A38 · Contract-backed release screens and accessibility checks

Date: 2026-12-06

Gate: G9
Disposition: pass-with-limitations — synthetic contract and browser coverage is implemented. Independent static and human accessibility reviews remain open.
Assumptions-invoked: ASSUME-Q13-NIGHT-ORCHARD-DARK

| Earlier result | A38 handling |
| --- | --- |
| A19b and A20b passed on fixed local fixtures, with independent G9 review outstanding. | The interactive preview now uses the generated client and the wave4-106 host. Fixed archive inputs continue to exercise the original visual and journey assertions. |
| A26 required a bound synthetic envelope. | The loopback adapter binds the contract bytes to the request path and query, scenario and test profile. The client checks these before OpenAPI validation. |

All 10 R1 and 11 R2 screen operations are covered. Contract errors withhold records. Selection and read scopes stay in memory. A standalone frame has no synthetic partner grant. A separate contract probe supplies the fictional partner Origin. The public workspace export and the non-test contract preview remain owner-gated.

IBM Equal Access 4.0.35 runs locally inside the Chromium tests. Confirmed violations fail the scan. Human-only and potential findings require independent assessment. Tests guard the browser request surface and exercise keyboard access to the pending disclosures. Existing test expectations and snapshot hashes are unchanged.

blocked: needs a Sol prompt to change scripts/dev-server.mjs or extend the R2-10 read model. R2-10 supplies the current listing and appeal availability. Displaying an archived requester’s dated listing and appeal history requires a requester-bound fixture and the dated decision and appeal fields on the dev host. OpenAPI defines GET /v1/listing/requests/{requestId}, but wave4-106 only serves release view routes. Its fixed regression remains in the archive suite.
blocked: Independent G9 static review requires a later Sol review of the changed client, UI and tests.
blocked: Human G9 review requires assistive-technology and risk-comprehension evidence from an independent human reviewer.

Evidence is synthetic, profile test. No chain access, transaction, funded account or qualification evidence. The dev server uses its deterministic in-memory scenarios. No new random seed was introduced. Archived display property seeds are 20261203, 42 and 314159.

Implementation and tests are under apps/web. The release-view docs and web README describe the runtime and tests. The dependency register and generated licence, package, count, handoff and frontier registers track this change.

## Verification

| Suite | Before registered / passed / TODO | After registered / passed / TODO |
| --- | --- | --- |
| Workspace runtime | 4043 / 3908 / 135 | 4045 / 3910 / 135 |
| System | 79 / 79 / 0 | 79 / 79 / 0 |
| Web Node | 18 / 18 / 0 | 20 / 20 / 0 |
| Web Chromium | 9 / 9 / 0 | 10 / 10 / 0 |

The Chromium suite covers 21 screens across 21 read selections and the compliance-pending contract scenario. It also checks creation, buy, sell, claim, recovery and non-binding route inspection and scoped paper receipts by keyboard. The nine archive regressions still use their original assertions and hashes. The local browser command uses the A18 Chromium shell, its extracted libraries and DejaVu font configuration.

The contract tests cover each generated screen operation, rejection of changed DTOs and provenance, and refusal of POST requests. Non-test profile probes exit before opening the contract listener. The preview bundle excludes the archived discovery records, case record, lifecycle examples and transfer witness. The assumption row describes the new preview. The fixed archive harness continues to invoke the existing A19b/A20b assumptions.

Protected scope: whole:apps/web/, self, independent review pending. The privacy map classifies the contract adapter and transient screen state as nonstore. No audit finding is reclosed. The runner owns post-commit verification.

Earlier full runs stopped at a prose false positive in the secret scan and a protected digest taken while the UI was still changing. The documentation was reworded and the final UI digest was registered. A focused rerun passed all 38 gates from protected-regions onward. The final Chromium run passed all 10 tests, including the complete contract accessibility matrix and paper receipt journey.

The runner verification command is:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The opt-in UI verification command is `BARK_FRONTIER_PROFILE=test npm run test:browser -w @bark/web`.

Final clean verification exited 0 on Node 22.23.5. All 19 offline end-to-end steps and all 69 aggregate gates passed. The runtime and browser counts above are from passing runs with zero failures.

The runner's first verification stopped at workspace test 2668 in `@bark/projection`. Its synthetic RPC retry test observed an interval below the asserted lower bound. The log did not identify which interval failed. The same test passed on a focused rerun with its original timing assertion. The fix attempt made no changes to projection or to test expectations.

On the clean fix-attempt rerun, test 2668 also passed in the full workspace suite (3,910 passed, 135 TODO). All 79 system tests, 19 offline end-to-end steps and 10 opt-in Chromium tests passed. The original timing failure remains unexplained.
