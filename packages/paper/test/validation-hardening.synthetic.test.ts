import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  PAPER_QUOTE_ASSET, ReferenceSimulator, referenceDisclosure,
  type PaperAccount, type PaperOrder, type PaperResult,
} from "../src/index.js";
import { checkAccount, checkContext, checkOrder, validId } from "../src/validation.js";
import { simulationOrder } from "./fixtures/simulator.synthetic.js";

// Offline synthetic inputs only: no clock, network, environment or file reads.
const fixture = { synthetic: true, seed: 52_010 } as const;
const seeds = fc.integer({ min: 0, max: 0xffff_ffff });
const tails = fc.string({ minLength: 1, maxLength: 32 })
  .filter(value => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value));
// Every ASCII C0 control character plus DEL.
const controls = [...Array.from({ length: 0x20 }, (_, code) => String.fromCharCode(code)), "\u007f"];
const notRecords: unknown[] = [null, undefined, 0, 1n, "paper", true, Symbol("paper"), () => "paper"];
const notSafeSeeds: unknown[] = [
  1.5, -0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, "42", 42n, null, {}, [],
];
const unknownQuote = { status: "unknown" } as const;

function account(seed: number, id: PaperAccount["id"] = "paper:account:synthetic"): PaperAccount {
  return {
    id, mode: "paper", creatorId: "synthetic-creator", openedAtMs: 0, resetFrom: null,
    quoteAsset: PAPER_QUOTE_ASSET, disclosure: referenceDisclosure(seed),
  };
}

test("validId refuses surrounding whitespace instead of trimming it", () => {
  for (const id of [
    "paper:account:abc\n", "paper:account:abc ", "paper:account:abc\t", "paper:account:abc\r\n",
    " paper:account:abc", "\npaper:account:abc", "paper:account:abc\u00a0", "paper:account:abc\u2028",
    "paper:account:abc\ufeff",
  ]) assert.equal(validId(id, "paper:account:"), false, JSON.stringify(id));
  // Interior spaces are part of the opaque tail and stay accepted.
  assert.equal(validId("paper:account:a b", "paper:account:"), true);
  assert.equal(validId("paper:account:abc", "paper:account:"), true);
});

test("validId refuses every ASCII control character anywhere in the identifier", () => {
  assert.equal(controls.length, 33);
  for (const control of controls) {
    for (const id of [`paper:order:a${control}b`, `paper:order:${control}b`, `paper:${control}order:b`]) {
      assert.equal(validId(id, "paper:order:"), false, JSON.stringify(id));
    }
  }
  // The printable neighbours of the control ranges remain usable.
  assert.equal(validId("paper:order:a b", "paper:order:"), true);
  assert.equal(validId("paper:order:a~b", "paper:order:"), true);
});

test("validId with an empty or non-string prefix matches nothing", () => {
  for (const prefix of ["", null, undefined, 0, {}, ["paper:"], Symbol("paper")]) {
    for (const id of ["paper:order:abc", "live:order:abc", "abc"]) {
      assert.equal(validId(id, prefix as string), false, `${String(prefix)} ${id}`);
    }
  }
});

test("validId property: clean tails pass, while edge whitespace or an inserted control fails", () => {
  fc.assert(fc.property(
    tails, fc.constantFrom(" ", "\n", "\t", "\u00a0"), fc.constantFrom(...controls), fc.nat({ max: 32 }),
    (tail, space, control, at) => {
      const id = `paper:fill:${tail}`;
      assert.equal(validId(id, "paper:fill:"), true);
      assert.equal(validId(`${id}${space}`, "paper:fill:"), false);
      assert.equal(validId(`${space}${id}`, "paper:fill:"), false);
      const cut = "paper:fill:".length + at % (tail.length + 1);
      assert.equal(validId(`${id.slice(0, cut)}${control}${id.slice(cut)}`, "paper:fill:"), false);
    },
  ), { seed: fixture.seed, numRuns: 200 });
});

test("checkContext refuses non-object records and disclosures with a TypeError", () => {
  const disclosure = referenceDisclosure(7);
  for (const value of notRecords) {
    assert.throws(() => checkContext(value as PaperResult), TypeError);
    assert.throws(() => checkContext(value as PaperResult, 7), TypeError);
  }
  for (const bad of [null, undefined, "reference-naive", 7, true, () => disclosure]) {
    assert.throws(() => checkContext({ mode: "paper", disclosure: bad } as unknown as PaperResult),
      { name: "TypeError", message: "Expected a paper simulation record" });
  }
  assert.deepEqual(checkContext({ mode: "paper", disclosure }), disclosure);
});

