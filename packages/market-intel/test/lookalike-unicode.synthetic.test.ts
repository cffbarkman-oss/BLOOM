import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  compareFingerprints,
  findLookalikes,
  normalizeTokenText,
  type TokenFingerprint,
} from "../src/lookalike.js";

// Synthetic, offline inputs only. Invisible characters are written as escapes to keep them readable.

const NO_MATCH = { score: 0, reasons: [] };
const SAME_SYMBOL = { score: 0.95, reasons: ["identical symbol"] };
const SAME_NAME = { score: 0.9, reasons: ["identical name"] };
const SAME_BOTH = { score: 1, reasons: ["identical symbol", "identical name", "matches on multiple fields"] };

/** Two tokens with different mints and blank defaults. Only the given text can match. */
function pair(
  a: { symbol?: string; name?: string },
  b: { symbol?: string; name?: string },
): [TokenFingerprint, TokenFingerprint] {
  return [
    { mint: "synthetic-left", symbol: "", name: "", ...a },
    { mint: "synthetic-right", symbol: "", name: "", ...b },
  ];
}

/** Asserts one result in both directions. */
function expectPair(
  a: { symbol?: string; name?: string },
  b: { symbol?: string; name?: string },
  expected: { score: number; reasons: string[] },
): void {
  const [left, right] = pair(a, b);
  const label = JSON.stringify([a, b]);
  assert.deepEqual(compareFingerprints(left, right), expected, label);
  assert.deepEqual(compareFingerprints(right, left), expected, "reversed " + label);
}

describe("styled Latin text", () => {
  test("styled capitals normalise to plain letters", () => {
    const styled: [string, string][] = [
      ["𝐁𝐎𝐍𝐊", "mathematical bold"],
      ["𝑩𝑶𝑵𝑲", "mathematical bold italic"],
      ["ℬ𝒪𝒩𝒦", "mathematical script"],
      ["𝔅𝔒𝔑𝔎", "mathematical fraktur"],
      ["𝔹𝕆ℕ𝕂", "mathematical double-struck"],
      ["𝙱𝙾𝙽𝙺", "mathematical monospace"],
      ["🄱🄾🄽🄺", "squared"],
      ["🄑🄞🄝🄚", "parenthesised"],
      ["ᴮᴼᴺᴷ", "superscript"],
      ["ⒷⓄⓃⓀ", "circled"],
      ["ＢＯＮＫ", "fullwidth"],
      ["𝐁𝟎𝐍𝐊", "bold with a bold zero"],
    ];
    for (const [text, style] of styled) {
      assert.equal(normalizeTokenText(text), "bonk", style);
      expectPair({ symbol: text }, { symbol: "BONK" }, SAME_SYMBOL);
      expectPair({ name: text }, { name: "Bonk" }, SAME_NAME);
    }
    assert.equal(normalizeTokenText("𝐁𝐎𝐍𝐊"), normalizeTokenText("𝐛𝐨𝐧𝐤"));
  });

  test("every mathematical Latin letter folds to its own letter", () => {
    // Thirteen styles of 26 capitals and 26 small letters. The 24 gaps are unassigned code points.
    let checked = 0;
    for (let offset = 0; offset < 13 * 52; offset += 1) {
      const char = String.fromCodePoint(0x1d400 + offset);
      if (/\p{Cn}/u.test(char)) {
        continue;
      }
      const letter = String.fromCharCode(0x61 + (offset % 26));
      assert.equal(normalizeTokenText(char), letter, "U+" + (0x1d400 + offset).toString(16));
      checked += 1;
    }
    assert.equal(checked, 652);
  });

  test("raised trademark signs stay decoration", () => {
    // NFKD alone would spell these signs as letters and hide a decorated copy.
    for (const sign of ["\u2122", "\u2120", "\u{1f16a}", "\u{1f16b}", "\u{1f16c}"]) {
      assert.equal(normalizeTokenText("BONK" + sign), "bonk");
      assert.equal(normalizeTokenText(sign), "");
      expectPair({ symbol: "BONK" + sign }, { symbol: "BONK" }, SAME_SYMBOL);
      expectPair({ name: "Bonk" + sign }, { name: "Bonk" }, SAME_NAME);
    }
  });
});

