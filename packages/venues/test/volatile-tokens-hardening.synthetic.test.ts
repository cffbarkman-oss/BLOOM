import assert from "node:assert/strict";
import { test } from "node:test";
import { selectVolatileTokens, type TokenLiquidityRow, type VolatileOptions } from "../src/volatile-tokens.js";

// Synthetic rows only: made-up mint names, no addresses, no network, no environment reads.

/** Lets a test pass input the type system forbids, as an untyped caller could. */
const asRows = (value: unknown): TokenLiquidityRow[] => value as TokenLiquidityRow[];
const asOptions = (value: unknown): VolatileOptions => value as VolatileOptions;
const mints = (selected: readonly { mint: string }[]): string[] => selected.map((row) => row.mint);

const zeroLiquidity = [
  { mint: "empty", liquidityUsd: 0, volume24hUsd: 0 },
  { mint: "drained", liquidityUsd: 0, volume24hUsd: 5_000 },
  { mint: "solid", liquidityUsd: 10_000, volume24hUsd: 20_000 },
];

/** All orderings of a short list, to check a result against every input order. */
function permutations<T>(values: readonly T[]): T[][] {
  if (values.length <= 1) return [values.slice()];
  return values.flatMap((value, index) =>
    permutations([...values.slice(0, index), ...values.slice(index + 1)]).map((rest) => [value, ...rest]));
}

test("a zero or NaN liquidity floor throws RangeError instead of dividing by zero", () => {
  for (const minLiquidityUsd of [0, -0, Number.NaN]) {
    assert.throws(() => selectVolatileTokens(zeroLiquidity, { minLiquidityUsd }), RangeError, String(minLiquidityUsd));
  }
});

test("negative and infinite liquidity floors throw RangeError", () => {
  for (const minLiquidityUsd of [-1, -Number.MIN_VALUE, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.throws(() => selectVolatileTokens(zeroLiquidity, { minLiquidityUsd }), RangeError, String(minLiquidityUsd));
  }
});

test("a liquidity floor that is not a number throws TypeError", () => {
  for (const minLiquidityUsd of ["5000", null, 5000n, {}, true]) {
    assert.throws(() => selectVolatileTokens(zeroLiquidity, asOptions({ minLiquidityUsd })), TypeError);
  }
});

test("the smallest positive floor is accepted and still excludes zero liquidity", () => {
  const selected = selectVolatileTokens(zeroLiquidity, { minLiquidityUsd: Number.MIN_VALUE });
  assert.deepEqual(mints(selected), ["solid"]);
  assert.equal(selected[0]?.turnover, 2);
});

test("liquidity equal to the floor is kept and liquidity just under it is dropped", () => {
  const rows = [
    { mint: "atFloor", liquidityUsd: 5000, volume24hUsd: 5000 },
    { mint: "underFloor", liquidityUsd: 4999.999, volume24hUsd: 1_000_000 },
  ];
  assert.deepEqual(mints(selectVolatileTokens(rows)), ["atFloor"]);
  assert.deepEqual(mints(selectVolatileTokens(rows, { minLiquidityUsd: 5000 })), ["atFloor"]);
});

test("omitted, empty and explicitly undefined options all mean the defaults", () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    mint: "m" + String(index).padStart(2, "0"),
    liquidityUsd: 4_000 + index * 1_000,
    volume24hUsd: 50_000,
  }));
  const expected = mints(selectVolatileTokens(rows));
  assert.equal(expected.length, 10);
  assert.equal(expected.includes("m00"), false, "4000 is under the default floor of 5000");
  assert.deepEqual(mints(selectVolatileTokens(rows, {})), expected);
  assert.deepEqual(mints(selectVolatileTokens(rows, { minLiquidityUsd: undefined, limit: undefined })), expected);
});

test("options must be a plain object when given", () => {
  class Settings {
    minLiquidityUsd = 1;
  }
  for (const options of [null, [], "options", 7, true, new Settings(), new Date(0), () => ({})]) {
    assert.throws(() => selectVolatileTokens(zeroLiquidity, asOptions(options)), TypeError);
  }
  const rows = [...zeroLiquidity, { mint: "small", liquidityUsd: 100, volume24hUsd: 1_000 }];
  const bare = Object.assign(Object.create(null) as object, { minLiquidityUsd: 100 });
  assert.deepEqual(mints(selectVolatileTokens(rows, asOptions(bare))), ["small", "solid"]);
});

