# S98 — Independent G11-frontier F15/F16/F17 review

Date: 2026-12-06

Gate: G11-frontier (review evidence only; G1b/G7/G8 dependencies remain open)

Disposition: pass-with-limitations — independent model review completed; G11-frontier verdict fail for complete acceptance, with nine open findings; isolated synthetic F15, conservative verdict/fence and F17 replay controls supported. No gate passed.

## Steps and result

GPT-6.2-Sol, independent reviewer of GPT-6.2-Astra's implementation; review base `1cdc2a3` clean. Report: [R3-REVIEW-G11-frontier.md](../audit/R3-REVIEW-G11-frontier.md). A17b (`5dec7b6`), A06c (`8c9e3e7`), A07c (`1229fcc`) and F17 comparator (`571d010`) are present.

1. Read original audit entries and registered regressions for all 40 assigned A06c/A07c IDs, all 62 protected-change selectors including whole scopes, and earlier AUD-029/043/184 residuals; 59 mapped reference names observed passing in focused package TAP. Supported bounded fixes distinguished from incomplete persistence, quote, inventory, retention and fee-preview contracts. AUD-114/126 remain open; no scripts edited.
2. AUD-006: missing lookup never creates new expiry or true replacement; immutable already-terminal state is distinct. Old pending/expired assertion replaced by unknown at both heights, nonterminal, in-flight and false replacement. AUD-044: N9-approved old honeypot assertion replaced by explicit unattributed, reverts, false sellability, retained high severity/detail; no safe consumer observed, E2E truthiness remains inadequate. Q14 first-entry refusals across three profiles rerun. Shared fence always refuses when invoked; AUD-050 deliberately allows only explicit test characterization, refuses all other profiles before amounts. No policy selected.
3. F17: retain comparator for deterministic replay; both delivery permutations and store agreement supported. Missing position cannot establish native chronology. Freshness, denomination and ordering remain mandatory before any qualified keeper decision; legacy E2E/integration callers not migrated here.
4. F15: artificial pause hash/layout mismatch produces unknown, payment approval/execution still throw Q06, calibration script reproduced the four synthetic cohorts and zero recorded admissions; no synthetic output qualifies a native state, payment or empirical model. Native pause and empirical calibration evidence missing.

Files: report, nine new open entries R3-G11-001–009 in `docs/audit/R3-FINDINGS.json`, nine non-executed defensive Markdown acceptance specifications under `docs/audit/r3-repros/`, this handoff and generated registers. No executable reproduction, production code, package, program, app, workflow, prior handoff, test or expectation change. No existing AUD/F13 IDs closed or reclassified; all nine new findings open, owner Astra. No gate status changed. Synthetic test profiles only; no transaction/signature or funded evidence. No new seed or oracle.

## Limitations and evidence to remove them

blocked: R3-G11-001 — general order persister lacks mandatory complete recovery evidence; require explicit validated durable snapshot and independently reviewed restart/ambiguous acknowledgement/multi-writer contract.

blocked: R3-G11-002 — AUD-047/F17 missing mandatory freshness and denomination/chronology certainty at all keeper decisions. Require named caller migration, explicit validated evidence and independent G1b keeper acceptance, with F17 replay retained.

blocked: R3-G11-003 — AUD-044 E2E truthiness still fails to pin N9 attribution semantics; require authorized Sol E2E assertion correction with conservative independent verdict checks.

blocked: R3-G11-004 — AUD-048/102/103 incomplete quote normalization, machine-readable absence and display contract; require presence-aware source/CLI fields and corrected documentation plus independent regression evidence.

blocked: R3-G11-005 — AUD-099 optional pool inventory lacks affirmative evidence; require explicit independent inventory and unknown/refusal without it, while preserving complete synthetic separation.

blocked: R3-G11-006 — AUD-087 durable expiration retention not established; require approved retention and independently tested crash-safe cleanup of expired records.

blocked: R3-G11-007 — AUD-105 runtime fee schedule mode admission incomplete; require independently reviewed mode/domain and bounded preview regressions, no policy selection.

