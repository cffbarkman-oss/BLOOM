import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PaperLedger, PaperLedgerError, ReferenceSimulator, referenceDisclosure, type PaperOrder } from "../src/index.js";
import {
  CONSTANT_PRODUCT_IMPACT_MODEL, constantProductDisclosure, constantProductQuoteUnits, simulateConstantProductFill,
  type ConstantProductReserves, type ConstantProductReservesInput, type ConstantProductSimulationResult,
} from "../src/slippage.js";
import { ledgerFixture, orderFixture } from "./fixtures/ledger.synthetic.js";
import { simulationOrder, simulationQuote, simulatorFixture } from "./fixtures/simulator.synthetic.js";

// Synthetic, offline vectors only: fictional reserves, no venue, no network.
const SEED = 42;

function pool(order: PaperOrder, overrides: Partial<ConstantProductReserves> = {}): ConstantProductReserves {
  return {
    baseAssetId: order.baseAssetId,
    baseReserve: simulatorFixture.baseUnits * 10n,
    quoteReserve: 5_000_000_000n,
    observedAtMs: order.createdAtMs,
    sourceReference: "synthetic-pool-fixture",
    ...overrides,
  };
}

function observed(value: ConstantProductReserves): ConstantProductReservesInput {
  return { status: "observed", value };
}

function run(order: PaperOrder, reserves: ConstantProductReservesInput, quoteUnits?: bigint): ConstantProductSimulationResult {
  return simulateConstantProductFill(SEED, order, { status: "observed", value: simulationQuote(order, quoteUnits) }, reserves);
}

function filled(result: ConstantProductSimulationResult) {
  assert.equal(result.status, "filled");
  return result.fill;
}

