import assert from "node:assert/strict";
import { test } from "node:test";
import { computePosition, PnlError, portfolio, valuePosition, type Fill, type Lot, type Portfolio, type Position } from "../src/pnl.js";

// Synthetic, offline fixtures only. No clock, no random source, no milliseconds.
const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";
const SOL = { quoteMint: NATIVE_SOL_MINT, quoteDecimals: 9 };
const USD = { quoteMint: "SyntheticQuoteUsd", quoteDecimals: 6 };

type Prices = Record<string, { numerator: bigint; denominator: bigint }>;
type Next = (bound: number) => number;

// ---------------------------------------------------------------------------------------------------------
// The reference: computePosition and portfolio as they were at af0a48ff, before the grouping. Every mint
// filters all fills, every denomination check builds two strings, and a spent lot is shifted off the array.
// ---------------------------------------------------------------------------------------------------------

function isOrdinal(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}

function compareOrdinal(a: number | undefined, b: number | undefined): number {
  const left = isOrdinal(a) ? a : Infinity;
  const right = isOrdinal(b) ? b : Infinity;
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareSize(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function quoteIdentity(fill: Fill): string {
  const decimals = fill.quoteDecimals ?? (fill.quoteMint === NATIVE_SOL_MINT ? 9 : null);
  return (fill.quoteMint === undefined ? "absent" : "mint:" + fill.quoteMint) + "|" + (decimals ?? "unobserved");
}

function compareChainOrder(a: Fill, b: Fill): number {
  return compareOrdinal(a.slot, b.slot)
    || (isOrdinal(a.slot) ? compareOrdinal(a.transactionIndex, b.transactionIndex)
      || compareOrdinal(a.index, b.index) : 0);
}

function compareProvisional(a: Fill, b: Fill): number {
  return compareOrdinal(a.reportSequence, b.reportSequence)
    || (a.side === b.side ? 0 : a.side === "buy" ? -1 : 1)
    || compareSize(a.baseSize, b.baseSize)
    || compareSize(a.quoteSize, b.quoteSize);
}

function hasKnownOrder(a: Fill, b: Fill): boolean {
  if (!isOrdinal(a.slot) || !isOrdinal(b.slot)) return false;
  const bothSignatures = typeof a.signature === "string" && a.signature.length > 0
    && typeof b.signature === "string" && b.signature.length > 0;
  const sameSignature = bothSignatures && a.signature === b.signature;
  if (a.slot !== b.slot) return !sameSignature;
  if (isOrdinal(a.transactionIndex) && isOrdinal(b.transactionIndex)) {
    if (a.transactionIndex !== b.transactionIndex) return !sameSignature;
    if (bothSignatures && !sameSignature) return false;
  } else if (isOrdinal(a.transactionIndex) || isOrdinal(b.transactionIndex) || !sameSignature) {
    return false;
  }
  return typeof a.source === "string" && a.source.length > 0 && a.source === b.source
    && isOrdinal(a.index) && isOrdinal(b.index) && a.index !== b.index;
}

function referencePosition(fills: Fill[], wallet: string, mint: string): Position {
  const relevant = fills.filter((fill) => fill.wallet === wallet && fill.mint === mint);
  if (relevant.some((fill) => !Number.isFinite(fill.at) || fill.at < 0)) {
    throw new PnlError("fill timestamp must be a finite nonnegative number");
  }
  if (relevant.some((fill) => fill.side !== "buy" && fill.side !== "sell")) {
    throw new PnlError("fill side must be buy or sell");
  }
  for (const fill of relevant) {
    if (typeof fill.baseSize !== "bigint") throw new PnlError("fill " + fill.id + " has an unknown base amount");
    if (typeof fill.quoteSize !== "bigint") throw new PnlError("fill " + fill.id + " has an unknown quote amount");
    if (fill.baseSize <= 0n) throw new PnlError("fill " + fill.id + " has a non-positive size");
    if (fill.quoteSize < 0n) throw new PnlError("fill " + fill.id + " has a negative quote amount");
    if (fill.quoteMint === "unknown") throw new PnlError("fill " + fill.id + " has an unknown quote denomination");
  }
  const mixed = relevant.find((fill) => quoteIdentity(fill) !== quoteIdentity(relevant[0]!));
  if (mixed !== undefined) {
    throw new PnlError("fill " + mixed.id + " has a different quote denomination from fill " + relevant[0]!.id
      + "; mixed quote denominations cannot be netted into one position");
  }
  const useSlots = relevant.every((fill) => isOrdinal(fill.slot));
  relevant.sort((a, b) => (useSlots ? 0 : a.at - b.at) || compareChainOrder(a, b) || compareProvisional(a, b));
  let lastKnown: Fill | undefined;
  const orderUnknown = relevant.some((fill, index) => {
    if (isOrdinal(fill.slot)) {
      if (lastKnown !== undefined
        && (!hasKnownOrder(lastKnown, fill) || compareChainOrder(lastKnown, fill) >= 0)) return true;
      lastKnown = fill;
    }
    if (index === 0) return false;
    const previous = relevant[index - 1]!;
    return (useSlots || previous.at === fill.at) && !hasKnownOrder(previous, fill);
  });

  const lots: Lot[] = [];
  let realized = 0n;
  let oversold = false;
  for (const fill of relevant) {
    if (fill.side === "buy") {
      lots.push({ baseSize: fill.baseSize, quoteCost: fill.quoteSize });
      continue;
    }
    let remaining = fill.baseSize;
    while (remaining > 0n && lots.length > 0) {
      const lot = lots[0]!;
      const take = remaining < lot.baseSize ? remaining : lot.baseSize;
      const costReleased = take === lot.baseSize ? lot.quoteCost : (lot.quoteCost * take) / lot.baseSize;
      realized -= costReleased;
      lot.baseSize -= take;
      lot.quoteCost -= costReleased;
      remaining -= take;
      if (lot.baseSize === 0n) lots.shift();
    }
    realized += (fill.quoteSize * (fill.baseSize - remaining)) / fill.baseSize;
    if (remaining > 0n) oversold = true;
  }

  const baseHeld = lots.reduce((sum, lot) => sum + lot.baseSize, 0n);
  const costBasis = lots.reduce((sum, lot) => sum + lot.quoteCost, 0n);
  return {
    mint, wallet, baseHeld, costBasis, realizedPnl: realized,
    averageCost: baseHeld === 0n ? 0n : costBasis / baseHeld, oversold, orderUnknown,
  };
}

function referencePortfolio(fills: Fill[], wallet: string, prices: Prices = {}): Portfolio {
  const mints = [...new Set(fills.filter((fill) => fill.wallet === wallet).map((fill) => fill.mint))].sort();
  const positions = mints.map((mint) => referencePosition(fills, wallet, mint));
  const first = fills.find((fill) => fill.wallet === wallet);
  if (first !== undefined
    && fills.some((fill) => fill.wallet === wallet && quoteIdentity(fill) !== quoteIdentity(first))) {
    throw new PnlError("portfolio for " + wallet + " spans more than one quote denomination;"
      + " its totals cannot be summed as one unit");
  }
  let realized = 0n;
  let unrealized = 0n;
  const unvalued: string[] = [];
  for (const position of positions) {
    realized += position.realizedPnl;
    const price = prices[position.mint];
    if (price === undefined || position.baseHeld === 0n) continue;
    unrealized += valuePosition(position, price).unrealizedPnl;
  }
  for (const position of positions) {
    if (position.baseHeld > 0n && prices[position.mint] === undefined) unvalued.push(position.mint);
  }
  return { wallet, positions, realizedPnl: realized, unrealizedPnl: unrealized, unvalued };
}

// ---------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------

type Outcome<T> = { value: T } | { name: string; message: string };

function outcome<T>(run: () => T): Outcome<T> {
  try {
    return { value: run() };
  } catch (error) {
    assert.ok(error instanceof Error);
    return { name: error.name, message: error.message };
  }
}

/** Text that shows the key order as well as the values. A missing value is spelled out, not dropped. */
const render = (value: unknown): string => JSON.stringify(value, (_, each: unknown) =>
  typeof each === "bigint" ? each + "n" : each === undefined ? "<undefined>" : each);

/** Freezes the list and each fill, so a write by either version throws and shows as a different outcome. */
function frozen(list: Fill[]): Fill[] {
  for (const each of list) Object.freeze(each);
  Object.freeze(list);
  return list;
}

function sameOutcome<T>(actual: Outcome<T>, expected: Outcome<T>, label: string): void {
  assert.deepEqual(actual, expected, label);
  assert.equal(render(actual), render(expected), label + ", key order");
}

/** The portfolio and each of its positions agree with the reference in every field, or in the error thrown. */
function same(fills: Fill[], wallet: string, prices: Prices | undefined, label: string): Outcome<Portfolio> {
  const actual = outcome(() => portfolio(fills, wallet, prices));
  sameOutcome(actual, outcome(() => referencePortfolio(fills, wallet, prices)), label + ", portfolio of " + wallet);
  for (const mint of new Set(fills.map((each) => each.mint))) {
    sameOutcome(outcome(() => computePosition(fills, wallet, mint)), outcome(() => referencePosition(fills, wallet, mint)),
      label + ", " + wallet + " in " + mint);
  }
  return actual;
}

function valueOf(result: Outcome<Portfolio>, label: string): Portfolio {
  assert.ok("value" in result, label + " was refused: " + render(result));
  return result.value;
}

const fill = (id: string, mint: string, side: "buy" | "sell", base: bigint, quote: bigint, at: number,
  extra: Partial<Fill> = SOL): Fill => ({ id, wallet: "ann", mint, side, baseSize: base, quoteSize: quote, at, ...extra });

const priced = (list: ReadonlyArray<readonly [string, bigint, bigint]>): Prices => {
  const prices: Prices = Object.create(null);
  for (const [mint, numerator, denominator] of list) prices[mint] = Object.freeze({ numerator, denominator });
  return Object.freeze(prices);
};

/** A 32-bit LCG with a fixed seed, so every run sees the same fills. */
function lcg(seed: number): Next {
  let state = seed >>> 0;
  return (bound) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * bound);
  };
}

