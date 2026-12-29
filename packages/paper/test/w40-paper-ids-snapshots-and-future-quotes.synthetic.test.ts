import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  constantProductDisclosure, evaluatePaperTrigger, PAPER_QUOTE_ASSET, PAPER_QUOTE_MAX_LEAD_MS,
  PAPER_QUOTE_MAX_ORDER_LAG_MS, PaperLedger, PaperLedgerError, paperPerformance, PaperRecords, ReferenceSimulator,
  referenceDisclosure, simulateConstantProductFill,
  type ConstantProductReserves, type PaperAccount, type PaperFill, type PaperOrder, type PaperOrderIntent,
  type PaperOrderRecord, type PaperPnlReader, type PaperQuote, type PaperTriggerOrder,
} from "../src/index.js";
import { checkAccount, checkOrder, identifier, validId } from "../src/validation.js";
import { fillFixture, ledgerFixture, orderFixture } from "./fixtures/ledger.synthetic.js";
import { performanceAccount, performanceInput, seen } from "./fixtures/performance.synthetic.js";
import { simulationOrder, simulationQuote } from "./fixtures/simulator.synthetic.js";

// Offline synthetic inputs only: no clock, network or environment reads.
const SEED = ledgerFixture.seed;
const DELAY = referenceDisclosure(SEED).latencyModel.delayMs;
const NAMESPACES = ["paper:account:", "paper:order:", "paper:fill:", "paper:flow:", "paper:receipt:"] as const;

/** Every code unit that `String.prototype.trim` removes. */
const SPACES: readonly string[] = [
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006,
  0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
].map(code => String.fromCharCode(code));
/** The 32 ASCII C0 controls, then DEL. */
const CONTROLS: readonly string[] = [...Array.from({ length: 0x20 }, (_, code) => code), 0x7f]
  .map(code => String.fromCharCode(code));

/** Spellings of `text` that no identifier field may accept. */
function dirty(text: string): readonly unknown[] {
  return [
    "", " ", "\n", null, undefined, 7, [text], new String(text),
    ...SPACES.flatMap(space => [`${space}${text}`, `${text}${space}`]),
    ...CONTROLS.flatMap(control => [`${control}${text}`, `${text.slice(0, 1)}${control}${text.slice(1)}`, `${text}${control}`]),
  ];
}

function refusesType(run: () => unknown, message: string, label: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof TypeError, label);
    assert.equal(error.message, message, label);
    return true;
  }, label);
}

function refusesLedger(run: () => unknown, code: PaperLedgerError["code"], label: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof PaperLedgerError, label);
    assert.deepEqual([error.code, error.mode], [code, "paper"], label);
    assert.deepEqual(error.disclosure, referenceDisclosure(SEED), label);
    return true;
  }, label);
}

const unusedAnalytics: PaperPnlReader = {
  portfolio: () => assert.fail("refused input reached portfolio"),
  weightedAverageCost: () => assert.fail("refused input reached weighted average cost"),
  roundTrips: () => assert.fail("refused input reached round trips"),
  xirr: () => assert.fail("refused input reached XIRR"),
};

function setup() {
  const ledger = new PaperLedger(SEED);
  return { ledger, account: ledger.createAccount(ledgerFixture.creatorId, ledgerFixture.openedAtMs) };
}

// ---- One identifier rule ----

test("the identifier rule refuses edge whitespace and every ASCII control", () => {
  assert.deepEqual([SPACES.length, CONTROLS.length], [25, 33]);
  for (const space of SPACES) assert.equal(`${space}a${space}`.trim(), "a", JSON.stringify(space));
  for (const value of dirty("ab")) assert.equal(identifier(value), false, JSON.stringify(value));
  for (const value of ["a", "a b", "a\u00a0b", "caf\u00e9", "a\u200bb", "a\u0085b", "\ud800", "a:b/c", "0", "x".repeat(4_096)]) {
    assert.equal(identifier(value), true, JSON.stringify(value));
  }
});

