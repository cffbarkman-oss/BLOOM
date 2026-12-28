import assert from "node:assert/strict";
import { test } from "node:test";
import { PnlError, computePosition, portfolio, valuePosition, type Fill } from "../src/pnl.js";

const WALLET = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER = "So11111111111111111111111111111111111111112";

function fill(overrides: Partial<Fill> = {}): Fill {
  return {
    id: "f-1",
    wallet: WALLET,
    mint: MINT,
    side: "buy",
    baseSize: 100n,
    quoteSize: 1_000n,
    at: 1_000,
    ...overrides,
  };
}

test("a single buy sets cost basis and average cost", () => {
  const position = computePosition([fill()], WALLET, MINT);
  assert.equal(position.baseHeld, 100n);
  assert.equal(position.costBasis, 1_000n);
  assert.equal(position.averageCost, 10n);
  assert.equal(position.realizedPnl, 0n);
  assert.equal(position.oversold, false);
});

test("a full sell realizes the difference", () => {
  const position = computePosition(
    [fill(), fill({ id: "f-2", side: "sell", baseSize: 100n, quoteSize: 1_500n, at: 2_000 })],
    WALLET,
    MINT,
  );
  assert.equal(position.baseHeld, 0n);
  assert.equal(position.costBasis, 0n);
  assert.equal(position.realizedPnl, 500n);
});

test("a sell across multiple lots realizes all proceeds despite rounding", () => {
  const position = computePosition(
    [
      fill({ id: "a", baseSize: 1n, quoteSize: 1n, at: 1_000 }),
      fill({ id: "b", baseSize: 1n, quoteSize: 1n, at: 1_500 }),
      fill({ id: "c", side: "sell", baseSize: 2n, quoteSize: 3n, at: 2_000 }),
    ],
    WALLET,
    MINT,
  );
  assert.equal(position.baseHeld, 0n);
  assert.equal(position.costBasis, 0n);
  assert.equal(position.realizedPnl, 1n);
  assert.equal(position.oversold, false);
});

test("a losing sell realizes a negative number", () => {
  const position = computePosition(
    [fill(), fill({ id: "f-2", side: "sell", baseSize: 100n, quoteSize: 600n, at: 2_000 })],
    WALLET,
    MINT,
  );
  assert.equal(position.realizedPnl, -400n);
});

test("a partial sell consumes the oldest lot first", () => {
  const position = computePosition(
    [
      fill({ id: "a", baseSize: 100n, quoteSize: 1_000n, at: 1_000 }),
      fill({ id: "b", baseSize: 100n, quoteSize: 3_000n, at: 1_500 }),
      fill({ id: "c", side: "sell", baseSize: 150n, quoteSize: 3_000n, at: 2_000 }),
    ],
    WALLET,
    MINT,
  );
  // 100 units from the first lot at cost 1000, 50 from the second at half its cost (1500)
  assert.equal(position.baseHeld, 50n);
  assert.equal(position.costBasis, 1_500n);
  assert.equal(position.realizedPnl, 3_000n - 2_500n);
});

test("a sell ending partway through a lot still realizes all proceeds", () => {
  const position = computePosition(
    [
      fill({ id: "a", baseSize: 1n, quoteSize: 1n, at: 1_000 }),
      fill({ id: "b", baseSize: 2n, quoteSize: 4n, at: 1_500 }),
      fill({ id: "c", side: "sell", baseSize: 2n, quoteSize: 5n, at: 2_000 }),
    ],
    WALLET,
    MINT,
  );
  assert.equal(position.baseHeld, 1n);
  assert.equal(position.costBasis, 2n);
  assert.equal(position.realizedPnl, 2n);
  assert.equal(position.oversold, false);
});

test("selling more than was bought is flagged, not invented", () => {
  const position = computePosition(
    [fill(), fill({ id: "f-2", side: "sell", baseSize: 300n, quoteSize: 3_000n, at: 2_000 })],
    WALLET,
    MINT,
  );
  assert.equal(position.oversold, true);
  assert.equal(position.baseHeld, 0n);
});

test("an oversold fill allocates only the proportional matched proceeds across lots", () => {
  const position = computePosition(
    [
      fill({ id: "a", baseSize: 1n, quoteSize: 1n, at: 1_000 }),
      fill({ id: "b", baseSize: 1n, quoteSize: 1n, at: 1_500 }),
      fill({ id: "c", side: "sell", baseSize: 3n, quoteSize: 5n, at: 2_000 }),
    ],
    WALLET,
    MINT,
  );
  assert.equal(position.oversold, true);
  assert.equal(position.baseHeld, 0n);
  assert.equal(position.costBasis, 0n);
  // The two matched units receive floor(5 * 2 / 3) = 3 quote units, leaving 2 unmatched.
  const matchedProceeds = position.realizedPnl + 2n;
  assert.equal(matchedProceeds, 3n);
  assert.equal(matchedProceeds + 2n, 5n);
});