describe("text without a Latin form", () => {
  test("identical symbols and names match, different ones do not", () => {
    assert.equal(normalizeTokenText("水果"), "");
    assert.equal(normalizeTokenText("熊猫"), "");
    expectPair({ symbol: "熊猫" }, { symbol: "熊猫" }, SAME_SYMBOL);
    expectPair({ symbol: "熊猫" }, { symbol: "水果" }, NO_MATCH);
    expectPair({ name: "熊猫" }, { name: "熊猫" }, SAME_NAME);
    expectPair({ name: "熊猫" }, { name: "水果" }, NO_MATCH);
    expectPair({ symbol: "🐶" }, { symbol: "🐶" }, SAME_SYMBOL);
    expectPair({ symbol: "🐶" }, { symbol: "🐱" }, NO_MATCH);
    // Only equality counts. A shared part is not a match.
    expectPair({ symbol: "熊猫", name: "大熊猫金币" }, { symbol: "熊猫币", name: "大熊猫银币" }, NO_MATCH);
  });

  test("the symbol and the name are decided independently", () => {
    expectPair({ symbol: "熊猫", name: "大熊猫" }, { symbol: "熊猫", name: "大熊猫" }, SAME_BOTH);
    expectPair({ symbol: "熊猫", name: "Panda" }, { symbol: "熊猫", name: "PANDA" }, SAME_BOTH);
    expectPair({ symbol: "PANDA", name: "大熊猫" }, { symbol: "𝐏𝐀𝐍𝐃𝐀", name: "大熊猫" }, SAME_BOTH);
    expectPair({ symbol: "熊猫", name: "Panda" }, { symbol: "水果", name: "Fruit" }, NO_MATCH);
    // One token's symbol is never compared with the other token's name.
    expectPair({ symbol: "熊猫" }, { name: "熊猫" }, NO_MATCH);
  });

  test("the same mint is the token itself", () => {
    const token = { mint: "synthetic-left", symbol: "熊猫", name: "大熊猫" };
    assert.deepEqual(compareFingerprints(token, { ...token }), NO_MATCH);
    assert.deepEqual(findLookalikes(token, [{ ...token }], { threshold: 0 }), []);
  });

  test("compatibility, case and invisible variants match", () => {
    const same: [string, string, string][] = [
      ["ﾊﾟﾝﾀﾞ", "パンダ", "halfwidth katakana"],
      ["\u30cf\u309a", "\u30d1", "decomposed katakana"],
      ["\u30cf\u200b\u309a", "\u30d1", "a zero-width space inside a decomposed letter"],
      ["ДЖЛ", "джл", "Cyrillic case"],
      ["ΛΣ", "λς", "final sigma"],
      ["λσ", "λς", "medial sigma"],
      ["ẞ", "ß", "capital sharp s"],
      ["ᾴ", "\u0391\u0345\u0301", "combining marks in another order"],
      ["\u0390", "\u03aa\u0301", "an accent the case mapping takes apart"],
      ["\u1fb7", "\u1fbc\u0342", "a subscript iota before an accent"],
      ["\u{1d6b2}", "λ", "mathematical Greek capital"],
      ["  熊猫\u3000", "熊猫", "outer spaces"],
      ["熊\u200b猫", "熊猫", "zero-width space"],
      ["\u2066熊猫\u2069", "熊猫", "direction isolates"],
      ["熊猫\0\0\0\0", "熊猫", "NUL padding"],
      ["❤\ufe0f", "❤", "variation selector"],
    ];
    for (const [a, b, what] of same) {
      assert.equal(normalizeTokenText(a), "", what);
      assert.equal(normalizeTokenText(b), "", what);
      expectPair({ symbol: a }, { symbol: b }, SAME_SYMBOL);
      expectPair({ name: a }, { name: b }, SAME_NAME);
    }
  });

  test("visibly different letters stay different", () => {
    const different: [string, string][] = [
      ["パ", "ハ"],
      ["й", "и"],
      ["熊 猫", "熊猫"],
      ["貓", "猫"],
    ];
    for (const [a, b] of different) {
      assert.equal(normalizeTokenText(a) + normalizeTokenText(b), "");
      expectPair({ symbol: a, name: a }, { symbol: b, name: b }, NO_MATCH);
    }
  });

  test("every case pair without a Latin form matches", () => {
    let checked = 0;
    for (let code = 0x80; code <= 0x10ffff; code += 1) {
      if (code >= 0xd800 && code <= 0xdfff) {
        continue;
      }
      const char = String.fromCodePoint(code);
      for (const cased of [char.toLowerCase(), char.toUpperCase()]) {
        if (cased === char || normalizeTokenText(char) !== "" || normalizeTokenText(cased) !== "") {
          continue;
        }
        const [left, right] = pair({ symbol: char }, { symbol: cased });
        assert.deepEqual(compareFingerprints(left, right), SAME_SYMBOL, "U+" + code.toString(16));
        checked += 1;
      }
    }
    // The exact count grows with each Unicode version.
    assert.ok(checked > 2000, "checked " + checked);
  });
});

