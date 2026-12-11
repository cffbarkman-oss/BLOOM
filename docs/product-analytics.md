# Product analytics reference — private synthetic only

Q05 ([F14](frontier/compliance.md)) and Q11 ([launch
measures](frontier/README.md)) are unanswered. This design has no real-data
collector, public endpoint, UI, third-party SDK, scorecard, goals or release
approval. It is separate from operational [logging/metrics](observability.md)
and from financial, trading or lifecycle truth. No observation initiates,
authorizes or attests to a launch, trade, claim or support resolution.

## Event contract (schema version 1)

All inputs require `synthetic: true` and one of these exact shapes;
each named field accepts only the listed values.

| `kind` | Additional required field | Allowed values |
| --- | --- | --- |
| `page_view` | `page` | home, launch, market, claims, support |
| `screen_view` | `screen` | home, launch, market, claims, support |
| `launch` | `step` | started, details_viewed, review_viewed |
| `trade_intent` | `step` | started, review_viewed |
| `claim_view` | none | — |
| `support` | `step` | opened, request_started |

These are proposed categorical observation IDs, not actual UI components
or business-success definitions. Steps need not occur in order and repeated
observations count separately. No route strings, query parameters, referral
information, names, emails, message/ticket bodies, IPs, client identifiers,
consent flags, session IDs, mints, transaction IDs, prices, quantities,
amounts, fees, balances, financial outcomes or arbitrary metadata are accepted.
Unknown fields and invalid values reject the whole event; there is no
free-text redaction fallback.

Only the explicit optional `walletAddress` input field can carry a
synthetic, canonical base58 32-byte address. The trusted pipeline validates
it, computes a domain-separated HMAC-SHA256 using the current
`BARK_PRODUCT_ANALYTICS_WALLET_SALT`, and projects only its
`walletHash` (`wallet:v1:` plus lowercase hexadecimal digest).
The salt must be a private high-entropy value (32–1024 characters with no
surrounding whitespace); it is read anew on each ingestion. Missing or
invalid salt refuses wallet-bearing events; wallet-free ones need no salt.
Changing the host environment salt changes the pseudonym at the next
ingestion. Operators must supply a fresh salt and discard old secrets
according to future approved policy; there is no scheduled rotation,
previous-salt lookup, cross-salt identifier, default salt or salt output.
Hashes within an epoch are linkable, not anonymous. Even coarse event
times can be identifying in context; these records remain private and
synthetic only.

The stored record has `schemaVersion: 1`, `synthetic: true`, a
server-clock UTC whole-hour string (e.g. 2026-12-05T12:00:00.000Z),
the categorical event fields and the optional hash. No user/subject ID
or raw salt/address is stored in events. Clock, version and hash cannot
be supplied by the event caller. Input and record validators accept only
own enumerable plain data fields and return reconstructed frozen
projections; they reject hostile objects without invoking accessors.
A valid record *shape* alone cannot establish consent or hash provenance.

## Consent and pipeline

The synthetic host constructs `ProductAnalyticsPipeline` with
`synthetic: true`, a trusted consent source, sink and optionally a trusted
clock. The subject (only an independently resolved
`synthetic-user:` + 32 lowercase hexadecimal identifier) is supplied
separately from the event. Never pass an untrusted request's chosen subject
through as authority. The reference `InMemoryProductAnalyticsConsent`
starts with no grants; setting an explicit true for one subject does
not opt in others. Revocation deletes that grant and prevents future
ingestion, not retroactively deleting previously accepted records.
Restart defaults off. Missing/unknown/throwing consent denies; there is
no implicit anonymous collection, wallet-based consent or payload override.
Production (`BARK_ENV=production`) and non-synthetic hosts are disabled.
A synthetic marker is not a means of anonymizing or approving real data.

Ingestion checks current consent before reading input, projects a valid
event, rechecks consent immediately before append and returns a bounded
disposition (`accepted`, `disabled`, `no-consent`, `invalid-event`,
`unavailable`). It never emits a raw error or raw-input fallback.
`accepted` acknowledges only a synchronous local append, not a durable
commit, successful user action or exactly-once delivery. Trusted host
ports must not perform asynchronous writes or treat a failure as a safe
automatic retry; an I/O failure may have written partial data.

`ProductAnalyticsSink` is an internal post-ingestion interface, not an
alternative consent-enforcing entry point. `InMemoryProductAnalyticsSink`
retains canonical frozen records and returns frozen snapshot copies.
`FileProductAnalyticsSink` appends canonical JSONL to a host-selected
local private file (0600), refuses non-regular, linked, foreign-owned or
group/other-accessible files, and latches unavailable after I/O failure
until host review. Supply a private parent directory and a single writer.
The sink does not create directories, read past contents, repair/truncate
journals, fsync, manage retention or recover after a crash; the reference
is not deployment storage or an erasure-qualified adapter.

## Candidate count definitions

The [definitions file](../packages/telemetry/src/product-metrics.ts)
enumerates 18 categorical observation counts, each with a fixed name,
source selector, shared denominator (all accepted event records in the
same source/window), explicit UTC whole-hour half-open window and
`target: "TODO(Q11)"`. It does not select a business scorecard or default
reporting period. `countProductAnalyticsMetrics` counts matching records,
including repeats, and reports the denominator as an integer count only.
No percentage, conversion rate, distinct user, monetary or volume
measure, target, benchmark or revenue goal is calculated. It does not join
wallet hashes or return any identity/hash fields.

The caller may supply a complete synthetic source selection (e.g.
validated snapshot or parsed local file selected by a trusted host), with
an explicit completeness attestation for the requested time window.
Coverage is not inferred from row times or lack of rows, and a host
cannot truthfully assert completeness after an uncertain/partial write.
Unqualified, malformed, corrupt or incomplete input returns unavailable
(`null`), not zeros. Only a known complete empty window has zero observed
counts. These are consented local observations, not measurements of
non-consenting users, complete activity, successful conversion or
production coverage.

## Open decisions

- Q05/F14: approved purpose and notice, identity binding and consent
  lifecycle, data minimization, whether wallet pseudonyms may be collected,
  salt rotation interval/storage and destruction, retention/erasure,
  export, backup/restore, access, reporting audience and appropriate
  small-cell suppression before any real processing/release.
  [Privacy inventory](privacy-data-map.md) lists the new store group as
  review-required with no default retention duration; no subject export
  or deletion adapter is claimed.
- Q11: owner chooses actual success measures, denominators, windows and
  targets; all targets stay unresolved. No engineering dependency on
  revenue or volume goals.
- Q08/F13: production durability, operational bounds and independent
  security review remain separate from passing synthetic tests.
