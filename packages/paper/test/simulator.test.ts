import assert from "node:assert/strict";
import test from "node:test";
import { isFrontierPending } from "@bark/frontier";
import { CalibratedSimulator, NotImplementedError, ReferenceSimulator, referenceDisclosure } from "../src/index.js";
import { simulationOrder, simulationQuote } from "./fixtures/simulator.synthetic.js";

test("reference fill and fixed latency are deterministic for the seed", () => {
  const order = simulationOrder(42);
  const quote = { status: "observed", value: simulationQuote(order) } as const;
  const sim = new ReferenceSimulator(42);
  const result = sim.simulate(order, quote);
  assert.equal(result.status, "filled");
  assert.deepEqual(result, sim.simulate(order, quote));
  assert.deepEqual(result, new ReferenceSimulator(42).simulate(order, quote));
  assert.equal(result.fill.filledAtMs, quote.value.quotedAtMs + result.disclosure.latencyModel.delayMs);
  assert.deepEqual(result.fill.disclosure, result.disclosure);
  const otherOrder = simulationOrder(43);
  const other = new ReferenceSimulator(43).simulate(otherOrder, { status: "observed", value: simulationQuote(otherOrder) });
  assert.equal(other.status, "filled");
  assert.notEqual(other.fill.filledAtMs, result.fill.filledAtMs);
  assert.equal(other.fill.quoteUnits, result.fill.quoteUnits);
});

test("reference buy and sell never improve the supplied all-in quote, even at large sizes", () => {
  for (const side of ["buy", "sell"] as const) {
    const order = simulationOrder(8, side);
    const quote = simulationQuote(order);
    const result = new ReferenceSimulator(8).simulate(order, { status: "observed", value: quote });
    assert.equal(result.status, "filled");
    assert.equal(result.fill.baseUnits, quote.baseUnits);
    assert.equal(result.fill.quoteUnits, quote.allInQuoteUnits);
    assert.equal(result.disclosure.model, "reference-naive");
    assert.equal(result.disclosure.impactModel, "quote-only-no-additional-impact");
  }
});

test("unknown and unavailable quotes reject with distinct typed reasons and disclosure", () => {
  const sim = new ReferenceSimulator(42);
  const order = simulationOrder(42);
  for (const [quote, reason] of [
    [{ status: "unknown" }, "unknown-quote"],
    [{ status: "unavailable", reason: "source unavailable" }, "unavailable-quote"],
  ] as const) {
    const result = sim.simulate(order, quote);
    assert.equal(result.status, "rejected");
    assert.equal(result.reason, reason);
    assert.deepEqual(result.disclosure, referenceDisclosure(42));
    assert.equal("fill" in result, false);
  }
});

test("quote binding, quantity, timestamps and seed fail closed", () => {
  const order = simulationOrder(42);
  const sim = new ReferenceSimulator(42);
  const quote = simulationQuote(order);
  for (const wrong of [
    { ...quote, accountId: "paper:account:another" as const },
    { ...quote, orderId: "paper:order:another" as const },
    { ...quote, baseUnits: quote.baseUnits + 1n },
    { ...quote, requestId: "other" },
    { ...quote, side: "sell" as const },
  ]) {
    const result = sim.simulate(order, { status: "observed", value: wrong });
    assert.equal(result.status, "rejected");
    assert.equal(result.reason, "quote-mismatch");
  }
  for (const invalid of [{ ...quote, allInQuoteUnits: -1n }, { ...quote, quotedAtMs: Number.MAX_SAFE_INTEGER }]) {
    const result = sim.simulate(order, { status: "observed", value: invalid });
    assert.equal(result.status, "rejected");
    assert.equal(result.reason, "invalid-quote");
  }
  assert.throws(() => new ReferenceSimulator(43).simulate(order, { status: "observed", value: quote }), TypeError);
});

test("calibrated simulator fails closed", () => {
  const sim = new CalibratedSimulator({ describe: () => ({ status: "unknown" }) });
  assert.throws(() => sim.simulate(simulationOrder(42), { status: "unknown" }),
    error => {
      assert.ok(error instanceof NotImplementedError);
      assert.ok(isFrontierPending(error));
      assert.equal(error.message, "TODO(frontier: F15)");
      assert.equal(error.item, "F15");
      assert.equal(error.site, "@bark/paper.CalibratedSimulator.simulate");
      assert.equal(error.question, "Q09");
      return true;
    });
});

test("calibrated, uncertainty-aware simulation with sufficient history", { todo: "TODO(frontier: F15) Q09" });
