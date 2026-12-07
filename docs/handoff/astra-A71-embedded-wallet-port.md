# A71 · Embedded wallet port

Date: 2026-12-07
Gate: G8 (F9 design)
Disposition: pass-with-limitations — The shared synthetic contract is implemented. A53 integration and independent wallet-security review remain outstanding.
Assumptions-invoked: DECISION-Q02-WALLET-PILOT, DECISION-Q05-COUNSEL
Commit: self

The external-wallet pilot comes first. The public-release direction retains both wallet kinds. The new port shares the transfer display, consent verification and signing request. The deny adapter and linked and embedded contract fixtures exercise the same interface. Session keys, export and recovery are absent capabilities. Custody, provider selection and public release remain held.

blocked: A53 is absent from this checkout. Integrate and rerun the contract against its canonical all-request display packet and shared authorization store when those artifacts land. Current coverage uses the single synthetic transfer and its one-slot F9 reservation.

blocked: G8 pending external reviewer. Obtain two independent N7 reviews, including a different model family and named qualified human review of authority, fund-moving and recovery boundaries. Sol plus Astra count as at most one reviewer.

## Files and verification

The port and type-only package export are in packages/frontier-wallet/src/port.ts and src/index.ts. The scenario.synthetic.ts test fixture provisions a digest-bound reservation for port.synthetic.test.ts. The contract covers display and candidate mutation, a recomputed display without new consent, replay, absent capabilities and profile denial. The threat model and outstanding custody questions are in [EMBEDDED-WALLET-PORT.md](../frontier/EMBEDDED-WALLET-PORT.md). The Q02 restriction, assumption generator, protected-change row and generated registers track the design.

| Suite | Before | After |
| --- | ---: | ---: |
| Workspace registered / passed / TODO / failed | 4246 / 4107 / 139 / 0 | 4250 / 4111 / 139 / 0 |
| System | 82 | 82 |
| Offline end-to-end | 19 steps | 19 steps |

Evidence is synthetic, test-profile, devnet-shaped and offline. Each fixture creates an ephemeral key. No deterministic seed, key material, signature or wire is recorded. Devnet signing and sending are disabled. The evidence contributes zero qualifying executions. Existing test expectations stand. The runner owns post-commit verification.

## Gates to register after rebase

The wallet port contract runs under npm test. Human wallet-security review remains external.
