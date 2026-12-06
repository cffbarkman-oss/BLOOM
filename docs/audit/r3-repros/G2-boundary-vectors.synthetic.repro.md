# S89 — finite F1 boundary regression script

**NON-EXECUTED** review artifact; synthetic: true, profile: test. No reproduction was run, compiled or discovered by npm test. All values below are §4/§5a closed-form vectors, including toy A and wide D. The script is intended as a finite offline numerical assertion for the owning author after review; the supplied inputs do not represent any live asset or effect. Expected numerical results are by hand/source inspection, not measured outputs. No native u64 encoding qualification is implied.

```js
import assert from 'node:assert/strict';
import { createTestEngine } from './packages/frontier-curve/dist/src/engine.js';
import { ExactRationalPolicy, ConservativeIntegerPolicy } from './packages/frontier-curve/dist/src/policy.js';
const toy = { synthetic: true, profile: 'test', params: {
  maxSupply: 15n, saleInventory: 12n, netPoolTokens: 3n, grossPoolTokens: 3n,
  teamTokens: 0n, netQuoteTarget: 9n, tokenDecimals: 0,
  quoteAsset: { assetId: 'synthetic-quote', decimals: 0 },
  openingPrice: { numerator: 3n, denominator: 16n },
  terminalPrice: { numerator: 3n, denominator: 1n },
  feeRates: { serviceBps: 1000, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
}};
const U = 18446744073709551615n;
const a = 4611686018427387903n;
const wide = { synthetic: true, profile: 'test', params: { ...toy.params,
  maxSupply: 3n*a, saleInventory: 2n*a, netPoolTokens: a, grossPoolTokens: a,
  netQuoteTarget: a, openingPrice: { numerator: 1n, denominator: 4n },
  terminalPrice: { numerator: 1n, denominator: 1n },
  feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
}};
for (const policy of [ExactRationalPolicy, ConservativeIntegerPolicy]) {
  const e = createTestEngine(toy.params, policy, 'bounded-exact-in');
  const dust = e.quote(e.opening, 'buy', 'exact-in', 1n);
  assert.equal(dust.amountOut, 0n);
  assert.equal(dust.fees.total, 1n);
  assert.equal(dust.stateAfter.actualQuoteReserve, 0n);
  assert.deepEqual(dust.exactAmountOut, { numerator: 48n, denominator: 13n });
  assert.equal(dust.provisional, true); // do not persist dust as a trade
  const oneOut = e.quote(e.opening, 'buy', 'exact-out', 1n);
  assert.equal(oneOut.amountIn, 2n);
  assert.equal(oneOut.amountOut, 1n);
  const buy = e.quote(e.opening, 'buy', 'exact-in', 5n);
  assert.equal(buy.amountOut, 9n);
  const sellDust = e.quote(buy.stateAfter, 'sell', 'exact-in', 1n);
  assert.equal(sellDust.amountOut, 0n);
  assert.deepEqual(sellDust.exactAmountOut, { numerator: 63n, denominator: 80n });
  const oneQuote = e.quote(buy.stateAfter, 'sell', 'exact-out', 1n);
  assert.equal(oneQuote.amountIn, 3n);
  assert.equal(oneQuote.amountOut, 1n);
  const sell = e.quote(buy.stateAfter, 'sell', 'exact-in', 9n);
  assert.equal(sell.amountOut, 2n);
  assert.equal(sell.stateAfter.actualQuoteReserve, 1n);
  assert.equal(e.budget(buy.stateAfter), 7n);
  assert.equal(e.quote(buy.stateAfter, 'buy', 'exact-in', 6n).amountOut, 2n);
  const finish = e.quote(buy.stateAfter, 'buy', 'exact-in', 7n);
  assert.equal(finish.stateAfter.tokensSold, 12n);
  assert.equal(finish.stateAfter.actualQuoteReserve, 10n);
  assert.equal(e.budget(finish.stateAfter), 0n);
  assert.throws(() => e.quote(buy.stateAfter, 'buy', 'exact-in', 8n));
  assert.throws(() => e.quote(finish.stateAfter, 'buy', 'exact-in', 1n));
  assert.throws(() => e.quote(finish.stateAfter, 'buy', 'exact-out', 1n));
  const w = createTestEngine(wide.params, policy, 'bounded-exact-in');
  assert.equal(w.budget(w.opening), a);
  assert.equal(w.quote(w.opening, 'buy', 'exact-in', a-1n).amountOut, 9223372036854775804n);
  assert.equal(w.quote(w.opening, 'buy', 'exact-in', a).amountOut, 9223372036854775806n);
  for (const amount of [a+1n,U-1n,U,U+1n]) {
    assert.throws(() => w.quote(w.opening, 'buy', 'exact-in', amount)); // budget, not width
  }
  const partial = createTestEngine(wide.params, policy, 'partial-fill');
  const max = partial.quote(partial.opening, 'buy', 'exact-in', U);
  assert.equal(max.amountIn, a);
  assert.equal(max.amountOut, 9223372036854775806n);
  assert.equal(max.unusedInput, 13835058055282163712n);
  assert.equal(partial.budget(max.stateAfter), 0n);
}
```

At U the design's separate 80-bps fee vector has fee 147,573,952,589,676,413 and net 18,299,170,121,119,875,202; it is not an otherwise admissible request on wide D. A provider encoding boundary must independently prove U−1/U accepted as *representable*, U+1/negative refused. This test deliberately does not construct native instructions or imply those amounts are permissible trades. Keep the pure bigint and provider-width obligations separate.
