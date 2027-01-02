import assert from "node:assert/strict";
import { test } from "node:test";
import { baseSymbolOf, looksLikeMint, renderVenueSpread } from "../src/venues-cmd.js";

// Synthetic, offline fixtures only: none of these values was observed.
const BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const CAPTURED = "2026-12-20T09:00:00Z";
const NOT_STRINGS: unknown[] = [null, undefined, 0, 42, Number.NaN, true, 10n, {}, [], ["SOL/USDC"], () => "SOL", Symbol("SOL")];

type Input = Parameters<typeof renderVenueSpread>[0];

function baseInput(): Input {
  return {
    mint: "BONK",
    venues: [
      { venue: "orca", pairs: 2, liquidityUsd: 1_500.4, volume24hUsd: 250 },
      { venue: "raydium", pairs: 1, liquidityUsd: 900, volume24hUsd: 0 },
    ],
    spread: { low: 0.5, high: 0.75, lowVenue: "orca", highVenue: "raydium", ratio: 1.5 },
    pairs: 3,
    unpriced: 0,
    capturedAt: CAPTURED,
  };
}

/** Deep copy of the base input with one field replaced; `path` is a list of property names. */
function withField(path: (string | number)[], value: unknown): Input {
  const copy = structuredClone(baseInput()) as unknown as Record<string | number, unknown>;
  let target = copy;
  for (const step of path.slice(0, -1)) target = target[step] as Record<string | number, unknown>;
  target[path[path.length - 1] as string | number] = value;
  return copy as unknown as Input;
}

function rejects(input: unknown, name: "TypeError" | "RangeError", field: RegExp): void {
  assert.throws(() => renderVenueSpread(input as Input), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.name, name);
    assert.match(error.message, /^renderVenueSpread: /);
    assert.match(error.message, field);
    return true;
  });
}

test("a valid view renders exactly as before, with whole-dollar totals", () => {
  assert.equal(renderVenueSpread(baseInput()), [
    "venues BONK",
    "",
    "  venue        pairs     liquidity usd      volume 24h",
    "  orca             2             1,500             250",
    "  raydium          1               900               0",
    "",
    "  spread    50.00% between orca (low 0.5) and raydium (high 0.75)",
    "  note      the spread is reported, not averaged: one price would hide both ends",
    "  coverage  3 pair(s), 0 without a price",
    "",
    "  captured  " + CAPTURED,
  ].join("\n"));
});

test("liquidity or volume that is NaN, infinite or negative is refused, never printed", () => {
  for (const field of ["liquidityUsd", "volume24hUsd"]) {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, -0.01]) {
      rejects(withField(["venues", 1, field], value), "RangeError", new RegExp("venues\\[1\\]\\." + field + " must be a finite number >= 0"));
    }
    for (const value of ["100", null, undefined, 10n]) {
      rejects(withField(["venues", 0, field], value), "TypeError", new RegExp("venues\\[0\\]\\." + field + " must be a number"));
    }
  }
});

test("a venue pair count must be a nonnegative safe integer", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5, 2 ** 53]) {
    rejects(withField(["venues", 0, "pairs"], value), "RangeError", /venues\[0\]\.pairs must be a nonnegative safe integer/);
  }
  rejects(withField(["venues", 0, "pairs"], "2"), "TypeError", /venues\[0\]\.pairs must be a number/);
});

test("coverage counts must be safe integers and unpriced cannot exceed pairs", () => {
  for (const field of ["pairs", "unpriced"]) {
    for (const value of [Number.NaN, -1, 0.5, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      rejects(withField([field], value), "RangeError", new RegExp("^renderVenueSpread: " + field + " must be a nonnegative safe integer"));
    }
    rejects(withField([field], "3"), "TypeError", new RegExp("^renderVenueSpread: " + field + " must be a number"));
  }
  rejects({ ...baseInput(), pairs: 2, unpriced: 3 }, "RangeError", /unpriced must not exceed pairs/);
});

test("input and venues must be real objects in a dense array", () => {
  for (const value of [null, undefined, 7, "BONK", [baseInput()]]) rejects(value, "TypeError", /input must be an object/);
  for (const value of [null, undefined, {}, "orca", { length: 1, 0: baseInput().venues[0] }]) {
    rejects(withField(["venues"], value), "TypeError", /venues must be an array/);
  }
  const [first, second] = baseInput().venues;
  rejects({ ...baseInput(), venues: [first, , second] as Input["venues"] }, "TypeError", /venues\[1\] is a hole; venues must not be sparse/);
  const holey: Input["venues"] = [];
  holey.length = 4;
  rejects({ ...baseInput(), venues: holey }, "TypeError", /venues\[0\] is a hole/);
  for (const value of [null, undefined, "orca", [first]]) {
    rejects({ ...baseInput(), venues: [first, value as unknown as typeof first] }, "TypeError", /venues\[1\] must be an object/);
  }
});

test("a spread ratio that is NaN, infinite, below one or too large to print is refused", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, 0.999, -2]) {
    rejects(withField(["spread", "ratio"], value), "RangeError", /spread\.ratio must be a finite number >= 1/);
  }
  // Finite ratios whose percentage overflows: origin/main printed "Infinity%" for them.
  for (const value of [Number.MAX_VALUE, 1e307]) {
    rejects(withField(["spread", "ratio"], value), "RangeError", /spread\.ratio is too large to print as a percentage/);
  }
  rejects(withField(["spread", "ratio"], "1.5"), "TypeError", /spread\.ratio must be a number/);
});

