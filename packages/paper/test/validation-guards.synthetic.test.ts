import assert from "node:assert/strict";
import test from "node:test";
import { PAPER_QUOTE_ASSET, referenceDisclosure, type PaperAccount, type PaperOrder, type PaperResult } from "../src/index.js";
import { checkAccount, checkContext, checkOrder, nonempty, validId, validTime } from "../src/validation.js";
import { simulationOrder } from "./fixtures/simulator.synthetic.js";

// Exact boundary pins for the shared guards. Offline synthetic inputs only.
const SEED = 7;
const RECORD = { name: "TypeError", message: "Expected a paper simulation record" };
const DISCLOSURE = { name: "TypeError", message: "Expected matching canonical paper disclosure" };
const ACCOUNT = { name: "TypeError", message: "Invalid paper account" };
const ORDER = { name: "TypeError", message: "Invalid paper order" };

const account: PaperAccount = {
  id: "paper:account:synthetic", mode: "paper", creatorId: "synthetic-creator", openedAtMs: 0,
  resetFrom: null, quoteAsset: PAPER_QUOTE_ASSET, disclosure: referenceDisclosure(SEED),
};
const order = simulationOrder(SEED);

/** Values that are not a non-negative safe integer. */
const badTimes: readonly unknown[] = [
  NaN, Infinity, -Infinity, -1, -Number.MIN_VALUE, 0.5, 1.5, 1_700_000_000_000.5, Number.EPSILON,
  Number.MAX_SAFE_INTEGER + 1, 2 ** 64, Number.MAX_VALUE, 0n, 1n, "0", "", null, undefined, true, [], [0], {},
  new Number(0), new Date(0),
];
/** Empty, or made only of characters that `String.prototype.trim` removes. */
const blanks: readonly string[] = [
  "", " ", "\t", "\n", "\r\n", "\v\f", "\u00a0", "\u1680", "\u2003", "\u2028", "\u2029", "\u3000", "\ufeff",
];
/** Lone and reversed UTF-16 surrogates, then one well-formed pair. */
const surrogates: readonly string[] = ["\ud800", "\udbff", "\udc00", "\udfff", "\udc00\ud800", "a\ud800b", "\ud83d\ude00"];

/** Copies `target` so that reading `key` always runs `get`. */
function trapped<T extends object>(target: T, key: keyof T, get: () => unknown): T {
  return Object.defineProperty({ ...target }, key, { enumerable: true, get });
}

/** Asserts a hostile read error reaches the caller unwrapped. */
function propagates(run: (boom: () => never) => unknown, label: string): void {
  const sentinel = new Error("synthetic hostile read");
  assert.throws(() => run(() => { throw sentinel; }), error => error === sentinel, label);
}

function revoked<T extends object>(target: T): T {
  const handle = Proxy.revocable(target, {});
  handle.revoke();
  return handle.proxy;
}

test("validTime accepts both ends of the safe range", () => {
  for (const value of [0, 1, 1_700_000_000_000, Number.MAX_SAFE_INTEGER]) assert.equal(validTime(value), true, `${value}`);
});

test("validTime treats negative zero as zero", () => {
  assert.equal(validTime(-0), true);
});

test("validTime refuses non-finite, fractional, unsafe, negative and non-number values", () => {
  for (const value of badTimes) assert.equal(validTime(value), false, String(value));
});

test("primitive guards never coerce a hostile object", () => {
  let reads = 0;
  const hostile = new Proxy({}, { get: () => { reads++; throw new Error("coerced"); } });
  for (const value of [hostile, revoked({}), Object.create(null) as unknown]) {
    assert.equal(validTime(value), false);
    assert.equal(nonempty(value), false);
    assert.equal(validId(value, "paper:"), false);
  }
  assert.equal(reads, 0);
});

test("nonempty refuses blank text and boxed strings", () => {
  for (const value of blanks) assert.equal(nonempty(value), false, JSON.stringify(value));
  for (const value of [new String("a"), ["a"], 1, null, undefined]) assert.equal(nonempty(value), false, String(value));
});

test("nonempty is only a blank check", () => {
  // Controls, zero-width space and surrogates are not whitespace, so callers needing more use validId.
  for (const value of ["a", " a ", "0", "\u0000", "\u200b", ...surrogates]) {
    assert.equal(nonempty(value), true, JSON.stringify(value));
  }
});

