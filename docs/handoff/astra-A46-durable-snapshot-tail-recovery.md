# A46 · Durable snapshot and tail recovery

Date: 2026-12-07
Gate: G4 + G5
Disposition: pass-with-limitations — Both synthetic routes recover the committed ledger and balance witness after process loss. Selected-store qualification and independent review remain open.
Commit: self
Assumptions-invoked: DECISION-Q01-CURVE-R, DECISION-Q01-FUNDED-LAUNCH, DECISION-Q01-FINAL-TRADE, DECISION-Q01-VENUE-UNITS, DECISION-Q03-EARNED-CLAIMS, DECISION-Q03-ROUNDING, ASSUME-Q03-SYNTHETIC-FEE-SHEET, DECISION-SETTLEMENT-OPTION-3, DECISION-Q05-COUNSEL, ASSUME-Q06-UNASSIGNED, DECISION-Q08-FRONTIER-PACKAGES

The regression build first failed on the missing F5 snapshot/tail API and composed-prefix constructor. Earlier test assertions remain intact. A46 has no previous STOP or skip.

The test-only F5-snapshot-v1 image stores the policy digest, journal head, contract version, lane, clock watermark, rollback incidents and session state. Node V8 serialization preserves the identity of lots referenced by open claims. The state includes historical grants and prices, consumed grants, effect identities, closures, receipts, expense authority, holds and handoffs. The reader checks an independently retained SHA-256 digest before decoding. It hydrates the trusted image and replays only the subsequent newline-terminated frames. Each frame must reproduce its original bytes, parent, clock observation, outcome and scoped historical evidence. The archive resolver must reproduce the original matrix evidence through the eligibility hook. Live operations resume only after the acknowledged latest head matches.

The A36 file adapter publishes a snapshot or a tail and its matching balance witness in one immutable record. The worksheet uses commands and observations from the composed flow on both routes. A fresh reader handles SIGKILL halfway through the replacement snapshot, after snapshot publication, halfway through the tail, and after tail publication. Each recovered prefix matches the uninterrupted ledger and balance history hash. Incomplete prefixes keep claim status unknown. After every cut the reader applies any remaining commands and observations. Its final state hash, complete internal image and single three-unit claim match uninterrupted execution. The fixture supplies the funding and payout. All evidence is synthetic, profile test, with zero qualifying transactions.

blocked: R3-G4-004 needs a selected store, fresh-process results at all F3/F4/F5/F8 boundaries and independently attributed balances, duplicates and corrections on both routes.
blocked: R3-G5-004 needs the database and isolation configuration, operational historical authority archive, independent durable checkpoint and latest-head source, and replicated and host-loss results.
blocked: G4 and G5 pending external reviewer. Sol comparison follows rebase. Obtain two independent reviewers including a different model family and named qualified human coverage of authority, funds and recovery. Sol and Astra count as at most one reviewer.

## Files and verification

Ledger code lives in packages/frontier-ledger/src/session.ts, replay.ts and recovery-state.synthetic.ts. The F5 contract test lives in test/history.synthetic.test.ts. The composed witness and test live in packages/frontier-e2e/test/history.synthetic.ts and flow.synthetic.test.ts. The A36 adapter in scripts/frontier/store-durability.synthetic.mjs shares packages/frontier-e2e/harness/file-journal.synthetic.mjs with the recovery-harness.synthetic.mjs crash worksheet. The qualification manifest is docs/frontier/F5-RECOVERY-QUALIFICATION.json. The Astra resolutions, protected-change rows, assumptions generator and generated registers track the change.

| Suite | Before | After |
| --- | ---: | ---: |
| Workspace registered / passed / TODO / failed | 4262 / 4123 / 139 / 0 | 4264 / 4125 / 139 / 0 |
| System | 82 | 82 |
| Offline E2E steps | 19 | 19 |

The new worksheet enumerates its cuts without randomness. The existing A36 default seed is 20261205 and its long-run seed is 20261206. F5 clock schedules use seeds 1–1000. The opt-in A36 run passed all four tests, including 16 writers and 20,000 operations. The full check exited 0 on Node 22.23.5, including all 73 aggregate checks. The runner owns post-commit verification.

## Gates to register after rebase

Register the F5 detached snapshot and historical-authority test for G5 and the two-route fresh-process composed witness test for G4 and G5. Both run under npm test.
