# N04 manual synthetic order state machine

26 October 2026. New bounded offline development window. Base `52fb47d`; files exclusively under `phase-a/launchpad/overnight/orders/` plus this report. No accepted journal/UI/core or financial model was changed.

Implemented pure deterministic conditional-order orchestration with manual synthetic ticks and outcomes. Price, saved-reference percentage and explicit circulating/fully-diluted market-cap conditions use exact integers. The existing two-consecutive-qualified-observations/chain-update rule and explicitly selected fast mode are preserved. Ladders are atomic; dormant orders disclose contingent funds, triggers reserve available units, child exits are bounded by confirmed parent fills, and sibling cancellation remains pending until outcome evidence. Partial/unknown reservations cannot be reused. Cumulative outcome and request/tick IDs deduplicate, while changed retries, stale versions, invalid limits and insufficient funding fail without mutation.

Reuse: existing exact amount, strict record, canonical hashing and immutable-seal primitives. No fee engine, package, SDK, network, wallet, timer, actual monitoring or trading was introduced. Additional input inspection rejects nested accessors, hidden array methods, symbols and malformed JSON before canonical hashing. Source hashes and exact order-contract references are recorded in `SOURCE-RECORD.json`.

Validation: `node --test phase-a/launchpad/overnight/orders/orders.test.mjs` passes 26 cases, including 100 varied-quantity partial-fill conservation sequences, parent/child shared exposure and late sibling fills after cancellation requests. `node --check` and whitespace checks pass. This is implementer evidence pending independent review; it does not qualify actual provider enforcement, monitoring capacity, production order semantics or quote/fee behavior.

Explicit limits: all clocks, supply, prices, authorizations and receipts are supplied synthetic inputs. The model has no durable store itself; journal/UI integration is a separately reviewed task. `first-fill` versus `complete-fill` sibling cancellation is an explicit simulation input, not a new production policy. No customer order cap, paid priority, final tariff, fee omission from a real quote, or new custody/permission is selected. No claim is made for the broader 10,000/100,000-order capacity targets or later trailing/copy/AI mandates.

## Independent-review correction

The reviewer found that separate groups referencing the same parent could each reserve that parent's full quantity when unrelated holdings masked the over-allocation. Capacity now aggregates every closed and reserved child exit across all groups sharing a parent, without adding a one-group or customer cap. Two adversarial tests cover simultaneous reservations and sequential reuse after an earlier group's exit. The corrected suite has 28 passing tests; independent closure remains separate.

A subsequent P3 review found that `inspect()` exposed nested references when given a valid JSON-restored (unfrozen) book. It now returns a fully detached presentation clone. The new regression mutates returned orders, intent receipts and tick data and verifies that the restored source book is unchanged. The corrected suite has 29 passing tests; no financial policy or transition semantics changed.
