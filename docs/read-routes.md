# The read routes, and where the 501s went

Nine read routes answer; the ones that do not are writes or need data the store cannot hold.

| Route | Source | Honesty property |
| --- | --- | --- |
| `GET /health` | store + indexer handle | `indexer: null` means nobody fills the store |
| `GET /trades` | store, paginated | cursor, not offset guessing |
| `GET /tokens/:mint` | registered inputs | names what it cannot supply in `missing` |
| `GET /tokens/:mint/candles` | store | interval validated |
| `GET /tokens/:mint/metrics` | store | counts attributed vs unattributed trades |
| `GET /tokens/:mint/markers` | store, non-trade events | **empty means no event, not no marker** |
| `GET /tokens/:mint/chart.svg` | store + renderer | placeholder, never a blank box |
| `GET /tokens/search` | store | returns mints and activity, not invented symbols |
| `GET /metrics` | request collector | key-gated |

Still `501`: `/launches` and `/wallets/:address` (they need a launch ledger and a label store the
server does not hold), plus the write routes, which are gated and honest about being unbuilt.

---

## Two route-table bugs this round exposed

1. **`/tokens/search` was captured by `/tokens/:mint`.** The table iterated in declaration order and
   the param route matched first, so search answered 404 for a mint called "search". Routing now
   sorts by literal-segment count, and a test pins it.
2. **A markers route that returned price-derived markers would have lied.** It returns only events
   that carry a marker, so an empty array means "no launch, graduation or fee-change event is
   stored" - which is a different sentence from "this token has no markers".

---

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

## `GET /launches`

Derived from the store, no launch ledger required:

~~~json
{ "launches": [{ "mint": "...", "firstTradeAt": 1700000010, "lastTradeAt": 1700000200,
                 "trades": 42, "creator": null, "sources": ["pumpfun"] }],
  "total": 1, "missing": ["creator (no launch event indexed)"] }
~~~

**A launch is a mint with a first trade.** That is all the trade stream proves, and the route says so
rather than inventing a launch time from a create event it never indexed.

Two details worth stating:

1. **The creator is null unless a launch event carries one**, and the response names that in
   `missing`. Omitting the field would read as "this token has no creator", which is a different
   and much worse claim.
2. **Creators are collected in a first pass.** A launch event can arrive before the first trade, so a
   single pass would drop it - a bug the test caught immediately, because the fixture puts the launch
   event first.