test("a namespaced id refuses whitespace directly after its prefix", () => {
  for (const prefix of NAMESPACES) {
    for (const space of SPACES) {
      for (const tail of [`${space}a`, `${space}${space}a`, `${space}a b`]) {
        assert.equal(validId(`${prefix}${tail}`, prefix), false, JSON.stringify(`${prefix}${tail}`));
      }
    }
    // Interior spaces stay part of the opaque tail.
    assert.equal(validId(`${prefix}a b`, prefix), true);
    assert.equal(validId(`${prefix}ab`, prefix), true);
  }
});

test("creator, asset and quote request ids follow the identifier rule at every entry point", () => {
  const account = performanceAccount();
  const order = simulationOrder(SEED);
  const fill = fillFixture(orderFixture(account), { filledAtMs: 1_500 });
  const { ledger, account: owner } = setup();
  const open = orderFixture(owner);
  ledger.registerOrder(open);
  const before = ledger.snapshot(owner.id);
  const ledgerFill = fillFixture(open);

  for (const [index, value] of dirty("synthetic").entries()) {
    const label = `spelling ${index} ${JSON.stringify(value)}`;
    refusesType(() => checkAccount({ ...account, creatorId: value } as PaperAccount), "Invalid paper account", label);
    refusesLedger(() => ledger.createAccount(value as string, 1_000), "invalid-input", label);
    for (const key of ["baseAssetId", "quoteRequestId"] as const) {
      const named = `${key} ${label}`;
      refusesType(() => checkOrder({ ...order, [key]: value } as PaperOrder, SEED), "Invalid paper order", named);
      refusesLedger(() => ledger.registerOrder({ ...orderFixture(owner, "next"), [key]: value } as PaperOrder), "invalid-input", named);
      refusesLedger(() => ledger.recordFill({ ...ledgerFill, [key]: value } as PaperFill), "invalid-input", named);
      refusesType(() => paperPerformance(account, performanceInput(account, {
        fillHistory: seen([{ ...fill, [key]: value } as PaperFill]),
      }), unusedAnalytics), "Invalid paper fill history", named);
    }
    const trigger: PaperTriggerOrder = { ...order, trigger: { kind: "limit", quoteUnits: 1n } };
    const observed = evaluatePaperTrigger(trigger, [seen({
      baseAssetId: value as string, baseUnits: 1n, quoteUnits: 1n, observedAtMs: order.createdAtMs, source: "synthetic feed",
    })], { atMs: order.createdAtMs, maxObservationAgeMs: 1 });
    assert.deepEqual([observed.status, "reason" in observed && observed.reason], ["refused", "invalid-observation"], label);
    const pooled = simulateConstantProductFill(SEED, order, seen(simulationQuote(order)),
      seen({ ...reserves(order), baseAssetId: value as string }));
    assert.deepEqual([pooled.status, "reason" in pooled && pooled.reason], ["rejected", "invalid-reserves"], label);
  }
  assert.deepEqual(ledger.snapshot(owner.id), before);
  ledger.recordFill(ledgerFill); // The clean spelling still works, so no refusal reserved anything.
});

test("performance marks refuse a padded asset id instead of leaving the holding unvalued", () => {
  const account = performanceAccount();
  const price = seen({ numerator: 1n, denominator: 1n });
  const analytics: PaperPnlReader = { ...unusedAnalytics, xirr: () => ({ status: "unknown", purpose: "reporting-only" }) as never };
  for (const [index, value] of dirty("synthetic-base").entries()) {
    refusesType(() => paperPerformance(account, performanceInput(account, {
      marks: seen([{ baseAssetId: value as string, price }]),
    }), analytics), "Invalid paper mark", `mark ${index} ${JSON.stringify(value)}`);
  }
});

test("free text labels keep only the blank check", () => {
  const order = simulationOrder(SEED);
  const labelled = simulateConstantProductFill(SEED, order, seen(simulationQuote(order)),
    seen({ ...reserves(order), sourceReference: " synthetic pool\n" }));
  assert.equal(labelled.status, "filled");
  assert.equal(labelled.fill.impact.reserves.sourceReference, " synthetic pool\n");
});

