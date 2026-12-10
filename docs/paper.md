# Paper accounts — simulation only

`@bark/paper` is a local, offline record and analytics package. **The results are
simulated, not live or verified performance.** No custody, conversion, live
authority, transactions, signing, wallet access, payout or on-chain calls exist in
this package. No UI is introduced. Its optional synthetic HTTP record service
is described below. It is a deliberately naive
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

## Order records and private history (wave 3 — 71)

`PaperRecords(seed, configPath?)` owns its own local ledger and reference
simulator. It adds lifecycle metadata without changing either implementation.
A market or limit intent uses explicit paper mode and reference-naive simulator,
a paper account ID, base asset, side, positive bigint base quantity, a quote
request reference, and an event time in milliseconds. A limit intent records a
positive `limitQuoteUnits` total in fictional cents for the entire order;
market intents have null instead. This is not a unit price, trigger or reserve.

New records begin open. A trusted local host can call `simulate` on an open
market record with its independently supplied, bound `PaperQuoteInput`. The
existing reference result is appended only if the ledger accepts it. A
missing, unavailable or mismatched quote rejects the record; an insufficient
fictional balance rejects the candidate without any fill. Cancellation also
ends an open order. Terminal states cannot be reopened, overwritten or filled
again. Limit simulation fails closed (F15); limit records can be cancelled but
do not match prices or execute. No pending fill, trigger, expiry, time-in-force,
queue, fee, slippage, price conversion, partial fill or calibration model is
implemented. Every order record and transition carries explicit paper mode,
simulator identity and canonical disclosure.

`history(accountId, {cursor, limit})` returns records by reverse creation order,
including immutable transition histories, with a bounded page and opaque,
account-scoped continuation cursor. Appends cannot shift an existing cursor
onto a duplicate record; status changes remain visible on subsequent reads.
This is an instance-local journal, not a fixed snapshot across pages or a
durable authenticated cursor. History reads return detached records.

`reset(accountId, atMs)` cancels remaining open intents and archives the
retired ledger snapshot and terminal record history. It creates a distinct
account with the configured allocation, no carried balance, cost history or
open intent. An archived account and its history stay readable but cannot
mutate. Reset is permanent within this journal; neither an allocation override
nor a refill is accepted.

`exportPaperRecords(records, accountId, "json" | "csv")` returns a private
disclosed export with a schema version, the account, exact balances, receipts,
order records, fills, transitions and retirement metadata. JSON uses decimal
strings for every bigint. CSV is lossless within the redacted export, with columns
`path,type,value`: JSON Pointer paths, explicit array/object rows and scalar
types, including `bigint` for exact decimal text. Arbitrary string values are
JSON string literals inside quoted CSV cells, not executable spreadsheet
formulas. For spreadsheet import set the value column to **text**; automatic
numeric coercion in spreadsheet programs can round large integers. No network
upload or public feed is provided. Exports omit private creator bindings,
including embedded founding-allocation accounts; raw archives stay in the
trusted host.

`paperRecordsPerformance(records, accountId, input, pnl)` supplies the
recorded fill history through the selected end time to the existing
`paperPerformance` reporting API, rejecting a window past retirement.
Valuations and flows remain independent tagged observations, not invented
balances. WAC, round trips, XIRR, and the encompassing performance view remain
reporting-only. `UnavailablePaperCompetitions` returns an explicit
`unavailable` observation for the account, not an empty standing or rank.
F14-18 (public competition policy), Q03 and Q12 are not decided by this work.

### Synthetic HTTP record service

The new owner-scoped endpoints under `/v1/paper/accounts` are default-off,
independent of the existing R2 read projections. A trusted host injects the
local journal, exact credential-to-creator binding, separate paper write
grant, idempotency store, and optional export/report readers. The absence of
configuration is unavailable, not a fabricated account or zero result.
Every read requires explicit paper mode. Mutations require a paper write
grant and an idempotency key, accept only declared fields, and return
record acknowledgements. Reset requires explicit confirmation. Creator ID,
allocation and time are host-controlled; no request-supplied creator identity
or arbitrary fill, quote amounts, valuation, or real-mode record is accepted.
Account and archive summaries, paginated order records, export, reporting and
unavailable rules are private no-store responses. See the generated
[route contract](routes.md) and [OpenAPI](openapi.json).

The existing R2 quote/review/simulate surfaces remain fail-closed: no approved
paper quote issuance, expiry/hash binding, single-use review or fill append
transport (F15/Q09/Q08). The trusted local reference simulator is not an
HTTP operation. No production identity, retention, durable idempotency,
distributed journal/recovery, calibration, real funds or rewards authority
is granted. The new HTTP surfaces are for explicitly configured synthetic
fixtures only; independent review and production approval remain outstanding.

## Synthetic activity leaderboard (wave 4 — 120)

`SyntheticPaperLeaderboard` is a local **simulated** activity preview. It
requires a trusted host's explicit synthetic test configuration and the test
deployment profile. It reads the entire local PaperRecords account/reset
inventory, including retired accounts; it does not accept user-uploaded
trades, arbitrary scores, or selected histories. The old paperRank,
UnassignedLeaderboard and /rules decisions are unchanged. This preview
is not a public competition, performance qualification, or reward program.

The ranking metric is the count of distinct completed paper trades, not
profit, return, volume, or balance. Windows use epoch milliseconds and
half-open bounds [startsAtMs, endsAtMs) from the trusted host clock:
rolling 24 hours (day), rolling seven days (week), and the complete
local journal from time zero (all-time). A first completed use of a quote
request counts at most once in a creator's entire lineage; repeat uses,
open, cancelled and rejected orders do not add activity. The provisional
minimum is three distinct completed requests at two or more fill times.
Tied counts share competition rank, with an opaque handle as display tie
order. There is no rank from one trade. These mechanics are fixture rules,
not owner-approved eligibility or calibrated paper performance.

Every creator starts private. The trusted local host binds current owner
identity before setting visibility; opt-out removes the handle and its row
from all subsequent reads, even for all-time. Opting back in creates a new
random pseudonym, not a hash of an account, creator, credential or wallet ID.
There is no HTTP visibility mutation or public identity lookup. Previously
shared copies cannot be recalled. Pseudonyms are not anonymity guarantees.
Reset retires the original account and preserves its lineage. An account
with a reset in the selected rolling interval is excluded until the window
passes; a reset lineage is excluded all-time. Retired fills are never
concatenated to boost the successor. A new identity or separate local store
is not proven to be a distinct person.

The trusted moderation host can inspect restricted duplicate-account review
hints for overlapping completed quote request references across different
local creator bindings. This is a local record-level heuristic, not a
finding of common control, misconduct or fraud. It uses no IP, device or
wallet fingerprint, reports no external action, and never publishes peer
identities or underlying references. Potentially duplicated activity is held
out of test standings pending review, not a denial of account access.
The S66 workspace has no paper-account target/decision authority; no social
or token moderation action is manufactured. The synthetic whole-inventory
read refuses more than 128 accounts or 20,000 order records rather than
rank a partial cohort. See [ranking API](rankings.md) and the
[privacy inventory](privacy-data-map.md) for the pending scope.
