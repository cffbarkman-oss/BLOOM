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
