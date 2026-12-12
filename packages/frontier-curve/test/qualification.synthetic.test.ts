import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createConfigAEngine } from "../src/config-a.synthetic.js";
import { venueConfigurations } from "../src/qualification.synthetic.js";
import { paths } from "../src/model.synthetic.js";
import { rational } from "../src/rational.js";
import { preferred } from "./fixtures/f1.synthetic.js";

const params = preferred.params;

describe("Q01 synthetic configuration qualification", () => {
  it("Config A uses R for small round trips and the finishing trade", () => {
    const engine = createConfigAEngine(params, "exact-out");
    assert.equal(engine.opening.policy, "exact-rational");
    for (let debit = 1n; debit <= 64n; debit++) {
      const buy = engine.quote(engine.opening, "buy", "exact-in", debit);
      assert.equal(buy.amountOut, debit * 3200000000000000n / (25000000000n + 3n * debit));
      const sell = engine.quote(buy.stateAfter, "sell", "exact-in", buy.amountOut);
      assert.equal(sell.amountOut, debit - 1n);
      assert.equal(sell.stateAfter.tokensSold, 0n);
      const finish = engine.quote(sell.stateAfter, "buy", "exact-out", params.saleInventory);
      assert.equal(finish.stateAfter.tokensSold + params.netPoolTokens, params.maxSupply);
      assert.equal(finish.stateAfter.actualQuoteReserve, params.netQuoteTarget + 4n);
    }
    const penultimate = engine.quote(engine.opening, "buy", "exact-out", params.saleInventory - 1n);
    assert.equal(penultimate.amountIn, params.netQuoteTarget);
    const lastAtom = engine.quote(penultimate.stateAfter, "buy", "exact-out", 1n);
    assert.equal(lastAtom.amountIn, 1n);
    assert.equal(lastAtom.stateAfter.tokensSold, params.saleInventory);
    assert.equal(lastAtom.stateAfter.actualQuoteReserve, params.netQuoteTarget + 1n);
    assert.equal(engine.budget(lastAtom.stateAfter), 0n);
    const graduate = engine.quote(engine.opening, "buy", "exact-out", params.saleInventory);
    assert.equal(graduate.stateAfter.actualQuoteReserve, params.netQuoteTarget);
    assert.deepEqual(engine.spotPrice(graduate.stateAfter), rational(params.netQuoteTarget, params.netPoolTokens));
  });

  it("venue initialization requires the exact disclosure for this path and configuration", () => {
    for (const path of paths) {
      const qualify = venueConfigurations[path];
      const preview = qualify(params);
      assert.equal(preview.admitted, false);
      const record = preview.disclosure;
      assert.equal(qualify({ ...params, quoteAsset: { ...params.quoteAsset, assetId: "other-synthetic" } }, record).admitted, false);
      assert.equal(qualify(params, structuredClone(record)).admitted, true);
      assert.equal(qualify(params, { ...record, path: paths.find(other => other !== path) }).admitted, false);
      assert.equal(qualify(params, { ...record, difference: { ...record.difference, quote: rational(0n) } }).admitted, false);
      const { token, quote, priceCrossProduct } = record.difference;
      // At opening, y/x = 1/128000. Both terms use effective reserves in base units.
      assert.deepEqual(priceCrossProduct, rational(128000n * quote.numerator * token.denominator -
        token.numerator * quote.denominator, quote.denominator * token.denominator));
      if (path === "launchlab-cpmm") {
        assert.deepEqual(token, rational(-2n, 3n));
        assert.deepEqual(quote, rational(2n, 3n));
        assert.deepEqual(priceCrossProduct, rational(85334n));
      } else {
        const fields = record.fields;
        assert.ok(fields.sqrt !== undefined && fields.liquidity !== undefined);
        const scale = 1n << 64n;
        assert.ok(fields.sqrt ** 2n * 128000n <= scale ** 2n);
        assert.ok((fields.sqrt + 1n) ** 2n * 128000n > scale ** 2n);
        assert.equal(fields.liquidity, 3200000000000000n * fields.sqrt / 3n);
        assert.deepEqual(token, rational(3n * fields.liquidity - 3200000000000000n * fields.sqrt, 3n * fields.sqrt));
        assert.deepEqual(quote, rational(3n * fields.liquidity * fields.sqrt - 25000000000n * scale ** 2n, 3n * scale ** 2n));
      }
    }
  });
});
