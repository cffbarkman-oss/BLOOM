# ADR 0013 — Separate recorded third-party corpus lane

## Status

Accepted for read-only collection and offline analysis. Recorded
observations, native parity, calibration and deployment qualification
are distinct. No candidate path is selected.

## Context

Constructed fixtures can exercise contracts repeatably. A public devnet
transaction can provide observed data but need not contain the historical
configuration or state needed to reconstruct execution. Treating either
as a Bark-controlled qualification run misrepresents the evidence.

## Decision

Keep synthetic, recorded third-party and Bark-controlled qualification
evidence in separate lanes. Public devnet capture is explicitly opted in
and read-only, without signing or sending. Record capture provenance,
transaction identity, finality evidence, decoder version and manifest
membership; validate recorded schema, filenames and digests offline.
Recorded rows carry recorded and non-synthetic labels and devnet
third-party provenance. Keep synthetic fixtures explicitly synthetic.

Admit captured data to the repository only after integrity, data-use and
scoped scanner review. Manifest verification is not permission to retain
data, deployment authentication or ABI validation. Do not feed a
recorded row to a synthetic-only consumer. Missing configuration, intent,
attributable state or matched quote/outcome remains unknown; do not
fabricate comparisons or count observations toward qualification.

## Consequences

S101 validated 423 public observations held outside Git, short of the
requested capture bounds. A33 retained all rows but could not reconstruct
the economic state or obtain paired quotes and outcomes. No S101 member
is admitted in-tree. The two A09b recorded examples used by the offline
fallback are not S101 manifest members. Native comparison and
qualification remain open; no Bark-controlled execution is credited.
Evidence needed includes Q01 path/configuration, Q05 retention approval,
matched native observations and independent qualification under F2/F6/F15.
Synthetic and localnet results never substitute for such evidence.

## Source commits and controls

- `605745d2` — [S101 capture](../handoff/wave4-101-devnet-corpus-capture-run.md).
- `4cc0bc8d` — [A33 lane](../handoff/astra-A33-recorded-corpus-lane.md).
- [Corpus and coverage report](../recorded-corpus.md),
  [recorded fixture contract](../recorded-fixtures.md).
- The recorded-fixture gate and offline recorded-lane/inventory tests
  check manifest coverage, lane separation and unknown outcomes.
