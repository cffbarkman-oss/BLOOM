# S100 — Independent review closure of A28–A30

Date: 2026-12-06

Disposition: pass-with-limitations — ten bounded synthetic R3 findings closed, one reopened; wider qualification, owner decisions and an independent review of Sol-authored changes remain outstanding.

Reviewed HEAD `59a7f8d81c245b5d0eed00c9dcc0bc71984a55a1` as GPT-6.2 Sol, distinct from Astra implementation authorship. A28 `97ed2ee3f195c8357e10d2350160aa1175b53a79`, A29 `3a1c4ce4f777fb8924fbf56ee28a0fad4a0ef462` and A30 `59a7f8d81c245b5d0eed00c9dcc0bc71984a55a1` all present; read each parent diff, prior gate reports, handoffs and reproduction specifications. No gate passes by this review. No owner answer inferred; N8 and N9 stand as recorded decisions. No mainnet, RPC, real funds, keys, signing, sending or new effect path. Only offline synthetic/test read and accounting evidence, source review and loopback GET browser evidence; no native qualification or devnet transaction evidence. No BR-2026-12-01-016 available.

## Steps 1–2 — Per-finding reproduction and review

All eleven Astra-submitted R3 pending-review rows received verdicts against the fix commits. The six Sol-authored S99 pending-review rows are **not independently reviewed by their author's model**. No disputed entries in either register or the three triages. Broader open findings remain unresolved; partial changes were checked without conflating them with full closure.

| Gate | Closed (model review) | Reopened | Open / other unresolved |
| --- | ---: | ---: | ---: |
| G2 | 2 | 0 | 1 |
| G3 | 1 | 0 | 4 |
| G4 | 0 | 0 | 4 |
| G5 | 0 | 0 | 5 |
| G7a | 0 | 0 | 4 |
| G7b | 0 | 0 | 6 |
| G8 | 1 | 0 | 4 |
| G9 | 6 | 1 | 0 |
| G10 | 0 | 0 | 6 |
| G11-frontier | 0 | 0 | 9 |
| **Astra R3 subtotal** | **10** | **1** | **43** |
| Recon (S99, out of independent scope) | 0 | 0 | 6 pending |
| F13-ASTRA (cumulative, previously reviewed) | 11 | 0 | 0 |
| F13-RECON (prior A27 review, unchanged) | 2 | 0 | 0 |

### A28 — G2–G5 (97ed2ee)

- R3-G2-001 **closed**: original finite worksheet, raw/capped witness for both policies; independently transpiled exact archival engine module in memory against unchanged imports, prior reserveStage assertion fails (undefined), current passes.
- R3-G2-003 **closed** for finite design/history/fee/dust witnesses: prior dust request assertion fails, current passes. Original finite history script and G2 boundary worksheet pass; broader reference coverage and provider qualification not inferred.
- R3-G3-005 **closed**: worksheet field names illustrative, independently adapted five Table C branch assertions to typed outcome (all pass). Prior outcome module misses withheld proceeds expense and basis (assertion fails); debit/gross/net controls pass. Current withheld expense separate, empty incurred and reserve recovery retained.
- F13-ASTRA-002 and 008 were already fixed and independently confirmed in S91 and S90, respectively. Repeated original static fenced scripts on their historical parents (`60d420d^`, `3fc9af8^`) and current sources: expected failures before (repeated gas history; missing conflict provenance) and pass after. Current runtime `F13-ASTRA-002 rejects a locally balanced gas reset, missing account, or missing boundary` and `conflict recovery preserves explicit and unknown provenance` pass. Added missing reviewStatus fields, not new closure of wider G4/G3.
- Commands: original fenced scripts from `R3-G2-001.synthetic.repro.md`, `R3-G2-003.synthetic.repro.md`, `G2-boundary-vectors.synthetic.repro.md` passed via `BARK_FRONTIER_PROFILE=test node --input-type=module -`; Table C finite typed assertions 5/5 passed. `BARK_FRONTIER_PROFILE=test node --test packages/frontier-curve/dist/test/review.synthetic.test.js packages/frontier-fees/dist/test/{waterfall,store}.synthetic.test.js packages/frontier-e2e/dist/test/flow.synthetic.test.js packages/frontier-ledger/dist/test/{history,compliance,payment-review,contract}.synthetic.test.js`: 50/50/0/0. Named tests and residual acceptance matrices in [G2](../audit/R3-REVIEW-G2.md), [G3](../audit/R3-REVIEW-G3.md), [G4](../audit/R3-REVIEW-G4.md), [G5](../audit/R3-REVIEW-G5.md).