blocked: R3-G11-008 — AUD-112 adjacent rate terminology incomplete; require aligned current documentation/test descriptions preserving centi-bps arithmetic.

blocked: R3-G11-009 — F15 empirical calibration unqualified: require approved matched quote/outcome corpus and state/time/asset/fee binding, representative adverse/missing/partial outcomes, independently reviewed predeclared held-out criteria; zero S80 candidates, no supplied BR-2026-12-01-016. Synthetic model remains separate; paper reference label unchanged.

blocked: F15 G7 qualified pause binding unavailable; require licensed executable/IDL/account/action mapping and matched finalized pause/unpause, drift/freshness evidence. Devnet transaction evidence unavailable; no funded key or signer, no signing/sending; no synthetic or localnet substitute.

blocked: F15 G8 payment authority unavailable; require verified operational separated principals and independent executor, approved funding, durable revocation/concurrency/replay and per-obligation reconciliation. Existing approval and execution stubs still deny.

blocked: AUD-049 and AUD-006 replacement evidence unavailable; require authoritative absence/closure and N1 before any replacement, independent durable F4 provider integration; unknown remains exposed.

blocked: AUD-114 requires authorized Sol script evidence allowlist/redaction change and offline verification; no such implementation in reviewed Astra commits.

blocked: AUD-126 requires authorized Sol startup-output redaction and captured-output regression; no such implementation in reviewed Astra commits.

blocked: AUD-029/184 operational G8 storage qualification; require independently reviewed durable restart/concurrency, explicit corrupt-record recovery and authoritative recovery evidence.

blocked: AUD-043 operational G8 sellability qualification; require independent qualified simulation-result provenance and native receipt review.

blocked: AUD-183 operational G8 authorization qualification; require independent external authorization review, scoped store binding, durable single consumption and restart evidence. No actual authorized signing or send.

blocked: G11 human/external/counsel and Charlie final dispositions unavailable; require closure and independent verification of the applicable findings, prior qualification gates, approved scope and final release record.

decision-needed: N1 What authoritative evidence may permit replacement of an ambiguously submitted order?
decision-needed: Q01 Which native route, action layout and deployment may qualify?
decision-needed: Q02 Which wallet/identity binding and operational review model may apply?
decision-needed: Q03 Which fee/rate basis, residual owner and settlement/economic rules may apply?
decision-needed: Q05 Which counsel-approved processing, eligibility, payment and retention scope applies?
decision-needed: Q06 Who are the independent assessment, preparation, approval and execution principals and which funding/escalation policy applies?
decision-needed: Q08 Which qualified durable multi-writer storage, isolation and restart contract applies?
decision-needed: Q09 Which approved empirical calibration source, admission and validation criteria apply?
decision-needed: Q14 Should copy-trade and sniper paths remain disabled or be deleted?
decision-needed: N7 Which independent human/external sign-offs are required for release?

N8 and N9 are answered owner decisions, not blockers. No checker or production enablement added. No owner decision assumed.

## Verification

Registered / pass / TODO / fail. Before workspace/system from S97, focused suites unchanged at review head.

| Suite | Before | After |
| --- | --- | --- |
| Workspace runtime | 3958 / 3824 / 134 / 0 | 3958 / 3824 / 134 / 0 |
| Focused affected and boundary packages | 1370 / 1343 / 27 / 0 (unchanged suite) | 1370 / 1343 / 27 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

`npm ci && npm run build` exited 0. Focused command and exact scope in report: exit 0, no skipped/cancelled; all 59 mapped references pass. Q14 refusal suites 11/11 each with test, localnet, devnet **profile settings only**, no network. Existing F15 report command `node scripts/frontier/f15-calibration.synthetic.mjs` exited 0; recorded lane zero candidates/admissions.

Full verification: `npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check` (runner-approved removal of Git fetch). Node 22.23.5 / npm 10.9.9. Exited 0 on the first complete run: clean install, build, typecheck, workspace and system totals above (zero skipped or cancelled), offline E2E 19/19 and all 64 aggregate gates passed. Runner owns commit, push and post-commit check.
