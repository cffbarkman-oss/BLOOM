import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { test } from "node:test";
import {
  RouteQuoteService, type ReadOnlyQuoteVenue, type RouteQuotePreview, type VenueQuoteObservation, type VenueQuoteReport,
} from "../src/index.js";
import { synthetic as fixture, tools } from "./fixtures/domain.synthetic.js";

// Synthetic and offline. Deadline tests use mock timers; `nextTurn` stays real and only drains settled promises.
const request = fixture.request;
const { inputMint, outputMint } = request;

const step = (from: string, to: string, percent = 100) => ({
  ammKey: "SyntheticPool", label: "Synthetic Venue", inputMint: from, outputMint: to,
  inAmount: request.amount, outAmount: 5n, percent, updateContextSlot: null,
});
const report = (quote: VenueQuoteReport["quote"]): VenueQuoteObservation => ({
  state: "observed", context: fixture.context, value: { request: { ...request }, quote },
});
const previewOf = (quote: VenueQuoteReport["quote"]): Promise<RouteQuotePreview> =>
  new RouteQuoteService({ quote: async () => report(quote) }, tools).preview(request);

function assertUnavailable(preview: RouteQuotePreview, name: string): void {
  assert.equal(preview.state, "unavailable", name);
  assert.deepEqual(preview.request, request, name);
  for (const entry of [...Object.values(preview.quote), ...Object.values(preview.fees), ...Object.values(preview.expiry)])
    assert.deepEqual([entry.state, entry.value], ["unavailable", null], name);
}

test("a silent venue is pending until the deadline, then unavailable", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const silent: ReadOnlyQuoteVenue = { quote: () => new Promise(() => {}) };
  for (const [service, deadline] of [
    [new RouteQuoteService(silent, tools), 2_000],
    [new RouteQuoteService(silent, tools, 1), 1],
    [new RouteQuoteService(silent, tools, 10_000), 10_000],
  ] as const) {
    let settled: RouteQuotePreview | undefined;
    const pending = service.preview(request).then(preview => { settled = preview; });
    t.mock.timers.tick(deadline - 1);
    await nextTurn();
    assert.equal(settled, undefined, `pending 1 ms before ${deadline}`);
    t.mock.timers.tick(1);
    await nextTurn();
    assert.ok(settled, `settled at ${deadline}`);
    await pending;
    assertUnavailable(settled, `deadline ${deadline}`);
  }
});

test("an answer just inside the deadline is observed", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let answer!: (value: VenueQuoteObservation) => void;
  const service = new RouteQuoteService({ quote: () => new Promise(resolve => { answer = resolve; }) }, tools);
  const pending = service.preview(request);
  t.mock.timers.tick(1_999);
  answer(report({ outAmount: 5n }));
  const preview = await pending;
  t.mock.timers.tick(10_000);
  assert.equal(preview.state, "observed");
  assert.equal(preview.quote.outAmount.value, 5n);
});

test("a late venue answer or failure is ignored and never unhandled", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const unhandled: unknown[] = [];
  const listener = (reason: unknown) => { unhandled.push(reason); };
  process.on("unhandledRejection", listener);
  t.after(() => { process.off("unhandledRejection", listener); });
  for (const late of ["resolve", "reject"] as const) {
    let answer!: (value: VenueQuoteObservation) => void;
    let fail!: (reason: Error) => void;
    const service = new RouteQuoteService({
      quote: () => new Promise((resolve, reject) => { answer = resolve; fail = reject; }),
    }, tools);
    let preview: RouteQuotePreview | undefined;
    const pending = service.preview(request).then(value => { preview = value; });
    t.mock.timers.tick(2_000);
    await nextTurn();
    assert.ok(preview, late);
    await pending;
    if (late === "resolve") answer(report({ outAmount: 5n }));
    else fail(new Error("fixture provider detail"));
    await nextTurn();
    await nextTurn();
    assertUnavailable(preview, late);
    assert.deepEqual(unhandled, [], late);
  }
});