test("a padded spelling cannot open a second allocation or trade the quote asset", () => {
  const { ledger, account } = setup();
  for (const space of SPACES) {
    refusesLedger(() => ledger.createAccount(`${ledgerFixture.creatorId}${space}`, 1_000), "invalid-input", JSON.stringify(space));
    refusesLedger(() => ledger.registerOrder(orderFixture(account, "cash", { baseAssetId: `${space}${PAPER_QUOTE_ASSET}` })),
      "invalid-input", JSON.stringify(space));
  }
  refusesLedger(() => ledger.createAccount(ledgerFixture.creatorId, 1_000), "existing-account", "same creator");
  assert.equal(ledger.snapshot(account.id).receipts.length, 1);
});

test("entry points agree with a code unit walk over generated ids", () => {
  const spaces = new Set(SPACES);
  const pieces = fc.constantFrom("a", "B", "7", ":", " ", "\t", "\n", "\u0000", "\u007f", "\u0085", "\u00a0", "\u200b", "\ufeff", "\ud800");
  const counts = { accepted: 0, refused: 0 };
  const passes = (run: () => unknown): boolean => {
    try { run(); return true; } catch (error) {
      assert.ok(error instanceof TypeError || (error instanceof PaperLedgerError && error.code === "invalid-input"), String(error));
      return false;
    }
  };
  fc.assert(fc.property(fc.array(pieces, { maxLength: 5 }), units => {
    const text = units.join("");
    const expected = units.length > 0 && !spaces.has(units[0]!) && !spaces.has(units.at(-1)!) &&
      units.every(unit => unit.charCodeAt(0) > 0x1f && unit.charCodeAt(0) !== 0x7f);
    const { ledger, account } = setup();
    const order = orderFixture(account, "shared");
    const verdicts = [
      identifier(text), validId(`paper:order:${text}`, "paper:order:"),
      passes(() => checkAccount({ ...account, creatorId: text })),
      passes(() => checkOrder({ ...order, baseAssetId: text }, SEED)),
      passes(() => checkOrder({ ...order, quoteRequestId: text }, SEED)),
      passes(() => ledger.createAccount(text, 1_000)),
      passes(() => ledger.registerOrder({ ...order, id: `paper:order:${text}`, baseAssetId: text, quoteRequestId: text })),
    ];
    assert.deepEqual(verdicts, verdicts.map(() => expected), JSON.stringify(text));
    counts[expected ? "accepted" : "refused"] += 1;
  }), { seed: 40_071, numRuns: 500 });
  assert.ok(counts.accepted > 50 && counts.refused > 50, JSON.stringify(counts));
});

// ---- Ledger snapshots ----

const ORDER_FIELDS = ["id", "accountId", "baseAssetId", "side", "baseUnits", "quoteRequestId", "createdAtMs"] as const;
const FILL_FIELDS = [
  "id", "orderId", "accountId", "baseAssetId", "side", "baseUnits", "quoteUnits", "quoteRequestId", "filledAtMs",
] as const;

/** `target` with `key` behind an accessor that is told its own read count. */
function accessor<T extends object>(target: T, key: keyof T, read: (count: number) => unknown) {
  let reads = 0;
  const value: T = Object.defineProperty({ ...target }, key, { enumerable: true, get: () => read(++reads) });
  return { value, reads: () => reads };
}

/** What a second read of each field would return. */
const swapped: Readonly<Record<(typeof ORDER_FIELDS)[number] | (typeof FILL_FIELDS)[number], unknown>> = {
  id: "live:id", orderId: "live:order", accountId: "live:account", baseAssetId: "synthetic-swapped", side: "sell",
  baseUnits: 999n, quoteUnits: 1n, quoteRequestId: "synthetic-swapped", createdAtMs: 9e12, filledAtMs: 9e12,
};

test("the ledger reads an order field once and records that value", () => {
  for (const key of ORDER_FIELDS) {
    const { ledger, account } = setup();
    const order = orderFixture(account);
    const watched = accessor(order, key, count => count === 1 ? order[key] : swapped[key]);
    const receipt = ledger.registerOrder(watched.value);
    assert.equal(watched.reads(), 1, key);
    assert.ok(receipt.kind === "order-recorded", key);
    assert.deepEqual(receipt.order, order, key);
    assert.deepEqual([receipt.accountId, receipt.atMs], [account.id, order.createdAtMs], key);
    assert.deepEqual(ledger.snapshot(account.id).orders, [order], key);
  }
});

