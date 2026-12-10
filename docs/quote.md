# Quote, disclosure and consent contracts

`@bark/quote` is an offline, structural contract, not a trading, execution,
pricing, fee-computation or authorization engine. The package is **code written
and tested**, not independently reviewed or production-ready.

## Required disclosure

Every route has the following fields. Conditions are explicit nonempty text;
the checker does not interpret that text.

| Field | Meaning |
| --- | --- |
| `id`, `action` | Quote identifier and action (`create`, `buy`, `sell`, `swap`, `transfer`, `claim`, `bridge`). The labels are not authorization policy. |
| `asset` | Chain, asset identity and decimals; no implicit SOL/lamport or other asset default. |
| `recipient`, `route` | Explicit recipient, route kind and route identifier. |
| `totalPotentialDebit` | Complete potential debit list, with each amount denominated in its own asset's base units. |
| `minimumReceipt` | Minimum receipt, including asset and units. |
| `expiry` | Absolute expiry in Unix seconds and chain freshness data (or explicit `unknown`). |
| `idempotencyKey` | Identifier to carry into later review and execution contracts. |
| `waterfall` | All nine fee components, individually present. |
| `costs` | Actual cost, potential cost, recoverable reserve: three separate labelled lists or explicit unknowns. |
| `cancellationConditions`, `recoveryConditions` | Conditions for cancellation and recovery, including what costs or reserve may remain or be recovered. |

Creation also requires the following:

| Field | Meaning |
| --- | --- |
| `payer` | Explicit payer identifier (no signing or wallet operation). |
| `gas` | Separately denominated gas amounts or explicit `unknown`. |
| `reserve` | Recoverable reserve and graduation funding policy, distinct from actual expense. |
| `minimums` | Additional minimum amounts with their own asset identities. |
| `aggregateRetryBound` | Maximum total attempts including the initial attempt, and aggregate potential debit across all attempts by asset. This is supplied data, not a computed cap or retry approval. |

Every source `Quote` also requires the aggregate retry bound for non-creation
actions; the more general `DisclosureData` permits non-creation disclosures
without the creation-only fields. Any optional field that *is* supplied must
have its full shape. The optional `orderEntryPreview` and chain freshness
reuse the existing MIT `@bark/orderentry` preview/freshness types via type-only
imports. Its lamport-specific numbers must not be treated as universal asset
units. Prior execution gate rejections are similarly type-only
`@bark/execution` data, not gate computations.

## All-in waterfall (every route)

The nine required components are service, creator, restricted support, venue
or LP, provider, gas, bridge, spread or impact, and financing. Each is an
explicit asset-denominated bigint amount with an exact fractional base-unit
witness (bigint numerator/denominator) or explicit unknown; the entire
component may be `"unknown"`. The package does not compose rates, allocate
fees, round, or total across assets. Preserve fractions internally until the
future reviewed rounding boundary. Do not silently replace absent facts with
zero, an empty list, or a safe flag. Empty lists mean explicitly no items;
known zero is distinct from unknown. Neither an explicit unknown nor
structural completeness is authority to proceed.

On the curve path the graduation reserve comes from buyers over time.
**Never demand the graduation reserve from the creator upfront.** Curve
creation disclosures have `reserve.graduationFunding: "buyers-over-time"`.
Separate gas and recoverable creation reserves are disclosed independently
from graduation backing. Direct pool and other routes retain the same
all-in waterfall; they do not inherit curve funding conventions.

## Structural validation and wire schemas

`validateDisclosure(input)` lists every missing or malformed required field
it can identify (path and message), including required nested fields.
`createDisclosure(input)` throws `DisclosureValidationError` with those
issues or returns a detached, immutable, branded `Disclosure`. No amounts,
balances, fractions, expiry versus current time, retry counts against caps,
fee identities or cross-asset totals are evaluated. In particular a negative
bigint or zero fraction denominator is still a bigint-shaped value; a
structurally complete but economically invalid record is **not** a valid quote
or consent. Bounds, rounding, monetary admissibility, truth of supplied
conditions and all actual enforcement are frontier work.

Portable JSON Schema draft 2020-12 files ship under the package's `schemas/`
directory:

- `quote.schema.json`: quote and common definitions (including asset, fee
  waterfall, cost split, retry bound and disclosure data);
- `disclosure.schema.json`: disclosure wire data, referencing common definitions;
- `consent.schema.json`: consent, explicit consent scope and consumption state.

Register all three schema documents together under their relative IDs for
offline resolution. Schemas describe **wire JSON**, where monetary bigints
and fraction components are canonical decimal strings, not JSON numbers.
Runtime structural validation expects actual bigints. The package does not
automatically coerce incoming strings or parse untrusted JSON into domain
objects. Validation is presence and shape only in both representations.

`canonicalJson` sorts object keys recursively, preserves ordered arrays,
encodes bigint values as base-10 strings, and rejects unsupported values
(including accessors, cycles, undefined, non-finite numbers and sparse arrays).
`quoteHash` is SHA-256, lowercase hex, over the complete canonical quote in
UTF-8. String-encoded bigints and their corresponding decimal strings are
intentionally equivalent on the wire; hash typed/structurally reviewed
quotes, not arbitrary untyped data. This is a fingerprint, not a signature,
authentication or consent check.

## Frontier boundaries and providers

- **Q01 / Q09:** `QuoteSource` describes caller-supplied request and
  observed, unknown or unavailable quote results. Provider/asset/routing
  contracts remain undecided. `FakeQuoteSource` is a local scripted test
  double; its fixtures and results are explicitly synthetic, not evidence.
- **Q03:** `FeeSheetProvider` supplies versioned fee-sheet references or
  unknown/unavailable status. Policy, composition, applicable rates,
  service-contribution/referral rules, fractional rounding and reserve
  treatment are unresolved. `computeWaterfall` throws
  `FrontierPendingError` (legacy export: `NotImplementedError`) with item F3 and message `TODO(frontier: F3)`.
- Consent records carry the quote hash, explicit quote-review scope (action,
  account, quote, recipient, route, idempotency key), grant and expiry times
  and explicit unconsumed/consumed state. `isConsentValid` always returns
  false; `consumeConsent` always throws the same frontier error. No real
  consent is created or consumed by these shapes.

The future implementation must bind consent to the specific quote hash,
scope, expiry and a single atomic use. Changes to economic terms or recipient
require fresh review. Consumed consent cannot be reused. Retries cannot
exceed the aggregate attempt/debit bound. A support case, subscription or
wallet connection grants no trading authority. Each rule has an explicit
TODO test; passing structural/hash tests are not proof of those rules.

There are no new runtime dependencies, network calls, transaction operations,
wallet or signing code. The two existing workspace packages are development
and declaration/type dependencies only. A standalone distribution would have
to account for these declaration imports; the package currently targets the
monorepo.
