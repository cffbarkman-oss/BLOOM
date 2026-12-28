# @bark/frontier-ledger

## Purpose

Rehearse accrual, custody, reservation and delivery for a single synthetic project and asset using exact base units.

## Public API

The package root exposes types. In the test host, retain the simulation object for trusted setup, recovery and diagnostics. Give each actor only the handle returned by `forActor`. The host supplies a resolver bound to that principal. Every call, retry and read checks the current project, effective policy version, validity interval and role. Returning no identity revokes the handle. Call arguments cannot select a role.

| State-changing call | Only permitted role | Evidence still required by the ledger |
| --- | --- | --- |
| accrue | observer | Finalized matched trade earning with its creator-leg witness |
| accrueNonTradeEarning | observer | Finalized matched earning that is not a trade leg. An earning with a trade witness is refused |
| collect | observer | Finalized matched collection and balanced custody manifest |
| close | period-verifier | Complete scoped holder and earnings history |
| reserve | reservation | Scoped grant, fresh price, eligibility, rights and backing |
| reserveBatch | reservation | The reserve checks on every leg, with atomic rollback |
| handoff | dispatcher | Outstanding reservation, current eligibility and matching fresh grant and price |
| settle | reconciler | Historical delivery, reserved claim, source debit and spendable destination credit |
| release | reconciler | Final no-effect evidence and permanent closure |
| reserveExpenses | expense-controller | Eligibility, approved intent and operating budget |
| recordExpense | reconciler | Historical delivery against the reserved operating budget |

Each row denies the other eight roles. Holder, creator and operator are read-only. A holder can read claims for their beneficiary identity. A creator can read claims in the project bound by their authorization. Both receive request ID, amount and synthetic status. Page offsets count only visible claims. Operators can read the project's claim count and reserved liability total. Other roles have no actor-facing reads. The host's raw snapshots, balance queries, eligibility probes and recovery images are private.

## Stability

Test profile only. The fixture host models authority and evidence. Actual identity, approved policy and delivery qualification remain open. G5 is pending external reviewer.

The journaled history books every call in the table. Before item `fl-history-nontrade-01` (28 Dec 2026) it did not know `accrueNonTradeEarning` and recorded that call as refused. Restoring such an old record never books it:

- An earning that the ledger accepts today no longer matches its recorded outcome. Recovery stops with `inconsistent frame`.
- An earning that holds the scope today stays refused, and the restored scope is now held. That covers contradictory evidence and an earning for a closed period. The old writer never read that evidence. If it accepted new work afterwards, recovery stops with `inconsistent frame`.
- Any other refused record restores unchanged.

The history runs in the synthetic test profile only. It has no production storage, so there is no migration.

## Frontier markers

See the [qualification manifest](../../docs/frontier/F5-ROLE-DELIVERY-QUALIFICATION.json) for outstanding approvals and independent evidence.

## Tests

Run `npm test` for the synthetic role matrix, scoped reads, clock, accounting and recovery suites. The opt-in A23c localnet harness exercises fixture-funded settlement with the A14c program. Amounts and delivery observations from that run demonstrate mechanics only.