test("the ledger reads a fill field once and charges that value", () => {
  for (const key of FILL_FIELDS) {
    const { ledger, account } = setup();
    const order = orderFixture(account);
    ledger.registerOrder(order);
    const fill = fillFixture(order);
    const watched = accessor(fill, key, count => count === 1 ? fill[key] : swapped[key]);
    const receipt = ledger.recordFill(watched.value);
    assert.equal(watched.reads(), 1, key);
    assert.ok(receipt.kind === "fill-recorded", key);
    assert.deepEqual(receipt.fill, fill, key);
    const { fills, balance } = ledger.snapshot(account.id);
    assert.deepEqual(fills, [fill], key);
    assert.equal(balance.quoteUnits, ledgerFixture.foundingAllocationUnits - 123n, key);
    assert.deepEqual(balance.baseBalances, [{ baseAssetId: order.baseAssetId, baseUnits: 10n }], key);
  }
});

test("a throwing accessor records nothing and leaves the id free", () => {
  const { ledger, account } = setup();
  const order = orderFixture(account);
  const boom = new Error("synthetic hostile read");
  const hostile = (): never => { throw boom; };
  const empty = ledger.snapshot(account.id);
  for (const key of ORDER_FIELDS) {
    assert.throws(() => ledger.registerOrder(accessor(order, key, hostile).value), error => error === boom, key);
  }
  assert.deepEqual(ledger.snapshot(account.id), empty);
  ledger.registerOrder(order);
  const open = ledger.snapshot(account.id);
  const fill = fillFixture(order);
  for (const key of FILL_FIELDS) {
    assert.throws(() => ledger.recordFill(accessor(fill, key, hostile).value), error => error === boom, key);
  }
  assert.deepEqual(ledger.snapshot(account.id), open);
  assert.equal(ledger.recordFill(fill).kind, "fill-recorded");
});

test("an accessor that calls back into the ledger cannot record twice", () => {
  for (const key of ORDER_FIELDS) {
    const { ledger, account } = setup();
    const order = orderFixture(account);
    const nested = accessor(order, key, () => { ledger.registerOrder(order); return order[key]; });
    refusesLedger(() => ledger.registerOrder(nested.value), "duplicate-id", key);
    assert.deepEqual(ledger.snapshot(account.id).orders, [order], key);
  }
  for (const key of FILL_FIELDS) {
    const { ledger, account } = setup();
    const order = orderFixture(account);
    ledger.registerOrder(order);
    const fill = fillFixture(order);
    const twin: PaperFill = { ...fill, id: "paper:fill:twin" };
    const nested = accessor(twin, key, () => { ledger.recordFill(fill); return twin[key]; });
    refusesLedger(() => ledger.recordFill(nested.value), "fill-already-recorded", key);
    const { fills, balance } = ledger.snapshot(account.id);
    assert.deepEqual(fills, [fill], key);
    assert.equal(balance.quoteUnits, ledgerFixture.foundingAllocationUnits - 123n, key);
  }
});

test("later mutation of an input or a returned receipt never reaches the ledger", () => {
  const { ledger, account } = setup();
  const order = orderFixture(account);
  const fill = fillFixture(order);
  const givenOrder = { ...order };
  const givenFill = { ...fill };
  const receipts = [ledger.registerOrder(givenOrder), ledger.recordFill(givenFill)];
  assert.deepEqual([givenOrder, givenFill], [order, fill], "inputs are not written to");
  const before = ledger.snapshot(account.id);
  Object.assign(givenOrder, { baseUnits: 999n, createdAtMs: 9e12 });
  Object.assign(givenFill, { quoteUnits: 1n, filledAtMs: 9e12 });
  for (const receipt of receipts) {
    Object.assign(receipt.kind === "fill-recorded" ? receipt.fill : receipt.kind === "order-recorded" ? receipt.order : {}, swapped);
    Object.assign(receipt, { atMs: 9e12 });
  }
  assert.deepEqual(ledger.snapshot(account.id), before);
  assert.deepEqual([before.orders, before.fills], [[order], [fill]]);
  // Frozen input is accepted too: the ledger never writes to it.
  assert.equal(ledger.registerOrder(Object.freeze(orderFixture(account, "frozen", { createdAtMs: fill.filledAtMs }))).kind, "order-recorded");
});

// ---- Future quotes ----