function shuffled<T>(list: readonly T[], next: Next): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = next(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** One defect per rule that refuses a fill, with the message for a fill called `id`. */
const DEFECTS: ReadonlyArray<{ patch: Record<string, unknown>; message: (id: string) => string }> = [
  { patch: { at: Number.NaN }, message: () => "fill timestamp must be a finite nonnegative number" },
  { patch: { at: -1 }, message: () => "fill timestamp must be a finite nonnegative number" },
  { patch: { side: "hold" }, message: () => "fill side must be buy or sell" },
  { patch: { baseSize: 5 }, message: (id) => "fill " + id + " has an unknown base amount" },
  { patch: { quoteSize: undefined }, message: (id) => "fill " + id + " has an unknown quote amount" },
  { patch: { baseSize: 0n }, message: (id) => "fill " + id + " has a non-positive size" },
  { patch: { quoteSize: -1n }, message: (id) => "fill " + id + " has a negative quote amount" },
  { patch: { quoteMint: "unknown" }, message: (id) => "fill " + id + " has an unknown quote denomination" },
];

const broken = (good: Fill, patch: Record<string, unknown>): Fill => ({ ...good, ...patch }) as Fill;

// Prefixes, letter case, digits, and two characters that UTF-16 and code points order differently.
const MINTS = ["MintA", "MintAA", "MintB", "mintA", "Z", "9", "10", "", "\u00e9", "\uffff", "\u{1f600}", "__proto__"];
/** Spellings of one denomination each. Any two spellings in a row can be netted together. */
const SPELLINGS: ReadonlyArray<ReadonlyArray<Partial<Fill>>> = [
  [SOL, { quoteMint: NATIVE_SOL_MINT }, { quoteMint: NATIVE_SOL_MINT, quoteDecimals: null }],
  [USD],
  [{}, { quoteDecimals: null }],
  [{ quoteMint: USD.quoteMint }, { quoteMint: USD.quoteMint, quoteDecimals: null }],
];

interface Case {
  fills: Fill[];
  wallets: string[];
  prices: Prices;
}

function seededCase(seed: number): Case {
  const next = lcg(seed);
  const wallets = ["ann", "ben", "cat"].slice(0, 1 + next(3));
  const mints = shuffled(MINTS, next).slice(0, 1 + next(6));
  const one = SPELLINGS[next(SPELLINGS.length)]!;
  const mixing = next(8); // 0 mixes within a mint, 1 mixes across mints, the rest use one denomination
  const ordering = next(3); // 0 has a full chain order, 1 has gaps, 2 has ties and repeated signatures
  const small = next(2) === 0;
  const list = Array.from({ length: next(37) }, (_, i): Fill => {
    const at = 100 + (ordering === 0 ? i : next(12));
    const pick = next(mints.length);
    const spellings = mixing === 0 ? SPELLINGS[next(SPELLINGS.length)]! : mixing === 1 ? SPELLINGS[pick % SPELLINGS.length]! : one;
    const chain: Partial<Fill> = ordering === 0
      ? { slot: 1000 + i, transactionIndex: next(3), index: 0, source: "synthetic", signature: "sig" + i }
      : ordering === 1
        ? (next(3) === 0 ? {} : { slot: 1000 + at, transactionIndex: next(4), ...(next(2) === 0 ? {} : { index: next(3), source: "synthetic" }) })
        : { slot: 1000 + next(6), ...(next(2) === 0 ? {} : { transactionIndex: next(2) }), index: next(3),
          source: next(4) === 0 ? "other" : "synthetic", signature: "sig" + next(8), ...(next(3) === 0 ? { reportSequence: i } : {}) };
    return {
      id: "f" + i, wallet: wallets[next(wallets.length)]!, mint: mints[pick]!, side: next(5) < 3 ? "buy" : "sell",
      // Small sizes make almost every pro rata step round. Large ones run past 2^53.
      baseSize: small ? BigInt(1 + next(40)) : BigInt(1 + next(1_000_000)) * 1_000_000_007n,
      quoteSize: small ? BigInt(next(60)) : BigInt(next(1_000_000)) * 10_000_000_019n + BigInt(next(1000)),
      at, ...spellings[next(spellings.length)]!, ...chain,
    };
  });
  if (list.length > 0 && next(10) === 0) {
    for (let count = 1 + next(3); count > 0; count--) {
      const at = next(list.length);
      list[at] = broken(list[at]!, DEFECTS[next(DEFECTS.length)]!.patch);
    }
  }
  const quoted = mints.filter(() => next(3) > 0).map((mint) => [mint, BigInt(next(500)), BigInt(1 + next(30))] as const);
  return { fills: frozen(shuffled(list, next)), wallets, prices: priced(quoted) };
}

// ---------------------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------------------

test("2,400 seeded cases give the reference result, key order and error", () => {
  const seen = { priced: 0, oversold: 0, exact: 0, provisional: 0, unvalued: 0, valued: 0, empty: 0, manyMints: 0 };
  const refused = new Set<string>();
  for (let seed = 1; seed <= 2400; seed++) {
    const { fills, wallets, prices } = seededCase(seed);
    for (const wallet of [...wallets, "nobody"]) {
      const result = same(fills, wallet, prices, "seed " + seed);
      if ("message" in result) {
        assert.equal(result.name, "PnlError", "seed " + seed);
        refused.add(result.message.replace(/\bf\d+\b/gu, "F").replace(/portfolio for \w+/u, "portfolio for W"));
        continue;
      }
      const { positions, unvalued, unrealizedPnl } = result.value;
      const traded = fills.filter((each) => each.wallet === wallet);
      assert.deepEqual(positions.map((each) => each.mint), [...new Set(traded.map((each) => each.mint))].sort(), "seed " + seed);
      seen.priced++;
      if (positions.length === 0) seen.empty++;
      if (positions.length >= 4) seen.manyMints++;
      if (positions.some((each) => each.oversold)) seen.oversold++;
      if (positions.some((each) => each.orderUnknown)) seen.provisional++;
      if (positions.length > 0 && positions.every((each) => !each.orderUnknown && !each.oversold)) seen.exact++;
      if (unvalued.length > 0) seen.unvalued++;
      if (unrealizedPnl !== 0n) seen.valued++;
    }
  }
  // The comparison means little unless every branch is really reached.
  for (const [branch, count] of Object.entries(seen)) assert.ok(count >= 100, branch + " was seen " + count + " times");
  assert.deepEqual([...refused].sort(), [
    "fill F has a different quote denomination from fill F; mixed quote denominations cannot be netted into one position",
    "fill F has a negative quote amount",
    "fill F has a non-positive size",
    "fill F has an unknown base amount",
    "fill F has an unknown quote amount",
    "fill F has an unknown quote denomination",
    "fill side must be buy or sell",
    "fill timestamp must be a finite nonnegative number",
    "portfolio for W spans more than one quote denomination; its totals cannot be summed as one unit",
  ]);
});

test("partial sells round each step the same way, by hand and against the reference", () => {
  const history = [
    fill("b1", "MintA", "buy", 3n, 10n, 1), fill("b2", "MintA", "buy", 3n, 11n, 2), fill("b3", "MintA", "buy", 3n, 13n, 3),
    // The sells release costs of 6, 4 + 3, 8 and 8. One unit that cost 5 is left.
    fill("s1", "MintA", "sell", 2n, 7n, 4), fill("s2", "MintA", "sell", 2n, 7n, 5),
    fill("s3", "MintA", "sell", 2n, 7n, 6), fill("s4", "MintA", "sell", 2n, 7n, 7),
  ];
  const held = { mint: "MintA", wallet: "ann", baseHeld: 1n, costBasis: 5n, realizedPnl: -1n, averageCost: 5n, oversold: false, orderUnknown: false };
  assert.deepEqual(valueOf(same(frozen([...history]), "ann", undefined, "rounding"), "rounding").positions, [held]);
  // Only one unit is left to match. The sell is credited floor(7 / 2) and flagged.
  const over = [...history, fill("s5", "MintA", "sell", 2n, 7n, 8)];
  const oversold = { ...held, baseHeld: 0n, costBasis: 0n, realizedPnl: -3n, averageCost: 0n, oversold: true };
  assert.deepEqual(valueOf(same(frozen([...over]), "ann", undefined, "oversold"), "oversold").positions, [oversold]);
  // A buy after every lot was spent opens a new lot, and later sells reach it.
  const again = [...over, fill("b4", "MintA", "buy", 2n, 9n, 9), fill("s6", "MintA", "sell", 1n, 6n, 10)];
  assert.deepEqual(valueOf(same(frozen(again), "ann", undefined, "bought again"), "bought again").positions,
    [{ ...oversold, baseHeld: 1n, costBasis: 5n, realizedPnl: -1n, averageCost: 5n }]);
});

test("sells across hundreds of lots conserve every quote unit", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const next = lcg(seed);
    const list: Fill[] = [];
    let bought = 0n;
    let spent = 0n;
    let received = 0n;
    for (let i = 0; i < 400; i++) {
      const base = BigInt(1 + next(97));
      const quote = BigInt(next(10_007));
      list.push(fill("b" + i, "Mint" + (i % 2), "buy", base, quote, i));
      bought += base;
      spent += quote;
    }
    let sold = 0n;
    for (let i = 0; i < 60; i++) {
      // Large enough to cross several lots, and small enough that neither mint runs out.
      const base = BigInt(1 + next(200));
      const quote = BigInt(next(50_021));
      list.push(fill("s" + i, "Mint" + (i % 2), "sell", base, quote, 1000 + i));
      sold += base;
      received += quote;
    }
    const result = valueOf(same(frozen(shuffled(list, next)), "ann", undefined, "lots " + seed), "lots " + seed);
    const sum = (pick: (each: Position) => bigint): bigint => result.positions.reduce((total, each) => total + pick(each), 0n);
    assert.equal(result.positions.length, 2);
    assert.ok(result.positions.every((each) => !each.oversold && each.baseHeld > 0n), "neither mint is sold out");
    assert.equal(sum((each) => each.baseHeld), bought - sold);
    // Whatever each step rounded, cost that was not released is still in the basis.
    assert.equal(result.realizedPnl, received - (spent - sum((each) => each.costBasis)));
  }
});