### A29 — G7a, G7b, G8 (3a1c4ce)

- R3-G8-005 **closed**: original non-executable window metadata specification translated to a benign detached-provenance equality on serialized report. Exact prior measurement module transpiled in memory failed; current passes. `detached F11 windows retain checked provenance through serialization` and four other `packages/frontier-solana/dist/test/measurement.synthetic.test.js` tests pass 5/5. F11 report remains synthetic/test and incomplete (eight issues).
- F13-ASTRA-003/004/005/006 original bounded scripts pass 4/4; earlier S93/S95 review confirmations preserved.
- `node --test packages/frontier-curve/dist/test/parity.synthetic.test.js scripts/frontier/recorded-inventory.synthetic.test.mjs packages/frontier-migration/dist/test/coordinator.synthetic.test.js packages/frontier-liquidity/dist/test/controller.synthetic.test.js packages/frontier-localnet/dist/test/selection.synthetic.test.js`: 40/40/0/0. F2 fractional ceiling and discovery-gap controls and F8 post-effect receipt retention/missing/mismatched witness tests pass. Fresh F2 report 166/161 trades and explicit null discovery counts; zero native admissions. A29 confirmed localnet rollback was author-recorded, read diff and host regressions only in S100; no signed localnet transaction rerun. Named tests and removing evidence in [G7a](../audit/R3-REVIEW-G7a.md), [G7b](../audit/R3-REVIEW-G7b.md), [G8](../audit/R3-REVIEW-G8.md).

### A30 — G9, G10, G11-frontier (59a7f8d)

- R3-G9-001, 003, 004, 005, 006, 007 **closed** for bounded synthetic UI defects; original static acceptance specs were rechecked against actual fixture reads. Historical exact pre-A30 `screens.tsx` transpiled to in-memory ESM using unchanged relevant compiled dependencies, rendered fixture components: three assertions fail old/pass current (001 unobserved source, 003 visible R1 labels, 007 risk language precedes intent controls). For 004–006, independent static assertions on exact pre-A30 vs fixed `release-two.tsx` failed before and passed after (profile/unknown observation, catalog age/coverage/retry, paired field-error description IDs). A30 also records pre-fix failing Node tests and Chromium provenance test, not independent past browser runs. The original worksheets have no executable failing-first browser script and a full historical browser app was not reconstructed. Current independent Chromium reruns pass.
- R3-G9-002 **reopened**. Ordinary synthetic Marketplace keyboard journey at 320px: filter fixture-FIN, focus result (scrollY 1369), Enter reaches heading focus and correct title; Back returns Marketplace heading, clears filter, scrollY 1200. R1 correction/return tests pass but R2 invoker/filter/scroll restoration still fails original criterion. Independent reproduced residual, not an AT verdict.
- `node --test` on compiled web, frontier-compliance paths, frontier-curve calibration, frontier-migration coordinator, auth binding/persistence and frontier-wallet eligibility/matrix suites: 69/69/0/0. `scripts/frontier/f15-calibration.synthetic.mjs` returns four synthetic cohorts, zero qualified recorded cases. Partial G10-003 and G11-009 tests pass but open acceptance gaps remain. Actual test names (including decisions) and per-ID verdicts in [G9](../audit/R3-REVIEW-G9.md), [G10](../audit/R3-REVIEW-G10.md), [G11-frontier](../audit/R3-REVIEW-G11-frontier.md).
- Browser opt-in (existing cached Chromium dependency environment, no new install): `FONTCONFIG_FILE=/tmp/a18-fonts.conf LD_LIBRARY_PATH=/tmp/a18-libs/usr/lib/x86_64-linux-gnu BARK_FRONTIER_PROFILE=test node --test --test-name-pattern='compact catalog reads expose scope, header context and field errors|scenario feedback follows the observation and withholds a mislabeled fresh fixture' apps/web/test/release-two.mjs` 2/2. Same environment with `node --test --test-name-pattern='release-one fixture journeys preserve identity, correction, disclosure and access|fixture read faults preserve disclosures and denial clears the selected project' apps/web/test/release.mjs` 2/2. Additional inline loopback read-only Chromium checks: label counts at 320 CSS px with 100% and 200% root text (3/3 history, 6/6 listing, 4/4 candles; no page overflow), 86400-second age and partial coverage 2/unknown coexist with ordinary archive withheld; R2 Back residual above. No real AT, approved wording or comprehension evidence.