function reserves(order: PaperOrder): ConstantProductReserves {
  return {
    baseAssetId: order.baseAssetId, baseReserve: 1n << 90n, quoteReserve: 1n << 80n,
    observedAtMs: order.createdAtMs, sourceReference: "synthetic-pool",
  };
}

function quoted(order: PaperOrder, quotedAtMs: number): PaperQuote {
  return { ...simulationQuote(order), quotedAtMs };
}

test("the quote time limits are one minute and one day", () => {
  assert.deepEqual([PAPER_QUOTE_MAX_LEAD_MS, PAPER_QUOTE_MAX_ORDER_LAG_MS], [60_000, 86_400_000]);
});

test("a supplied current time bounds the quote for an order of any age", () => {
  const simulator = new ReferenceSimulator(SEED);
  const order = simulationOrder(SEED);
  for (const age of [0, 1, 5_000, 30 * 86_400_000]) {
    const atMs = order.createdAtMs + age;
    for (const quotedAtMs of [0, order.createdAtMs, atMs, atMs + 60_000]) {
      const result = simulator.simulate(order, seen(quoted(order, quotedAtMs)), atMs);
      assert.equal(result.status, "filled", `age ${age}, quote ${quotedAtMs}`);
      assert.equal(result.fill.filledAtMs, Math.max(order.createdAtMs, quotedAtMs) + DELAY);
    }
    for (const quotedAtMs of [atMs + 60_001, atMs + 86_400_000, 9e12]) {
      const result = simulator.simulate(order, seen(quoted(order, quotedAtMs)), atMs);
      assert.deepEqual([result.status, "reason" in result && result.reason, "fill" in result], ["rejected", "invalid-quote", false],
        `age ${age}, quote ${quotedAtMs}`);
      assert.deepEqual(result.disclosure, referenceDisclosure(SEED));
    }
  }
});

test("without a current time the order's creation bounds the quote", () => {
  const simulator = new ReferenceSimulator(SEED);
  for (const createdAtMs of [0, 1_100, Number.MAX_SAFE_INTEGER - 86_400_000 - DELAY]) {
    const order = { ...simulationOrder(SEED), createdAtMs };
    const last = simulator.simulate(order, seen(quoted(order, createdAtMs + 86_400_000)));
    assert.equal(last.status, "filled", `created ${createdAtMs}`);
    assert.equal(last.fill.filledAtMs, createdAtMs + 86_400_000 + DELAY);
    const late = simulator.simulate(order, seen(quoted(order, createdAtMs + 86_400_001)));
    assert.deepEqual([late.status, "reason" in late && late.reason], ["rejected", "invalid-quote"], `created ${createdAtMs}`);
  }
});

test("an unusable current time throws before the quote is read", () => {
  const simulator = new ReferenceSimulator(SEED);
  const order = simulationOrder(SEED);
  const unread = new Proxy({}, { get: () => assert.fail("quote was read") });
  for (const raw of [NaN, Infinity, -1, 1_200.5, Number.MAX_SAFE_INTEGER + 1, 1_200n, "1200", null, {}, order.createdAtMs - 1]) {
    const atMs = raw as number; // Malformed runtime input, as an untyped host could pass it.
    refusesType(() => simulator.simulate(order, unread as never, atMs), "Invalid paper simulation time", String(raw));
    refusesType(() => simulateConstantProductFill(SEED, order, unread as never, seen(reserves(order)), atMs),
      "Invalid paper simulation time", `constant product ${String(raw)}`);
  }
});

test("a missing or misbound quote keeps its own reason ahead of the time limit", () => {
  const simulator = new ReferenceSimulator(SEED);
  const order = simulationOrder(SEED);
  const cases = [
    [{ status: "unknown" }, "unknown-quote"], [{ status: "unavailable", reason: "synthetic outage" }, "unavailable-quote"],
    [seen({ ...quoted(order, 9e12), requestId: "other" }), "quote-mismatch"], [seen(quoted(order, 9e12)), "invalid-quote"],
  ] as const;
  for (const [quote, reason] of cases) {
    for (const atMs of [undefined, order.createdAtMs]) {
      const result = simulator.simulate(order, quote, atMs);
      assert.deepEqual([result.status, "reason" in result && result.reason], ["rejected", reason]);
    }
  }
});

