// Synthetic fixtures only: the mint, trader and trade ids below are made-up strings, not chain data.
import assert from "node:assert/strict";
import { test } from "node:test";
import { labelsFromTrades, type BehaviourOptions, type TradeLike } from "../src/from-trades.js";

const MINT = "SynthMint0000000000000000000000000000000001";
const OTHER_MINT = "SynthMint0000000000000000000000000000000002";
const T0 = 1_700_000_000;

function buy(id: string, trader: string, at: number, mint = MINT): TradeLike {
  return { id, mint, trader, at, side: "buy" };
}

function evidence(trades: unknown[], options?: BehaviourOptions): string[] {
  return labelsFromTrades(trades as TradeLike[], options).map((label) => label.evidence ?? "");
}

function rejects(run: () => unknown, name: "RangeError" | "TypeError", message: RegExp): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof Error, "throws an Error");
    assert.equal(error.name, name);
    assert.match(error.message, message);
    return true;
  });
}

// ---- normal ---------------------------------------------------------------------------------------

test("defaults rank ten buyers with the stated linear decay", () => {
  const trades = Array.from({ length: 12 }, (_, i) => buy("t" + String(i).padStart(2, "0"), "trader-" + i, T0 + i));
  const labels = labelsFromTrades(trades);
  assert.equal(labels.length, 10, "the eleventh and twelfth buyers get no label");
  assert.deepEqual(
    labels.map((label) => label.confidence),
    [0.9, 0.86, 0.81, 0.77, 0.72, 0.68, 0.63, 0.59, 0.54, 0.5],
  );
  assert.deepEqual(labels.map((label) => label.address), trades.slice(0, 10).map((trade) => trade.trader));
  assert.ok(labels.every((label) => Number.isFinite(label.confidence)));
});

test("explicit undefined options fall back to the defaults", () => {
  const trades = [buy("a", "trader-a", T0), buy("b", "trader-b", T0 + 1)];
  const explicit = labelsFromTrades(trades, { earlyBuyers: undefined, firstConfidence: undefined, lastConfidence: undefined });
  assert.deepEqual(explicit, labelsFromTrades(trades));
  assert.deepEqual(explicit.map((label) => label.confidence), [0.9, 0.86]);
});

// ---- edge -----------------------------------------------------------------------------------------

test("earlyBuyers 0 returns no labels", () => {
  assert.deepEqual(labelsFromTrades([buy("a", "trader-a", T0)], { earlyBuyers: 0 }), []);
  assert.deepEqual(labelsFromTrades([buy("a", "trader-a", T0)], { earlyBuyers: -0 }), []);
});

test("earlyBuyers 0 still rejects a malformed buy", () => {
  rejects(() => labelsFromTrades([buy("a", "trader-a", Number.NaN)], { earlyBuyers: 0 }), "RangeError", /trades\[0\]\.at/);
});

test("a single ranked buyer gets the first confidence", () => {
  const labels = labelsFromTrades([buy("a", "trader-a", T0), buy("b", "trader-b", T0 + 1)], {
    earlyBuyers: 1,
    firstConfidence: 0.7,
    lastConfidence: 0.1,
  });
  assert.deepEqual(labels.map((label) => [label.address, label.confidence]), [["trader-a", 0.7]]);
});

test("closed bounds of the confidence range are accepted", () => {
  const trades = [buy("a", "trader-a", T0), buy("b", "trader-b", T0 + 1), buy("c", "trader-c", T0 + 2)];
  const full = labelsFromTrades(trades, { earlyBuyers: 3, firstConfidence: 1, lastConfidence: 0 });
  assert.deepEqual(full.map((label) => label.confidence), [1, 0.5, 0]);
  const flat = labelsFromTrades(trades, { earlyBuyers: 3, firstConfidence: 0.6, lastConfidence: 0.6 });
  assert.deepEqual(flat.map((label) => label.confidence), [0.6, 0.6, 0.6]);
  const zero = labelsFromTrades(trades, { earlyBuyers: 3, firstConfidence: 0, lastConfidence: 0 });
  assert.deepEqual(zero.map((label) => label.confidence), [0, 0, 0]);
});

test("the largest safe earlyBuyers value is accepted", () => {
  const labels = labelsFromTrades([buy("a", "trader-a", T0), buy("b", "trader-b", T0 + 1)], {
    earlyBuyers: Number.MAX_SAFE_INTEGER,
  });
  assert.deepEqual(labels.map((label) => label.confidence), [0.9, 0.9]);
});

test("an empty trade list returns no labels", () => {
  assert.deepEqual(labelsFromTrades([]), []);
});

// ---- option failures ------------------------------------------------------------------------------