## Step 3 — Decisions and open acceptance evidence

No selected store, fee sheet, candidate, roles or counsel policy. For each decision triage, denial review is recorded in the relevant gate addendum. Fees root/store, E2E root, ledger session/history/payment entry points refuse both localnet and devnet (12/12 offline denial checks); non-test migration and wallet imports and four wallet-hook cases per profile refuse. F3 in-process contention and expiry, F4 journal cut, F5 current matrix and recovery, F8 latest-tail/CAS, F14 missing/revoked and binding non-test/expiry-pruning controls pass. **G10-005 is not a blanket fail-closed confirmation:** source review finds the internal test/devnet association scope remains unqualified, even though reviewed effect hooks and migration ports deny; G11-006 denies file construction in non-test profiles but lacks idle-file cleanup. Keep both open. Decision-dependent failing-first qualification is not executable without actual owner-selected contracts and independent evidence; bounded denial controls are not a substitute.

### A28 unresolved

blocked: R3-G2-002 — independent frozen full F1 reference, per-family histories, strata and fault-specific mutation evidence.
blocked: R3-G3-001 — independent canonical V2 binding/refusal evidence and approved schemas.
decision-needed: Q08 R3-G3-002 — what durable store and trusted clock; require 2/10/100 independent workers ×100 race repetitions and six crash-cut traces preserving holds.
decision-needed: Q08 R3-G3-003 — which driver/roles/isolation; require complete durable SQL lifecycle parity and exact integer evidence.
blocked: R3-G3-004 — independent per-policy/stage Tables A–D and seventeen deferred kit witnesses.
blocked: R3-G4-001 — reviewed V2 guard/restore, deferred contract vectors and qualified native rows.
blocked: R3-G4-002 — independent full-state, scheduled-prefix and finite-domain model.
blocked: R3-G4-003 — detached all-seam scope and both recon P13 configurations (ten not covered).
decision-needed: Q08 R3-G4-004 — which selected stores and process-loss protocol; require fresh workers at every durable boundary on both routes.
blocked: R3-G5-001 — richer ledger contract and twelve independent deferred witnesses.
blocked: R3-G5-002 — independent full-history per-source conservation, authority, notice and magnitude coverage under P/P2.
decision-needed: Q06 R3-G5-003 — approved scoped roles and historical-recognition evidence; Q02/Q03/Q05 and matched F3/F4/F9/F10 witnesses also needed.
decision-needed: Q08 R3-G5-004 — selected checkpoint, latest-head, tail and historical authority store; require independent fresh-process recovery.
blocked: R3-G5-005 — F10 finalized delivery, full delta attribution, scoped reads and P13 claim/fund integration.

### A29 unresolved

