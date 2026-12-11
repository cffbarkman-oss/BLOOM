# A45 · F4 deterministic contracts and composition lane

Date: 2026-12-07
Gate: G4
Disposition: pass-with-limitations — Synthetic guard and composed-flow checks pass. Native qualification, P13 integration and independent review remain open.
Commit: self
Assumptions-invoked: DECISION-Q01-CURVE-R, DECISION-Q01-VENUE-QUALIFICATION, DECISION-Q01-FINAL-TRADE, DECISION-Q01-FUNDED-LAUNCH, DECISION-Q01-VENUE-UNITS, DECISION-Q03-ROUNDING, ASSUME-Q03-SYNTHETIC-FEE-SHEET, DECISION-Q03-EARNED-CLAIMS, DECISION-SETTLEMENT-OPTION-3, DECISION-Q05-COUNSEL, ASSUME-Q06-UNASSIGNED, DECISION-Q08-FRONTIER-PACKAGES

The first G4-001 regression accepted consent for a closed funding attempt while a different reservation was open. The guard now compares the reviewed consent with the sole open reservation. The first G4-003 regression accepted a detached synthetic history for a devnet/RPC destination. The history reader now checks the destination before replay. All earlier assertions remain in place. There was no prior A45 STOP or skip.

The guard worksheet exercises 13 states, 12 guards, three routes and all nine supported attempt outcomes. Each cell has a synthetic control and refusal variants for scope, profile and V2. On admissible rows, deleting each required proof leaf independently denies the transition. The restoration worksheet exercises seven targets, eight anchors including unknown, every predecessor and all three routes. Recovery reads the same scoped attempt history as transition evaluation. Migration anchors and V2 proofs remain denied. Explicit signed scalar vectors cover zero, one, the 2^53 boundary and both u64 endpoints. The contract kit checks every one of its twenty deferred IDs against the qualification manifest.

The composition checks replay every prefix of the nine-stage history for two routes and three pricing columns. The monetary wire format uses canonical unsigned decimal strings. Import checks provenance and balance continuity against fixture-funded genesis. The final status projection requires a complete synthetic history. Recorded and RPC lanes, cross-profile destinations and damaged labels are refused. This evidence exercises mechanics only, with synthetic fixtures in the test profile and zero qualifying transactions.

blocked: R3-G4-001 needs independently reviewed V2 schemas and case results, F6 execution and F7 custody evidence. The F4 qualification manifest identifies the evidence needed for each deferred V1 contract.
blocked: R3-G4-003 needs a read-only recon projection adapter and independent assertions for abandonment, anchored recovery and provider-effect quarantine in both P13 configurations. With the explicit test profile each currently reports 14 scenarios, four passes, 22 checked assertions and ten not-covered.
blocked: G4 pending external reviewer. Compare with Sol's F4 reference after rebase and obtain two independent reviewers including a different model family and named qualified human coverage of financial, authority and recovery boundaries. Sol and Astra count as at most one reviewer.

## Files and verification

The F4 changes are in packages/frontier-reconcile/src/guards.synthetic.ts, src/journal.synthetic.ts and test/guard-matrix.synthetic.test.ts. The composition changes are in packages/frontier-e2e/test/history.synthetic.ts and test/flow.synthetic.test.ts. The kit ID check is in scripts/frontier-reconcile-kit.synthetic.mjs. The evidence inventory is docs/frontier/F4-QUALIFICATION.json. The Astra resolutions, protected-change rows and generated registers track this change. The privacy data map and review attack surface record the kit’s read-only manifest input.

| Suite | Before | After |
| --- | ---: | ---: |
| Workspace registered / passed / TODO / failed | 4255 / 4116 / 139 / 0 | 4262 / 4123 / 139 / 0 |
| System | 82 | 82 |
| Offline E2E steps | 19 | 19 |

New vectors use deterministic enumeration. Existing F4 seeds are 104729, 104759, 104761, 104773, 104779, 104789, 104801, 104803, 104827 and 104831. The default and alternate P13 seeds are 13 and 29. The full check exited 0 on Node 22.23.5, including all 73 aggregate gates. The runner owns post-commit verification.

## Gates to register after rebase

The guard/outcome/route matrix, recovery worksheet, contract-kit ID inventory and detached composition boundary tests run under npm test. Register them for G4 after rebase.
