# Paper account, simulated orders and reporting data flow

Snapshot: wave 3 through prompt 76 (`2727583`). Paper is a distinct fictional
mode. A local fill record or report is not a production-market observation,
calibration result, claim or authorization to trade.

```mermaid
flowchart LR
  subgraph client["Untrusted client"]
    U["Paper order intent, cancel/reset, report query"]
  end
  subgraph host["Trusted synthetic host"]
    A["Principal / account owner, read & write grant"]
    Q["Exact order-scoped synthetic quote observation"]
    K["Clock, paper config, reference seed"]
  end
  subgraph paper["Local paper mode boundary"]
    H["Paper records / R2 HTTP adapters"]
    R["PaperRecords intent and transition history"]
    SIM["ReferenceSimulator (host call only)"]
    L["PaperLedger fictional account state / receipts"]
    Arc["Reset archive / retired snapshots"]
    Rep["Scoped export / historical performance"]
    Deny["Calibration / competition frontier pending"]
  end
  U --> H --> R
  A --> H
  K --> R
  R --> SIM
  Q --> SIM --> R
  R --> L
  R --> Arc
  L --> Rep
  Arc --> Rep
  R --> Rep
  Rep --> H --> U
  R -. "unimplemented limit behavior" .-> Deny
  H -. "competition unavailable" .-> Deny
```

The simulator arrow is a library/host operation, **not** an HTTP fill or
quote endpoint. A recorded limit intent does not register an executable
trigger.

| Boundary | Data / checks | Stores and output | Evidence |
| --- | --- | --- | --- |
| Client → HTTP adapter | Explicit paper mode and synthetic host option, read scope, current principal/account binding and write grant for supported record operations. | Allowlisted intent/cancel/reset acknowledgements or private scoped views; local idempotency fence. | [Paper HTTP](../../../packages/server/src/routes/paper/http.ts), [paper HTTP tests](../../../packages/server/test/paper-records-http.synthetic.test.ts), [R2 paper tests](../../../packages/server/test/r2-paper.synthetic.test.ts). |
| Intent → record store | Exact base-unit amounts, identifiers, order kind and timestamps validated; no actual market trigger or funds reservation. | In-memory order state and append-like transition history (open/terminal), account-scoped cursor pages. | [Records](../../../packages/paper/src/records.ts), [validators](../../../packages/paper/src/validation.ts), [record tests](../../../packages/paper/test/records.synthetic.test.ts). |
| Host observation → simulator → fictional ledger | An exact order-bound supplied quote with explicit unknown/unavailable alternatives; deterministic reference simulator only. Mismatched/unavailable quotes do not create a fill. | Fictional paper-only receipt/balance/position records when a supported reference operation succeeds. No quote fetch or real effect. | [ReferenceSimulator](../../../packages/paper/src/simulator.ts), [PaperLedger](../../../packages/paper/src/ledger.ts), [simulator tests](../../../packages/paper/test/simulator.test.ts), [ledger hardening tests](../../../packages/paper/test/ledger-hardening.synthetic.test.ts), [records tests](../../../packages/paper/test/records.synthetic.test.ts). |
| Reset → lineage archive | Retiring current fictional account and starting new account with a separate record scope; prior history remains accessible to the owner. | Retired snapshot and order transition archive, no carryover qualification. | [PaperRecords](../../../packages/paper/src/records.ts), [records tests](../../../packages/paper/test/records.synthetic.test.ts), [HTTP cancellation/reset tests](../../../packages/server/test/paper-records-http.synthetic.test.ts). |
| Scoped history → reporting | Account and historical cut, observed/unavailable report facts, explicit disclosure and simulator identity. | JSON/CSV exports, performance observations with missing-state handling; unavailable competition/ranking. | [Record reporting](../../../packages/paper/src/record-reporting.ts), [performance](../../../packages/paper/src/performance.ts), [reporting tests](../../../packages/paper/test/record-reporting.synthetic.test.ts), [performance tests](../../../packages/paper/test/performance-hardening.synthetic.test.ts). |
| Synthetic records → repository parity | Explicit host fixture data; SQL reference contract distinct from the default in-memory domain store. | Synthetic adapter contract records only, not live settlement or proven production durability. | [Paper repository contract tests](../../../packages/paper/test/repository-contract.synthetic.test.ts), [adapter parity handoff](../../handoff/wave3-59-sql-repository-parity.md). |

## Review limits

Reference-naive results depend on supplied quote facts; they are not
empirical queue, latency, liquidity, slippage or profitability estimates.
`CalibratedSimulator` is a typed F15 pending boundary and limit orders
have no trigger/expiry/fill model. `UnavailablePaperCompetitions` does
not return an observed empty leaderboard; real eligibility, purpose,
retention and public release remain F14/Q05 and F14-18.
See [paper hardening](../../handoff/wave3-52-harden-paper-harness.md),
[paper records handoff](../../handoff/wave3-71-paper-orders-records.md),
[paper contract](../../paper.md) and
[privacy data map](../../privacy-data-map.md).
