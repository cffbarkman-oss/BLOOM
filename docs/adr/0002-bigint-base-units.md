# ADR 0002 — Exact, denominated bigint base units

## Status

Accepted as the monetary representation contract. Propagation across
legacy read paths is partial; this is not a claim of financial
correctness or completion of F16.

## Context

Binary floating point cannot represent arbitrary integer token amounts
exactly. Amounts in different assets or with unknown precision cannot be
combined by treating raw integers as a common currency. Older event and
reporting paths do not always preserve denomination.

## Decision

Represent monetary amounts as bigint integers in base units, with
explicit asset identity and precision evidence. Serialize exact amounts as
decimal strings at JSON boundaries; do not coerce them to JavaScript
numbers. Exact fractions represent authoritative ratios where needed.
Missing amount or asset evidence means unknown or unavailable, not an
inferred unit or zero; precision may be explicitly unknown. Do not
invent a conversion or combine incompatible denominations.

## Consequences

- The `@bark/solana` public amount/denomination contracts are reusable by
  readers and repositories. Preserve the relevant metadata in copies,
  snapshots and wire representations.
- Reference SQL stores use exact integer NUMERIC or decimal text, not
  floating-point monetary columns.
- Test exactness and unknown/incompatible units; retain the distinction
  between indicative display values and authoritative amounts.
- The [denomination inventory](../denomination.md) records the residual
  legacy paths and protected boundaries. This ADR does not choose economic
  policy, authorize calculations, migrate historical data, or discharge
  any frontier obligation.

## Source commits

- `9a2680c` — original rationale for exact integer money representation.
- `b114359` — [wave 2 prompt 21](../handoff/wave2-21-audit-denomination-read-paths.md)
  added explicit denomination contracts and a partial read-path correction.
- `4b7deaf` — [wave 3 prompt 47](../handoff/wave3-47-remaining-lows.md)
  propagated metadata on permitted read paths and retained F16 residuals.
- `d757570` — [wave 3 prompt 59](../handoff/wave3-59-sql-repository-parity.md)
  exact-encoding repository and reference-SQL contracts.

See the [shared design boundaries](../frontier/README.md#purpose-and-use).