test("earlyBuyers that is not a nonnegative safe integer throws RangeError", () => {
  const trades = [buy("a", "trader-a", T0)];
  for (const earlyBuyers of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 1.5, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    rejects(() => labelsFromTrades(trades, { earlyBuyers }), "RangeError", /earlyBuyers must be a nonnegative safe integer/);
  }
});

test("earlyBuyers of the wrong type throws TypeError", () => {
  for (const earlyBuyers of ["5", null, 5n, true]) {
    rejects(() => labelsFromTrades([], { earlyBuyers } as unknown as BehaviourOptions), "TypeError", /earlyBuyers must be a number/);
  }
});

test("confidence bounds outside [0, 1] throw RangeError", () => {
  const trades = [buy("a", "trader-a", T0)];
  for (const value of [1.5, 1.0000001, -0.1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    rejects(() => labelsFromTrades(trades, { firstConfidence: value, lastConfidence: 0 }), "RangeError", /firstConfidence must be a finite number in \[0, 1\]/);
    rejects(() => labelsFromTrades(trades, { firstConfidence: 1, lastConfidence: value }), "RangeError", /lastConfidence must be a finite number in \[0, 1\]/);
  }
});

test("confidence bounds of the wrong type throw TypeError", () => {
  rejects(() => labelsFromTrades([], { firstConfidence: "0.9" } as unknown as BehaviourOptions), "TypeError", /firstConfidence must be a number/);
  rejects(() => labelsFromTrades([], { lastConfidence: null } as unknown as BehaviourOptions), "TypeError", /lastConfidence must be a number/);
});

test("a floor above the first confidence throws RangeError", () => {
  const trades = [buy("a", "trader-a", T0)];
  const message = /lastConfidence must not exceed firstConfidence/;
  rejects(() => labelsFromTrades(trades, { firstConfidence: 0.5, lastConfidence: 0.6 }), "RangeError", message);
  rejects(() => labelsFromTrades(trades, { firstConfidence: 0.4 }), "RangeError", message);
  rejects(() => labelsFromTrades(trades, { lastConfidence: 0.95 }), "RangeError", message);
});

test("bad options throw even when there are no trades", () => {
  rejects(() => labelsFromTrades([], { earlyBuyers: Number.NaN }), "RangeError", /earlyBuyers/);
  rejects(() => labelsFromTrades([], { firstConfidence: 1.5 }), "RangeError", /firstConfidence/);
});

test("non-object options and non-array trades throw TypeError", () => {
  rejects(() => labelsFromTrades([], null as unknown as BehaviourOptions), "TypeError", /options must be an object/);
  rejects(() => labelsFromTrades("trades" as unknown as TradeLike[]), "TypeError", /trades must be an array/);
  rejects(() => labelsFromTrades(undefined as unknown as TradeLike[]), "TypeError", /trades must be an array/);
});

// ---- trade failures -------------------------------------------------------------------------------

test("a considered buy with a non-finite timestamp throws RangeError", () => {
  for (const at of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    rejects(() => labelsFromTrades([buy("a", "trader-a", T0), buy("b", "trader-b", at)]), "RangeError", /trades\[1\]\.at must be finite/);
  }
});

test("a considered buy with a non-number timestamp throws TypeError", () => {
  const trade = { ...buy("a", "trader-a", T0), at: String(T0) } as unknown as TradeLike;
  rejects(() => labelsFromTrades([trade]), "TypeError", /trades\[0\]\.at must be a number/);
});

test("blank id, mint or trader on a considered buy throws RangeError", () => {
  for (const blank of ["", " ", "\t\n", "\u00a0"]) {
    rejects(() => labelsFromTrades([buy(blank, "trader-a", T0)]), "RangeError", /trades\[0\]\.id must not be blank/);
    rejects(() => labelsFromTrades([buy("a", "trader-a", T0, blank)]), "RangeError", /trades\[0\]\.mint must not be blank/);
    rejects(() => labelsFromTrades([buy("a", blank, T0)]), "RangeError", /trades\[0\]\.trader must not be blank/);
  }
});

test("non-string id, mint or trader on a considered buy throws TypeError", () => {
  const base = buy("a", "trader-a", T0);
  const cases: Array<[Record<string, unknown>, RegExp]> = [
    [{ ...base, id: 7 }, /trades\[0\]\.id must be a string/],
    [{ ...base, id: undefined }, /trades\[0\]\.id must be a string/],
    [{ ...base, mint: null }, /trades\[0\]\.mint must be a string/],
    [{ ...base, trader: null }, /trades\[0\]\.trader must be a string/],
    [{ ...base, trader: 42 }, /trades\[0\]\.trader must be a string/],
  ];
  for (const [trade, message] of cases) rejects(() => labelsFromTrades([trade as unknown as TradeLike]), "TypeError", message);
});

test("a trade entry that is not an object throws TypeError with its index", () => {
  for (const entry of [null, undefined, 3, "buy"]) {
    rejects(() => labelsFromTrades([buy("a", "trader-a", T0), entry as unknown as TradeLike]), "TypeError", /trades\[1\] must be an object/);
  }
  // A hole in a sparse array is an absent trade, not a skipped one.
  const sparse: TradeLike[] = [buy("a", "trader-a", T0)];
  sparse[2] = buy("c", "trader-c", T0 + 1);
  rejects(() => labelsFromTrades(sparse), "TypeError", /trades\[1\] must be an object/);
});

test("trades that are never ranked are not checked beyond their shape", () => {
  const trades = [
    { id: "", mint: "", trader: "", at: Number.NaN, side: "sell" },
    { id: " ", mint: MINT, trader: "trader-x", at: Number.NaN },
    { id: "x", mint: MINT, at: Number.NaN, side: "buy" },
    buy("a", "trader-a", T0),
  ];
  assert.deepEqual(evidence(trades, { earlyBuyers: 5 }), ["trade:a"]);
});

// ---- deterministic ordering -----------------------------------------------------------------------

test("equal timestamps rank by UTF-16 code unit, not by locale", () => {
  // Locale collation puts "a" before "B" and "e-acute" before "f"; code units put "B" and "f" first.
  const upperFirst = [buy("a", "trader-lower", T0), buy("B", "trader-upper", T0)];
  assert.deepEqual(evidence(upperFirst, { earlyBuyers: 2 }), ["trade:B", "trade:a"]);
  const accentLast = [buy("\u00e9", "trader-accent", T0), buy("f", "trader-plain", T0)];
  assert.deepEqual(evidence(accentLast, { earlyBuyers: 2 }), ["trade:f", "trade:\u00e9"]);
});

test("ties follow code units, not code points, for astral ids", () => {
  // U+1F600 is the surrogate pair D83D DE00, which sorts before U+FFFF by code unit.
  const trades = [buy("\uffff", "trader-bmp", T0), buy("\u{1F600}", "trader-astral", T0)];
  assert.deepEqual(evidence(trades, { earlyBuyers: 2 }), ["trade:\u{1F600}", "trade:\uffff"]);
});

test("tie order matches the default code-unit sort for mixed ids", () => {
  const ids = ["b", "B", "a", "_", "0", "Z", "\u00e9", "e", "\u{1F600}", "\uffff", "aa", "A"];
  const trades = ids.map((id, i) => buy(id, "trader-" + i, T0));
  const expected = [...ids].sort().map((id) => "trade:" + id);
  assert.deepEqual(evidence(trades, { earlyBuyers: ids.length }), expected);
});

test("time still outranks id when timestamps differ", () => {
  const trades = [buy("a", "trader-a", T0 + 1), buy("z", "trader-z", T0), buy("m", "trader-m", T0 + 0.5)];
  assert.deepEqual(evidence(trades, { earlyBuyers: 3 }), ["trade:z", "trade:m", "trade:a"]);
});

test("ranking never calls localeCompare", (t) => {
  t.mock.method(String.prototype, "localeCompare", () => {
    throw new Error("localeCompare must not decide a rank");
  });
  const trades = [buy("b", "trader-b", T0), buy("a", "trader-a", T0), buy("c", "trader-c", T0)];
  assert.deepEqual(evidence(trades, { earlyBuyers: 3 }), ["trade:a", "trade:b", "trade:c"]);
});

test("ranks ignore input order, even for a reused trade id", () => {
  const trades = [
    buy("dup", "trader-y", T0),
    buy("dup", "trader-x", T0),
    buy("Dup", "trader-z", T0),
    buy("early", "trader-w", T0 - 1),
    buy("later", "trader-x", T0 + 1),
  ];
  const expected = ["trade:early", "trade:Dup", "trade:dup", "trade:dup"];
  const expectedTraders = ["trader-w", "trader-z", "trader-x", "trader-y"];
  for (const order of permutations(trades)) {
    const labels = labelsFromTrades(order, { earlyBuyers: 10 });
    assert.deepEqual(labels.map((label) => label.evidence), expected);
    assert.deepEqual(labels.map((label) => label.address), expectedTraders);
  }
});

test("each mint is ranked on its own", () => {
  const trades = [buy("b", "trader-a", T0, OTHER_MINT), buy("a", "trader-b", T0), buy("a", "trader-a", T0, OTHER_MINT)];
  const labels = labelsFromTrades(trades, { earlyBuyers: 1 });
  assert.deepEqual(labels.map((label) => [label.address, label.evidence]), [
    ["trader-a", "trade:a"],
    ["trader-b", "trade:a"],
  ]);
});

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  const out: T[][] = [];
  items.forEach((item, i) => {
    for (const rest of permutations([...items.slice(0, i), ...items.slice(i + 1)])) out.push([item, ...rest]);
  });
  return out;
}
