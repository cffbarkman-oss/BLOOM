# The read routes, and where the 501s went

The initial nine read routes were implemented before the remaining launch and wallet reads below.

| Route | Source | Honesty property |
| --- | --- | --- |
| `GET /health` | store + indexer handle | `indexer: null` means no local indexer is observed; an external writer may be active |
| `GET /trades` | store, paginated | cursor, not offset guessing |
| `GET /tokens/:mint` | registered inputs | names what it cannot supply in `missing` |
| `GET /tokens/:mint/candles` | store | interval validated |
| `GET /tokens/:mint/metrics` | store | counts attributed vs unattributed trades |
| `GET /tokens/:mint/markers` | store, non-trade events | **empty means no event, not no marker** |
| `GET /tokens/:mint/chart.svg` | store + renderer | placeholder, never a blank box |
| `GET /tokens/search` | store | returns mints and activity, not invented symbols |
| `GET /metrics` | process-local observability registry | off by default; admin scope plus explicit env opt-in |

At that stage, `/launches` and `/wallets/:address` still returned `501`. The implementations below
answer from indexed observations without pretending to have a launch ledger or a label store.

---

## Two route-table bugs this round exposed

1. **`/tokens/search` was captured by `/tokens/:mint`.** The table iterated in declaration order and
   the param route matched first, so search answered 404 for a mint called "search". Routing now
   sorts by literal-segment count, and a test pins it.
2. **A markers route that returned price-derived markers would have lied.** It returns only events
   that carry a marker, so an empty array means "no launch, graduation or fee-change event is
   stored" - which is a different sentence from "this token has no markers".

---

## Bounded history windows

The legacy trade, candle, marker, preview and registered-page reads select from
ordered indexes maintained with accepted event writes. Trades retain newest-first
replay order and the existing canonical occurrence cursor (`limit` defaults to
50, clamped to 1..200). Markers retain ascending replay order. Candles are
preaggregated by the shared chart contract: a read does not split an OHLC
bucket. Candle and registered-page responses select the latest window first,
with candles within the window in ascending bucket time; continue toward older
windows. The SVG preview selects at most its requested candle `limit` (default
90). Markers, candles and both registered-page forms accept `limit` in
1..500 (default 500); every history request copies at most 500 results.

Where more rows remain, JSON responses have `partial: true` and an opaque
`nextCursor`. All six representations expose the same continuation in
`X-Bark-History-Partial: true` and `X-Bark-History-Cursor` headers.
Pass the cursor as `cursor=` on the same route and subject, preserving its
candle interval where applicable. Malformed or unrelated list cursors
return 400 `invalid_cursor`; unknown positions in well-formed cursors
restart at that list's first window. Trades retain the historical route-scoped
cursor format and therefore a mint filter change may restart the list.
Marker `events` continues to count all indexed markers for the subject, not
only this page. A missing continuation means the current indexed direction
is exhausted, not that the chain history is complete. No historical snapshot
is pinned; backfills and compatible enrichments can change the observations.

On normal unchanged reads, selection is a position lookup and bounded copy;
on acknowledged writes or separate-reader refresh, only affected candle
buckets are recomputed (older buckets remain indexed). Separate-reader refresh
retains the existing fixed 16 MiB byte limit, verifies the retained prefix
before applying new complete rows, and never writes the journal. Refresh still
reads/hashes the bounded image and a heavily populated affected bucket may be
expensive to rebuild: this is a bounded local reference, not a throughput
or capacity claim. A failed refresh returns retained observations with
`stale: true` (JSON) and `X-Bark-History-Stale: true`. Partial/stale
representations are not cached. If the history is stale, even an empty result
or exhausted cursor describes only the last known view, not fresh absence.
Check `/health` for independent store and completeness diagnostics.
The registered page also names the bounded/unknown history in its existing
missing-evidence field. No new UI or financial calculations are involved.

## Markers

`GET /tokens/:mint/markers` maps stored non-trade events to `{ time, kind, label, amount?, source }`.
A graduation marker exists only because pumpswap's create-pool event produced one (F68's sibling
work); the route does not infer a boundary from prices.

---

## Search

`GET /tokens/search?q=&limit=` searches **what is indexed**: a mint with trades. Identity (symbol,
name) is not in the event stream, so results name the mint and its activity rather than inventing a
symbol nobody stored.

---

