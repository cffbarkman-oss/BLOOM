# A05 · Exact accrual and claims ledger

Date: 2026-12-04

**Disposition: STOP at F5 acceptance. The wave-3 ledger contract kit and qualified F10 on-chain delivery evidence are unavailable.**

## Implementation and evidence

The private workspace has a type-only public root. Enabling F05 invokes the Q03 decision gate. Its internal simulation composes the ledger asset, fund class, claim and direction interfaces with versioned synthetic facts. Each session covers one project, fee asset and initially verified empty vault. It books collection independently of earning and keeps operating, restricted, referral and beneficiary funds separate. Positive entries transfer the same integer amount between two buckets in one class and asset. Option 2 remains an interface. The package has no chain, signing or payment entry point.

Source files are in `packages/frontier-ledger/src`. Tests and synthetic fixtures are in `packages/frontier-ledger/test`. The external offline composition script `scripts/frontier-ledger-properties.mjs` runs the wave-2 harness against fresh sessions through its published subpath. The workspace manifest, lock, project references, generated inventories, dependency and assumption registers, handoff index and protected change record describe this patch.

| Threat or invariant | Executed evidence |
| --- | --- |
| Fractional rights disappear when a daily split rounds down | Thirty 1/3 accruals per holder, a single one-unit payment, compatible 3/5 and 2/5 lot locks, canonical encoding negatives and independent cross-product checks. |
| A collection or receipt is counted as a second earning | Separate occurrence IDs and immutable source lots. Duplicate earning, delivery and changed-content cases. |
| Fees or protected funds subsidize a claim | The 22-unit custody manifest includes creator 7, referral 3, operating 10 and restricted 2. A funded operating or referral bucket cannot reserve an unfunded beneficiary claim. No protected principal funding method exists. |
| A sale, retroactive split or partial history changes vested rights | Half-open intervals, complete synthetic account manifest, 151200/194400 owner weights, old and new effective boundaries, late earning after close, zero denominator and idempotent closure. |
| Torn or stale synthetic history enables a second payment | Reopen each committed frame against an external expected head, truncate each proper frame prefix, reject duplicate frames and replay a completed receipt. Durable storage remains open. |
| Retries or batch failures erase an unpaid right | Exact lot reservations, scoped single-use grant, expiry, locked rights on unknown outcome, one matched delivery per reservation, mismatch quarantine and all six independent leg orderings. |

Fixed seeds are 13, 29, 20261203, 104729 and 2147483647. The split cross-product oracle runs 2,000 cases per seed. The existing wave-2 property runner generates 100 cases per seed at two integer scales and checks postings, balances, carry, splits and actual simulated effects. These checks cover a subset of the §5a acceptance matrix.

## STOP notes and G5

At base `f9dd04d`, `@bark/ledger/package.json` exports its index and harness. Importing `@bark/ledger/test-kit` fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`. The wave-3 prompt 57 specifies that independently supplied kit. There is no implementation in this checkout or the local wave-3 ref. Recreating the recon package export would change the upstream acceptance contract. The local property runner is wave 2. A legacy entitlement stores millionths of a base unit. One third requires 1,000,000/3 millionths, so an adapter cannot return that entitlement exactly through the original result type. The internal fixture interface retains numerator and denominator. The legacy settlement signature takes a request and entitlements alone. A matched delivery fixture supplies the additional evidence needed for a simulated discharge.

The synthetic delivery fixture supplies a finalized matched occurrence, checkpoint, source debit, destination spendable credit and complete residual-delta list. It exercises the accounting boundary. Discharge against an observed chain transaction requires F10 to qualify the source, destination, asset and execution-attributed deltas together. F4 and F10 have supplied no such capture here. Devnet evidence is unavailable at the runner-reported balance of 0 SOL. There are no signatures or explorer links.

The tests invoke ASSUME-Q03-SYNTHETIC-FEE-SHEET and ASSUME-SETTLEMENT-OPTION-3. Rates and directions come from explicit synthetic inputs. A03 stopped before supplying a versioned devnet fee sheet. The worked vectors provide their own rates. Devnet rates remain unspecified. G5 requires a different author to rederive the vectors, review per-class and physical custody segregation, and compare the complete history against an independently authored model. The checked-in cross-product test and the previously authored wave-2 harness provide partial coverage.

F5-O1 through F5-O20 remain in the design register. Production blockers include owner approval of Q03 terms, Q01 provider and settlement qualification, Q02 instructions and identity, Q05 eligibility, Q06 payment roles, Q08 atomic durable storage and recovery, and Q09 historical ownership, price and evidence qualification. The full §5a suite still needs cross-process durability and crash tests, shared-vault and cost/charge histories, adverse corrections, P2 histories, independent model review and F10 observed parity. The ledger currently supports only an in-memory, synthetic, zero-charge claim. Charity replacement and boost expenditure have no active implementation. [F5 OPEN register](../frontier/claims-ledger.md#open-register)

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,625 / 2,539 / 86 / 0 | 2,639 / 2,553 / 86 / 0 |
| F5 item | 0 / 0 / 0 / 0 | 14 / 14 / 0 / 0 |
| System | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |

The runner verification sequence exited 0 on Node 22.23.5, including all 19 offline end-to-end steps and the aggregate repository checks. The item command `node --test packages/frontier-ledger/dist/test/*.test.js` exited 0. The independent wave-3 contract kit verification remains blocked at module resolution.
