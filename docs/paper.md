# Paper accounts — simulation only

`@bark/paper` is a local, offline record and analytics package. **The results are
simulated, not live or verified performance.** No custody, conversion, live
authority, transactions, signing, wallet access, payout or on-chain calls exist in
this package. No UI or API route is introduced. It is a deliberately naive
reference implementation, not a calibrated simulator or production account system.

## Accounts and record boundaries

- `PaperAccount`, `PaperOrder`, `PaperFill` and `PaperPerformance` have mode
  `paper` and separate account/order/fill/receipt ID namespaces. They reuse
  vocabulary from the project, orderentry, execution and pnl packages without
  importing signing, wallet or execution methods. The compiler rejects live,
  demo and event account types at paper boundaries. Runtime checks reject
  forged modes, inconsistent model disclosures and mismatched account IDs.
- The fictional quote asset is `paper-usd-cent` (one unit = one simulated USD
  cent). `config/paper.json` records a **PREFERRED, not final** starting
  allocation of 1,000,000 units ($10,000). No exchange rate or redeemability
  is implied. Base asset quantities and quote amounts use bigint base units;
  times are explicit Unix milliseconds.
- `PaperLedger` is an append-only **in-memory** record store. It creates one
  active account per creator within that ledger instance, appends founding,
  order, fill and reset receipts, and derives detached simulated balances from
  those records. IDs are namespaced, with random opaque local account/receipt
  identifiers (not keys). A registered order can have one supplied full
  reference fill; identity, quantities, side, quote reference, minimum model
  delay and chronological append order must agree. Overspending, overselling,
  duplicates and mismatches are denied. No authoritative fill, fee or
  settlement computation is performed, and registering an order does not
  reserve funds. The model does not cover partial/pending fills or matching.
  The ledger accepts caller-supplied fictional fill records; it does not
  independently attest their quote price or exact quote arrival time.
- All refills are explicitly denied. A reset appends a retirement receipt to
  the old account and a fresh allocation to a **new** account ID. The old
  account, balances, receipts, orders and fills are retained and readable;
  retired accounts cannot be mutated. No cross-account performance merge,
  carryover or refill qualification. Retention is within the instance only;
  durable persistence and host identity/authorization are not implemented.

## Reference fill simulator

`FillSimulator.simulate(order, quote)` consumes an explicitly paper-bound
`PaperQuoteInput`: observed, unknown or unavailable. An observed
`PaperQuote` is for one exact order quantity; its strictly positive
`allInQuoteUnits` total is supplied in fictional cents, already inclusive of
all quoted costs. No quote is fetched, and no fees are recomputed.

`ReferenceSimulator(seed)` copies that amount exactly (buy or sell, never a
better price) and assigns a simulated timestamp of
`max(order.createdAtMs, quote.quotedAtMs) + delayMs`. The unsigned 32-bit seed
chooses a fixed, nonempirical delay of `100 + seed % 101` ms; there is no actual
waiting. Repeating the same seed, order and quote produces the same fill ID,
quantities and timestamp. This is **reference-naive**: no additional market
impact beyond the quote, queueing, partial fills, price movement during the
delay, venue availability, expiry model, liquidity or probabilistic
confidence estimate. Quote availability and all-in values are caller facts,
not independently checked against markets. Unknown/unavailable quotes produce
distinct typed rejections, not zero-priced fills. Mismatch or malformed
observed quotes reject; malformed/non-paper orders throw input errors. A
simulation result never mutates the ledger on its own.

Example (fictional local data only):

~~~ts
import { PaperLedger, ReferenceSimulator, type PaperOrder } from "@bark/paper";

const ledger = new PaperLedger(42);
const account = ledger.createAccount("synthetic-creator", 1000);
const order: PaperOrder = {
  mode: "paper", disclosure: account.disclosure, accountId: account.id,
  id: "paper:order:synthetic-buy", side: "buy", baseAssetId: "synthetic-base",
  baseUnits: 10n, quoteRequestId: "synthetic-quote", createdAtMs: 1100,
};
ledger.registerOrder(order);
const result = new ReferenceSimulator(42).simulate(order, {
  status: "observed",
  value: {
    mode: "paper", accountId: account.id, orderId: order.id,
    requestId: order.quoteRequestId, baseAssetId: order.baseAssetId,
    side: order.side, baseUnits: order.baseUnits,
    allInQuoteUnits: 100n, quotedAtMs: 1101,
  },
});
if (result.status === "filled") ledger.recordFill(result.fill);
const snapshot = ledger.snapshot(account.id);
~~~

`CalibrationSource` is a source metadata interface only.
`CalibratedSimulator` throws `FrontierPendingError` (legacy export: `NotImplementedError`) with item F15 and message `TODO(frontier: F15)` without
reading history or falling back to a mislabeled simulation. Q09: source,
adequate real-fill history, coverage, calibration and uncertainty approach remain
undecided. No collector or live source is attached.

## Performance reporting

