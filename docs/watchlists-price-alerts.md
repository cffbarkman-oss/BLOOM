# Private watchlists and observed market alerts (S118)

Synthetic backend only. No order, quote, execution instruction, real source
acquisition, destination registration, or trading action is performed by an
alert. The rules refer to the observed read models; price ratios are not
executable prices. Partial observed volume is not a complete market total.
A user may configure the rule, not the source observation or its audience.

## Private management

Explicitly configure a host-owned `MarketAlertService` in the server's
watchlist port. The bound authenticated principal is the owner; credentials
need read scope, and mutations need a distinct host watchlist-write grant.
These routes never accept an owner ID, supply a source reading, evaluate a
rule, or run a notification worker. All responses are private and no-store.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/v1/alerts/watchlists` | List own lists |
| GET | `/v1/alerts/watchlists/:watchlistId` | Get own list |
| POST | `/v1/alerts/watchlists/create` | Create own list with observation rules |
| POST | `/v1/alerts/watchlists/:watchlistId/update` | Replace own list and rules |
| POST | `/v1/alerts/watchlists/:watchlistId/delete` | Remove own list and state |

Create and update take only `assets` (canonical chain/address pairs) and
`rules` with a member asset, metric, source ID, units, interval, cooldown
and condition. IDs are assigned by the service. The closed schemas and
per-route scopes are in [OpenAPI](openapi.json); the generated read client
does not forward writes. Update establishes new rule incarnations and resets
comparison state. The default bound is 20 lists per owner (configurable
downwards), at most 50 assets and 50 rules per list, 100 owners by default
(configurable up to 1000), and 5000 total rules. Per-rule history is bounded
by the at-most-1000-bucket lookback plus current sample; up to 128 retained
fires per rule remain available to the delivery adapter. Evicted occurrences
are no longer eligible for delivery. This is synthetic process memory, not durable or retry-keyed
mutation storage. A foreign or missing ID cannot reveal another user's list.

## Observed source binding and closed intervals

For price and volume use the S70 [market candle model](candles-market-data.md).
A host reads one already closed, aligned bucket using
`MarketService.alertObservation` and an explicit accepted watermark;
the adapter reuses current listing visibility and the selected candle
commitment track. Never use the rounded display close or a quote preview.

| Metric | Source ID | Unit | Reading |
| --- | --- | --- | --- |
| Price | `market-candles-confirmed` or `market-candles-finalized` | `quote:<quoteMint>-per-base-unit` | Exact witnessed close ratio, only when denomination and order are known |
| Volume | Same two separate tracks | `base-units` | Observed raw base-unit volume of the bucket |
| Holder count | `market-holders:<provenance digest>` | `holders` | Explicit captured count from holder evidence, not partial account scan size |
| Liquidity | `market-liquidity:<provenance digest>` | `usd-observed` | Captured reported USD reading; no conversion or independent valuation |

The last two use `capturedAlertSourceId` to bind the supplied fact's source
and method, and the explicitly selected market view's canonical asset.
The original captured sample time must be inside the closed bucket's
half-open time range. Re-reading the same snapshot cannot advance freshness.
No provider identity or source qualification is invented (Q09). Liquidity
is descriptive only, not executable liquidity. Source links are local canonical
candle range URLs or project/holders view paths; links grant no permission.
An unavailable source or wrong chain has no observation; a gap, incomparable
denomination or uncertain price close is an unknown value, never zero.

Supported close intervals match the market model: 1s, 1m, 5m, 15m, 1h, 4h,
1d. Exact thresholds are unsigned decimal strings in the declared units.
Percent thresholds are magnitudes in percent, not fractions. Numeric
comparisons use exact ratios with bounded bigint arithmetic, not floating
price arithmetic. An observed reading can be zero; an absent one cannot.

Conditions:
- `above` / `below`: crossing across consecutive known closes; a starting
  sample or gap is not a crossing.
- `percent-change`: explicit increase or decrease over a positive aligned
  lookback window, with a known nonzero baseline and contiguous known samples.
- `stale`: missing freshness relative to the last actual known close; a
  trusted host tick is required, and no initial observation is not evidence of
  a stale source. A stale notice describes observation availability only.

Older or duplicate buckets do not revise a consumed alert outcome. An
out-of-order late observation can inform a future market snapshot, but cannot
retroactively emit a notification. A host must wait for its accepted close
watermark before ingesting; production completeness, revision policy and
freshness checks are deferred to Q09. All alert state is scoped to a rule
incarnation, so an update cannot reuse a deleted rule's firing.

## Delivery and privacy

The explicit synthetic notification composition consumes only actual retained
owner-local firings; quiet hours and channel opt-ins are enforced by the
existing notification preferences. Copy says observed and links the source
without direction to take action. See [notifications](notifications.md) and
[outbound webhooks](webhooks.md). An alert decision is distinct from inbox
visibility, a disabled external intent or a webhook delivery receipt.
No email or push transport is enabled. The separate synthetic S117 webhook
worker uses current authorized recipient/source checks before an attempt;
the host must supply current data-view entitlement as well as subscription
permission. Neither a historical observation nor a saved rule grants access.

The dedicated `market-alert-watchlists` store in the [privacy map](privacy-data-map.md)
has a synthetic host adapter for the S74 privacy request job. Export uses
explicitly classified subject-only fields; tombstoning prevents rule access
and replay before purging. A deletion or replacement also invalidates old
rule occurrences for derived notification and webhook delivery. The host
must register all configured instances and the separate notification stores
for complete coverage. External receiver copies and legal erasure are not
qualified. Retention remains explicitly undecided (Q05); cross-process
persistence, deletion fences and delivery recovery remain Q08.

The test profile must be explicit or the offline node:test profile; a
synthetic object marker is not permission in a non-test deployment. All
non-test processing refuses restricted operations. No production deployment,
legal approval, provider SLA or independent review is established.
