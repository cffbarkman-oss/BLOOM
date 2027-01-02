import assert from "node:assert/strict";
import test from "node:test";
import {
  fillPaperMarketOrder, PAPER_BRIDGE_QUOTE_MAX_AGE_MS, PAPER_MARKET_QUOTE_MAX_AGE_MS, PAPER_MARKET_QUOTE_MAX_LEAD_MS,
  PaperRecords, PaperRecordsError, referenceDisclosure,
  type PaperMarketQuoteInput, type PaperMarketQuoteSource, type PaperObservation, type PaperOrderIntent,
  type PaperOrderRecord, type PaperQuote, type PaperSolPrice, type PaperSolQuote,
} from "../src/index.js";

const SEED = 42;
const DELAY = referenceDisclosure(SEED).latencyModel.delayMs;
const NOW = 1_700_000_000_000;
const FOUNDING = 1_000_000n;
/** More than a double can hold exactly. */
const SIZE = 900_719_925_474_099_312_345n;

function setup() {
  const records = new PaperRecords(SEED);
  const account = records.createAccount("synthetic-market-owner", NOW - 1_000);
  const intent = (overrides: Partial<PaperOrderIntent> = {}): PaperOrderIntent => ({
    mode: "paper", simulator: "reference-naive", accountId: account.id, kind: "market", side: "buy",
    baseAssetId: "synthetic-base", baseUnits: SIZE, quoteRequestId: "synthetic-request", createdAtMs: NOW,
    limitQuoteUnits: null, ...overrides,
  });
  return {
    records, account, intent,
    order: (quoteFor: PaperMarketQuoteSource, overrides: Partial<PaperOrderIntent> = {}) =>
      fillPaperMarketOrder(records, intent(overrides), quoteFor),
    cash: () => records.snapshot(account.id).balance.quoteUnits,
    fills: () => records.snapshot(account.id).fills,
  };
}

function binding(order: PaperOrderRecord) {
  return { mode: "paper" as const, accountId: order.accountId, orderId: order.id, requestId: order.quoteRequestId,
    baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits, quotedAtMs: order.createdAtMs };
}
const cents = (amount: bigint, overrides: Partial<PaperQuote> = {}): PaperMarketQuoteSource => order =>
  ({ status: "observed", value: { ...binding(order), allInQuoteUnits: amount, ...overrides } });
const price = (numerator: bigint, denominator = 1n, observedAtMs = NOW): PaperObservation<PaperSolPrice> =>
  ({ status: "observed", value: { usdPerSol: { numerator, denominator }, observedAtMs } });
const sol = (allInLamports: bigint, solPrice: PaperObservation<PaperSolPrice>, overrides: Partial<PaperSolQuote> = {}):
  PaperMarketQuoteSource => order => ({ status: "observed", value: { ...binding(order), allInLamports, solPrice, ...overrides } });

/** An order that ended without a trade. It reads back the same, and the account is untouched. */
function assertRejected(h: ReturnType<typeof setup>, row: PaperOrderRecord, reason: string) {
  assert.deepEqual([row.status, row.reason, row.fill], ["rejected", reason, null]);
  assert.deepEqual(row.transitions.map(step => [step.status, step.reason]), [["open", null], ["rejected", reason]]);
  assert.deepEqual(h.records.getOrder(h.account.id, row.id), row);
  assert.deepEqual([h.cash(), h.fills()], [FOUNDING, []]);
}

test("a market order ends filled at exactly the quoted cents and stays marked simulated", () => {
  const h = setup();
  let seen: PaperOrderRecord | undefined;
  const row = h.order(order => { seen = order; return cents(255n)(order); });
  assert.deepEqual([seen?.id, seen?.status, seen?.baseUnits], [row.id, "open", SIZE]);
  assert.equal(row.status, "filled");
  assert.deepEqual([row.fill?.quoteUnits, row.fill?.baseUnits, row.fill?.filledAtMs], [255n, SIZE, NOW + DELAY]);
  assert.deepEqual(row.transitions.map(step => [step.status, step.atMs, step.reason]),
    [["open", NOW, null], ["filled", NOW + DELAY, null]]);
  for (const part of [row, row.fill, ...row.transitions]) {
    assert.deepEqual([part?.mode, part?.simulator, part?.disclosure.simulated, part?.disclosure.verification],
      ["paper", "reference-naive", true, "not-verified"]);
  }
  assert.deepEqual(h.records.getOrder(h.account.id, row.id), row);
  assert.equal(h.cash(), FOUNDING - 255n); // the quote and nothing else, so no added fee
  assert.equal(h.fills().length, 1);
});

