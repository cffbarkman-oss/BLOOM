# Marketplace read model (@bark/market)

The marketplace is a discovery and routing-preview surface, not a venue. It does
not accept orders or funds, build transactions, sign, choose trading routes, compute
fees, distribute proceeds, or control a project's execution. Listing is a local
administrative state, not a quality or compliance determination. TODO(Q05):
owner/counsel review of listing wording and presentation; no such determinations
are implemented here.

## Composition and data sources

The package uses the existing MIT workspace contracts without introducing runtime
dependencies. A host injects:

- `@bark/projection`'s `Projection` snapshot, `discover` function and an explicit
  confirmed/finalized commitment. `discoveryRows` enumerates all projection pages
  before filtering or ranking. There is no cross-commitment fallback. Projection
  currently supports synthetic replay only.
- A separate `@bark/project.Repository<ListingRecord>` (for local use,
  `InMemoryRepository`), wrapped by `ListingService`. The project/event sources
  themselves are not writable by the marketplace. Retain the listing repository
  when rebuilding a `MarketService` with a refreshed read-model snapshot.
- `@bark/evidence.evidence` and `createEvidenceBundle`. Their existing provenance,
  coverage, model-card and missing-state contracts are reused. Source observations
  must be bound to the project by the host. A missing value is `unknown` or
  `unavailable` and null, not an inferred zero or a positive conclusion.
- Optional `MarketProjectInputs` keyed by stable project ID. These are captured
  observations: name/symbol from the tokenpage identity contract, launch-origin
  evidence, comparable ranking measurements, price/liquidity, chart data using
  the existing chart `Candle`/`Marker` contract, and token evidence entries.
  The host supplies the measurement time, source and coverage; tokenpage
  composition time/defaults are not measurements. No chart is constructed from
  missing information.
- Optional `RouteQuoteService` with a host-injected `ReadOnlyQuoteVenue`. The
  marketplace creates no provider HTTP/RPC clients by default.

No price, liquidity, owner-count or graduation-progress provider is selected
(TODO Q09). The optional input contract and unbound `MarketDataProvider.snapshot()` interface preserve observations rather than
choosing a source, freshness threshold, denominator or interpretation of absent
data. Project IDs, canonical token addresses and observed activity come from
projection; names and symbols may be unknown independently of identity.

## Admission and listing state

`AdmissionPolicy.evaluate(AdmissionSubject)` returns `admitted`, `pending` or
`refused` with a reason code and evidence references. The conservative default
`barkOnlyAdmission` admits an explicitly observed Bark launch origin (bound to
the project by the input source). Observed external launches are refused;
missing or unavailable origin is pending, preserving the distinct origin observation state. A source label, project ID or a
matching name is not evidence of launch origin.

TODO(Q07): any broader configured policy is the owner's and counsel's decision.
A host can inject an alternative policy, with an explicit decision reason and
references. Admin HTTP requests cannot supply the origin, a policy, a decision,
or an actor ID. An admitted decision requires at least one evidence reference.

A review appends a versioned listing record and an audit entry (actor, time,
action, reason, status). A delist appends a new record with a neutral reason code
(`owner-request`, `listing-policy`, `source-unavailable`, `administrative`). It
removes only discovery/search visibility; the project page, chart, trade
observations, holder/evidence views, and listing history remain readable. A
quote preview, where available, is independent of listing status and remains
data only. No API to implicitly reopen a delisted listing exists. Public
listing history contains statuses/reasons/times, not administrative actor IDs.

## Discovery and deterministic search

`MarketSearchIndex` indexes the listed snapshot by project ID, name, symbol
and token address. Exact address matches are case-sensitive and always first.
Name, symbol and ID text is NFKC-normalized and case-insensitive. Address
prefixes remain case-sensitive. Approximate prefix matching allows one
insertion, deletion, substitution or adjacent transposition for queries of at
least three characters; approximate matches are labelled rather than treated
as an exact address.

Other matches sort by the chosen observed data field descending; unknown or
unavailable sort last, except for the exact-address priority. Ties prefer
ordinary prefix over approximate prefix, then stable project ID (code-unit
ordering). Empty query browses the listing set. The response enumerates every
ranking input and the ordering rule, and includes the full evidence state,
value, source, observed time and coverage for each ranking input:

| Sort | Observation |
| --- | --- |
| `recency` | last observed trade activity, Unix seconds |
| `volume` | source-reported trailing 24h USD volume (display USD) |
| `holders` | owner count in the provider's stated population; not top-account count |
| `graduationProgress` | source-reported basis points; never computed from curve amounts here |

Zero can be ranked when actually observed. The local match count is not a
global token count. Results are limited to 1–200 (default 50); the index is
in-memory and snapshot-local, not a database or a cross-snapshot pagination
promise. No paid placement, seller scores, or user-specific ranking inputs.

## Views and coverage