blocked: R3-G7a-001 — permitted independent Meteora ABI/deployment/action-specific rights and effects.
blocked: R3-G7a-002 — allowed complete Raydium layout, pinned authority and same-execution economic witnesses.
blocked: R3-G7a-003 — full boundary, direction, deduction and native strata; synthetic scale-42 defect covered but incomplete qualification.
blocked: R3-G7a-004 — independently admitted finalized native execution corpus, predictions and complete partitions (100/20/30 per path).
blocked: R3-G7b-001 — independent sealed binary full integer/authority/committed-failure matrix; A29 rollback result alone insufficient.
blocked: R3-G7b-002 — native all-prefix principal, vesting and fee rights plus L01–L18 evidence.
blocked: R3-G7b-003 — approved toolchain digest/session-wide program and effect provenance.
decision-needed: Q08 R3-G7b-004 — selected durable migration store, chain-derived observations, independent process-loss worker/consumer dedup evidence.
blocked: R3-G7b-005 — qualified original/remaining rights and custody/lineage for every actual receipt plus F10 completion.
blocked: R3-G7b-006 — independent abnormal-exit cleanup, retention and diagnostics evidence.
blocked: R3-G8-001 — approved independent real display/device/user approval and custody/exit matrix.
decision-needed: Q08 R3-G8-002 — shared authorization store; require consumed-grant physical budgets and lost-ack/process-loss recovery tied to obligations.
blocked: R3-G8-003 — A14c executable, segregated backing, independent authority/replay and matched F4/F5 receipts.
blocked: R3-G8-004 — certified complete assigned population and matched outcomes, pre-registered evaluation and approved Q04 policy.

### A30 unresolved

blocked: R3-G9-002 reopened — restore exact R2 keyboard invoker, query/filter and scroll; require passing targeted Back journey in addition to R1.
blocked: G9 human qualification — real AT, keyboard/device and 400% zoom/reflow, approved wording/locales and risk comprehension review, not synthetic DOM assertions alone.
blocked: R3-G10-001 — S102 standalone compliance evaluator ambient test-only admission.
blocked: R3-G10-002 — S102 direct current-policy publication, withdrawal, queued/cache/search/replay integration.
blocked: R3-G10-003 — approved retention/hold scope, direct HTTP, authenticated generation, durable restoration and disposal.
decision-needed: Q05 R3-G10-004 — counsel/owner authenticated subject, purpose, terms, trusted time and shared revocation fence across actual effects.
decision-needed: Q05 R3-G10-005 — separate identity-association, migration-stage and publication purposes/recipients; require qualified F10 and fail-closed admission at each scope (internal wallet association remains unqualified).
blocked: R3-G10-006 — S102 per-channel notification/reporting/support/legacy integration and independent evidence.
blocked: R3-G11-001 — authorized persister/caller changes and independent validated complete recovery/multi-writer traces.
blocked: R3-G11-002 — authorized keeper/caller and offline E2E chronology/freshness/denomination fixes.
blocked: R3-G11-003 — authorized offline E2E assertion for N9 unattributed high-severity unsellable verdict (N9 answered).
blocked: R3-G11-004 — authorized venue/CLI normalization and display changes for missing fee/payer/mode/bound/validity.
blocked: R3-G11-005 — authorized migration planner and balance checks; independently complete inventory.
decision-needed: Q05 R3-G11-006 — approved bounded retention and processor cleanup; authorized storage change and durable expiry-only cleanup/restore/privacy review.
blocked: R3-G11-007 — authorized preview mode validation and regression.
blocked: R3-G11-008 — authorized legacy rewards test comment correction; docs-only partial fix verified.
blocked: R3-G11-009 — independently matched historical intent/state/time/asset/precision, representative held-out native outcomes and approved criteria.
The following S99 Sol-authored findings are outside A28–A30 independent scope; review by a different model remains necessary.
blocked: R3-RECON-001 — independent S99 scope-authorization review.
blocked: R3-RECON-002 — independent S99 boundary-register review.
blocked: R3-RECON-003 — independent S99 capture admission review.
blocked: R3-RECON-004 — independent S99 credential-handling review.
blocked: R3-RECON-005 — independent S99 drift admission review.
blocked: R3-RECON-006 — independent S99 recorded-corpus provenance review.