test("denominations agree or are refused alike, in one mint and across several mints", () => {
  const native = (quoteDecimals?: number | null): Partial<Fill> => ({ quoteMint: NATIVE_SOL_MINT, ...(quoteDecimals === undefined ? {} : { quoteDecimals }) });
  const pairs: ReadonlyArray<readonly [string, Partial<Fill>, Partial<Fill>, boolean]> = [
    ["native with and without decimals", native(9), native(), true],
    ["native with 9 and null", native(9), native(null), true],
    ["native with 6 and without", native(6), native(), false],
    ["one mint and precision", USD, { ...USD }, true],
    ["absent and null precision", { quoteMint: USD.quoteMint }, { quoteMint: USD.quoteMint, quoteDecimals: null }, true],
    ["known and absent precision", USD, { quoteMint: USD.quoteMint }, false],
    ["known and null precision", USD, { quoteMint: USD.quoteMint, quoteDecimals: null }, false],
    ["two precisions", USD, { ...USD, quoteDecimals: 9 }, false],
    ["precision 0 and null", { ...USD, quoteDecimals: 0 }, { ...USD, quoteDecimals: null }, false],
    ["two mints, one precision", USD, native(6), false],
    ["no mint, absent and null", {}, { quoteDecimals: null }, true],
    ["no mint, absent and 9", {}, { quoteDecimals: 9 }, false],
    ["no mint and a known mint", {}, { quoteMint: USD.quoteMint }, false],
    ["a mint spelled absent", { quoteMint: "absent" }, {}, false],
    ["a mint spelled like an identity", { quoteMint: "a|6" }, { quoteMint: "a", quoteDecimals: 6 }, false],
  ];
  for (const [label, left, right, agree] of pairs) {
    for (const [a, b, way] of [[left, right, "forwards"], [right, left, "backwards"]] as const) {
      const name = label + ", " + way;
      // The refusal names the first differing fill in input order, not in time order.
      const inside = same(frozen([
        fill("late", "MintA", "sell", 1n, 9n, 30, a), fill("early", "MintA", "buy", 2n, 8n, 10, a), fill("other", "MintA", "buy", 2n, 6n, 20, b),
        fill("last", "MintA", "buy", 1n, 1n, 40, b),
      ]), "ann", undefined, name + " in one mint");
      const across = same(frozen([
        fill("a1", "MintB", "buy", 2n, 8n, 10, a), fill("a2", "MintB", "sell", 1n, 9n, 20, a), fill("b1", "MintA", "buy", 1n, 3n, 10, b),
      ]), "ann", priced([["MintA", 5n, 1n]]), name + " across mints");
      if (agree) {
        assert.equal(valueOf(inside, name).realizedPnl, 5n, name);
        assert.deepEqual([valueOf(across, name).realizedPnl, valueOf(across, name).unrealizedPnl, valueOf(across, name).unvalued], [5n, 2n, ["MintB"]], name);
      } else {
        assert.deepEqual(inside, { name: "PnlError", message: "fill other has a different quote denomination from fill late;"
          + " mixed quote denominations cannot be netted into one position" }, name);
        assert.deepEqual(across, { name: "PnlError", message: "portfolio for ann spans more than one quote denomination;"
          + " its totals cannot be summed as one unit" }, name);
      }
    }
  }
  // Another wallet's denomination does not count.
  assert.equal(valueOf(same(frozen([
    fill("a", "MintA", "buy", 1n, 1n, 1), { ...fill("b", "MintA", "buy", 1n, 1n, 1, USD), wallet: "ben" },
  ]), "ann", undefined, "two wallets"), "two wallets").positions.length, 1);
});

