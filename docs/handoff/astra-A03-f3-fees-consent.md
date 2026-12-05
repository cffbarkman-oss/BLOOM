# A03 fee waterfall and one-use consent

Date: 2026-12-04

**Disposition: STOP — the specified injected store cannot guarantee atomic consent consumption at `fabb67e`.**

## Store evidence

The available quote gate takes caller-supplied consent, attempt count and debit history. The available repository test adapter exposes separate read and append methods. Neither offers a conditional transaction over consent, operation, shared payer funds, attempt and idempotency records. The required wave-3 prompt 59 SQL artifact and wave-3 contract kit are absent from this checkout. The prompt 59 specification describes schema and repository parity for recon stores and supplies no F3 transaction text. [Quote stub](../../packages/quote/src/stubs.ts) · [Store contract](../../packages/integration/test/store-contract.ts)

Two workers can observe the same available consent or the same available funds for different operations. Unique consent IDs alone cannot prevent both operations reserving 60 units against 100 shared units. A crash between recording consumption and reserving funds could also leave the records inconsistent. A process-local mock could demonstrate one winner in memory but would provide no evidence for the specified store integration.

## Gate G3 and resumption

Resume with an injectable store contract and matching SQL that conditionally consume the grant, check the operation and shared resource versions, increment the ordinal, reserve gross amounts and record the idempotent result in one commit. Replaying a committed request must return status without granting a second attempt. Test 100 concurrent consumes for exactly one committed reservation, race distinct operations over shared funds, and replay across failures before and after commit. Rebuild attempt count, spent gross and unresolved holds from committed records. Recovery credits must never replenish gross retry capacity.

G3 remains open. A different author must review the arithmetic against the independent §5a oracle and verify the store races and fault histories. Required property seeds are 0, 1, 42, 20261203 and 2147483647. None ran on F3. The A–D examples specify synthetic inputs. No owner fee rate was inferred. The planned assumptions are ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q01-CONFIG-A and ASSUME-Q05-DENY-EFFECTFUL. ASSUME-Q08-ACID-STORE describes the missing integration. No runtime assumption was invoked.

F3-O1 through F3-O28 remain open, including Q03 fee policy, Q08 persistence, Q01 provider qualification, Q02 signing authority, Q09 freshness and Q05 eligibility. The runner reports zero devnet SOL. No transaction was attempted and no signature or explorer link exists. [Design and OPEN register](../frontier/fees-and-consent.md)

## Verification

A01 recorded 2,625 registered, 2,539 passing, 86 TODO and zero failures at the base. F3 stopped at the store contract check before implementation. This patch records the handoff, registers it in the index and annotates the Q08 assumption with the integration status. It adds zero runtime tests or package exports.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,625 / 2,539 / 86 / 0 | 2,625 / 2,539 / 86 / 0 |
| System | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |

All 19 offline end-to-end steps passed. The item command `node --test packages/frontier-fees/dist/test/*.test.js` reported zero tests on Node 22.23.5. G3 has no implementation test evidence.
The full runner workspace verification command exited 0.