test("a quote accessor cannot pass the limit with one time and fill with another", () => {
  const simulator = new ReferenceSimulator(SEED);
  const order = simulationOrder(SEED);
  const quote = simulationQuote(order);
  for (const [key, later] of [["quotedAtMs", 9e12], ["allInQuoteUnits", 1n]] as const) {
    for (const atMs of [undefined, order.createdAtMs]) {
      const watched = accessor(quote, key, count => count === 1 ? quote[key] : later);
      const result = simulator.simulate(order, seen(watched.value), atMs);
      assert.equal(watched.reads(), 1, key);
      assert.equal(result.status, "filled", key);
      assert.deepEqual([result.fill.quoteUnits, result.fill.filledAtMs], [quote.allInQuoteUnits, quote.quotedAtMs + DELAY], key);
    }
  }
});

test("the constant product model applies the same limits", () => {
  const order = simulationOrder(SEED);
  const run = (quotedAtMs: number, atMs?: number) =>
    simulateConstantProductFill(SEED, order, seen(quoted(order, quotedAtMs)), seen(reserves(order)), atMs);
  const start = order.createdAtMs;
  for (const [quotedAtMs, atMs, status] of [
    [start + 86_400_000, undefined, "filled"], [start + 86_400_001, undefined, "rejected"],
    [start + 60_000, start, "filled"], [start + 60_001, start, "rejected"], [9e12, start, "rejected"],
  ] as const) {
    const result = run(quotedAtMs, atMs);
    assert.equal(result.status, status, `quote ${quotedAtMs} at ${atMs}`);
    assert.deepEqual(result.disclosure, constantProductDisclosure(SEED));
    if (result.status === "rejected") assert.equal(result.reason, "invalid-quote");
  }
});

test("generated quote times match a plain bigint limit", () => {
  const simulator = new ReferenceSimulator(SEED);
  const counts = { filled: 0, rejected: 0 };
  const times = fc.integer({ min: 0, max: 1_000_000_000_000 });
  const near = fc.integer({ min: -3, max: 3 });
  fc.assert(fc.property(times, fc.nat({ max: 200_000_000 }), fc.boolean(), fc.oneof(near, fc.integer({ min: -200_000_000, max: 200_000_000 })),
    (createdAtMs, age, timed, offset) => {
      const order = { ...simulationOrder(SEED), createdAtMs };
      const atMs = timed ? createdAtMs + age : undefined;
      const limit = timed ? BigInt(createdAtMs + age) + 60_000n : BigInt(createdAtMs) + 86_400_000n;
      const quotedAtMs = Math.max(0, Number(limit) + offset);
      const result = simulator.simulate(order, seen(quoted(order, quotedAtMs)), atMs);
      const expected = BigInt(quotedAtMs) <= limit ? "filled" : "rejected";
      assert.equal(result.status, expected);
      counts[expected] += 1;
    }), { seed: 40_072, numRuns: 500 });
  assert.ok(counts.filled > 50 && counts.rejected > 50, JSON.stringify(counts));
});

function intent(account: PaperAccount, createdAtMs: number): PaperOrderIntent {
  return {
    mode: "paper", simulator: "reference-naive", accountId: account.id, kind: "market", side: "buy",
    baseAssetId: "synthetic-base", baseUnits: 10n, quoteRequestId: "synthetic-quote", createdAtMs, limitQuoteUnits: null,
  };
}

function recordQuote(order: PaperOrderRecord, quotedAtMs: number) {
  return seen<PaperQuote>({
    mode: "paper", accountId: order.accountId, orderId: order.id, requestId: order.quoteRequestId,
    baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits, allInQuoteUnits: 100n, quotedAtMs,
  });
}

