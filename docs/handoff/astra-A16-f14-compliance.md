# A16 eligibility and terms

Date: 2026-12-04

**Disposition: STOP — Q05 publication and retention rules await counsel. The required Sol 60, 69 and 74 integration contracts are absent at cafed1c.**

## Integration evidence

The runner branch has no `packages/compliance` or Sol 60 implementation in local Git history. F3 stopped before its atomic consent store, and F10 stopped before its funded payout path. The earlier market listing repository records origin and admission metadata. Wiring it alone would leave publication, removal and appeal uncovered. The A16 patch cannot establish complete effect coverage on this base. [F3 handoff](astra-A03-f3-fees-consent.md) · [F10 handoff](astra-A14-f10-onchain-settlement.md) · [Listing repository](../../packages/market/src/listing.ts)

The community posting service checks role, moderation and content before append. Its idempotent replay returns before the content-policy callback. A new copy filter there alone would miss replay and previously published material. The separate social promotional-reuse status already returns unavailable. Counsel must identify the approved publication scopes before either surface can make a public commitment. [Posting service](../../packages/community/src/posting.ts) · [Promotional reuse](../../packages/community/src/social-consent.ts)

| Step | Evidence at STOP |
| --- | --- |
| 1. Effect entry points | F9 rehearsal requires a host policy verdict before each reservation stage and again before signing, signed simulation and dispatch. Only the test profile accepts a synthetic permit. The remaining quote, payout, listing and promotion boundaries lack integrated Sol 60 coverage. |
| 2. Terms | Internal test-profile store records subject, scope, version, SHA-256 digest and trusted acceptance time. Changes require fresh acceptance. Binding verification to actual F3 consent consumption still requires its store transaction. |
| 3. Retention | Internal review hook binds matrix version, purpose, record class, trigger and duration. An unknown hold or unresolved financial obligation prevents disposal. Sol 74 collection, purge and restore integration remains outstanding. |
| 4. Tests | Focused tests cover F9 denial and revocation, scope substitution, changed terms, time regression, schedule matching, holds and due-time boundaries. No passing end-to-end F14 matrix suite is claimed. |
| 5. Counsel | The packet maps all nine Q05 decisions to affected hooks. The assumption register records ASSUME-Q05-DENY-EFFECTFUL. |

[Counsel packet](../frontier/F14-COUNSEL-PACKET.md) · [Terms and retention](../../packages/frontier-compliance/src/review.ts) · [Focused review tests](../../packages/frontier-compliance/test/review.test.ts) · [Wallet regression](../../packages/frontier-wallet/test/eligibility.test.ts)

## Review and outstanding evidence

G10 remains open. Counsel and Charlie must approve the scoped matrix, terms, publication and data schedules before any public commitment. A different frontier reviewer must walk each concrete entry, including worker retries, scheduled posts and cache withdrawal, assert a reason and zero effect calls on missing evidence, and race policy revocation with consent, signing, dispatch and retention jobs. Recheck unresolved claims and deletion tombstones across restore. F14-01 through F14-31 remain open. [Design, §5a and OPEN register](../frontier/compliance.md)

The retention boundary property uses seeds 13, 29, 20261203 and 2147483647 at 10,000 cases each. The broader design's matrix oracle and state-trace families remain outstanding. Devnet evidence is unavailable. The runner reports 0 devnet SOL and this item issued no transaction. There are no signatures or explorer links.

## Verification

A15 reported 2,662 registered, 2,576 passing, 86 TODO and zero failures.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,662 / 2,576 / 86 / 0 | 2,667 / 2,581 / 86 / 0 |
| Focused A16 | 0 / 0 / 0 / 0 | 5 / 5 / 0 / 0 |
| System | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |

All 19 offline end-to-end steps passed. The focused command is `node --test packages/frontier-compliance/dist/test/*.test.js packages/frontier-wallet/dist/test/eligibility.test.js`. The workspace manifest, lockfile, project references, generated indexes/counts/licences, dependency register and protected-change record include the new package. The devnet wallet script now expects a pre-signing Q05 denial. No devnet script ran.

On resumption, supply the Sol 60/69/74 contracts and the F3/F10 entry points. Counsel must classify which listing and social content may be published on each channel, approve its exact wording and authorize per-class collection and disposal rules. Existing origin and moderation decisions cannot establish any of these facts.

The full runner verification sequence exited 0, including all 46 repository checks. G10 remains pending independent review and sign-off.