test("validId refuses blank tails, bare prefixes and wrong namespaces", () => {
  for (const tail of blanks) assert.equal(validId(`paper:order:${tail}`, "paper:order:"), false, JSON.stringify(tail));
  for (const value of ["paper:order", "Paper:order:a", "paper:orders:a", "live:order:a", "a:paper:order:b", ""]) {
    assert.equal(validId(value, "paper:order:"), false, value);
  }
  assert.equal(validId(new String("paper:order:a"), "paper:order:"), false);
  assert.equal(validId("paper:order:a", new String("paper:order:") as unknown as string), false);
});

test("validId keeps surrogate code units as part of the opaque tail", () => {
  // The documented rule refuses edge whitespace and ASCII controls only; well-formedness is not checked.
  for (const tail of surrogates) assert.equal(validId(`paper:order:${tail}`, "paper:order:"), true, JSON.stringify(tail));
  assert.equal(validId("\ud800paper:order:a", "paper:order:"), false);
});

test("validId control refusal stops at ASCII", () => {
  for (const tail of ["a\u0080b", "a\u0085b", "a\u009fb", "a\u200bb"]) {
    assert.equal(validId(`paper:order:${tail}`, "paper:order:"), true, JSON.stringify(tail));
  }
});

test("checkContext refuses any mode other than the exact paper string", () => {
  for (const mode of ["live", "Paper", "paper ", "", undefined, new String("paper")]) {
    assert.throws(() => checkContext({ ...account, mode } as unknown as PaperResult), RECORD, String(mode));
  }
});

test("checkContext refuses any altered, extended or null-prototype disclosure", () => {
  const clean = referenceDisclosure(SEED);
  const forged: readonly object[] = [
    { ...clean, simulated: false }, { ...clean, verification: "verified" }, { ...clean, model: "calibrated" },
    { ...clean, statement: `${clean.statement} ` }, { ...clean, extra: undefined },
    { ...clean, [Symbol("extra")]: 1 }, { ...clean, latencyModel: { ...clean.latencyModel, delayMs: 0 } },
    Object.assign(Object.create(null) as object, clean),
  ];
  for (const disclosure of forged) {
    assert.throws(() => checkContext({ mode: "paper", disclosure } as PaperResult), DISCLOSURE);
    assert.throws(() => checkContext({ mode: "paper", disclosure } as PaperResult, SEED), DISCLOSURE);
  }
});

test("checkContext returns a frozen canonical disclosure, never the caller's object", () => {
  const supplied = { ...referenceDisclosure(SEED) };
  const checked = checkContext({ mode: "paper", disclosure: supplied });
  assert.notEqual(checked, supplied);
  assert.ok(Object.isFrozen(checked) && Object.isFrozen(checked.latencyModel));
  assert.deepEqual(checked, supplied);
});

test("checkContext tells a negative zero seed apart from seed zero", () => {
  const zero: PaperResult = { mode: "paper", disclosure: referenceDisclosure(0) };
  assert.equal(checkContext(zero, 0).seed, 0);
  assert.throws(() => checkContext(zero, -0), DISCLOSURE);
  assert.throws(() => checkOrder(simulationOrder(0), -0), DISCLOSURE);
});

test("checkContext holds proxies to the same disclosure comparison", () => {
  const clean = referenceDisclosure(SEED);
  assert.deepEqual(checkContext(new Proxy<PaperResult>(account, {}), SEED), clean);
  assert.deepEqual(checkContext({ mode: "paper", disclosure: new Proxy({ ...clean }, {}) }), clean);
  const lying = new Proxy({ ...clean }, { get: (target, key) => key === "simulated" ? false : Reflect.get(target, key) });
  assert.throws(() => checkContext({ mode: "paper", disclosure: lying }, SEED), DISCLOSURE);
});

test("checkContext never turns a throwing read into success", () => {
  const clean = referenceDisclosure(SEED);
  const base: PaperResult = { mode: "paper", disclosure: clean };
  for (const key of ["mode", "disclosure"] as const) {
    propagates(boom => checkContext(trapped(base, key, boom)), key);
  }
  for (const key of ["statement", "latencyModel", "seed"] as const) {
    propagates(boom => checkContext({ mode: "paper", disclosure: trapped(clean, key, boom) }, SEED), key);
  }
  // An omitted seed argument wraps the seed read and keeps its cause.
  const cause = new Error("synthetic hostile seed");
  const hostile = trapped(clean, "seed", () => { throw cause; });
  assert.throws(() => checkContext({ mode: "paper", disclosure: hostile }),
    error => error instanceof TypeError && error.message === DISCLOSURE.message && error.cause === cause);
});

