# @bark/oracles

## Purpose

Independent, offline synthetic test oracles under owner decision N8.
This staged directory is a test-only TypeScript project pending move
to `packages/oracles` and npm workspace admission (see the S135
handoff). Its private manifest declares no dependencies or exports.
There are no runtime consumers.

## Public API

None for runtime clients. Test tooling loads the compiled arithmetic
and vector files directly. See [provenance and usage](../README.md).

## Stability

Internal test contract only. Oracle results are not quotes, settlement
instructions, observed balances or qualification evidence.

## Frontier markers

No effectful operations or gate promotion. The frontier design documents
specify arithmetic and invariants; the implementation is not imported
by oracle source. Package admission remains held by the architecture
graph write restriction.

## Tests

After `npm run build`, run
`node --test docs/oracles/staged/dist/test/*.test.js scripts/oracle-diff.synthetic.test.mjs`.
The same suites run under `npm test`.
