# Recorded-transaction fixture format (F2)

This page describes the unchanged **version 1 synthetic** format. Wave 3 adds
a separately versioned [public observation format and capture guide](../recorded-fixtures.md);
the synthetic and recorded validators are not interchangeable.

Version 1 of [the JSON Schema](recorded-tx.schema.json) is a synthetic-only
transport scaffold for [F2 final-fill parity](../frontier/curve-engine-and-final-fill.md#5-invariants-and-property-tests).
It contains **no recorded provider execution**. Its only committed example,
[recorded-tx.synthetic.json](recorded-tx.synthetic.json), uses invented program,
mint and account labels and hand-authored integer strings. It checks transport
of units beyond JavaScript's safe integer range, not provider arithmetic.

## Fields

All fields below are required, with closed object shapes at every level:

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Integer constant `1`. |
| `synthetic` | Boolean constant `true`. Filename also contains `.synthetic.` and ends in `.json`. |
| `programId` | Program identity label; invented in synthetic fixtures. |
| `slot` | Nonnegative canonical decimal string, losslessly encoded. |
| `preTokenBalances`, `postTokenBalances` | Nonempty balance snapshots. Each row has `tokenAccount`, `mint`, `tokenProgramId`, integer `decimals` (0–255), and `amount` (nonnegative decimal string in base units). Token accounts must be unique within each snapshot. |
| `providerIntegers` | Nonempty array of named raw integer observations or predictions. Each row has a unique `name` and signed canonical decimal string `value`. Names distinguish fields and pre/post if applicable; this format does not prescribe native semantics. |
| `source`, `licenceNote` | Nonblank provenance and licensing notes. For synthetic data, identify it as invented, not derived from a recorded capture. |

Identity labels are nonblank text, not verified keys or actual program addresses.
No transaction bytes, signatures, keys, RPC calls or simulation artifacts belong
in these fixtures. Decimal strings preserve arbitrary width; leading zeroes,
`-0`, `+`, fractional, exponent, hexadecimal, whitespace and JSON-number
representations of slots/amounts/provider integers are not permitted. Use zero
only for an explicitly given zero; a missing observation is unavailable, not a
zero balance. The validator rejects incomplete required structures and does not
infer missing rows, calculate deltas, enforce provider widths or infer success.

## Validation

From the repository root:

```sh
node scripts/recorded-tx-check.mjs
node scripts/recorded-tx-check.mjs docs/fixtures/recorded-tx.synthetic.json
```

With no arguments the script checks the synthetic example; with paths it checks
each supplied file and exits nonzero if any fails. It performs only offline
shape validation against the schema's supported vocabulary, plus filename and
unique observation checks over parsed JSON; it does not certify canonical wire
bytes or detect repeated raw JSON object keys. The `@bark/curve` tests exercise valid and invalid
fixtures without a provider call.

Shape validation **does not** establish a coherent transaction, conservation,
exact provider parity, evidence freshness, finality or settlement. Any real
qualification corpus requires separate approval, source/licence review and
matched provenance (runtime/deployment, SDK and IDL versions, program hashes,
config/state, cluster/slot, executed status, complete raw account/event
evidence, independent predictions and exact comparison coverage) described in
the F2 design. This synthetic-only version must not be promoted into such a
corpus by changing the marker. F2's real parity run remains TODO.
