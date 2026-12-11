# A16b F14 compliance hook coverage

Date: 2026-12-05

Disposition: pass-with-limitations — test-profile frontier effects use Sol 60. Direct recon publication and worker coverage, native F10 delivery, Q05 and independent G10 review remain open.

| Round-1 STOP | A16b handling |
| --- | --- |
| A16 lacked Sol 60, 69 and 74 and stopped on unresolved rule content. | All three contracts exist at 1061b76. Frontier calls the recon evaluator, wraps listing and posting operations, and binds privacy jobs to the runtime data map. An absent matrix denies with `matrix-unapproved`. Counsel retains the rule decisions. |

## Steps and files

1. The [G10 inventory](../frontier/F14-COUNSEL-PACKET.md#a16b-hook-inventory-for-g10) maps entry points to Q05 and identifies direct recon integration gaps. The frontier-compliance hooks, publication and privacy modules use the Sol 60 evaluator and Sol 69/74 contracts. Approval for one synthetic service does not select another service.
2. F3 quote issuance, consent reservations and replay, F9 reservation stages and wallet exposures, and ledger claim and expense reservation and handoff now check current policy. Existing settlement and reconciliation can record prior observations. Regression tests exercise missing authority, changed terms, revocation after publication or reservation, zero additional effect calls, and synthetic permits. The test kit explicitly supplies a loader-validated matrix. The F14 root and activation stay sealed.
3. The F3 store resolves current terms for the stored review and checks the acceptance subject, scope, version, digest and timestamp against grant time before committing consumption. Refused consumption leaves the reservation history intact.
4. The restricted Sol 74 worker checks each store's retention key and each adapter call. A revocation inside the tombstone step prevents purge. The privacy map assigns in-memory acceptance records to execution, pending review.
5. The counsel packet lists required decisions at each hook. The generated assumption and handoff indexes, workspace package and count registries, lockfile, dependency register and protected-change row accompany the changes.

assumptions-invoked: ASSUME-Q05-DENY-EFFECTFUL

## Source and test locations

| Boundary | Code | Regression |
| --- | --- | --- |
| Matrix and terms | [hooks.ts](../../packages/frontier-compliance/src/hooks.ts), [review.ts](../../packages/frontier-compliance/src/review.ts), [synthetic test kit](../../packages/frontier-compliance/test-kit/index.ts) | [terms, time and retention tests](../../packages/frontier-compliance/test/review.test.ts) |
| Listing, community, promotion and privacy | [publication.ts](../../packages/frontier-compliance/src/publication.ts), [privacy.ts](../../packages/frontier-compliance/src/privacy.ts) | [publication replay and per-store checks](../../packages/frontier-compliance/test/paths.synthetic.test.ts) |
| F3 | [quote.ts](../../packages/frontier-fees/src/quote.ts), [consent.ts](../../packages/frontier-fees/src/consent.ts), [store.ts](../../packages/frontier-fees/src/store.ts) | [atomic consumption and replay](../../packages/frontier-fees/test/compliance.synthetic.test.ts) |
| F9 | [gate.ts](../../packages/frontier-wallet/src/gate.ts) | [stage denials](../../packages/frontier-wallet/test/matrix.synthetic.test.ts) |
| Synthetic payout | [session.ts](../../packages/frontier-ledger/src/session.ts), [replay.ts](../../packages/frontier-ledger/src/replay.ts) | [claim and expense denial](../../packages/frontier-ledger/test/compliance.synthetic.test.ts) |

## Remaining evidence

blocked: Direct recon listing, community, scheduler, feed/search, promotional read and privacy HTTP composition. The runner restricts edits to named recon packages. The frontier adapters can restrict calls passing through them, but the existing market, community and server routes do not automatically use them. Removing this limitation requires authorized edits to those callers and route-level negative tests for replay, old content and direct worker invocation.

blocked: Native F10 payout. This checkout has synthetic claim reservation and handoff and a denial-only destination contract. A funded, segregated F10 implementation and attributable delivery evidence are required to test the native boundary.

decision-needed: Q05 Which scoped matrix, terms, beneficiary, publication, hold and retention rules may counsel and Charlie approve?

blocked: Independent G10 review. A different reviewer must verify the concrete integrations, including revocation and outstanding route gaps, and counsel and Charlie must approve the public scope.

## Verification and evidence

All new runtime observations are offline synthetic test-profile mechanics. Ledger fixtures supply their own backing. They prove mechanics only. No provider qualification, G7/G8 evidence, public approval or devnet transaction is claimed. Runner-reported devnet balance was zero. Existing retention properties use seeds 13, 29, 20261203 and 2147483647 at 10,000 cases each. New cases are deterministic and use no random seed.

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Workspace runtime | 3,839 / 3,704 / 135 / 0 | 3,845 / 3,710 / 135 / 0 |
| Focused frontier compliance, fees, ledger and wallet | 66 / 66 / 0 / 0 | 72 / 72 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Item command: `node --test packages/frontier-{compliance,fees,ledger,wallet}/dist/test/*.test.js`. Full command: `npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check`.

The full verification command exited 0. All 19 offline end-to-end steps and 58 repository gates passed. The focused command passed all 72 tests. The final typecheck, protected-region check, privacy inventory check and whitespace check also exited 0.