test("a settled venue call clears its own deadline timer", async t => {
  const started = t.mock.method(globalThis, "setTimeout");
  const cleared = t.mock.method(globalThis, "clearTimeout");
  const venues: Readonly<Record<string, readonly [ReadOnlyQuoteVenue, string]>> = {
    answer: [{ quote: async () => report({ outAmount: 5n }) }, "observed"],
    refusal: [{ quote: async () => { throw new Error("fixture provider detail"); } }, "unavailable"],
  };
  for (const [name, [venue, state]] of Object.entries(venues)) {
    started.mock.resetCalls();
    cleared.mock.resetCalls();
    assert.equal((await new RouteQuoteService(venue, tools).preview(request)).state, state, name);
    assert.deepEqual(started.mock.calls.map(call => call.arguments[1]), [2_000], name);
    assert.ok(started.mock.calls[0]!.result, name);
    assert.equal(cleared.mock.callCount(), 1, name);
    assert.equal(cleared.mock.calls[0]!.arguments[0], started.mock.calls[0]!.result, name);
  }
});

test("a guaranteed output above the quoted output is unavailable, to the last unit", async () => {
  // 2^53 + 1 has no exact double, so a Number comparison would miss the one-unit excess.
  for (const outAmount of [0n, 5n, 9_007_199_254_740_992n, 2n ** 64n - 1n]) {
    for (const otherAmountThreshold of outAmount === 0n ? [0n] : [0n, outAmount - 1n, outAmount]) {
      const preview = await previewOf({ outAmount, otherAmountThreshold });
      assert.equal(preview.state, "observed");
      assert.equal(preview.quote.outAmount.value, outAmount);
      assert.equal(preview.quote.otherAmountThreshold.value, otherAmountThreshold);
    }
    assertUnavailable(await previewOf({ outAmount, otherAmountThreshold: outAmount + 1n }), `one above ${outAmount}`);
  }
});

test("a missing output, threshold or plan stays unknown beside observed fields", async () => {
  const full = { outAmount: 5n, otherAmountThreshold: 4n, routePlan: [step(inputMint, outputMint)] };
  const fields = ["outAmount", "otherAmountThreshold", "routePlan"] as const;
  for (const missing of fields) {
    for (const value of [undefined, null, ...(missing === "routePlan" ? [[]] : [])]) {
      const preview = await previewOf({ ...full, [missing]: value });
      assert.equal(preview.state, "observed", missing);
      for (const name of fields) {
        const entry = preview.quote[name];
        assert.equal(entry.state, name === missing ? "unknown" : "observed", `${missing} missing: ${name}`);
        assert.deepEqual(entry.value, name === missing ? null : full[name], `${missing} missing: ${name}`);
      }
    }
  }
});

test("direct, split and two-hop plans for the request stay observed", async () => {
  const plans = {
    direct: [step(inputMint, outputMint)],
    split: [step(inputMint, outputMint, 60), step(inputMint, outputMint, 40)],
    "two hops": [step(inputMint, "SyntheticMiddle"), step("SyntheticMiddle", outputMint)],
    "split across a hop": [step(inputMint, "SyntheticMiddle", 30), step(inputMint, outputMint, 70), step("SyntheticMiddle", outputMint)],
  };
  for (const [name, routePlan] of Object.entries(plans)) {
    const preview = await previewOf({ outAmount: 5n, routePlan });
    assert.equal(preview.state, "observed", name);
    assert.deepEqual(preview.quote.routePlan.value, routePlan, name);
  }
});

test("a plan that misses a requested mint is unavailable", async () => {
  const plans = {
    "other input": [step("SyntheticOther", outputMint)],
    "other output": [step(inputMint, "SyntheticOther")],
    "reversed": [step(outputMint, inputMint)],
    "two hops from another input": [step("SyntheticOther", "SyntheticMiddle"), step("SyntheticMiddle", outputMint)],
    "two hops to another output": [step(inputMint, "SyntheticMiddle"), step("SyntheticMiddle", "SyntheticOther")],
    "input differs in case only": [step(inputMint.toUpperCase(), outputMint)],
  };
  assert.notEqual(inputMint.toUpperCase(), inputMint);
  for (const [name, routePlan] of Object.entries(plans))
    assertUnavailable(await previewOf({ outAmount: 5n, routePlan }), name);
});

test("the deadline must be a whole number of milliseconds from 1 to 10000", () => {
  const refused: unknown[] = [0, -1, 1.5, 10_001, Number.NaN, Number.POSITIVE_INFINITY, "2000", null];
  for (const value of refused)
    assert.throws(() => new RouteQuoteService(undefined, tools, value as number),
      { name: "RangeError", message: "preview deadline must be 1 to 10000 ms" }, String(value));
  for (const value of [undefined, 1, 10_000]) assert.ok(new RouteQuoteService(undefined, tools, value));
});
