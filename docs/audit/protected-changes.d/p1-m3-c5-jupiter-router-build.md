# Jupiter Router build review

D19, 24 Dec 2026. See [Router path R](../../bark/backend/jupiter-zero-fee-paths.md).
No registered protected region changes. The approval table is empty.

- `packages/pumpswap/src/jupiter-router-build.ts` accepts a devnet or localnet
  test transport. The host must enforce isolation and disable redirects.
  There is one GET attempt with a 1,500 ms deadline.
- Callers supply only mints, base units, taker and optional slippage.
  The adapter always sends `transactionVersion=0` in the query.
  Bark adds zero bps. Conflicting platform fee evidence invalidates the response.
  Pool costs and network costs remain separate.
- Only v0 instructions are returned. The swap must name the requested
  taker as signer. No instruction may require another signer.
  The adapter checks the quote and instruction shapes.
  It cannot establish the transfer amounts or beneficiaries inside opaque instructions.
  Signing and submission remain outside this path.
- `packages/pumpswap/test/jupiter-router-build.synthetic.test.ts` uses synthetic
  fixtures and a mock clock. No live route was exercised.
  Independent money review, the external audit and Charlie’s approval remain outstanding.

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