test("invalid fills in one or several mints raise the same first error, in every pairing of defects", () => {
  const good = ["MintA", "MintB", "MintC"].flatMap((mint) => [
    fill(mint + "-buy", mint, "buy", 5n, 10n, 1), fill(mint + "-sell", mint, "sell", 5n, 12n, 2),
  ]);
  const refusal = (list: Fill[], label: string, prices?: Prices): string => {
    const result = same(frozen(list), "ann", prices, label);
    assert.ok("message" in result, label + " was not refused");
    assert.equal(result.name, "PnlError", label);
    return result.message;
  };
  DEFECTS.forEach(({ patch, message }, i) => {
    const bad = (id: string, mint: string): Fill => broken(fill(id, mint, "buy", 5n, 1n, 3), patch);
    assert.equal(refusal([...good, bad("x", "MintB")], "defect " + i + " listed last"), message("x"));
    assert.equal(refusal([bad("x", "MintB"), ...good], "defect " + i + " listed first"), message("x"));
    // The same fill in another wallet does not matter here.
    assert.equal(valueOf(same(frozen([...good, { ...bad("x", "MintB"), wallet: "ben" }]), "ann", undefined, "defect " + i + " elsewhere"), "elsewhere").realizedPnl, 6n);
    DEFECTS.forEach((other, j) => {
      const label = "defects " + i + " and " + j;
      const second = (id: string, mint: string): Fill => broken(fill(id, mint, "buy", 5n, 1n, 3), other.patch);
      // Mints are visited in sorted order, so MintA is refused first although it is listed later.
      assert.equal(refusal([bad("x", "MintC"), ...good, second("y", "MintA")], label + " in two mints"), other.message("y"));
      // Both in one mint, with another mint's fills between them. Time checks precede side checks, and both
      // precede the checks made fill by fill, where the input order decides.
      const inOne = refusal([bad("x", "MintB"), ...good, second("y", "MintB")], label + " in one mint");
      const rank = (k: number): number => (k < 2 ? 0 : k === 2 ? 1 : 2);
      assert.equal(inOne, rank(j) < rank(i) ? other.message("y") : message("x"), label);
    });
    // An invalid fill is reported before a denomination that differs across mints, and before a bad price.
    assert.equal(refusal([fill("u", "MintA", "buy", 1n, 1n, 1, USD), bad("x", "MintZ")], "defect " + i + " and mixed mints"), message("x"));
    assert.equal(refusal([fill("u", "MintA", "buy", 1n, 1n, 1), bad("x", "MintZ")], "defect " + i + " and a bad price", priced([["MintA", 1n, 0n]])), message("x"));
  });
  // The first fill of a mint in input order is named when several are bad in the same way.
  assert.equal(refusal([
    ...good, broken(fill("z9", "MintB", "buy", 1n, 1n, 9), { baseSize: 0n }), broken(fill("a1", "MintB", "buy", 1n, 1n, 0), { baseSize: 0n }),
  ], "two alike"), "fill z9 has a non-positive size");
  assert.equal(refusal([...good, fill("h", "MintA", "buy", 1n, 1n, 3)], "zero price denominator", priced([["MintA", 1n, 0n]])),
    "price denominator must be positive");
});

