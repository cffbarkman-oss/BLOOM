# Launchpad HTTP scaffold

The additive `@bark/api` contract and `@bark/server` handlers use the same
Node HTTP listener, route table, request IDs, error envelope, metrics and
rate-limit header format as the existing routes. No web framework, provider
client, signing, transaction construction, fee calculation, settlement,
eligibility decision, or financial effect is implemented here. All examples
and verification are local/synthetic; a `live` mode label does not enable a
live transaction.

## Routes and grants

Every route requires a verified bearer key with an explicit launchpad grant.
Every request has exactly one query parameter `mode=paper|demo|live|event`
matching the trusted account binding. Event identity is taken from that
binding, never from the request. No account ID, beneficiary ID, event ID,
wallet association or additional mode selectors may be submitted. All
account-scoped successes and errors include the bound `mode`; an unbound or
invalid credential has no account mode to report. Responses are not cached.

| Method | Path | Grant | Idempotency-Key | Success or intentional denial |
| --- | --- | --- | --- | --- |
| POST | /launchpad/projects | launchpad:draft | Required | 201 recorded draft, or uncertain outcome |
| GET | /launchpad/projects/:projectId | launchpad:read | — | 200 recorded draft |
| GET | /launchpad/projects/:projectId/quote | launchpad:read | — | 200 recorded quote, never a quote calculation |
| GET | /launchpad/projects/:projectId/lifecycle | launchpad:read | — | 200 recorded lifecycle state |
| GET | /launchpad/discovery | launchpad:read | — | 200 evidence-qualified discovery page |
| GET | /launchpad/projects/:projectId/claim-status | launchpad:read | — | 200 record-presence facts, **not claimability** |
| GET | /launchpad/projects/:projectId/receipts | launchpad:read | — | 200 account/project/beneficiary-scoped receipt page |
| POST | /launchpad/projects/:projectId/consent | launchpad:consent | Required | **501 frontier-pending** |
| POST | /launchpad/projects/:projectId/claims | launchpad:claim | Required | **501 frontier-pending** |

Authenticated legacy `read`, `trade`, or `admin` scopes do **not** imply a
launchpad grant. The only concrete `IdentityProvider` implementation is
`KeyIdentityProvider`, backed by the existing `@bark/auth` KeyStore and a
trusted configuration map from verified key ID to account reference,
beneficiary identity, and explicit grants. Missing binding/configuration
denies access. Authentication and idempotency are not approval for financial
movement. Even the consent and claim scopes do not permit it. No other
financial-start routes are exposed.

The `createServer({ ... , launchpad: { identity, ports, idempotency } })`
option injects these interfaces; without it launchpad access is denied.
`LaunchpadPorts` accepts only draft creation or reads, using the existing
`@bark/project`, `@bark/quote`, `@bark/lifecycle`, `@bark/projection`, and
`@bark/ledger` contracts. Ports are responsible for actual project-to-account
binding, project validation, exact mode/beneficiary partitioning of storage,
and evidence provenance. The HTTP layer verifies the returned account
reference (including event ID) and selects only known response fields.
Claim/receipt facts are additionally checked against the trusted beneficiary
and requested project before serializing. No production storage adapter or
provider is selected here (TODO Q02/Q08).

## Request shapes and paging

A draft POST accepts these exact fields; for illustration, a localnet
synthetic draft request would be:

```json
{
  "identity": {
    "name": "Synthetic project",
    "symbol": "SYN",
    "description": "Local demonstration only"
  },
  "chain": "localnet",
  "templateVersion": "synthetic-v1",
  "path": "curve",
  "fixedSupply": { "units": "9007199254740993", "decimals": 6 }
}
```

The path is `curve` or `directPool`. Supply is a requested configuration,
not an observation of minted tokens; units must be a positive decimal
integer string and decimals a non-negative safe integer. The port owns
domain validation and project ID assignment. No update or launch is
performed by this handler.

Read requests accept no body. The only query field on project-specific
single reads and POST routes is `mode`. The pending frontier POST stubs
accept an empty JSON object (or no body) or an optional nonempty opaque
`quoteId` on consent / `beneficiaryInstructionId` on claims. Neither is
consent validation, eligibility, nor a request to execute. Additional
fields are rejected; the real schema remains TODO(frontier: F3).