test("limit: a bad value throws RangeError, a wrong type throws TypeError", () => {
  for (const limit of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => selectVolatileTokens(zeroLiquidity, { limit }), RangeError, String(limit));
  }
  for (const limit of ["2", null, 2n]) {
    assert.throws(() => selectVolatileTokens(zeroLiquidity, asOptions({ limit })), TypeError);
  }
  assert.deepEqual(selectVolatileTokens(zeroLiquidity, { limit: 0 }), []);
});

test("rows must be an array; non-arrays and array-likes throw TypeError", () => {
  const arrayLike = { length: 1, 0: { mint: "solid", liquidityUsd: 10_000, volume24hUsd: 1 } };
  for (const rows of [undefined, null, "rows", 3, {}, arrayLike, new Set(zeroLiquidity)]) {
    assert.throws(() => selectVolatileTokens(asRows(rows)), TypeError);
  }
  assert.deepEqual(selectVolatileTokens([]), []);
});

test("a sparse rows array throws TypeError naming the first hole", () => {
  const row = { mint: "solid", liquidityUsd: 10_000, volume24hUsd: 1 };
  assert.throws(() => selectVolatileTokens(asRows([row, , row])), { name: "TypeError", message: /rows\[1\] is a hole/ });
  const stretched: TokenLiquidityRow[] = [row];
  stretched.length = 3;
  assert.throws(() => selectVolatileTokens(stretched), { name: "TypeError", message: /rows\[1\] is a hole/ });
});

test("a row that is not a non-null object throws TypeError with its index", () => {
  const good = { mint: "solid", liquidityUsd: 10_000, volume24hUsd: 1 };
  for (const bad of [undefined, null, "solid", 10_000, [], () => good]) {
    assert.throws(() => selectVolatileTokens(asRows([good, bad])), { name: "TypeError", message: /rows\[1\]/ });
  }
});

test("blank, padded and non-string mints are dropped, never ranked", () => {
  const rows = asRows([
    { mint: "", liquidityUsd: 10_000, volume24hUsd: 900_000 },
    { mint: "   ", liquidityUsd: 10_000, volume24hUsd: 900_000 },
    { mint: " padded", liquidityUsd: 10_000, volume24hUsd: 900_000 },
    { mint: "padded\n", liquidityUsd: 10_000, volume24hUsd: 900_000 },
    { mint: "\u00a0nbsp", liquidityUsd: 10_000, volume24hUsd: 900_000 },
    { mint: 42, liquidityUsd: 10_000, volume24hUsd: 900_000 },
    { mint: null, liquidityUsd: 10_000, volume24hUsd: 900_000 },
    { liquidityUsd: 10_000, volume24hUsd: 900_000 },
    { mint: "kept", liquidityUsd: 10_000, volume24hUsd: 10_000 },
  ]);
  assert.deepEqual(mints(selectVolatileTokens(rows)), ["kept"]);
});

test("numbers given as strings or bigints are dropped like any other malformed value", () => {
  const rows = asRows([
    { mint: "stringLiquidity", liquidityUsd: "10000", volume24hUsd: 10_000 },
    { mint: "bigintVolume", liquidityUsd: 10_000, volume24hUsd: 10_000n },
    { mint: "infiniteVolume", liquidityUsd: 10_000, volume24hUsd: Number.POSITIVE_INFINITY },
    { mint: "kept", liquidityUsd: 10_000, volume24hUsd: 0 },
  ]);
  assert.deepEqual(mints(selectVolatileTokens(rows)), ["kept"]);
});

test("a turnover that would overflow to Infinity is dropped, so every turnover is finite", () => {
  const rows = [
    { mint: "overflow", liquidityUsd: Number.MIN_VALUE, volume24hUsd: 1 },
    { mint: "huge", liquidityUsd: 1, volume24hUsd: Number.MAX_VALUE },
    { mint: "plain", liquidityUsd: 1, volume24hUsd: 3 },
  ];
  const selected = selectVolatileTokens(rows, { minLiquidityUsd: Number.MIN_VALUE });
  assert.deepEqual(mints(selected), ["huge", "plain"]);
  for (const row of selected) assert.ok(Number.isFinite(row.turnover), row.mint);
});