test("fills are ordered by time, not by array position", () => {
  const position = computePosition(
    [
      fill({ id: "sell", side: "sell", baseSize: 100n, quoteSize: 2_000n, at: 2_000 }),
      fill({ id: "buy", side: "buy", baseSize: 100n, quoteSize: 1_000n, at: 1_000 }),
    ],
    WALLET,
    MINT,
  );
  assert.equal(position.realizedPnl, 1_000n);
});

test("ambiguous same-second legacy and partial order metadata is explicitly flagged", () => {
  const buy = fill({ id: "a" });
  const sell = fill({ id: "z", side: "sell", quoteSize: 1_500n });
  const cases = [
    [buy, sell],
    [{ ...buy, slot: 1, transactionIndex: 0, index: 0 }, sell],
    [{ ...buy, slot: 1, index: 0 }, { ...sell, slot: 1, index: 1 }],
    [{ ...buy, slot: 1, transactionIndex: 0, index: 0 }, { ...sell, slot: 1, transactionIndex: 0, index: 0 }],
    [{ ...buy, slot: 1, transactionIndex: 0, index: 0 }, { ...sell, slot: 1, transactionIndex: 0, index: -1 }],
    // Occurrence ordinals are only comparable within the same source and kind.
    [{ ...buy, slot: 1, transactionIndex: 0, index: 0, source: "pumpfun" }, { ...sell, slot: 1, transactionIndex: 0, index: 1, source: "pumpswap" }],
  ];
  for (const fills of cases) {
    const position = computePosition(fills, WALLET, MINT);
    assert.equal(position.orderUnknown, true);
    assert.deepEqual(computePosition([...fills].reverse(), WALLET, MINT), position);
  }
  const distinct = computePosition([buy, { ...sell, at: 2_000 }], WALLET, MINT);
  assert.equal(distinct.orderUnknown, false);
});

test("a mixed history whose timestamps reverse known slots is provisional", () => {
  const buy = fill({ id: "buy", slot: 10, at: 20 });
  const sell = fill({ id: "sell", slot: 11, at: 19, side: "sell", quoteSize: 1_500n });
  const legacy = fill({ id: "legacy", at: 30 });
  const indexed = computePosition([buy, sell], WALLET, MINT);
  assert.equal(indexed.orderUnknown, false);
  assert.equal(indexed.realizedPnl, 500n);
  for (const fills of [[buy, sell, legacy], [legacy, sell, buy]]) {
    // Timestamp fallback must not claim exact chronology when it contradicts known slot order.
    assert.equal(computePosition(fills, WALLET, MINT).orderUnknown, true);
  }
  assert.equal(computePosition([buy, { ...sell, at: 21 }, legacy], WALLET, MINT).orderUnknown, false);
});

test("other wallets and mints are excluded", () => {
  const position = computePosition(
    [fill(), fill({ id: "x", wallet: "someone-else" }), fill({ id: "y", mint: OTHER })],
    WALLET,
    MINT,
  );
  assert.equal(position.baseHeld, 100n);
});