test("spread prices must be finite, positive and ordered low to high", () => {
  for (const field of ["low", "high"]) {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, 0, -0, -0.5]) {
      rejects(withField(["spread", field], value), "RangeError", new RegExp("spread\\." + field + " must be a finite number > 0"));
    }
    rejects(withField(["spread", field], "0.5"), "TypeError", new RegExp("spread\\." + field + " must be a number"));
  }
  rejects(withField(["spread", "low"], 0.8), "RangeError", /spread\.low must not exceed spread\.high/);
  for (const value of [undefined, 1.5, "orca", [1]]) rejects(withField(["spread"], value), "TypeError", /spread must be an object/);
});

test("printed names must be non-empty text without control characters", () => {
  const names: (string | number)[][] = [["spread", "lowVenue"], ["spread", "highVenue"], ["venues", 0, "venue"], ["mint"], ["capturedAt"]];
  for (const path of names) {
    const field = new RegExp(path.map((step) => typeof step === "number" ? "[" + step + "]" : "." + step).join("").slice(1).replace(/[.[\]]/g, "\\$&"));
    for (const value of ["", "   ", "\t"]) rejects(withField(path, value), "RangeError", new RegExp(field.source + " must not be empty"));
    for (const value of [null, undefined, 3, { toString: () => "orca" }]) rejects(withField(path, value), "TypeError", new RegExp(field.source + " must be a string"));
    for (const value of ["orca\u001b[2Jraydium", "orca\u0000", "\u202eacro", "orca\u0085", "orca\u007f", "or\nca"]) {
      assert.throws(() => renderVenueSpread(withField(path, value)), (error: unknown) => {
        assert.ok(error instanceof RangeError);
        assert.match(error.message, new RegExp(field.source + " must not hold a control character"));
        // The refusal names the field only: the rejected value never reaches the terminal.
        assert.doesNotMatch(error.message, /[\p{Cc}\p{Bidi_Control}]/u);
        return true;
      });
    }
  }
});

test("boundary values still render, and nothing prints NaN, Infinity or -0", () => {
  const text = renderVenueSpread({
    ...baseInput(),
    venues: [
      { venue: "orca", pairs: 0, liquidityUsd: Number.MAX_VALUE, volume24hUsd: -0 },
      { venue: "raydium", pairs: Number.MAX_SAFE_INTEGER, liquidityUsd: 0.4, volume24hUsd: Number.MIN_VALUE },
    ],
    spread: { low: Number.MIN_VALUE, high: Number.MIN_VALUE, lowVenue: "orca", highVenue: "orca", ratio: 1 },
    pairs: Number.MAX_SAFE_INTEGER,
    unpriced: Number.MAX_SAFE_INTEGER,
  });
  assert.doesNotMatch(text, /NaN|Infinity|-0\b/);
  assert.match(text, /spread {4}0\.00% between orca \(low 5e-324\) and orca \(high 5e-324\)/);
  assert.match(text, /^ {2}raydium +9007199254740991 +0 +0$/m);
  assert.match(text, /179,769,313,486,231,570,\d{3}(,\d{3})+ +0$/m);
  assert.match(text, /coverage {2}9007199254740991 pair\(s\), 9007199254740991 without a price/);
  const empty = renderVenueSpread({ ...baseInput(), venues: [], spread: null, pairs: 0, unpriced: 0 });
  assert.match(empty, /not measurable: fewer than two venues quoted a price/);
  assert.match(empty, /coverage {2}0 pair\(s\), 0 without a price/);
});