Discovery requires `commitment=confirmed|finalized`. Optional filters are
`group` (repeatable: new, near-graduation, graduated, unknown),
`programId` (repeatable), `chain`, and `sort` (lastObservedActivity,
migrationTime, stageObservedAt, projectId). Discovery ports apply the
existing `DiscoveryQuery` and pagination. Both discovery and receipts
accept `limit` (default 50, clamped to 1–200) and opaque `cursor`.
Observed receipt pages use `{items, nextCursor?}` inside the evidence value.
Observed discovery pages carry `synthetic: true` at the response envelope,
inside the page (even when empty), and on every individual row. The
discovery port must return explicitly labelled replay pages; missing or
contradictory page/row provenance is refused rather than published as
provider evidence. A host wrapper may omit its redundant label for
launchpad discovery; the R1 adapter still requires explicit synthetic host
attestation. Unknown or unavailable discovery has no observed page and
does not imply either recorded or synthetic provenance. Recorded/provider
replay remains outside this synthetic-only contract.
Existing synthetic clients that already label the response envelope may
omit the redundant inner labels in legacy fixture data; the server always
emits them on observed discovery. Project IDs at replay intake must be
representable in the bounded pure-list cursor and both route scopes,
including JSON escaping and UTF-8 encoding.
Receipt order is the port's stable newest-first record order; paging
uses the existing ID cursor. Malformed/noncanonical cursors give 400
`invalid_cursor`; a well-formed cursor no longer present restarts at page
one, matching the existing pagination helper. Stability is within the same
scope, filters, commitment, and ordered snapshot; there is no cross-snapshot
ordering guarantee or inferred completeness.

Valid JSON request bodies are capped at 64 KiB. Private-key, seed-phrase,
mnemonic, secret-key, raw/signed-transaction fields and aliases are
rejected recursively, including array contents and escaped or duplicate
JSON property names, before reservation/port calls. Neither the input
value nor raw provider or parsing errors are reflected. The server does not
accept, store, sign or send transactions.

## Evidence and amounts

Successful account responses have this structure (unknown example):

```json
{
  "mode": "paper",
  "synthetic": true,
  "evidence": {
    "value": null,
    "state": "unknown",
    "source": null,
    "observedAt": null,
    "coverage": "unknown"
  }
}
```

`synthetic: true` is present when explicitly supplied by the fixture port;
observed discovery derives the required label from the replay page itself.
Unknown or unavailable discovery may retain an explicitly supplied host
label, but the serializer does not infer one from missing evidence.
The three evidence states are `unknown` (no observation), `unavailable`
(the requested evidence could not be supplied), and `observed` (the
record was supplied with a named source and observation time). Coverage
is `unknown`, `observed`, `partial` or `truncated` as supported by
the source; unspecified coverage remains unknown. Missing/unavailable
values are null, never zero, safe, or false. Unavailable projection
observations retain available source/time; absent metadata stays null.
Observed evidence describes the supplied records, not attested economic
correctness or authorization. Synthetic records never become provider
evidence.

Money is always an exact decimal string of integer base units with a
denomination, for example:

```json
{
  "asset": {
    "kind": "chainAsset",
    "chain": "localnet",
    "assetId": "synthetic-asset",
    "decimals": 9
  },
  "units": "9007199254740993"
}
```

Project-token assets instead carry `kind: "projectToken"` and
`projectId`. Asset decimals are numeric metadata, not money; an explicitly
observed zero amount is `"0"` with an asset identity. Unknown costs and fee
waterfall categories use evidence nulls; exact fractions retain decimal
numerator/denominator strings without rounding. No cross-asset summation is
done here.

Views are allowlisted. Draft views show requested identity, chain,
template, path kind and supply configuration. Quote reads show stored
amounts, fee categories, costs, route kind and expiry/freshness; no payer,
recipient, raw provider route, order-entry preview, or internal idempotency
key. This reduced view is **not** the complete disclosure required for real
consent. Lifecycle views show recorded state and step facts (actual stage,
confirmation, finality, amounts/reserves and review actions), not private
owner/account associations or execution permissions. Discovery views show
safe public identities and observed stage/activity/pool/curve references,
not raw decoder payloads, trader associations, un-denominated trade
amounts or inferred safety. Claim status shows matched journal/receipt
record presence, not a computed balance, eligibility or claimable amount.
Each record's amount has its own evidence state. Receipts expose no
beneficiary, debit/credit account, idempotency key or wallet association.

## Idempotency, errors and limits