test("impossible fills are refused", () => {
  assert.throws(() => computePosition([fill({ baseSize: 0n })], WALLET, MINT), PnlError);
  assert.throws(() => computePosition([fill({ quoteSize: -1n })], WALLET, MINT), /negative quote/);

  // CLAUDE-money-curve-004: cost in one quote asset is never netted against proceeds in another.
  const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const solBuy = fill({ id: "sol-buy", quoteSize: 1_000_000_000n, quoteMint: OTHER, quoteDecimals: 9 });
  const usdcSell = fill({ id: "usdc-sell", side: "sell", quoteSize: 150_000_000n, quoteMint: USDC, quoteDecimals: 6, at: 2_000 });
  const mixed = (error: unknown) => error instanceof PnlError && /mixed quote denominations/.test(error.message);
  assert.throws(() => computePosition([solBuy, usdcSell], WALLET, MINT), mixed, "was realizedPnl -850000000n with no flag");
  assert.throws(() => computePosition([usdcSell, solBuy], WALLET, MINT), mixed);
  // An absent mint is its own identity: it matches neither a known mint nor a different precision.
  assert.throws(() => computePosition([fill(), usdcSell], WALLET, MINT), mixed);
  assert.throws(() => computePosition([fill({ quoteDecimals: 6 }), fill({ id: "f-2", at: 2_000 })], WALLET, MINT), mixed);
  assert.throws(() => computePosition([{ ...usdcSell, side: "buy", quoteDecimals: 9 }, usdcSell], WALLET, MINT), mixed);
  assert.throws(() => computePosition([{ ...usdcSell, side: "buy", quoteDecimals: null }, usdcSell], WALLET, MINT), mixed);
  // A mixed history in another mint or wallet does not refuse this position.
  assert.equal(computePosition([fill(), { ...usdcSell, mint: OTHER }, { ...usdcSell, wallet: "someone-else" }], WALLET, MINT).baseHeld, 100n);

  // One denomination, labelled or not, gives the result it gave before.
  const sell = fill({ id: "f-2", side: "sell", quoteSize: 1_500n, at: 2_000 });
  const plain = computePosition([fill(), sell], WALLET, MINT);
  assert.equal(plain.realizedPnl, 500n);
  for (const quote of [
    [{ quoteMint: USDC, quoteDecimals: 6 }, { quoteMint: USDC, quoteDecimals: 6 }],
    // Unobserved precision is one state, whether absent or null.
    [{ quoteMint: USDC }, { quoteMint: USDC, quoteDecimals: null }],
    [{ quoteDecimals: null }, {}],
    // The native mint establishes 9, as in reporting-cost.ts.
    [{ quoteMint: OTHER }, { quoteMint: OTHER, quoteDecimals: 9 }],
  ] as const) {
    assert.deepEqual(computePosition([fill(quote[0]), { ...sell, ...quote[1] }], WALLET, MINT), plain);
  }
});

test("a position is valued at a rational price", () => {
  const position = computePosition([fill()], WALLET, MINT);
  const valuation = valuePosition(position, { numerator: 20n, denominator: 1n });
  assert.equal(valuation.marketValue, 2_000n);
  assert.equal(valuation.unrealizedPnl, 1_000n);
});

test("a portfolio sums realized and reports unvalued mints", () => {
  const result = portfolio(
    [
      fill({ id: "a", baseSize: 100n, quoteSize: 1_000n }),
      fill({ id: "b", side: "sell", baseSize: 50n, quoteSize: 800n, at: 2_000 }),
      fill({ id: "c", mint: OTHER, baseSize: 10n, quoteSize: 500n, at: 1_500 }),
    ],
    WALLET,
    { [MINT]: { numerator: 20n, denominator: 1n } },
  );
  assert.equal(result.realizedPnl, 300n);
  assert.equal(result.unrealizedPnl, 500n);
  assert.deepEqual(result.unvalued, [OTHER]);
  assert.equal(result.positions.length, 2);

  // The totals are one number each, so a wallet whose mints are quoted in different assets is refused.
  const quoted = (quoteMint: string, quoteDecimals: number) => [
    fill({ id: "a", quoteMint, quoteDecimals }),
    fill({ id: "b", side: "sell", baseSize: 50n, quoteSize: 800n, at: 2_000, quoteMint, quoteDecimals }),
  ];
  const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const other = fill({ id: "c", mint: OTHER, baseSize: 10n, quoteSize: 500n, at: 1_500 });
  assert.throws(() => portfolio([...quoted(usdc, 6), other], WALLET),
    (error: unknown) => error instanceof PnlError && /more than one quote denomination/.test(error.message));
  assert.throws(() => portfolio([...quoted(usdc, 6), { ...other, quoteMint: usdc, quoteDecimals: 9 }], WALLET), PnlError);
  // One denomination across the wallet is summed as before; another wallet's fills do not matter.
  const single = portfolio([...quoted(usdc, 6), { ...other, quoteMint: usdc, quoteDecimals: 6 }, { ...other, wallet: "someone-else" }], WALLET);
  assert.equal(single.realizedPnl, 300n);
  assert.deepEqual(single.unvalued, [MINT, OTHER]);
});

