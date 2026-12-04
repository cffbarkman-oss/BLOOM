import assert from "node:assert/strict";
import { test } from "node:test";
import { NATIVE_SOL_MINT, UNKNOWN_QUOTE_MINT, denominationKey, quoteDenomination, sameDenomination, type Denominated } from "../src/index.js";

test("raw-unit agreement requires explicit matching asset and precision metadata", () => {
  const sol = { ...quoteDenomination(NATIVE_SOL_MINT), amount: 1n, synthetic: true } satisfies Denominated & { synthetic: true };
  const token = { ...quoteDenomination("synthetic-token", 6), amount: 1n, synthetic: true } satisfies Denominated & { synthetic: true };
  assert.equal(sol.decimals, 9);
  assert.equal(sameDenomination(sol, { ...sol, amount: 2n } as Denominated), true);
  assert.equal(sameDenomination(sol, token), false);
  assert.equal(sameDenomination(token, { mint: token.mint, decimals: 9 }), false);
  assert.equal(sameDenomination(token, { mint: token.mint, decimals: null }), false);
  assert.equal(sameDenomination(quoteDenomination(token.mint), quoteDenomination(token.mint)), true);
});

test("unknown or malformed quote metadata has no aggregation key", () => {
  for (const denomination of [quoteDenomination(undefined), quoteDenomination(""), quoteDenomination(NATIVE_SOL_MINT, 6),
      quoteDenomination("synthetic-token", -1), quoteDenomination("synthetic-token", 1.5), quoteDenomination("synthetic-token", 256)]) {
    assert.deepEqual(denomination, { mint: UNKNOWN_QUOTE_MINT, decimals: null });
    assert.equal(denominationKey(denomination), null);
    assert.equal(sameDenomination(denomination, denomination), false);
  }
});