describe("missing and one-sided text", () => {
  test("blank text is never evidence, even when both sides are equal", () => {
    const blanks = ["", "  ", "\t\n", "\u00a0", "\u3000", "\ufeff", "\u200b", "\u200b \u200d", "\0\0\0", "\u2800", "\u3164", "\ufe0f"];
    for (const a of blanks) {
      for (const b of blanks) {
        expectPair({ symbol: a, name: a }, { symbol: b, name: b }, NO_MATCH);
      }
      expectPair({ symbol: a, name: a }, { symbol: "水果", name: "水果" }, NO_MATCH);
      expectPair({ symbol: a, name: a }, { symbol: "APPLE", name: "Orchard" }, NO_MATCH);
    }
  });

  test("AUD-115 pairs still give no evidence in both directions", () => {
    const original = { mint: "synthetic-apple", symbol: "APPLE", name: "Orchard" };
    for (const symbol of ["", "  ", "水果", "A"]) {
      const candidate = { mint: "synthetic-other", symbol, name: "Garden" };
      assert.deepEqual(compareFingerprints(original, candidate), NO_MATCH, JSON.stringify(symbol));
      assert.deepEqual(compareFingerprints(candidate, original), NO_MATCH, JSON.stringify(symbol));
      assert.deepEqual(findLookalikes(original, [candidate], { threshold: 0 }), []);
      assert.deepEqual(findLookalikes(candidate, [original], { threshold: 0 }), []);
    }
  });
});

describe("results that must not move", () => {
  test("supported text keeps its normal form", () => {
    assert.equal(normalizeTokenText("Ｂ０ＮＫ"), "bonk");
    assert.equal(normalizeTokenText("Café"), "cafe");
    assert.equal(normalizeTokenText("$WIF"), "swif");
    assert.equal(normalizeTokenText("моко"), "moko");
    assert.equal(normalizeTokenText("МОКО"), "moko");
    assert.equal(normalizeTokenText("\u0130NU"), "inu");
  });

  test("scores and reason order stay exact", () => {
    expectPair({ symbol: "Ｂ０ＮＫ" }, { symbol: "BONK" }, SAME_SYMBOL);
    expectPair({ symbol: "Café" }, { symbol: "CAFE" }, SAME_SYMBOL);
    expectPair({ symbol: "моко" }, { symbol: "MOKO" }, SAME_SYMBOL);
    expectPair({ symbol: "Ｂ０ＮＫ", name: "Café" }, { symbol: "BONK", name: "Cafe" }, SAME_BOTH);
    expectPair({ symbol: "$WIF" }, { symbol: "WIF" },
      { score: 0.75, reasons: ["symbol is a superstring of the original"] });
    expectPair({ symbol: "$WIF", name: "моко coin" }, { symbol: "SWIFT", name: "Moko Coins" }, {
      score: 0.85,
      reasons: [
        "similar symbol (80%)",
        "similar name (89%)",
        "symbol is a superstring of the original",
        "matches on multiple fields",
      ],
    });
  });
});

describe("findLookalikes over mixed scripts", () => {
  test("styled and non-Latin copies are reported with their reasons", () => {
    const styled = { mint: "synthetic-styled", symbol: "𝐁𝐎𝐍𝐊", name: "Other" };
    const panda = { mint: "synthetic-panda", symbol: "熊猫", name: "Bamboo" };
    const fruit = { mint: "synthetic-fruit", symbol: "水果", name: "Basket" };
    const pool = [fruit, styled, panda];
    assert.deepEqual(findLookalikes({ mint: "synthetic-bonk", symbol: "BONK", name: "Bonk" }, pool),
      [{ candidate: styled, ...SAME_SYMBOL }]);
    assert.deepEqual(findLookalikes({ mint: "synthetic-original", symbol: "熊猫", name: "Panda" }, pool),
      [{ candidate: panda, ...SAME_SYMBOL }]);
  });

  test("the target text is prepared once for any number of candidates", (t) => {
    const normalize = String.prototype.normalize;
    for (const target of [
      { mint: "synthetic-target", symbol: "WOOF", name: "Woof Inu" },
      { mint: "synthetic-target", symbol: "熊猫", name: "大熊猫" },
    ]) {
      const callsFor = (candidateCount: number): number => {
        const candidates = Array.from({ length: candidateCount }, (_, i) =>
          ({ mint: "synthetic-" + i, symbol: "水果", name: "Basket" }));
        let calls = 0;
        const spy = t.mock.method(String.prototype, "normalize", function (this: string, form?: string): string {
          const text = String(this);
          if (text === target.symbol || text === target.name) {
            calls += 1;
          }
          return normalize.call(text, form);
        });
        try {
          assert.deepEqual(findLookalikes(target, candidates), []);
        } finally {
          spy.mock.restore();
        }
        return calls;
      };
      const once = callsFor(1);
      assert.ok(once > 0, "the spy saw the target text");
      assert.equal(callsFor(50), once, target.symbol);
    }
  });
});