test("no fills at all, and a wallet with no fills, give an empty portfolio", () => {
  const nothing = { positions: [], realizedPnl: 0n, unrealizedPnl: 0n, unvalued: [] };
  const prices = priced([["MintA", 1n, 1n]]);
  assert.deepEqual(same(frozen([]), "ann", undefined, "empty input"), { value: { wallet: "ann", ...nothing } });
  const others = frozen([fill("a", "MintA", "buy", 1n, 1n, 1), broken(fill("b", "MintB", "buy", 1n, 1n, 1), { baseSize: 0n })]);
  assert.deepEqual(same(others, "nobody", prices, "wallet with no fills"), { value: { wallet: "nobody", ...nothing } });
  const flat = { baseHeld: 0n, costBasis: 0n, realizedPnl: 0n, averageCost: 0n, oversold: false, orderUnknown: false };
  assert.deepEqual(computePosition(others, "nobody", "MintA"), { mint: "MintA", wallet: "nobody", ...flat });
});

test("the caller's array, its order and its fills are left alone", () => {
  // MintB comes first and time runs backwards, so sorting in place would show.
  const list = [
    fill("d", "MintB", "sell", 2n, 9n, 40), fill("c", "MintA", "sell", 1n, 9n, 30),
    fill("b", "MintB", "buy", 3n, 7n, 20), fill("a", "MintA", "buy", 2n, 5n, 10),
  ];
  const members = [...list];
  const copies = structuredClone(list);
  const open = portfolio(list, "ann");
  assert.equal(list.length, members.length);
  list.forEach((each, i) => assert.equal(each, members[i], "fill " + i + " is still the same object in the same place"));
  assert.deepEqual(list, copies);
  // The frozen list gives the same answer, so nothing depended on writing to it. A repeat call does too.
  assert.deepEqual(portfolio(frozen(list), "ann"), open);
  assert.deepEqual(portfolio(list, "ann"), open);
  assert.deepEqual(open.positions.map((each) => [each.mint, each.baseHeld, each.costBasis, each.realizedPnl]), [
    ["MintA", 1n, 3n, 7n], ["MintB", 1n, 3n, 5n],
  ]);
});