test("no quote, an unknown quote and a wrong size have three distinct reasons", () => {
  const cases: [string, PaperMarketQuoteSource][] = [
    ["unavailable-quote", () => null],
    ["unknown-quote", () => ({ status: "unknown" })],
    ["quote-mismatch", cents(255n, { baseUnits: SIZE - 1n })],
  ];
  const reasons = cases.map(([reason, quoteFor]) => {
    const h = setup(), row = h.order(quoteFor);
    assertRejected(h, row, reason);
    return row.reason;
  });
  assert.equal(new Set(reasons).size, 3);
  for (const quoteFor of [() => undefined as never, () => ({ status: "unavailable", reason: "synthetic" })] as PaperMarketQuoteSource[]) {
    const h = setup();
    assertRejected(h, h.order(quoteFor), "unavailable-quote");
  }
});

test("a quote for anything but this order never fills it", () => {
  const foreign: Partial<PaperQuote>[] = [
    { mode: "live" as never }, { accountId: "paper:account:synthetic-other" }, { orderId: "paper:order:synthetic-other" },
    { requestId: "synthetic-other" }, { baseAssetId: "synthetic-other" }, { side: "sell" }, { baseUnits: SIZE + 1n },
  ];
  for (const overrides of foreign) {
    for (const quoteFor of [cents(255n, overrides), sol(1_000_000_000n, price(100n), overrides)]) {
      const h = setup();
      assertRejected(h, h.order(quoteFor), "quote-mismatch");
    }
  }
});

test("a quote or SOL price fills at exactly the age limit and is rejected one millisecond later", () => {
  assert.equal(PAPER_MARKET_QUOTE_MAX_AGE_MS, 30_000);
  assert.equal(PAPER_MARKET_QUOTE_MAX_AGE_MS, PAPER_BRIDGE_QUOTE_MAX_AGE_MS);
  const oldest = NOW - 30_000, latest = NOW + PAPER_MARKET_QUOTE_MAX_LEAD_MS;
  const dated: ((atMs: number) => PaperMarketQuoteSource)[] = [
    atMs => cents(255n, { quotedAtMs: atMs }),
    atMs => sol(1_000_000_000n, price(100n), { quotedAtMs: atMs }),
    atMs => sol(1_000_000_000n, price(100n, 1n, atMs)),
  ];
  for (const at of dated) {
    for (const atMs of [oldest, latest]) assert.equal(setup().order(at(atMs)).status, "filled");
    for (const atMs of [oldest - 1, latest + 1, -1, NOW + 0.5, NaN, Infinity, String(NOW) as never]) {
      const h = setup();
      assertRejected(h, h.order(at(atMs)), "invalid-quote");
    }
  }
});

test("a failing quote source ends the order as rejected and leaves the account usable", () => {
  const broken: PaperMarketQuoteSource[] = [
    () => { throw new Error("synthetic source failure"); },
    () => { throw null; },
    () => ({ get status(): never { throw new Error("synthetic status failure"); } }) as never,
    order => ({ status: "observed", value: { ...binding(order), get allInQuoteUnits(): never { throw new Error("synthetic"); } } }) as never,
    sol(1n, { status: "observed", value: { observedAtMs: NOW } as never }),
  ];
  for (const quoteFor of broken) {
    const h = setup();
    assertRejected(h, h.order(quoteFor), "unavailable-quote");
    assert.equal(h.order(cents(7n)).status, "filled");
  }
});