describe("paper constant-product slippage model", () => {
  test("fixed vectors: buy rounds up, sell rounds down, both against the trader", () => {
    const vectors = [
      // side, base units, base reserve, reference quote, expected quote units
      ["buy", 100n, 1_000n, 1_000n, 1_112n], // 1_000 * 1_000 / 900 = 1_111.1…
      ["sell", 100n, 1_000n, 1_000n, 909n], // 1_000 * 1_000 / 1_100 = 909.09…
      ["buy", 1n, 2n, 5n, 10n], // exact: 5 * 2 / 1
      ["sell", 1n, 2n, 5n, 3n], // 5 * 2 / 3 = 3.33…
      ["buy", 1n, 10n ** 18n, 10n, 11n], // tiny impact still rounds up by one unit
      ["sell", 1n, 10n ** 18n, 10n, 9n], // and down by one unit
      ["buy", 999n, 1_000n, 1n, 1_000n], // one base unit left in the pool
      ["sell", 10n ** 30n, 1n, 10n ** 30n, 0n], // dust: proceeds floor to zero
    ] as const;
    for (const [side, baseUnits, baseReserve, reference, expected] of vectors) {
      const got = constantProductQuoteUnits(side, baseUnits, baseReserve, reference);
      assert.ok(got, `${side} ${baseUnits}/${baseReserve}`);
      assert.equal(got.quoteUnits, expected, `${side} ${baseUnits}/${baseReserve}`);
      assert.deepEqual(got.impactFactor, {
        numerator: baseReserve, denominator: side === "buy" ? baseReserve - baseUnits : baseReserve + baseUnits,
      });
    }
  });

  test("matches the x * y = k swap in pool units when the reference is the pool mid", () => {
    // Pool 1_000 base / 1_000 quote: buying 100 base costs ceil(1_000 * 100 / 900) = 112 quote,
    // selling 100 base returns floor(1_000 * 100 / 1_100) = 90 quote; the mid value of 100 base is 100.
    for (const [side, expected] of [["buy", 112n], ["sell", 90n]] as const) {
      const k = 1_000n * 1_000n;
      const swap = side === "buy" ? (k + 900n - 1n) / 900n - 1_000n : 1_000n - (k + 1_100n - 1n) / 1_100n;
      assert.equal(swap, expected);
      assert.equal(constantProductQuoteUnits(side, 100n, 1_000n, 100n)?.quoteUnits, expected);
    }
  });

  test("exact ceil and floor bounds and monotone impact over a deterministic grid", () => {
    for (let r = 1n; r <= 40n; r += 1n) {
      for (const reference of [1n, 7n, 100n, 12345678901234567890n]) {
        let lastBuy = 0n;
        let lastSell = reference;
        for (let b = 1n; b <= r + 5n; b += 1n) {
          const buy = constantProductQuoteUnits("buy", b, r, reference);
          if (b >= r) {
            assert.equal(buy, null);
          } else {
            assert.ok(buy);
            const d = r - b;
            assert.ok(buy.quoteUnits * d >= reference * r && (buy.quoteUnits - 1n) * d < reference * r);
            assert.ok(buy.quoteUnits >= reference && buy.quoteUnits >= lastBuy);
            lastBuy = buy.quoteUnits;
          }
          const sell = constantProductQuoteUnits("sell", b, r, reference);
          assert.ok(sell);
          const d = r + b;
          assert.ok(sell.quoteUnits * d <= reference * r && (sell.quoteUnits + 1n) * d > reference * r);
          assert.ok(sell.quoteUnits <= reference && sell.quoteUnits <= lastSell);
          lastSell = sell.quoteUnits;
        }
      }
    }
  });

  test("pure maths refuses non-positive or non-bigint inputs and unknown sides", () => {
    for (const args of [
      ["buy", 0n, 10n, 1n], ["buy", 1n, 0n, 1n], ["sell", 1n, 10n, 0n], ["sell", -1n, 10n, 1n],
      ["sell", 1, 10n, 1n], ["buy", 1n, 10, 1n], ["sell", 1n, 10n, 1], ["hold", 1n, 10n, 1n],
    ] as const) {
      assert.equal(constantProductQuoteUnits(...(args as unknown as Parameters<typeof constantProductQuoteUnits>)), null);
    }
  });

  test("paper fill applies impact, records the model and every input, and is deterministic", () => {
    for (const side of ["buy", "sell"] as const) {
      const order = simulationOrder(SEED, side);
      const reserves = pool(order);
      const result = run(order, observed(reserves));
      const fill = filled(result);
      const reference = new ReferenceSimulator(SEED).simulate(order, { status: "observed", value: simulationQuote(order) });
      assert.equal(reference.status, "filled");
      // Base reserve is ten times the order: buy factor 10/9, sell factor 10/11.
      const expected = side === "buy"
        ? (simulatorFixture.quoteUnits * 10n + 8n) / 9n
        : simulatorFixture.quoteUnits * 10n / 11n;
      assert.equal(fill.quoteUnits, expected);
      assert.equal(side === "buy" ? fill.quoteUnits > reference.fill.quoteUnits : fill.quoteUnits < reference.fill.quoteUnits, true);
      assert.deepEqual(fill.impact, {
        model: CONSTANT_PRODUCT_IMPACT_MODEL,
        quoteTreatment: "supplied-quote-as-zero-size-reference",
        rounding: "against-trader",
        addedFeeBps: 0,
        side,
        baseUnits: order.baseUnits,
        reserves,
        referenceQuoteUnits: simulatorFixture.quoteUnits,
        impactFactor: { numerator: reserves.baseReserve, denominator: reserves.baseReserve + (side === "buy" ? -order.baseUnits : order.baseUnits) },
        quoteUnits: expected,
        impactQuoteUnits: side === "buy" ? expected - simulatorFixture.quoteUnits : simulatorFixture.quoteUnits - expected,
      });
      const { disclosure: _d, impact: _i, quoteUnits: _q, ...rest } = fill;
      const { disclosure: _rd, quoteUnits: _rq, ...referenceRest } = reference.fill;
      assert.deepEqual(rest, referenceRest);
      assert.deepEqual(result, run(order, observed(reserves)));
      assert.ok(Object.isFrozen(fill.impact) && Object.isFrozen(fill.impact.reserves));
    }
  });

  test("disclosure names the model, stays simulated and is never the reference-naive disclosure", () => {
    const disclosure = constantProductDisclosure(SEED);
    const reference = referenceDisclosure(SEED);
    assert.equal(disclosure.model, "constant-product-impact");
    assert.equal(disclosure.impactModel, CONSTANT_PRODUCT_IMPACT_MODEL);
    assert.equal(disclosure.simulated, true);
    assert.equal(disclosure.verification, "not-verified");
    assert.equal(disclosure.statement, reference.statement);
    assert.deepEqual(disclosure.latencyModel, reference.latencyModel);
    assert.notDeepEqual(disclosure, reference);
    assert.ok(Object.isFrozen(disclosure));
    assert.throws(() => constantProductDisclosure(-1), RangeError);
    const order = simulationOrder(SEED);
    const result = run(order, observed(pool(order)));
    assert.deepEqual(result.disclosure, disclosure);
    assert.deepEqual(filled(result).disclosure, disclosure);
  });

  test("missing, unknown, unavailable or malformed reserves reject instead of filling at mid", () => {
    const order = simulationOrder(SEED);
    const good = pool(order);
    const cases: [unknown, string][] = [
      [undefined, "unknown-reserves"],
      [null, "unknown-reserves"],
      [{ status: "unknown" }, "unknown-reserves"],
      [{ status: "unavailable", reason: "pool not observed" }, "unavailable-reserves"],
      [{ status: "observed" }, "invalid-reserves"],
      [{ status: "observed", value: null }, "invalid-reserves"],
      [{ status: "stale", value: good }, "invalid-reserves"],
      ...([
        { baseReserve: 0n }, { baseReserve: -1n }, { baseReserve: 1000 },
        { quoteReserve: 0n }, { quoteReserve: -5n }, { quoteReserve: 5 },
        { baseAssetId: " " }, { sourceReference: "" }, { observedAtMs: -1 }, { observedAtMs: 1.5 },
      ] as Partial<ConstantProductReserves>[]).map((bad): [unknown, string] => [observed({ ...good, ...bad }), "invalid-reserves"]),
      [observed({ ...good, baseAssetId: "another-base" }), "reserves-mismatch"],
    ];
    for (const [reserves, reason] of cases) {
      const result = simulateConstantProductFill(
        SEED, order, { status: "observed", value: simulationQuote(order) }, reserves as ConstantProductReservesInput,
      );
      assert.equal(result.status, "rejected", reason);
      assert.equal(result.reason, reason);
      assert.equal("fill" in result, false);
      assert.deepEqual(result.disclosure, constantProductDisclosure(SEED));
    }
  });

  test("reserves observed after the simulated fill time are refused as look-ahead", () => {
    const order = simulationOrder(SEED);
    const fillAt = filled(run(order, observed(pool(order)))).filledAtMs;
    assert.equal(filled(run(order, observed(pool(order, { observedAtMs: fillAt })))).filledAtMs, fillAt);
    const late = run(order, observed(pool(order, { observedAtMs: fillAt + 1 })));
    assert.equal(late.status === "rejected" && late.reason, "reserves-after-fill");
  });

  test("edge sizes: whole-reserve buys, last-unit buys and dust sells", () => {
    const buy = simulationOrder(SEED, "buy");
    for (const baseReserve of [buy.baseUnits, buy.baseUnits - 1n, 1n]) {
      const result = run(buy, observed(pool(buy, { baseReserve })));
      assert.equal(result.status === "rejected" && result.reason, "insufficient-liquidity");
    }
    const last = filled(run(buy, observed(pool(buy, { baseReserve: buy.baseUnits + 1n }))));
    assert.equal(last.quoteUnits, simulatorFixture.quoteUnits * (buy.baseUnits + 1n));
    const sell = simulationOrder(SEED, "sell");
    const dust = run(sell, observed(pool(sell, { baseReserve: 1n })), 1n);
    assert.equal(dust.status === "rejected" && dust.reason, "zero-proceeds");
    const one = filled(run(sell, observed(pool(sell, { baseReserve: sell.baseUnits })), 2n));
    assert.equal(one.quoteUnits, 1n);
    assert.equal(one.impact.impactQuoteUnits, 1n);
  });

  test("quote rejections pass through with the model disclosure and invalid orders still throw", () => {
    const order = simulationOrder(SEED);
    const reserves = observed(pool(order));
    for (const [quote, reason] of [
      [{ status: "unknown" }, "unknown-quote"],
      [{ status: "unavailable", reason: "no quote" }, "unavailable-quote"],
      [{ status: "observed", value: { ...simulationQuote(order), baseUnits: 1n } }, "quote-mismatch"],
      [{ status: "observed", value: simulationQuote(order, 0n) }, "invalid-quote"],
    ] as const) {
      const result = simulateConstantProductFill(SEED, order, quote, reserves);
      assert.equal(result.status === "rejected" && result.reason, reason);
      assert.deepEqual(result.disclosure, constantProductDisclosure(SEED));
    }
    assert.throws(() => simulateConstantProductFill(SEED + 1, order, { status: "unknown" }, reserves), TypeError);
  });

  test("the reference ledger refuses a modelled fill rather than mislabel it", () => {
    const ledger = new PaperLedger(ledgerFixture.seed);
    const account = ledger.createAccount(ledgerFixture.creatorId, ledgerFixture.openedAtMs);
    const order = orderFixture(account, "slippage");
    ledger.registerOrder(order);
    const value = {
      mode: "paper" as const, orderId: order.id, accountId: order.accountId, requestId: order.quoteRequestId,
      baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits,
      allInQuoteUnits: 100n, quotedAtMs: order.createdAtMs,
    };
    const fill = filled(simulateConstantProductFill(ledgerFixture.seed, order, { status: "observed", value }, observed(pool(order))));
    assert.throws(() => ledger.recordFill(fill as never), (error: unknown) => error instanceof PaperLedgerError);
    assert.equal(ledger.snapshot(account.id).fills.length, 0);
  });
});
