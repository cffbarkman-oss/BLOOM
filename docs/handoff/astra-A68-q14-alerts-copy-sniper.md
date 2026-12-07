# A68 · Q14 research and first-party alerts

Date: 2026-12-07

Gate: G11 (AUD-041/042)
Disposition: pass-with-limitations — Execution remains deferred in every profile and both owner-only event projections run offline. Independent review is outstanding.
Assumptions-invoked: DECISION-Q14-INFORMATIONAL-ALERTS
Commit: self

The four granted execution files retain all five existing configuration and planning fences. The research APIs expose configuration diagnostics, distribution warnings and historical match counts. They return no executable order. The eleven existing regression cases previously asserted the shared error class, Q14 and the exact site. They now also require the reason to end in `deferred (Q14)`. All eleven failed on the previous implementation with that assertion.

F4 derives the recipient from the reviewed owner-role intent after finalized reconciliation. F5 derives it from the validated beneficiary instruction after its current eligibility checks. Both project stable events on read, with no delivery side effect. Separate adapters preserve the pinned F4 journal and F5 session declarations. Tests cover confirmation, finalization, replay, non-owner roles, unfunded rights, recipient substitution, injected wallet-following fields, reservation and expiry. The synthetic ledger fixture funds its own backing and demonstrates mechanics only.

blocked: G11 pending external reviewer. Obtain Sol cross-review and two independent reviews under N7, including a different model family and named qualified human coverage for the applicable authority, recovery and fund-moving boundaries.

## Verification

| Suite | Before | After |
| --- | --- | --- |
| Workspace registered / passed / TODO / failed | 4237 / 4098 / 139 / 0 | 4243 / 4104 / 139 / 0 |
| System | 82 | 82 |
| Offline end-to-end | 19 steps | 19 steps |

All 13 execution tests also passed separately with the profile set to test, localnet, devnet, production, mainnet and an unknown value. These runs only exercise local refusal and research functions.

The alert fixtures use fixed synthetic accounts and observations in the test profile. No random seed, RPC, signature generation or delivery is involved. The runner owns post-commit verification.

Files include the copy-trade and sniper sources and tests, F4 and F5 alert adapters, their synthetic alert suites, the [wiring plan](../frontier/Q14-ALERTS.md), [qualification requirements](../frontier/Q14-QUALIFICATION.json), scope grants, protected-change digests, privacy inventory, Astra resolutions, the assumption generator and generated registers.

Gates to register after rebase — both synthetic alert suites and the execution refusal and research tests run under npm test. Private notify wiring belongs to the post-rebase integration.