test("a volume of negative zero yields a turnover of positive zero", () => {
  const [only] = selectVolatileTokens([{ mint: "quiet", liquidityUsd: 10_000, volume24hUsd: -0 }]);
  assert.ok(only !== undefined);
  assert.ok(Object.is(only.turnover, 0), "turnover must be +0, not -0");
});

test("equal turnover is broken by deeper liquidity first, whatever order the rows come in", () => {
  const rows = [
    { mint: "shallow", liquidityUsd: 10_000, volume24hUsd: 20_000 },
    { mint: "deep", liquidityUsd: 40_000, volume24hUsd: 80_000 },
    { mint: "middle", liquidityUsd: 20_000, volume24hUsd: 40_000 },
    { mint: "fastest", liquidityUsd: 10_000, volume24hUsd: 90_000 },
  ];
  for (const order of permutations(rows)) {
    assert.deepEqual(mints(selectVolatileTokens(order)), ["fastest", "deep", "middle", "shallow"]);
  }
});

test("equal turnover and liquidity fall back to UTF-16 code-unit order of the mint, not locale order", () => {
  // Locale order would put "alpha" before "Beta"; code units put "B" (0x42) before "a" (0x61).
  // U+1F600 is the surrogate pair D83D DE00, which sorts before U+FF5E. Code-point order is the reverse.
  const rows = ["alpha", "Beta", "\uff5e", "\u{1f600}", "beta"].map((mint) => ({ mint, liquidityUsd: 10_000, volume24hUsd: 30_000 }));
  for (const order of permutations(rows)) {
    assert.deepEqual(mints(selectVolatileTokens(order)), ["Beta", "alpha", "beta", "\u{1f600}", "\uff5e"]);
  }
});

test("the limit cuts through a tie the same way whatever the input order", () => {
  const rows = ["c", "a", "b"].map((mint) => ({ mint, liquidityUsd: 10_000, volume24hUsd: 10_000 }));
  for (const order of permutations(rows)) {
    assert.deepEqual(mints(selectVolatileTokens(order, { limit: 2 })), ["a", "b"]);
  }
});

test("at equal depth, the busier of two rows for one mint is kept in any order", () => {
  const quiet = { mint: "dup", liquidityUsd: 10_000, volume24hUsd: 10_000 };
  const busy = { mint: "dup", liquidityUsd: 10_000, volume24hUsd: 30_000 };
  for (const order of [[quiet, busy], [busy, quiet]]) {
    const selected = selectVolatileTokens(order);
    assert.equal(selected.length, 1);
    assert.equal(selected[0]?.volume24hUsd, 30_000);
    assert.equal(selected[0]?.turnover, 3);
  }
});

test("an accessor row cannot change a value after that value passed the checks", () => {
  let reads = 0;
  const shifty = {
    mint: "shifty",
    volume24hUsd: 20_000,
    get liquidityUsd(): number {
      reads += 1;
      return reads === 1 ? 10_000 : Number.NaN;
    },
  };
  const [only] = selectVolatileTokens([shifty]);
  assert.ok(only !== undefined);
  assert.equal(only.liquidityUsd, 10_000);
  assert.equal(only.turnover, 2);
});

test("an accessor option is read once, so a checked floor cannot become zero", () => {
  let reads = 0;
  const options = {
    get minLiquidityUsd(): number {
      reads += 1;
      return reads === 1 ? 5000 : 0;
    },
  };
  assert.deepEqual(mints(selectVolatileTokens(zeroLiquidity, options)), ["solid"]);
  assert.equal(reads, 1);
});

test("the input rows array and its row objects are left unchanged", () => {
  const rows = [
    { mint: "b", liquidityUsd: 10_000, volume24hUsd: 10_000 },
    { mint: "a", liquidityUsd: 10_000, volume24hUsd: 10_000 },
    { mint: "thin", liquidityUsd: 1, volume24hUsd: 10_000 },
  ];
  const before = structuredClone(rows);
  const selected = selectVolatileTokens(rows);
  assert.deepEqual(rows, before);
  assert.deepEqual(mints(selected), ["a", "b"]);
  assert.ok(selected.every((row) => !rows.includes(row)), "returned rows are fresh objects");
});