test("a mint named like an inherited property is unvalued until it has a price of its own", () => {
  // Every name a plain object inherits. A plain lookup finds something under each of them.
  const names = Object.getOwnPropertyNames(Object.prototype);
  for (const name of ["constructor", "toString", "hasOwnProperty", "__proto__"]) assert.ok(names.includes(name), name);
  const price = { numerator: 12n, denominator: 1n };
  for (const mint of names) {
    const held = [fill({ mint })];
    for (const result of [portfolio(held, WALLET), portfolio(held, WALLET, {}), portfolio(held, WALLET, Object.create(null))]) {
      assert.deepEqual(result.unvalued, [mint]);
      assert.equal(result.unrealizedPnl, 0n, mint);
      assert.equal(result.positions[0]?.costBasis, 1_000n, mint);
    }
    // A computed key makes an own property, for "__proto__" too.
    const valued = portfolio(held, WALLET, { [mint]: price });
    assert.deepEqual(valued.unvalued, []);
    assert.equal(valued.unrealizedPnl, 200n, mint);
  }
  // The rule is own keys, not a list of names: an ordinary mint takes no inherited price either.
  const inherited = portfolio([fill()], WALLET, Object.create({ [MINT]: price }));
  assert.deepEqual([inherited.unvalued, inherited.unrealizedPnl], [[MINT], 0n]);
});

test("a negative price is refused and a zero price is a total loss", () => {
  const position = computePosition([fill()], WALLET, MINT);
  const refusal = { name: "PnlError", message: "price numerator must not be negative" };
  // The last price is so small that the value would truncate to zero and hide the sign.
  for (const price of [{ numerator: -20n, denominator: 1n }, { numerator: -1n, denominator: 1n }, { numerator: -1n, denominator: 10n ** 30n }]) {
    assert.throws(() => valuePosition(position, price), refusal);
    assert.throws(() => valuePosition({ ...position, baseHeld: 0n, costBasis: 0n }, price), refusal);
    // A good price for the other mint does not help.
    assert.throws(() => portfolio([fill(), fill({ id: "f-2", mint: OTHER })], WALLET,
      { [MINT]: { numerator: 50n, denominator: 1n }, [OTHER]: price }), refusal);
  }
  // Two minus signs do not make a price.
  assert.throws(() => valuePosition(position, { numerator: -20n, denominator: -1n }),
    { name: "PnlError", message: "price denominator must be positive" });

  const zero = { numerator: 0n, denominator: 1n };
  assert.deepEqual(valuePosition(position, zero), { marketValue: 0n, unrealizedPnl: -1_000n });
  const worthless = portfolio([fill()], WALLET, { [MINT]: zero });
  assert.deepEqual([worthless.unvalued, worthless.unrealizedPnl], [[], -1_000n]);
});

test("a portfolio of interleaved mints matches each mint computed alone", () => {
  const fills = [
    fill({ id: "a", baseSize: 10n, quoteSize: 100n, at: 1 }),
    fill({ id: "b", mint: "constructor", baseSize: 4n, quoteSize: 40n, at: 2 }),
    fill({ id: "c", mint: OTHER, baseSize: 5n, quoteSize: 50n, at: 3 }),
    fill({ id: "x", wallet: "someone-else", baseSize: 1_000n, quoteSize: 1n, at: 3 }),
    fill({ id: "d", side: "sell", baseSize: 4n, quoteSize: 60n, at: 4 }),
    fill({ id: "e", mint: "constructor", side: "sell", baseSize: 1n, quoteSize: 7n, at: 5 }),
    fill({ id: "f", mint: OTHER, side: "sell", baseSize: 5n, quoteSize: 45n, at: 6 }),
    fill({ id: "g", mint: "toString", baseSize: 2n, quoteSize: 9n, at: 7 }),
  ];
  const prices = {
    [MINT]: { numerator: 15n, denominator: 1n },
    constructor: { numerator: 8n, denominator: 1n },
    // Sold out, so this price counts for nothing.
    [OTHER]: { numerator: 99n, denominator: 1n },
  };
  for (const list of [fills, fills.slice().reverse()]) {
    const result = portfolio(list, WALLET, prices);
    assert.deepEqual(result.positions.map((each) => [each.mint, each.baseHeld, each.costBasis, each.realizedPnl]), [
      [MINT, 6n, 60n, 20n], [OTHER, 0n, 0n, -5n], ["constructor", 3n, 30n, -3n], ["toString", 2n, 9n, 0n],
    ]);
    assert.deepEqual(result.positions, result.positions.map((each) => computePosition(list, WALLET, each.mint)));
    assert.equal(result.realizedPnl, 20n - 5n - 3n);
    // Six units at 15 cost 60, and three units at 8 cost 30.
    assert.equal(result.unrealizedPnl, (90n - 60n) + (24n - 30n));
    assert.deepEqual(result.unvalued, ["toString"]);
    // With no prices at all, only the mints still held are missing one.
    const unpriced = portfolio(list, WALLET);
    assert.deepEqual([unpriced.unvalued, unpriced.unrealizedPnl], [[MINT, "constructor", "toString"], 0n]);
  }
});