test("every adversarial number either throws a typed error or renders finitely", () => {
  const values: unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.MAX_VALUE, -Number.MAX_VALUE,
    Number.MIN_VALUE, -0, 0, 0.5, 1, 1.5, -1, 2 ** 53, Number.MAX_SAFE_INTEGER, "1", null, undefined, 1n];
  const fields: (string | number)[][] = [
    ["pairs"], ["unpriced"], ["venues", 0, "pairs"], ["venues", 0, "liquidityUsd"], ["venues", 1, "volume24hUsd"],
    ["spread", "low"], ["spread", "high"], ["spread", "ratio"],
  ];
  let rendered = 0;
  let refused = 0;
  for (const path of fields) {
    for (const value of values) {
      let text: string;
      try {
        text = renderVenueSpread(withField(path, value));
      } catch (error) {
        assert.ok(error instanceof TypeError || error instanceof RangeError, path.join(".") + " threw " + String(error));
        assert.match((error as Error).message, /^renderVenueSpread: /);
        refused += 1;
        continue;
      }
      assert.doesNotMatch(text, /NaN|Infinity|undefined|null|-0\b/, path.join(".") + " printed a non-measurement");
      rendered += 1;
    }
  }
  // Both outcomes occur, so neither branch is vacuous.
  assert.ok(rendered > 0 && refused > 0);
});

test("looksLikeMint answers false for anything that is not a string primitive", () => {
  for (const value of [...NOT_STRINGS, new String(BONK_MINT), { trim: () => BONK_MINT }]) {
    assert.equal(looksLikeMint(value), false);
  }
});

test("looksLikeMint keeps the base58 shape rule for strings", () => {
  assert.equal(looksLikeMint(BONK_MINT), true);
  assert.equal(looksLikeMint("  " + BONK_MINT + "\n"), true);
  assert.equal(looksLikeMint("1".repeat(32)), true);
  assert.equal(looksLikeMint("z".repeat(44)), true);
  assert.equal(looksLikeMint("1".repeat(31)), false);
  assert.equal(looksLikeMint("z".repeat(45)), false);
  for (const letter of ["0", "O", "I", "l"]) assert.equal(looksLikeMint(letter + "1".repeat(40)), false);
  assert.equal(looksLikeMint(BONK_MINT.slice(0, 20) + "\u0000" + BONK_MINT.slice(21)), false);
  assert.equal(looksLikeMint(""), false);
  assert.equal(looksLikeMint("SOL"), false);
});

test("baseSymbolOf throws TypeError for anything that is not a string primitive", () => {
  const ducks = [new String("SOL/USDC"), { split: () => ["SOL"], trim: () => "SOL" }];
  for (const value of [...NOT_STRINGS, ...ducks]) {
    assert.throws(() => baseSymbolOf(value as string), { name: "TypeError", message: "baseSymbolOf: the pair must be a string" });
  }
});

test("baseSymbolOf keeps BASE/QUOTE parsing and drops surrounding whitespace", () => {
  const cases: [string, string][] = [
    ["SOL/USDC", "SOL"], ["BONK", "BONK"], ["  SOL / USDC  ", "SOL"], ["SOL/USDC\n", "SOL"], ["\tSOL/USDC\r\n", "SOL"],
    ["A/B/C", "A"], ["BÖNK/SOL", "BÖNK"], ["WIF\u{1F436}/SOL", "WIF\u{1F436}"], ["/USDC", ""], ["", ""], ["SOL/", "SOL"],
  ];
  for (const [pair, base] of cases) assert.equal(baseSymbolOf(pair), base, JSON.stringify(pair));
});

test("baseSymbolOf refuses control characters instead of stripping them into another symbol", () => {
  const typed = ["SO\u0000L/USDC", "SOL\u001b[2J/USDC", "SOL/US\u0007DC", "\u202eLOS/USDC", "SOL\u0085/USDC", "SOL\u007f", "SOL\t/USDC", "SOL\u200f"];
  for (const pair of typed) {
    assert.throws(() => baseSymbolOf(pair), (error: unknown) => {
      assert.ok(error instanceof RangeError, JSON.stringify(pair));
      assert.equal(error.message, "baseSymbolOf: the pair must not hold a control character");
      return true;
    });
  }
});

/** The two total columns of one venue's row, split on the gap that padding leaves between them. */
function totals(text: string, venue: string): string[] {
  const row = text.split("\n").find((line) => line.startsWith("  " + venue + " "));
  return (row ?? "").trim().split(/ {2,}/).slice(2);
}

