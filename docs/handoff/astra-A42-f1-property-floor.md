# A42 · F1 property coverage and floor optimality

Date: 2026-12-07
Gate: G2
Disposition: pass-with-limitations — Both reserve policies meet the synthetic coverage and floor checks. G2 is pending external reviewer.
Assumptions-invoked: DECISION-Q01-CURVE-R, DECISION-Q01-FINAL-TRADE, DECISION-Q01-VENUE-UNITS, DECISION-Q03-ROUNDING, ASSUME-Q03-SYNTHETIC-FEE-SHEET
Commit: self

The coverage-first regression failed for both policies at seed 0 because the bounded generator never crossed the budget. The repaired property includes explicit examples in every seeded run. A finishing request consumes the budget. An oversized partial fill returns the entire excess and ends at zero budget. A one-unit request exercises dust, while a separate zero-fee family reaches full graduation with exactly u64-max units of actual backing. Only positive receipts count toward the four buy/sell and exact-in/exact-out buckets.

The previous assertion required positive buys, positive sells and graduation per seed. Its replacement requires those outcomes plus positive exact-out quotes in both directions, a crossing, a one-unit request and the maximum backing state. Each bucket emits a case count. All previous numerical assertions still run. The test additionally clears rational denominators and compares reserve products before and after the raw output, then tries one more base unit. This checks the pre-cap buy floor and pre-fee sell floor independently of engine rounding helpers. Separate assertions check the inventory cap and net receipt.

## Verification

Synthetic, profile=test. Each policy runs 1,000 cases per seed by default and 10,000 with BARK_LONG_PROPERTIES=1, including the forced examples. Seeds are 0, 1, 42, 314159, 20261203 and 2147483647. The test uses no external oracle. These offline integer checks contribute zero qualifying transactions.

Four in-memory negative controls changed the reported raw floor by +1 or −1 on buys or sells while leaving the computed receipt intact. Each control failed both policy properties at seed 0.

| Suite | Before | After |
| --- | ---: | ---: |
| F1 engine tests | 12 | 12 |
| Workspace registered / passed / TODO / failed | 4250 / 4111 / 139 / 0 | 4250 / 4111 / 139 / 0 |
| System | 82 | 82 |
| Offline end-to-end | 19 steps | 19 steps |

blocked: G2 pending external reviewer. After rebase, Sol must compare full histories with the independent oracle and document coverage and mutation evidence. N7 requires two independent reviewers including a different model family, with qualified named human coverage for the applicable money, authority and recovery boundaries. Sol and Astra together count as at most one reviewer.

## Files and gates to register after rebase

The property runs under npm test in packages/frontier-curve/test/engine.synthetic.test.ts. Register its per-seed coverage and maximal-floor assertions for G2 review after rebase. Runtime code and profile guards retain their existing behavior.

The F1 qualification manifest records outstanding evidence. The Astra resolution register records R3-G2-002 against self. The protected-change row covers the test change. The frontier-gates generator supplies the assumption row, and the handoff index and frontier status generators record this handoff. The review-surface generator refreshed docs/review/attack-surface.md after the first gate sweep detected drift. The runner owns post-commit verification.