test("revoked proxies fail closed with a TypeError in every record guard", () => {
  assert.throws(() => checkContext(revoked<PaperResult>({ ...account })), TypeError);
  assert.throws(() => checkContext({ mode: "paper", disclosure: revoked({ ...account.disclosure }) }, SEED), TypeError);
  assert.throws(() => checkAccount(revoked({ ...account })), TypeError);
  assert.throws(() => checkOrder(revoked({ ...order }), SEED), TypeError);
});

test("checkAccount accepts boundary times, surrogate tails and a prior account", () => {
  for (const openedAtMs of [0, -0, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(checkAccount({ ...account, openedAtMs }), account.disclosure);
  }
  assert.deepEqual(checkAccount({ ...account, id: "paper:account:\ud800", resetFrom: "paper:account:\udc00" }), account.disclosure);
});

test("checkAccount refuses every bad opening time", () => {
  for (const openedAtMs of badTimes) {
    assert.throws(() => checkAccount({ ...account, openedAtMs } as PaperAccount), ACCOUNT, String(openedAtMs));
  }
});

test("checkAccount refuses blank creators, foreign assets and malformed identifiers", () => {
  const bad: readonly object[] = [
    ...blanks.map(creatorId => ({ creatorId })), { creatorId: undefined },
    { quoteAsset: "usd" }, { quoteAsset: `${PAPER_QUOTE_ASSET} ` }, { quoteAsset: undefined },
    { id: "paper:account:" }, { id: "paper:order:synthetic" }, { id: undefined },
    { resetFrom: undefined }, { resetFrom: "" }, { resetFrom: "paper:account:" }, { resetFrom: "paper:order:a" },
  ];
  for (const change of bad) {
    assert.throws(() => checkAccount({ ...account, ...change } as PaperAccount), ACCOUNT, JSON.stringify(change));
  }
});

test("checkAccount propagates a throwing getter on each field it reads", () => {
  for (const key of ["mode", "disclosure", "id", "creatorId", "quoteAsset", "openedAtMs", "resetFrom"] as const) {
    propagates(boom => checkAccount(trapped(account, key, boom)), key);
  }
});

test("checkOrder accepts boundary times, both sides and unbounded bigint units", () => {
  for (const change of [
    { createdAtMs: 0 }, { createdAtMs: -0 }, { createdAtMs: Number.MAX_SAFE_INTEGER },
    { side: "buy" }, { side: "sell" }, { baseUnits: 1n }, { baseUnits: 2n ** 256n }, { id: "paper:order:\ud800" },
  ] as const) assert.doesNotThrow(() => checkOrder({ ...order, ...change }, SEED));
});

test("checkOrder refuses every bad creation time", () => {
  for (const createdAtMs of badTimes) {
    assert.throws(() => checkOrder({ ...order, createdAtMs } as PaperOrder, SEED), ORDER, String(createdAtMs));
  }
});

test("checkOrder refuses inexact units, unknown sides, blank text and quote assets", () => {
  const bad: readonly object[] = [
    ...[0n, -1n, -(2n ** 256n), 1, 0.5, NaN, Infinity, "1", null, undefined, Object(1n) as unknown]
      .map(baseUnits => ({ baseUnits })),
    ...["Buy", "sell ", "", null, undefined].map(side => ({ side })),
    ...blanks.flatMap(blank => [{ baseAssetId: blank }, { quoteRequestId: blank }]),
    { baseAssetId: PAPER_QUOTE_ASSET }, { id: "paper:account:a" }, { id: "paper:order:a\n" },
    { accountId: "paper:order:a" }, { accountId: undefined },
  ];
  for (const [index, change] of bad.entries()) {
    assert.throws(() => checkOrder({ ...order, ...change } as PaperOrder, SEED), ORDER, `case ${index}`);
  }
});

test("checkOrder propagates a throwing getter on each field it reads", () => {
  for (const key of [
    "mode", "disclosure", "id", "accountId", "baseAssetId", "side", "baseUnits", "quoteRequestId", "createdAtMs",
  ] as const) propagates(boom => checkOrder(trapped(order, key, boom), SEED), key);
});
