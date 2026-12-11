# A69 · LaunchLab account and swap layouts

Date: 2026-12-07
Gate: G7 (F6)
Disposition: pass-with-limitations — Verified the documentation grant and reproduced three finalized exact-input trades. Remaining field witnesses and G7 review are outstanding.
Assumptions-invoked: DECISION-Q01-VENUE-QUALIFICATION
Commit: self

| Earlier outcome | A69 handling |
| --- | --- |
| A09 stopped at the incomplete licensed account list. A09b and A31 retained the prefix and anonymous trailing positions. | N3 permits factual reference with attribution. A69 verified the published CC-BY-4.0 grant and matched all three trailing addresses against the original two trades and a third pool-creation trade. |

The internal read-only inspectors describe three packed account types and four swap variants. Unknown owners, discriminators, lengths and account counts fail closed. Every decoded field starts unverified. Only the recorded comparisons identify sample-specific matches. Program data and account bytes were read from public devnet. The first pool used prefixed fee-vault PDAs before the site's December 7 changelog date. The second pool used legacy PDAs at a later slot. Its creation event also corroborated supply, graduation and vesting fields. The fixture separates the transaction and account-read slots. The public planner remains disabled.

blocked: Remaining pool and config fields, exact-output trades and positive referral fees need finalized initialization, update, vesting, claim and swap observations with matching historical state, token effects and distinct payers and pools. A bounded additional devnet search found initialization and exact-input activity and encountered HTTP 429. See the [field and swap requirements](../frontier/F6-LAUNCHLAB-QUALIFICATION.json).

blocked: G7 pending external reviewer. Obtain N5 independent reproduction of the deployment, release correspondence, privileges and economic effects and N7 independent reviews including a different model family and a named qualified human for fund-moving, authority and recovery boundaries.

## Verification

| Suite | Before | After |
| --- | ---: | ---: |
| Workspace registered / passed / TODO / failed | 4243 / 4104 / 139 / 0 | 4246 / 4107 / 139 / 0 |
| System | 82 | 82 |
| Offline end-to-end | 19 steps | 19 steps |

The code-built test-profile fixtures use fixed byte patterns, including the unsigned 64-bit maximum. The regressions initially failed to compile because the layout inspectors were absent. All previous test expectations stand. The recorded test binds three signature digests to wire digests and decoded instructions. The devnet capture validates the matching instruction and event, PDA derivations and token-balance metadata. Synthetic and third-party recorded evidence contributes zero qualifying executions. No random seed, signing or sending was involved.

## Files and gates to register after rebase

The layout definitions are in `packages/frontier-solana/src/launchlab-layout.ts` and `instruction-data.ts`. The two `launchlab-layout.*.test.ts` suites run under npm test. The signature-indexed evidence is in `packages/frontier-solana/test/fixtures/recorded/devnet/launchlab-layout.recorded.json`. The read-only reproduction command, source URLs, licence text digest and per-field limits are in the [observation report](../frontier/F6-LAUNCHLAB-OBSERVED.md). The capture implementation is in `scripts/frontier/launchlab-observed.mjs`.

The qualification manifest, Astra finding resolution, protected-change rows, privacy map, assumption generator and generated registers record the outstanding review. The runner owns post-commit verification.
