# Derived metrics

The token page needed concentration and flow, and until now a caller had to register them. That made
the read path work only for mints someone had prepared. Everything here comes from events the
indexer already wrote, so **a mint with trades has metrics without registration**.

~~~text
GET /tokens/:mint/metrics
{trades, buys, sells, volumeQuote, attributed, unattributed, malformed, uniqueTraders,
 firstTradeAt, lastTradeAt, orderUnknown, price, concentration,
 quoteDenomination, quoteUnavailable, unknownQuoteTrades, byQuote, amountIncomplete}
~~~

---

## The honest part: attribution counts

A trade with no `trader` field is **not** a wallet. The response reports usable trades with and without
wallet/side attribution, and separately counts malformed rows excluded from the statistics.
`trades` is the observed total (`attributed + unattributed + malformed`); when no usable trade exists,
`price` is null.

Concentration is computed only over attributed trades. A version of this that assumed every trade had
a wallet would produce a holder count that looks precise and is fiction - the same failure as an
unrun risk check reported as "no risks found".

---

## Price chronology and quote evidence (S103)

Each known quote-denomination series uses the earliest and latest valid event
times for opening and closing price. Equal-time observations use the shared
replay key (slot, transaction position and occurrence identity), with a
deterministic fallback; `orderUnknown: true` discloses unresolved ties or
contradictions between chain and event time. A timestamp-oriented display
is not an authoritative reconstruction of chain sequence. Overall
`firstTradeAt` and `lastTradeAt` cover usable activity across all series.

Unpriced activity explicitly marked with the unknown quote mint is counted
in `unknownQuoteTrades`. Its raw observed amount, if available, does not
establish a currency or a price. The compatibility `price` and
`volumeQuote` fields are null for unknown or mixed quote denominations;
known series remain separate in `byQuote`. No missing quote or price is
inferred as SOL or zero.

## The caveat on concentration

It is computed over **net base held per trader from trades**: buys minus sells. Transfers are not
indexed, so it **understates** a holder who received tokens and **overstates** one who moved them out.
The field is named for what it measures, and this page says so rather than letting a chart imply
custody.

That is also why the module sits next to analyseConcentration instead of duplicating its maths: the
same HHI, Gini and top-N cuts, over a different holder set.

---

## What it does not derive

- **Identity** (name, symbol, decimals) - not in the event stream; a mint address is what the chain
  gives you.
- **Launch progress** - needs curve reserve state, which the current decoder does not carry.
- **Risk and authenticity** - external inputs by design (GoPlus, signed claims).
- **Price history beyond the trades** - no oracle, no candles from another venue.

Those remain the missing fields on the registered page route, and this route does not pretend to fill
them.

---

## Tests

Five package tests: sides and volume, attribution counting, concentration over net holdings, a trader
who sold everything not counting as a holder, and an empty mint producing nulls. Plus two server tests
over HTTP: derived metrics without registration, and an unknown mint returning zeros rather than
invented values.