function oneVenue(fields: Partial<Input["venues"][number]>): string[] {
  const venue = { venue: "orca", pairs: 2, liquidityUsd: 0, volume24hUsd: 0, ...fields };
  return totals(renderVenueSpread({ ...baseInput(), venues: [venue] }), "orca");
}

test("a venue total prints unknown, a floor or a measured figure, each column on its own", () => {
  assert.deepEqual(oneVenue({ liquidityUnknownPairs: 2, volume24hUsd: 250 }), ["unknown", "250"]);
  assert.deepEqual(oneVenue({ liquidityUsd: 900, volume24hUnknownPairs: 2 }), ["900", "unknown"]);
  assert.deepEqual(oneVenue({ liquidityUnknownPairs: 2, volume24hUnknownPairs: 2 }), ["unknown", "unknown"]);
  assert.deepEqual(oneVenue({ liquidityUsd: 100, liquidityUnknownPairs: 1, volume24hUsd: 7 }), [">= 100", "7"]);
  assert.deepEqual(oneVenue({ liquidityUsd: 7, volume24hUsd: 1_234, volume24hUnknownPairs: 1 }), ["7", ">= 1,234"]);
  assert.deepEqual(oneVenue({}), ["0", "0"]);
  // A venue without pairs has nothing unknown, so its zero stays a zero.
  assert.deepEqual(oneVenue({ pairs: 0, liquidityUnknownPairs: 0, volume24hUnknownPairs: 0 }), ["0", "0"]);
});

test("a floor is rounded down, so it never claims more than was measured", () => {
  for (const [total, text] of [[100.6, ">= 100"], [0.9, ">= 0"], [0, ">= 0"], [-0, ">= 0"], [1_234.5, ">= 1,234"]] as const) {
    assert.deepEqual(oneVenue({ liquidityUsd: total, liquidityUnknownPairs: 1, volume24hUsd: total, volume24hUnknownPairs: 1 }), [text, text]);
  }
  // A complete total keeps its nearest-dollar rounding.
  assert.deepEqual(oneVenue({ liquidityUsd: 100.6, volume24hUsd: 100.4 }), ["101", "100"]);
  // A floor as wide as its column still stands apart from the column before it.
  const wide = renderVenueSpread({ ...baseInput(), venues: [{ venue: "orca", pairs: 2, liquidityUsd: 5, volume24hUsd: 1_234_567_890, volume24hUnknownPairs: 1 }] });
  assert.match(wide, / 5 >= 1,234,567,890$/m);
});

test("explicit zero or undefined unknown counts leave the whole text unchanged", () => {
  const before = renderVenueSpread(baseInput());
  for (const count of [0, -0, undefined]) {
    const venues = baseInput().venues.map((venue) => ({ ...venue, liquidityUnknownPairs: count, volume24hUnknownPairs: count }));
    assert.equal(renderVenueSpread({ ...baseInput(), venues }), before);
  }
  assert.doesNotMatch(before, /unknown|>=/);
});

test("an unknown count that is negative, fractional or above pairs is refused by name", () => {
  for (const field of ["liquidityUnknownPairs", "volume24hUnknownPairs"]) {
    const path = ["venues", 0, field];
    const name = "^renderVenueSpread: venues\\[0\\]\\." + field;
    for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      rejects(withField(path, value), "RangeError", new RegExp(name + " must be a nonnegative safe integer$"));
    }
    for (const value of [3, Number.MAX_SAFE_INTEGER]) {
      rejects(withField(path, value), "RangeError", new RegExp(name + " must not exceed pairs$"));
    }
    // A captured null is malformed, not a claim that every pair is known.
    for (const value of [null, "1", 1n, true]) rejects(withField(path, value), "TypeError", new RegExp(name + " must be a number$"));
  }
});

test("each venue field is read once, so a changing getter cannot pass the check and print another value", () => {
  const reads: Record<string, number> = {};
  const values = { venue: "orca", pairs: 2, liquidityUsd: 100, volume24hUsd: 50, liquidityUnknownPairs: 1, volume24hUnknownPairs: 2 };
  const venue = {} as Input["venues"][number];
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(venue, key, { enumerable: true, get: () => (reads[key] = (reads[key] ?? 0) + 1) === 1 ? value : Number.NaN });
  }
  assert.deepEqual(totals(renderVenueSpread({ ...baseInput(), venues: [venue] }), "orca"), [">= 100", "unknown"]);
  assert.deepEqual(reads, Object.fromEntries(Object.keys(values).map((key) => [key, 1])));
});