test("a fresh SOL price converts the fill to whole cents, rounded against the trader", () => {
  // 1.5 SOL at 187.25 dollars is 280.875 dollars.
  const h = setup();
  const bought = h.order(sol(1_500_000_000n, price(18_725n, 100n)));
  assert.deepEqual([bought.status, bought.fill?.quoteUnits], ["filled", 28_088n]);
  const sold = h.order(sol(1_500_000_000n, price(18_725n, 100n)), { side: "sell", createdAtMs: NOW + DELAY });
  assert.deepEqual([sold.status, sold.fill?.quoteUnits], ["filled", 28_087n]);
  assert.equal(h.cash(), FOUNDING - 1n);
  // An amount in whole cents is not rounded, and the spelling of the fraction makes no difference.
  for (const solPrice of [price(200n), price(20_000n, 100n), price(200_000_000n, 1_000_000n)]) {
    assert.equal(setup().order(sol(250_000_000n, solPrice)).fill?.quoteUnits, 5_000n);
  }
});

test("the converted total is the nearest whole cent on the trader's losing side for many amounts", () => {
  let lamports = 7n, numerator = 1_000_003n;
  for (let step = 0; step < 200; step++) {
    lamports = (lamports * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) % 20_000_000_000n + 10_000_000n;
    numerator = (numerator * 48_271n) % 2_147_483_647n;
    const denominator = 10_000_000n, solPrice = price(numerator, denominator);
    const exact = lamports * numerator * 100n, unit = 1_000_000_000n * denominator; // cents = exact / unit
    const h = setup();
    const paid = h.order(sol(lamports, solPrice)).fill!.quoteUnits;
    assert.ok(paid * unit >= exact && (paid - 1n) * unit < exact);
    const received = h.order(sol(lamports, solPrice), { side: "sell", createdAtMs: NOW + DELAY }).fill!.quoteUnits;
    assert.ok(received * unit <= exact && (received + 1n) * unit > exact);
  }
});

test("without a usable SOL price the order is rejected and never filled at an assumed one", () => {
  const cases: [string, unknown][] = [
    ["unavailable-quote", undefined], ["unavailable-quote", null],
    ["unavailable-quote", { status: "unavailable", reason: "synthetic" }], ["unknown-quote", { status: "unknown" }],
    ["invalid-quote", { status: "observed", value: null }], ["invalid-quote", { status: "fresh", value: price(100n) }],
    ["invalid-quote", price(100n, 1n, NOW - 30_001)], ["invalid-quote", price(0n)], ["invalid-quote", price(-100n)],
    ["invalid-quote", price(100n, 0n)], ["invalid-quote", price(-100n, -1n)], ["invalid-quote", price(100 as never)],
    ["invalid-quote", price(100n, "1" as never)],
  ];
  for (const [reason, solPrice] of cases) {
    const h = setup();
    assertRejected(h, h.order(sol(1_000_000_000n, solPrice as never)), reason);
  }
});

test("a total that is missing, doubled, not positive or too small is not filled", () => {
  const unusable: PaperMarketQuoteSource[] = [
    cents(0n), cents(-1n), cents(255 as never), cents(undefined as never), cents("255" as never),
    sol(0n, price(100n)), sol(-1n, price(100n)), sol(1_000 as never, price(100n)), sol(null as never, price(100n)),
    sol(1_000_000_000n, price(100n), { allInQuoteUnits: 10_000n } as never),
    () => ({ status: "observed", value: null as never }), () => ({ status: "fresh" }) as never, () => "255" as never,
    () => Promise.resolve({ status: "unknown" }) as never,
  ];
  for (const quoteFor of unusable) {
    const h = setup();
    assertRejected(h, h.order(quoteFor), "invalid-quote");
  }
  const h = setup();
  const dust = sol(1n, price(100n)); // a hundred-thousandth of a cent
  assert.equal(h.order(dust).fill?.quoteUnits, 1n);
  const sale = h.order(dust, { side: "sell", createdAtMs: NOW + DELAY });
  assert.deepEqual([sale.status, sale.reason], ["rejected", "invalid-quote"]);
});

test("a fill is never dated before its quote or SOL price", () => {
  const late = NOW + 999;
  for (const quoteFor of [cents(255n, { quotedAtMs: late }), sol(1_000_000_000n, price(100n, 1n, late)),
    sol(1_000_000_000n, price(100n), { quotedAtMs: late })]) {
    assert.equal(setup().order(quoteFor).fill?.filledAtMs, late + DELAY);
  }
});