test("a hole in the list is handled as before", () => {
  const sparse = (...at: number[]): Fill[] => {
    const list = new Array<Fill>(4);
    at.forEach((index, i) => { list[index] = fill("f" + i, "MintA", "buy", 1n, 2n, i); });
    return frozen(list);
  };
  const outcomeOf = (list: Fill[]): Outcome<Portfolio> => {
    const actual = outcome(() => portfolio(list, "ann"));
    sameOutcome(actual, outcome(() => referencePortfolio(list, "ann")), "sparse list");
    return actual;
  };
  assert.equal(valueOf(outcomeOf(sparse(0, 2)), "hole after a fill").positions[0]!.baseHeld, 2n);
  const early = outcomeOf(sparse(1, 3));
  assert.ok("name" in early && early.name === "TypeError", "a hole before the wallet's first fill still throws");
});

test("a mint that is not a string loses no fill", () => {
  // Outside the type, but < cannot order these. A walk over runs would leave some of them behind.
  const mints: unknown[] = ["MintB", undefined, "MintA", 10, "10", null, 9, Number.NaN, "MintA", undefined, "10", 10, "MintB"];
  const list = frozen(mints.map((mint, i) => fill("f" + i, mint as string, "buy", 1n, 2n ** BigInt(i), i)));
  const result = valueOf(same(list, "ann", undefined, "untyped mints"), "untyped mints");
  assert.equal(result.positions.length, 8);
  // Each fill costs its own power of two, so a lost fill or a doubled one shows. Only NaN equals no mint.
  const cost = result.positions.reduce((sum, each) => sum + each.costBasis, 0n);
  assert.equal(cost, 2n ** BigInt(mints.length) - 1n - 2n ** BigInt(mints.findIndex(Number.isNaN)));
  for (let seed = 1; seed <= 50; seed++) same(frozen(shuffled(list, lcg(seed))), "ann", undefined, "untyped seed " + seed);
  const symbol = Symbol("mint") as unknown as string;
  const only = outcome(() => portfolio(frozen([fill("a", symbol, "buy", 1n, 1n, 1), fill("b", symbol, "buy", 1n, 1n, 2)]), "ann"));
  assert.equal(valueOf(only, "one symbol").positions[0]!.baseHeld, 2n);
});

test("work per fill does not grow with the number of mints", () => {
  const count = 300;
  /** How often one portfolio reads the wallet of a fill, over all fills. */
  const reads = (mints: number): number => {
    let total = 0;
    const fills = Array.from({ length: count }, (_, i): Fill => ({
      ...fill("f" + i, "Mint" + (i % mints), "buy", 1n, 1n, i),
      get wallet() {
        total++;
        return "ann";
      },
    }));
    assert.equal(portfolio(fills, "ann").positions.length, mints);
    return total;
  };
  const single = reads(1);
  assert.ok(single >= count, "every fill's wallet is read");
  // The reference filtered every fill again for each further mint.
  assert.equal(reads(20), single, "20 mints");
  assert.equal(reads(count), single, "one mint per fill");
});