test("one far-future quote ends only its own order", () => {
  for (const atMs of [undefined, 1_200]) {
    // The finding's own value first, then times just past the limit.
    for (const quotedAtMs of [9e12, Number.MAX_SAFE_INTEGER, 1_200 + 86_400_001, 1_100 + 86_400_001]) {
      const label = `quote ${quotedAtMs} at ${atMs}`;
      const records = new PaperRecords(SEED);
      const account = records.createAccount("synthetic-future-owner", 1_000);
      const order = records.createOrder(intent(account, 1_100));
      const before = records.snapshot(account.id);
      const refused = records.simulate(account.id, order.id, recordQuote(order, quotedAtMs), atMs);
      assert.deepEqual([refused.status, refused.reason, refused.updatedAtMs, refused.fill],
        ["rejected", "invalid-quote", atMs ?? 1_100, null], label);
      assert.deepEqual(records.snapshot(account.id), before, label);
      // The account goes on at an ordinary time: a new order fills, and a reset still works.
      const next = records.createOrder(intent(account, 1_300));
      const filled = records.simulate(account.id, next.id, recordQuote(next, 1_301), 1_301);
      assert.deepEqual([filled.status, filled.fill?.filledAtMs, filled.fill?.quoteUnits], ["filled", 1_301 + DELAY, 100n], label);
      assert.equal(filled.disclosure.simulated, true);
      assert.equal(records.reset(account.id, 2_000).archive.snapshot.status, "retired", label);
    }
  }
});

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

test("a record quote about a day after the supplied event time is refused and leaves the account usable", () => {
  const records = new PaperRecords(SEED);
  const account = records.createAccount("synthetic-future-owner", 1_000);
  const order = records.createOrder(intent(account, 1_100));
  const before = records.snapshot(account.id);
  const atMs = 1_200;
  // Within the one-day fallback measured from the order's creation, but far beyond the supplied event time.
  const quotedAtMs = order.createdAtMs + DAY_MS;
  assert.ok(quotedAtMs - atMs > DAY_MS - 1_000 && quotedAtMs - atMs <= DAY_MS);
  const refused = records.simulate(account.id, order.id, recordQuote(order, quotedAtMs), atMs);
  assert.deepEqual([refused.status, refused.reason, refused.updatedAtMs, refused.fill],
    ["rejected", "invalid-quote", atMs, null]);
  assert.deepEqual(records.snapshot(account.id), before);

  const nextAtMs = atMs + HOUR_MS;
  const next = records.createOrder(intent(account, nextAtMs));
  const filled = records.simulate(account.id, next.id, recordQuote(next, nextAtMs), nextAtMs);
  assert.deepEqual([filled.status, filled.fill?.filledAtMs, filled.fill?.quoteUnits],
    ["filled", nextAtMs + DELAY, 100n]);
  assert.equal(records.reset(account.id, atMs + 12 * HOUR_MS).archive.snapshot.status, "retired");
});

test("a record quote at the supplied event time fills a two-day-old order", () => {
  const records = new PaperRecords(SEED);
  const account = records.createAccount("synthetic-late-owner", 1_000);
  const order = records.createOrder(intent(account, 1_100));
  const before = records.snapshot(account.id);
  const atMs = order.createdAtMs + 2 * DAY_MS;
  const filled = records.simulate(account.id, order.id, recordQuote(order, atMs), atMs);
  assert.deepEqual([filled.status, filled.reason, filled.updatedAtMs, filled.fill?.filledAtMs, filled.fill?.quoteUnits],
    ["filled", null, atMs + DELAY, atMs + DELAY, 100n]);
  const after = records.snapshot(account.id);
  assert.deepEqual(after.fills.map(fill => fill.orderId), [order.id]);
  assert.equal(after.balance.quoteUnits, before.balance.quoteUnits - 100n);
});

test("the ledger still records a trigger fill long after its order was created", () => {
  const { ledger, account } = setup();
  const observedAtMs = 1_100 + 30 * 86_400_000;
  const order: PaperTriggerOrder = { ...orderFixture(account), trigger: { kind: "limit", quoteUnits: 50n } };
  ledger.registerOrder(order);
  const result = evaluatePaperTrigger(order, [seen({
    baseAssetId: order.baseAssetId, baseUnits: 1n, quoteUnits: 5n, observedAtMs, source: "synthetic-feed",
  })], { atMs: observedAtMs, maxObservationAgeMs: 1 });
  assert.equal(result.status, "triggered");
  assert.equal(result.receipt.barkFeeBps, 0);
  ledger.recordFill(result.receipt.fill);
  assert.deepEqual(ledger.snapshot(account.id).fills, [result.receipt.fill]);
});