`paperPerformance(account, input, pnl)` wraps the existing `@bark/pnl`
`portfolio` implementation and its additional reporting-only analytics
(inject the module as `pnl`; no new runtime dependency). Input explicitly binds the account, quote asset and simulation
disclosure. Provide complete lifetime fill history through period end in
append order, supplied end marks (rational fictional cents per base unit),
reporting window, start/end equity and external flows as tagged observations.
No mark is fetched or assumed; missing/oversold history and missing marks
produce explicit unknown/unavailable outputs, not a fake aggregate zero.
FIFO realized and unrealized PnL describe **account lifetime through end**,
while flow-neutral PnL and return describe the stated period. Inherited
integer FIFO lot rounding remains unchanged; no stronger accuracy claim is
made. A zero from a fully observed empty history is not missing data.

Flow-neutral PnL is end equity minus start equity minus net signed external
flows. Deposits and increases in allocation are positive inputs;
withdrawals and allocation decreases are negative. These are hypothetical
or supplied reporting observations, **not ledger refill instructions**.
Time-weighted return (primary) compounds each observed pre-flow equity /
previous post-flow equity ratio and the last segment, then subtracts one.
It is an exact reduced bigint ratio, non-annualized; it becomes
unknown/unavailable if required valuation boundaries are missing,
inconsistent, or a denominator is nonpositive. The end-to-end PnL can be
available even when the intra-period marks required for TWR are missing.
A mid-period deposit with two 10% growth segments reports 21% TWR, excluding
the deposit itself from PnL.

Three additional observations are explicitly **reporting-only**:

- Weighted average cost is a per-asset lifetime-through-end report in
  exact bigint rational fictional quote units. Cost basis, cost released
  and realized PnL are not rounded inside WAC; average cost is null when
  the holding is flat. The explicit quote identity is `paper-usd-cent`
  (whole fictional cents, precision zero), never a live token or a
  currency conversion.
- Round trips count FIFO matched buy/sell slices over the same lifetime
  history, not flat-to-flat account cycles. A sell spanning two buy lots
  contributes two matches; open remainders are not counted as closed
  matches. The upstream reporting-only API also returns the open lots.
  The paper adapter supplies the validated append order, including
  equal-time observations; it does not infer live chain chronology.
- Money-weighted return (XIRR) is annualized on an actual/365-day basis
  and is separate from the primary, non-annualized time-weighted return.
  For the stated period, starting equity and deposits/allocation
  increases are negative investor cashflows, ending equity and
  withdrawals/allocation decreases are positive. Equal-time flows net
  before solving. Endpoints and complete flow amounts suffice even
  without intra-period equity observations; known conflicting
  boundaries still invalidate the return. No sign change or a failed
  solve gives an explicit unavailable reason, never NaN or infinity.

Missing or incomplete fill history propagates unknown/unavailable to
the lifetime reports; missing marks alone do not erase observed cost
basis or matched quantities. An observed empty history has no positions
and zero matches. See [PnL reporting contracts](pnl.md#paper-account-reporting-only-analytics)
for denomination, rounding, pairing and solver details. These reference
figures retain the simulated-results disclosure. They are not verified,
calibrated performance, live account PnL, settlement, claims, fee or
reward authority. F15 calibration and independent qualification remain
open, as do F12/F5 live presentation and claims boundaries.

## Rank and leaderboard

`paperRank` reads the config's rookie through diamond display labels. The
intermediate labels are provisional; Q03 rank qualification method, units
and numeric thresholds are unknown, explicitly represented as
`{"status":"unknown"}`. No thresholds are inferred from live reward or
competitor programmes. The config parser rejects active rank policy until
that decision is made. Supplied paper volume may be observed, unknown or
unavailable; rank is unknown for all volumes. Paper volume is categorically
ineligible for live rewards, cashback or referral income.

`Leaderboard` / `UnassignedLeaderboard` returns an explicitly unassigned
empty list with disclosure, not evidence of no eligible traders. Public
competitions, paper rewards and leaderboard rules are an unassigned owner
decision; `PaperPublicRules` is a read-only TODO contract with only unknown
policy states and no implementation. Leagues, tournaments and prizes are out
of scope.

## Disclosure and verification

All simulated result envelopes — accounts, orders, fills, fill rejections,
ledger receipts and snapshots (including balances), refill denials,
performance/unknown reports, rank and the empty leaderboard — carry
`mode: "paper"` and a disclosure with the seed, model, latency model and
delay, impact model, `verification: "not-verified"`, and the literal
statement "Simulated results only; not live or verified performance."
Nested account/order/fill records carry the same disclosure. Configuration
and source-description inputs are not performance results; invalid input
errors do not imply simulated outcomes. The calibrated frontier yields no
result. Tests use synthetic fixtures only.

Verification: `npm run build && npm test`. Tests cover compile-negative
mode separation, append-only reset/denied refill, given-quote determinism
and no price improvement, typed missing-quote rejections, FIFO missing
data, flow-neutral performance with deposits/withdrawals/allocation
changes, rank exclusion and disclosure across public result paths. See
[handoff 12](handoff/12-paper-account.md) for gates and limitations.

The [wave 3 harden pass](handoff/wave3-52-harden-paper-harness.md)
adds generated properties for validation, memory-only receipt history,
explicit missing observations, report-only adapters and canonical
reference disclosure. These are local simulation invariants, not
calibration, durable storage, live mode conversion or production
qualification.