`MarketService.project` exposes a selected identity, observed stage, the
projection's group interpretation and partial stream coverage, listing state,
price, liquidity, evidence-qualified chart and narrow trade history. Chain
base-unit amounts are bigint. The trade shape carries factual recorded amounts,
price/side/pool observations, and event provenance; no native curve fee
allocation. Raw projection facts or full legacy tokenpage objects are not
published.

`HolderView` distinguishes the observed capped token-account snapshot from
an independent owner-count observation. A capped scan's examined-account
count is disclosed; the total-account denominator remains unknown. Missing
owners are null; supply and source-reported exact supply-coverage fractions are
separate evidence. No holder count is derived from the truncated rows.

`EvidenceView` wraps the existing bundle and its per-entry method, freshness,
coverage and model limitations. Missing bundles yield an unknown observation,
not a successful empty assessment. A missing canonical token address yields a
null bundle with explicit state/coverage. No pooling across incomparable
populations, no aggregate rating, no forecasts. The marketplace DTO boundary
rejects the field names `safe`, `verified` and `trusted`; it does not classify
arbitrary external text or certify the source. Use only the host's intended
public, source-qualified observations.

## Read-only venue previews and watchlists

`RouteQuoteService.preview` asks a quote-only port using the existing Jupiter
quote request/route vocabulary from `@bark/venues`. The request contains input
mint, output mint, exact input amount and a network limited to simulation,
devnet or localnet. It must reference the requested project's canonical token
on one side; non-simulation requests must match the observed Solana devnet/localnet chain. A report must match the request. No route generation, recomputation
or transaction-producing order API is called. The marketplace passes through
the venue-reported fields, including `feeBps`, `feeMint`,
`signatureFeeLamports`, `prioritizationFeeLamports`, `rentFeeLamports`,
`expiresAt` (Unix seconds) and `lastValidBlockHeight`. Missing or null fields
are individually unknown. Report errors or mismatched request bindings yield
unavailable observations; expiry isn't fabricated, extended, or interpreted
as consent. An observed preview indicates at least one field was observed,
not necessarily a complete or current quote.

TODO(Q09): the existing read-only V1 quote interface does not expose all fee
or expiry observations and its parser has defaults for missing data. The
local read-only port accepts source-attested fields so neither parser defaults
nor the transaction-producing V2 order interface are used to fill gaps. No
default venue binding, credential or external network operation is added.

`WatchlistStore` is detached local CRUD for IDs and project references only.
It may retain delisted references. No HTTP account-binding decision, alert,
trading action, notification or automatic quote is attached to a watchlist.

## HTTP contract

`@bark/api.MARKET_ROUTES` is dispatched by `@bark/server` through an explicit
`ServerOptions.market` port containing a service and the existing idempotency
store. No service configured returns 501 for otherwise valid requests; an
unknown project returns 404. Successful responses are JSON, use decimal
strings for bigint base units, and are not cached. Invalid requests return
400; raw service errors are not reflected.

| Method | Path | Inputs / result |
| --- | --- | --- |
| GET | /market/discovery | optional `sort`, `limit`; listed snapshot |
| GET | /market/search | optional `q`, `sort`, `limit`; listed matches |
| GET | /market/projects/:projectId | retained detail and listing history |
| GET | /market/projects/:projectId/holders | coverage-qualified holder observations |
| GET | /market/projects/:projectId/evidence | token evidence bundle or explicit missing state |
| GET | /market/projects/:projectId/quote | `inputMint`, `outputMint`, decimal positive `amount`, optional `network` (default simulation) |
| POST | /market/projects/:projectId/admission | empty body or `{}`; review configured policy |
| POST | /market/projects/:projectId/delist | `{"reason":"owner-request"}` (one documented code) |

Listing POST routes require an explicitly issued `admin` scope and a single
`Idempotency-Key`. Read/trade scopes do not imply admin. Admin identity is
taken from the existing authenticated key store; operations are namespaced by
principal and request fingerprint. A repeated matching key replays the stored
result; reuse for a different request conflicts (409). Pending or ambiguous
outcomes are not retried. TODO(Q08): durable atomic storage and deployment-level
review. The existing in-memory idempotency store is local/simulation behavior
only. Read routes accept neither mutation bodies nor unknown query fields.
Consent and signing, if any, happen elsewhere.

## Boundaries and remaining decisions

No UI, custody, escrow, order book, OTC desk, seller commission or seller
rating. No market-native fee share, financial calculation, wallet or signing
operation. No production readiness or independent review is claimed.

- Q07: actual listing/admission policy beyond the conservative default.
- Q09: quote/data providers, availability, observation binding, freshness and
  coverage policy for each field.
- Q05: presentation wording and disclosure review; no legal claim is made.
- Q08: durable listing/audit/idempotency persistence and service lifetime
  management beyond local injected stores, including retention policy.