Missing data is unknown, not zero or qualification. The wider acceptance worksheets need unprovided native/owner/durable contracts and human evidence; their failing-first qualification tests cannot be run in this synthetic review. No new source or test changes to repair the residuals.

## Step 4 — Registers and gate evidence

Changed `docs/audit/R3-FINDINGS.json` (eleven verdicts with exact reviewed commits and evidence, ten decision triage reviews retained open), `F13-FINDINGS.json` (two already-confirmed historical findings made explicit), all ten `R3-REVIEW-G*.md` verdict addenda, `F13-REVIEW-ASTRA.md`, `R3-REVIEW-RECON.md` scope note, and this handoff. Added offline deterministic `scripts/r3-audit-status.mjs` with write/check modes, wired into `scripts/check-all.mjs` and `docs/verification.json`. Its absent-summary check failed exit 1 before generation, passed after. In an isolated temporary copy, appending an extra newline to the generated summary and duplicating an ID each caused the check to fail as expected; regeneration restored the stale-output control. It also validates known statuses and complete R3 closure records. Generated `docs/audit/R3-OPEN.md` (73 total, 23 model-reviewed closed including historical F13, one reopened, 49 other unresolved), `docs/verification.md`, handoff index and frontier status via generators. Existing OPEN.md generator checked unchanged. No package, program, app, protected region, assumption, test expectation, code-path default or gate qualification changed. Only new aggregate gate is this offline register consistency check.

## Verification and counts

Baseline from A30 and unchanged independently observed counts (registered / passed / TODO / failed):

| Suite | Before | After |
| --- | --- | --- |
| Workspace runtime | 3979 / 3845 / 134 / 0 | 3979 / 3845 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Existing test expectations unchanged. Node 22.23.5. The full check uses `npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check`; no git fetch because read-only sandbox. Runner reruns post-commit. Full command results recorded below.

All nine existing Chromium cases passed in separately targeted groups with the same cached environment above, including shell and:
- `apps/web/test/release.mjs`: `every R1 screen preserves disclosures, target sizes and reflow across archived conditions`; `test host binds corrected disclosure and consumes the F3 transfer exactly once`.
- `apps/web/test/release-two.mjs`: `release two fixture journeys keep evidence, scope, disclosures and paper receipts distinct`; `every release-two screen retains disclosures throughout the read-state matrix`.

Initial browser invocation without the cached system libraries failed on libnspr4. A redundant parallel run stalled and was terminated (exit 130) after the nine separately selected cases passed, not counted as green. No browser source or tests changed.

First full command: install/build/typecheck/workspace/system/E2E passed (19/19 E2E); aggregate stopped at the privacy data map because the new generator's file/collection evidence was unregistered. Reviewed the generator's data scope (repository finding metadata, transient IDs/groups/counts, deterministic Markdown only), obtained its fingerprint from `node scripts/privacy-data-map.mjs --candidates`, and recorded the `nonstore` row and scope explanation in `docs/privacy-data-map.md`. The privacy gate now passes (41 groups, 502 reviewed evidence files). No scan or prior expectation was weakened.

Second full command: install/build/typecheck/workspace/system/E2E and 51 aggregate gates including the new R3 status and privacy gates passed; the remaining generated review-surface inventory was stale. Regenerated with `node scripts/review-surface.mjs`: the diff adds only the new script, its documentation-only write target, finding metadata paths and JSON parser. Its check passes, and `node scripts/check-all.mjs --from "routes doc"` passes all thirteen downstream gates. No existing test or inventory gate was changed.

Final complete command on the corrected tree exited **0**: npm ci, build, typecheck, workspace 3979/3845/134/0, system 76/76/0/0, offline E2E 19/19, and **all 65 aggregate gates** (including repeated system and workspace suites and the new R3 audit status gate). Zero test skips or cancellations. The runner owns the commit, push and post-commit check. No underlying gate qualification was granted.