test("checkContext refuses forged disclosure seeds as TypeError rather than RangeError", () => {
  const canonical = referenceDisclosure(7);
  for (const seed of [-1, 1.5, 0x1_0000_0000, NaN, "7", undefined, null]) {
    const forged = { mode: "paper", disclosure: { ...canonical, seed } } as unknown as PaperResult;
    assert.throws(() => checkContext(forged), (error: unknown) => {
      assert.ok(error instanceof TypeError);
      assert.equal(error.message, "Expected matching canonical paper disclosure");
      assert.ok(error.cause instanceof RangeError);
      return true;
    });
  }
});

test("checkContext requires a safe-integer seed whenever a seed is given", () => {
  const value = account(7);
  for (const seed of notSafeSeeds) {
    assert.throws(() => checkContext(value, seed as number),
      { name: "TypeError", message: "Expected a safe-integer paper simulation seed" });
  }
  // A safe integer outside the reference seed range is a mismatch, never a crash.
  for (const seed of [-1, 0x1_0000_0000, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => checkContext(value, seed),
      { name: "TypeError", message: "Expected matching canonical paper disclosure" });
  }
  assert.throws(() => checkContext(value, 8), TypeError);
  assert.deepEqual(checkContext(value, 7), value.disclosure);
  assert.deepEqual(checkContext(value, undefined), value.disclosure);
});

test("checkAccount refuses non-object accounts and dirty identifiers", () => {
  for (const value of notRecords) {
    assert.throws(() => checkAccount(value as PaperAccount),
      { name: "TypeError", message: "Invalid paper account" });
  }
  const clean = account(9);
  assert.deepEqual(checkAccount(clean), clean.disclosure);
  for (const bad of [
    { ...clean, id: "paper:account:abc\n" },
    { ...clean, id: "paper:account:abc " },
    { ...clean, id: "paper:account:a\u0000b" },
    { ...clean, resetFrom: "paper:account:previous\u007f" },
    { ...clean, resetFrom: " paper:account:previous" },
  ]) assert.throws(() => checkAccount(bad as PaperAccount), { name: "TypeError", message: "Invalid paper account" });
});

test("checkOrder refuses non-object orders before reading any field", () => {
  for (const value of notRecords) {
    assert.throws(() => checkOrder(value as PaperOrder, 3),
      { name: "TypeError", message: "Invalid paper order" });
  }
  // A getter on the order proves the refused seed path reads no order field.
  let reads = 0;
  const order = simulationOrder(3);
  const watched = new Proxy(order, { get: (target, key, receiver) => (reads++, Reflect.get(target, key, receiver)) });
  assert.throws(() => checkOrder(watched, 3.5), TypeError);
  assert.equal(reads, 0);
});

test("checkOrder requires a safe-integer seed so an order cannot bind to its own claim", () => {
  fc.assert(fc.property(seeds, seed => {
    const order = simulationOrder(seed);
    assert.doesNotThrow(() => checkOrder(order, seed));
    // An omitted seed used to fall back to the order's own disclosure seed.
    assert.throws(() => checkOrder(order, undefined as unknown as number),
      { name: "TypeError", message: "Expected a safe-integer paper simulation seed" });
    for (const bad of notSafeSeeds) assert.throws(() => checkOrder(order, bad as number), TypeError);
    assert.throws(() => checkOrder(order, seed === 0 ? 1 : seed - 1), TypeError);
  }), { seed: fixture.seed + 1, numRuns: 100 });
});

test("reference simulator refuses orders whose identifiers carry edge whitespace or controls", () => {
  const seed = 11;
  const simulator = new ReferenceSimulator(seed);
  const order = simulationOrder(seed);
  assert.equal(simulator.simulate(order, unknownQuote).status, "rejected");
  for (const bad of [
    { ...order, id: `${order.id}\n` },
    { ...order, id: `${order.id} ` },
    { ...order, accountId: `${order.accountId}\u0000` },
    { ...order, accountId: `\t${order.accountId}` },
  ]) assert.throws(() => simulator.simulate(bad as PaperOrder, unknownQuote), TypeError);
});
