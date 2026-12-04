# API contract changelog

The OpenAPI document is generated from the typed route and wire definitions and
the surface registry. Version is derived from `@bark/api`'s package version.
Run `node scripts/openapi.mjs --write` after an intentional contract change,
then `node scripts/openapi.mjs --check`.

A detected breaking change requires a dated version entry describing what changed,
why, and how a client should migrate, plus the exact digest pair printed by
`--check` (a line `- Contract: <previous SHA-256> -> <next SHA-256>`).
An earlier entry cannot acknowledge a different contract. Regenerating the
document alone does not acknowledge a breaking change. CI compares the change
against the base of the PR or push, not only the generated file in the checkout.

## 0.1.0 — 2026-12-04

- Initial machine-readable contract and standalone read/draft client. Records
  remain evidence-qualified; no execution, consent, claim, signing or
  settlement is implemented. Launchpad consent/claims are existing 501
  frontier denials; legacy order POST remains unimplemented. The client
  denies all three locally.
- Existing wire representations are retained. Legacy amount fields without
  denomination metadata remain decimal strings; mint/asset identity and
  decimals are documented where the actual response supplies them. No missing
  identity or decimals are inferred.

## 0.1.0 — 2026-12-04 (health observations, wave3-42)

- `GET /health` adds required nullable `lastAppendedAt`,
  `newestEventTime` and (when indexer status is present)
  `freshnessWindowMs`. `lastEventAt` remains present but now aliases the
  maximum accepted event block time instead of the last append-order event
  time. Clients needing the append-order timestamp should read
  `lastAppendedAt`; neither timestamp is wall-clock ingestion time.
- Store state adds `stale-unknown`; its count, recency and history are
  unavailable on a failed refresh. Indexer state distinguishes `starting`,
  `stopped`, `failed`, `stale`, `unknown` and `ok`. Previously degraded
  indexer states now identify the reason, and stale successful cycles no
  longer report ok. Existing aggregate status enum and HTTP 200 are
  unchanged. Adapters must supply a validated freshness window for ok.
  Consumers should regenerate their response types/validators, treat
  nullable observations as unavailable, and handle the new component states
  instead of inferring readiness from the presence of a response.
- Contract: d7b6d8b44321955d632b58621c64a0279c24a6483d2303e0e7fb09c72754fd4d -> a8a17ae9155f67c9520747e7247ee2b055381ed27c87ff5370b7137280b9d2cd