test("an account that cannot pay or deliver keeps its balance", () => {
  const h = setup();
  assertRejected(h, h.order(cents(FOUNDING + 1n)), "insufficient-paper-balance");
  const empty = setup();
  assertRejected(empty, empty.order(cents(1n), { side: "sell" }), "insufficient-paper-balance");
  assert.equal(setup().order(cents(FOUNDING)).status, "filled");
});

test("every field of the answer is read once, so a changing answer cannot pass a check and then differ", () => {
  const reads = new Map<string, number>();
  const counted = <T extends object>(name: string, target: T): T => new Proxy(target, {
    get(from, field, self) {
      const at = name + "." + String(field);
      reads.set(at, (reads.get(at) ?? 0) + 1);
      return Reflect.get(from, field, self) as unknown;
    },
  });
  const row = setup().order(order => counted("quote", { status: "observed" as const, value: counted("value", {
    ...binding(order), allInLamports: 1_000_000_000n, solPrice: counted("price", { status: "observed" as const,
      value: counted("sol", { observedAtMs: NOW, usdPerSol: counted("usd", { numerator: 100n, denominator: 1n }) }) }),
  }) }));
  assert.deepEqual([row.status, row.fill?.quoteUnits], ["filled", 10_000n]);
  assert.deepEqual([...reads].filter(([, count]) => count !== 1), []);
  assert.deepEqual(["quote.status", "value.allInLamports", "price.value", "sol.observedAtMs", "usd.denominator"]
    .filter(name => !reads.has(name)), []);
});

test("a source that changes the order it was given cannot change the recorded one", () => {
  const h = setup();
  const row = h.order(order => {
    Object.assign(order, { baseUnits: 1n, side: "sell", createdAtMs: 0 });
    return cents(255n, { quotedAtMs: NOW })(order);
  });
  assertRejected(h, row, "quote-mismatch");
  assert.deepEqual([row.baseUnits, row.side, row.createdAtMs], [SIZE, "buy", NOW]);
});

test("a limit order stays a record and never asks the quote source for anything", () => {
  const h = setup();
  let asked = 0;
  const source: PaperMarketQuoteSource = order => { asked++; return cents(1n)(order); };
  const limit = h.records.createOrder(h.intent({ kind: "limit", limitQuoteUnits: 300n }));
  assert.equal(h.order(source).status, "filled");
  assert.deepEqual(h.records.getOrder(h.account.id, limit.id), limit);
  assert.equal(asked, 1);
  assert.throws(() => h.order(source, { kind: "limit", limitQuoteUnits: 300n, createdAtMs: NOW + DELAY }),
    (error: unknown) => error instanceof PaperRecordsError && error.code === "limit-unavailable");
  assert.deepEqual(h.records.allRecords(h.account.id).filter(row => row.kind === "limit").map(row => [row.status, row.fill]),
    [["open", null], ["open", null]]);
});

test("an invalid intent records nothing and asks for no quote", () => {
  const h = setup();
  let asked = 0;
  const source: PaperMarketQuoteSource = () => { asked++; return null; };
  for (const overrides of [{ baseUnits: 0n }, { limitQuoteUnits: 1n }, { createdAtMs: NOW - 1_001 }, { mode: "live" as never }]) {
    assert.throws(() => h.order(source, overrides), PaperRecordsError);
  }
  assert.deepEqual([asked, h.records.allRecords(h.account.id)], [0, []]);
});

test("the source type refuses a promise, a live quote and an undated price", () => {
  // @ts-expect-error A source answers at once, so that no reader sees the order open.
  const later: PaperMarketQuoteSource = () => Promise.resolve(null);
  // @ts-expect-error Only paper quotes count.
  const live: (order: PaperOrderRecord) => PaperMarketQuoteInput = order => ({ status: "observed", value: { ...binding(order), mode: "live", allInQuoteUnits: 1n } });
  // @ts-expect-error A price has the time of its observation.
  const undated: PaperSolPrice = { usdPerSol: { numerator: 1n, denominator: 1n } };
  assert.equal([later, live, undated].length, 3);
});