For every mutation, supply exactly one nonempty ASCII `Idempotency-Key`
(up to 128 characters, no spaces or commas). The handler reserves before
calling the port. Scope is the trusted account ID, mode and event identity;
the fingerprint binds the route, project ID and canonical JSON request
body. Exact completed replay returns the original HTTP status/body
(including original error request ID for a frontier response); current
rate-limit headers are refreshed. Changed reuse of a completed key is a
409. A pending reservation, failed store/response write, thrown service
error, or ambiguous draft outcome is a 409 reconciliation-required.
No retry is attempted, no pending record is cleared, and no reconciliation
calculation is performed. The provided in-memory implementation is for
local/simulation use and is **not durable**; atomic durable reservations
and results across restarts/processes, including failure recovery,
are required of any future datastore (TODO Q08). Process-local quarantine
fails closed when the store throws.

Errors use the existing envelope, plus mode for bound accounts. The 501 example below is for consent (F3); claims use F5 instead. Both also report F9 for pending wallet authority:

```json
{
  "mode": "paper",
  "error": {
    "code": "frontier-pending",
    "message": "TODO(frontier: F3): financial effects are not implemented; TODO(frontier: F9): wallet authority is not implemented",
    "requestId": "req-example"
  }
}
```

| HTTP | Error code | Meaning |
| --- | --- | --- |
| 400 | bad_request | Invalid JSON, field/query shape, URI parameter, oversized body, or missing/malformed idempotency key |
| 400 | secret-fields-forbidden | Forbidden secret/transaction-shaped field in request body |
| 400 | mode-mismatch | Missing, invalid, duplicate or different query mode |
| 400 | invalid_cursor | Malformed pagination cursor |
| 401 | unauthorized | Missing/invalid credential, account binding or launchpad configuration |
| 403 | unauthorized | Authenticated but required launchpad grant absent |
| 404 | not_found | No account-scoped record, including wrong-account result |
| 409 | idempotency-conflict | Completed key already used with different input |
| 409 | reconciliation-required | Pending/uncertain mutation; **do not retry** |
| 429 | rate_limited | This launchpad route's local planning window is exhausted |
| 500 | internal | Unexpected read, adapter or serialization failure; sanitized |
| 501 | frontier-pending | Explicit financial frontier denial; no effect port exists |

The existing `RateLimit-Limit`, `RateLimit-Remaining` and
`RateLimit-Reset` headers are used. Provisional local windows are per
verified key and route (shared per route for unbound callers), using the
existing 60-second mechanism: 20 mutations, 60 discovery reads, 120 other
reads. They do not consume the legacy route budget. These are scaffold
values only, not final product/security policy (TODO Q03); no fee-sheet
values are chosen. No retry-after-effect or financial authorization is
implemented.

## Remaining decisions

- **Q02** — Identity/session/embedded-wallet model, identity-to-account and
  beneficiary verification, policy and binding lifecycle. KeyStore adapter
  only; no wallet or signing model implemented.
- **Q03** — Rate-limit configuration and authoritative fee sheet; quote
  fields are read-only observations, not calculations or approved charges.
- **Q08** — Hosting, datastore, durable atomic idempotency and isolation,
  secure grant storage, cross-process rate limits and record access.
- **TODO(frontier: F3), TODO(frontier: F5), TODO(frontier: F9), TODO(frontier: F4)** — Consent validity/consumption, claim behavior, actual
  financial effect initiation and reconciliation. The documented TODO tests
  are intentionally not passing financial-correctness assertions.

Tests passing is not independent review or production readiness.

## Marketplace HTTP read paths

The marketplace routes are separate from account-scoped launchpad routes.
They expose observed project data and local listing administration only. The
public reads do not take account or mode selectors. None initiate a financial
effect. Every route requires the injected market service; valid calls to an
unconfigured service return 501 `not_implemented`. All responses are
`Cache-Control: no-store`.