## `GET /launches?limit=&cursor=`

Derived from the store, no launch ledger required:

~~~json
{ "launches": [{ "mint": "...", "firstTradeAt": 1700000010, "lastTradeAt": 1700000200,
                 "trades": 42, "creator": null, "sources": ["pumpfun"] }],
  "total": 1, "missing": ["creator (no launch event indexed)"] }
~~~

**A launch is a mint with a first trade.** That is all the trade stream proves, and the route says so
rather than inventing a launch time from a create event it never indexed.

Results are ordered by newest observed first-trade time, then by mint ascending for ties. The
limit defaults to 50 and is clamped to 1..200. When more rows remain, the response also includes
`nextCursor`: pass that opaque, route-scoped cursor back to resume **after** the last returned
mint. A malformed cursor or one for another route returns 400 `invalid_cursor`; an unknown
position in a well-formed cursor restarts at the first page. `total` counts all indexed mints in
the current view, not just those on this page. There is no pinned snapshot: historical backfill
can change the observed first-trade time of a mint and therefore its ordering.

Launch status and lifecycle are **not established** by the trade observations. Status is not
returned, and a `status` query parameter returns 400 `bad_request` rather than silently returning
unfiltered data. The absence of a continuation means the end of this indexed result, not complete
coverage of actual launches.

Two details worth stating:

1. **The creator is null unless a launch event carries one**, and the response names that in
   `missing`. Omitting the field would read as "this token has no creator", which is a different
   and much worse claim.
2. **Creators are collected in a first pass.** A launch event can arrive before the first trade, so a
   single pass would drop it - a bug the test caught immediately, because the fixture puts the launch
   event first.


---

## `GET /wallets/:address` (key-gated)

Realised PnL from the fills the server already indexes, plus the labels it cannot supply:

~~~json
{ "wallet": "...", "fills": 2, "unattributedTrades": 0,
  "malformedTrades": 0, "unknownCostTrades": 0,
  "positions": [{ "mint": "...", "baseHeld": "0", "realizedPnl": "500", "oversold": false }],
  "realizedPnl": "500",
  "labels": null,
  "missing": ["labels (no label store on this server)", "unrealised PnL (no price source)"] }
~~~

Two fields exist only to prevent a misreading:

- **`labels: null`** rather than an empty array, because an empty array reads as "this wallet has no
  labels" while null reads as "this server has no label store". The `missing` entry says which.
- **No `unrealisedPnl` field at all.** A zero would read as a valuation nobody computed; the
  `missing` entry states that no price source is connected.

`unattributedTrades` counts trades that carried no wallet. A PnL built by ignoring them is a PnL over
a subset, not proof of complete history. `unknownCostTrades` identifies
the subset of malformed trade observations excluded for unknown or invalid
amount evidence (including an explicitly unknown quote identity). It is
not an additional count to sum with `malformedTrades`. Coverage counts
are conservative over the indexed trade history, not proof of a specific
wallet's complete inventory. The `missing` list names unknown exact PnL;
excluded costs never become zero-valued fills. `orderUnknown: true` on a
position means ambiguous chronology; any numeric FIFO estimate is provisional,
not established by signature or ID spelling. Legacy cross-denomination wallet
grouping/valuation remains an unresolved F16 read-model contract.

---

## The last read route

With this, **every read route answers**. The only 501s left are the two write routes:

| Route | Status |
| --- | --- |
| `POST /orders` | authenticated, 501 - submission is unbuilt |
| `GET /orders/:requestId` | authenticated, 501 - needs an order store |

That is the boundary the server has aimed at since its first version: no route pretends to have data
it does not have, and the two that remain unimplemented are the two that would move money.


---

## Labels, when there is a store

`GET /wallets/:address` used to return `labels: null` unconditionally. It now serves labels when the
server is configured with a store, and keeps null when it is not:

| Server | Response |
| --- | --- |
| no label store | `labels: null` + `missing: ["labels (no label store on this server)", ...]` |
| a label store | `labels: { best, conflicts, stale, considered }` and the entry leaves `missing` |

The distinction is the same one used everywhere else: **null means "no store", never "unlabelled".** An
empty array would read as "this wallet has no labels", which is a claim about the wallet rather than
about the deployment.

The resolution carries its **evidence** with the label, so a UI can show why a wallet is called what
it is called - which is the whole point of the provenance rules in the labels package.

