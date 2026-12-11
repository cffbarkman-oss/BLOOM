# Observed market candles and statistics

The synthetic marketplace read model provides display analytics over recorded
projection trades. Every successful report is labelled
`display-only: not an executable price`. A candle is not a quote, fill,
settlement, liquidity measurement, risk assessment, or permission to trade.
Neither the reporting model nor its HTTP adapter selects a venue, queries an
oracle, or constructs a transaction.

## Data interpretation

- Scope is the canonical asset identity (chain and address) and an explicit
  projection commitment. Confirmed and finalized projection tracks are
  independent. Finalized here describes an observation's commitment only,
  not economic reconciliation or complete historical coverage.
- Candle time is the start of a UTC Unix-seconds bucket. Supported intervals
  are 1 second, 1 minute, 5 minutes, 15 minutes, 1 hour, 4 hours and 1 day.
  The range is half-open (`[from,to)`) with aligned endpoints and a bounded
  number of buckets (up to 1,000 per query, with up to 200 per HTTP page).
  The existing legacy chart candle and wire contracts are
  unchanged.
- Quantities are exact integer base units. Reported prices represent observed
  quote base units per base unit, not human-scaled token prices. Supplied
  legacy floating-point prices are not used. Price ratios preserve the
  underlying exact observed amounts; finite decimal expansions are exact,
  and nonterminating expansions use explicitly marked half-even rounding
  to 30 fractional digits plus any needed leading-zero accommodation.
  High/low comparisons use exact ratios, not floats or rounded strings.
- Unknown and mixed quote denominations are not added together or treated as
  comparable prices. No implicit SOL, USD or stablecoin conversion is made.
  Invalid price denominators and unresolved opening/closing order are
  represented as unavailable rather than invented prices. Within a bucket,
  observed chain positions determine chronology; contradictory timestamps or
  missing positions are disclosed rather than sorting by arbitrary IDs.
- An empty bucket is explicitly flagged `no-observations`. It contains no
  fabricated OHLC or forward-filled prices. Unknown volume is null; the
  count of stored observations is not proof of zero real-world trades.
  Observations in nonempty buckets remain partial history.

The trailing 24-hour summary uses the half-open window ending at the requested
report time. It counts observed trades and sums their base sizes without
converting units, identifying the asset explicitly. USD is `unavailable`.
There is no qualified price source or freshness policy here (Q09); no oracle
or live quote fallback is implemented.

## Updates and read snapshots

The reporting aggregator accepts batches of observations, deduplicates
occurrences and recomputes affected bucket results when admissible late events
arrive. The reorder window is explicit and bounded: newly admitted historical
observations beyond that window require an explicit rebuild from the projection,
not a silent drop. A rejected batch leaves the prior result unchanged.
An initial or replacement projection is a detached snapshot. The service caches
derived series per asset/commitment on the first read from that snapshot; a
replacement invalidates those caches so aliasing, removed records and arrivals
older than the prior reorder window cannot be silently retained or lost.
The first read builds the historical series, not a production latency guarantee.
Subsequent reads use indexed buckets. Statistics use cached hourly totals
for complete hours and inspect observations only in the edge hours. The default reorder window is 300 seconds; amounts
are bounded to 128 decimal digits per synthetic observation. The synthetic
projection's completeness and provider admission limits still apply.

## HTTP contract

`GET /v1/market/:asset/candles` is a read-only market route. The asset path
selects the token address; the chain query parameter disambiguates it.
Request parameters include the interval, commitment, aligned Unix-seconds
`from` and `to`, and optional cursor and page limit. The response carries
the matching scope, exact decimal strings for amounts, explicit gap rows,
the trailing 24-hour summary ending at `to`, and a next-page cursor.
Pagination does not forward-fill prices, skip empty buckets or silently
restart on a changed report. A cursor belongs to the report scope and
snapshot, not another asset, interval, commitment or range.

The host supplies the existing synthetic marketplace projection service.
The new public read checks current listing visibility; a previously admitted
asset cannot remain visible through a stale listing snapshot. Unconfigured
reads fail closed. Responses are not cacheable. See the generated
[OpenAPI contract](openapi.json) for the exact schema.

## Remaining boundaries

Provider qualification and observation freshness (Q09), production datastore
coordination (Q08), public-data processing and availability policy (Q05),
and independent review (F13) remain open. Commitment labels are not F4
reconciliation; reporting results are not inputs to execution. Local
implementation and passing tests do not establish production readiness.