| Method | Path | Scope | Idempotency-Key | Inputs / result |
| --- | --- | --- | --- | --- |
| GET | /v1/market/:asset/candles | public | — | Required chain, interval, commitment, from and to; optional limit and cursor; synthetic display observations and 24h statistics |
| GET | /market/discovery | public | — | Optional `sort`, `limit`; listed projects and ranking observations |
| GET | /market/search | public | — | Optional `q`, `sort`, `limit`; listed matches with ranking inputs and ordering |
| GET | /market/projects/:projectId | public | — | Retained project detail, listing state and history without admin actor IDs |
| GET | /market/projects/:projectId/holders | public | — | Coverage-qualified capped account observations, not inferred owner totals |
| GET | /market/projects/:projectId/evidence | public | — | Evidence bundle and per-entry source, observation time and coverage |
| GET | /market/projects/:projectId/quote | public | — | `inputMint`, `outputMint`, positive decimal `amount`, optional `network`; read-only venue fields |
| POST | /market/projects/:projectId/admission | admin | Required | Empty body or `{}`; record the configured policy's decision |
| POST | /market/projects/:projectId/delist | admin | Required | `{"reason":"owner-request"}` or another documented reason; retain past records |

Search returns exact case-sensitive addresses first, then the selected observed
ranking datum descending (unknown/unavailable last), prefix class for ties and
stable project ID. Approximate prefix hits are labelled; no paid ranking input.
Sort is one of `recency`, `volume`, `holders`, `graduationProgress`;
limit is 1–200 (default 50); query length is at most 128 characters.
Discovery and search return local match counts, not a market census.
Each ranking input retains its observation state, value, source, time and
coverage. A persisted index is derived from the current projection and listing
records, not an independent listing authority. Search/discovery hits and
project/holder views carry `projectionAge` and `fieldAges`; the evidence view
also carries `projectionAge`. Each age is
`{observedAt, asOf, ageSeconds, freshness, limitSeconds}` (Unix seconds and
duration seconds). Staleness is based on source observation time and an
explicit host-provided threshold, not the last reload. Unknown clock, age or
limit cannot establish freshness. The latest projection time is not proof
all individual fields are current.

GET routes accept no request body or unknown query keys. Quote preview networks
are limited to simulation (default), devnet and localnet. The request must
reference an observed project token; provider-reported fees and expiry are
individual observations (missing remains null). They are neither alternative
Bark-native fees nor a validity/consent determination. The service has no
transaction-construction port.

The versioned candle route exposes only synthetic projection observations for
currently listed assets. `asset` is the case-sensitive token address; `chain`
is mandatory. `commitment` must be `confirmed` or `finalized`: a missing
track does not fall back to another. `from` and `to` are inclusive and
exclusive integer Unix seconds aligned to `interval` (`1s`, `1m`, `5m`,
`15m`, `1h`, `4h`, `1d`); the requested range is limited to 1,000 buckets.
Pages support a 1–200 limit (default 50), oldest bucket first, with
`nextCursor` null on the final page. A cursor identifies the preceding bucket
within the exact observed result, bound to the asset, chain, commitment,
interval and bounds. A changed result or malformed cursor returns 400
`invalid_cursor`; restart without a cursor. Visibility is checked on each
page, so an asset no longer listed returns 404 even with a former cursor.

Each page and its attached 24h statistics carry the literal
`display-only: not an executable price`. OHLC strings are raw quote units per
raw base unit, with exact ratio witnesses and explicit rounding; no supplied
float or quote provider determines the prices. Empty buckets have
`no-observations` status and null volume and prices. Observations always have
partial coverage, independent of commitment finality. The 24h stats window
ends at `to` (clamped to the Unix epoch); the observed base-unit volume and
trade count refer to the named asset. USD is unavailable. See
[candle semantics](candles-market-data.md) for ordering, precision and coverage
limits.

The two POST routes require an explicit authenticated `admin` key scope and a
single nonempty `Idempotency-Key` (1–128 printable non-space ASCII characters,
no commas). Read or trade scope does not imply admin. Delist reasons are
`owner-request`, `listing-policy`, `source-unavailable`, or
`administrative`. The key namespace is principal-scoped; same-key matching
requests replay the stored result, differing requests conflict, and an
uncertain outcome is not repeated. Production atomic reservation/result
durability remains Q08, independent of local listing persistence. No request
can supply the origin evidence, decision, actor, or alternative policy.

Private watchlists are a host-scoped domain contract, not a public HTTP surface.
There is no public watchlist lookup/export, account selector, add/remove
endpoint, or new alert transport. The host must bind the authenticated account
and mode (and event ID for event accounts); Q02/Q08 and the reviewed private
transport policy remain open.

See [marketplace data contract](market.md),
[admission options](market-admission-options.md), and the generated
[route reference](routes.md) for evidence shapes, error behavior and the
local persistence/refresh constraints.
