import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { escapeHtml } from "../src/html.js";
import {
  composeIdentitySection,
  IDENTITY_FIELD_TEXT,
  type IdentityField,
  type IdentityFields,
  type IdentitySection,
  type OnChainObservation,
  type RegistryClaim,
  type RegistryEntry,
} from "../src/identity-section.js";

// Synthetic fixtures only, offline. Every invisible character is written as an escape.

const NOW = 1_800_000_000;
/** The base58 text of 32 zero bytes. */
const MINT = "1".repeat(32);
const SEEN: OnChainObservation = { source: "bark-read devnet", slot: 4_000, observedAt: NOW - 30 };

const ZWNJ = "\u200c";
const ZWJ = "\u200d";
const VS16 = "\ufe0f";
const TONE = "\u{1f3fd}";
const WOMAN = "\u{1f469}";
const MEEM = "\u0645";
const HAMZA_ABOVE = "\u0654";

function range(first: number, last: number): string[] {
  return Array.from({ length: last - first + 1 }, (_, i) => String.fromCodePoint(first + i));
}

const REMOVED: Readonly<Record<string, readonly string[]>> = {
  "C0 controls": range(0x00, 0x1f),
  "DEL and C1 controls": range(0x7f, 0x9f),
  "bidirectional controls": ["\u061c", "\u200e", "\u200f", ...range(0x202a, 0x202e), ...range(0x2066, 0x2069)],
  "zero-width characters": ["\u200b", "\u2060", "\ufeff", ZWNJ, ZWJ],
  "lone surrogates": ["\ud800", "\udbff", "\udc00", "\udfff"],
};
const REMOVED_CHARACTERS = Object.values(REMOVED).flat();

function codeOf(character: string): string {
  return "U+" + (character.codePointAt(0) ?? 0).toString(16).padStart(4, "0");
}

function entry(source: string, name: string, observedAt = NOW - 60): RegistryEntry {
  return { mint: MINT, source, observedAt, name, symbol: name };
}

/** One text as both name and symbol, on chain (null: the read found no metadata) and per registry. */
function section(onChain: string | null, ...entries: RegistryEntry[]): IdentitySection {
  return composeIdentitySection({
    address: MINT,
    mint: {
      state: "mint",
      address: MINT,
      observation: SEEN,
      decimals: 6,
      supply: 1_000_000n,
      mintAuthority: { present: false },
      freezeAuthority: { present: false },
    },
    metadata: {
      state: "observed",
      mint: MINT,
      observation: SEEN,
      record: onChain === null ? null : { name: onChain, symbol: onChain },
    },
    registry: { state: "observed", entries },
    now: NOW,
  });
}

function fieldsOf(composed: IdentitySection): IdentityFields {
  assert.ok(composed.fields !== null, "expected fields in state " + composed.state);
  return composed.fields;
}

/** The name field, after checking that the symbol, given the same text, came out the same. */
function field(onChain: string | null, ...entries: RegistryEntry[]): IdentityField<string> {
  const { name, symbol } = fieldsOf(section(onChain, ...entries));
  assert.deepEqual(symbol, name);
  return name;
}

function onChainField(value: string, disagreeing: RegistryClaim<string>[] = []): unknown {
  return { state: "observed", value, provenance: "on-chain", ...SEEN, disagreeing };
}

function registryField(value: string, source: string, observedAt = NOW - 60): unknown {
  return { state: "observed", value, provenance: "registry", source, slot: null, observedAt, disagreeing: [] };
}

/** Every name text the field gives a page to print. */
function printedValues(shown: IdentityField<string>): string[] {
  if (shown.state === "observed") return [shown.value, ...shown.disagreeing.map((claim) => claim.value)];
  return shown.state === "unknown" ? shown.claims.map((claim) => claim.value) : [];
}

/** What one text prints as on chain and in a registry, which must be the same. Null: it is no name. */
function printed(text: string): string | null {
  const onChain = field(text);
  const listed = field(null, entry("list-a", text));
  assert.deepEqual(printedValues(listed), printedValues(onChain));
  assert.equal(listed.state, onChain.state);
  return onChain.state === "observed" ? onChain.value : null;
}

describe("characters removed from a printed name", () => {
  for (const [kind, characters] of Object.entries(REMOVED)) {
    test(kind + " vanish at the start, in the middle and at the end", () => {
      for (const character of characters) {
        for (const text of [character + "BARK", "BA" + character + "RK", "BARK" + character]) {
          assert.equal(printed(text), "BARK", codeOf(character));
        }
      }
    });
  }

  test("nothing else is removed, over every Unicode code point", () => {
    assert.equal(REMOVED_CHARACTERS.length, 65 + 12 + 5 + 4);
    // Each code point stands between two letters, so a surrogate is lone and no joiner has a use.
    let raw = "a";
    let expected = "a";
    for (let code = 0; code <= 0x10ffff; code += 1) {
      const character = String.fromCodePoint(code);
      raw += character + "a";
      const lone = code >= 0xd800 && code <= 0xdfff;
      expected += (lone || REMOVED_CHARACTERS.includes(character) ? "" : character) + "a";
    }
    const shown = field(raw);
    // Not assert.equal: a mismatch would print megabytes.
    assert.ok(shown.state === "observed" && shown.value === expected);
  });

  test("removing a hidden character never builds a new one from two surrogate halves", () => {
    for (const hidden of ["\u0000", "\u200b", "\u202e", ZWJ]) {
      assert.equal(printed("BARK\ud83d" + hidden + "\udc69"), "BARK", codeOf(hidden));
    }
    assert.equal(printed("BARK\ud83d\udc69"), "BARK" + WOMAN, "a whole pair is one character");
  });

  test("the text is trimmed again after the removal", () => {
    assert.equal(printed("\u200b BARK \u200b"), "BARK");
    assert.equal(printed("\u0000\u00a0 BARK\u3000\u202e\u0000"), "BARK");
    assert.equal(printed("BARK \u200bTEST"), "BARK TEST", "inner spaces stay");
  });

  test("long hostile runs take linear time", () => {
    const run = 30_000;
    const before = process.cpuUsage();
    assert.equal(printed("a" + "\u0000".repeat(run) + "b"), "ab");
    assert.equal(printed("a" + (ZWNJ + ZWJ).repeat(run) + "b"), "ab");
    const marked = MEEM + HAMZA_ABOVE.repeat(run);
    assert.ok(printed(marked + ZWNJ + "b") === marked + "b");
    const spent = process.cpuUsage(before);
    // Milliseconds of work. A pattern that rescans a run from each of its characters needs over 5 s.
    assert.ok(spent.user + spent.system < 2_000_000, "used " + (spent.user + spent.system).toString() + " us of CPU");
  });
});

describe("a name made only of removed characters", () => {
  const blank = REMOVED_CHARACTERS.join(" ");
  const none = { state: "unknown", reason: "none-found", text: IDENTITY_FIELD_TEXT["none-found"], claims: [] };

  test("is no name without a registry", () => {
    for (const text of [blank, ...REMOVED_CHARACTERS]) {
      const composed = section(text);
      assert.equal(composed.state, "unidentified", codeOf(text));
      assert.deepEqual(fieldsOf(composed).name, none);
      assert.deepEqual(fieldsOf(composed).symbol, none);
    }
  });

  test("gives way to a registry name", () => {
    for (const text of [blank, ...REMOVED_CHARACTERS]) {
      assert.deepEqual(field(text, entry("list-a", "Bark Test")), registryField("Bark Test", "list-a"), codeOf(text));
    }
  });

  test("is no claim when a registry gives it", () => {
    for (const text of [blank, ...REMOVED_CHARACTERS]) {
      assert.deepEqual(field(null, entry("list-a", text)), none, codeOf(text));
      assert.deepEqual(field("Bark Test", entry("list-a", text)), onChainField("Bark Test"), codeOf(text));
      const listed = field(null, entry("list-a", text), entry("list-b", "Bark Test"));
      assert.deepEqual(listed, registryField("Bark Test", "list-b"), codeOf(text));
    }
  });
});

describe("joiners with a real use", () => {
  test("U+200D stays between two emoji", () => {
    for (const text of [
      ["\u{1f468}", WOMAN, "\u{1f467}", "\u{1f466}"].join(ZWJ), // family
      WOMAN + TONE + ZWJ + "\u{1f680}", // astronaut with a skin tone
      "\u2764" + VS16 + ZWJ + "\u{1f525}", // heart on fire
      "\u{1f3f3}" + VS16 + ZWJ + "\u{1f308}", // rainbow flag
      WOMAN + ZWJ + "\u2764" + VS16 + ZWJ + "\u{1f48b}" + ZWJ + "\u{1f468}", // kiss
      "\u{1f575}" + TONE + ZWJ + "\u2642" + VS16, // detective with a skin tone
    ]) {
      assert.equal(printed(text), text);
      assert.equal(printed("Bark " + text + " Club"), "Bark " + text + " Club");
    }
  });

  test("U+200C stays between two Arabic-script letters", () => {
    for (const text of [
      "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", // Persian "I want"
      "\u062e\u0627\u0646\u0647\u0654\u200c\u0645\u0627", // Persian "our house", with a hamza mark
    ]) {
      assert.equal(printed(text), text);
      assert.equal(printed("Bark " + text), "Bark " + text);
    }
  });

  test("a joiner anywhere else is removed", () => {
    for (const [left, right] of [
      ["U", "S"], ["1", "2"], ["#", "*"], ["\u{1f1fa}", "\u{1f1f8}"], [MEEM, MEEM], [WOMAN, "a"],
      ["\u2605", "\u2605"], ["\u{1f02c}", "\u{1f02c}"], // a star and a reserved pictograph, neither an emoji
      ["a", WOMAN], [WOMAN, TONE], [WOMAN + VS16 + VS16, WOMAN], [WOMAN + " ", WOMAN], ["a" + TONE, WOMAN],
    ] as const) {
      assert.equal(printed(left + ZWJ + right), left + right, codeOf(left) + " U+200D " + codeOf(right));
    }
    for (const [left, right] of [
      ["U", "S"], ["\u05d0", "\u05d1"], [WOMAN, WOMAN], [MEEM, "a"], ["a", MEEM], [MEEM + " ", MEEM],
      ["\u06f1", "\u06f2"], [MEEM, "\u061f"], ["a" + HAMZA_ABOVE, MEEM], [HAMZA_ABOVE, MEEM],
    ] as const) {
      assert.equal(printed(left + ZWNJ + right), left + right, codeOf(left) + " U+200C " + codeOf(right));
    }
    assert.equal(printed(WOMAN + ZWJ + ZWJ + WOMAN), WOMAN + WOMAN, "a second joiner has no use");
    assert.equal(printed(ZWJ + WOMAN + ZWJ), WOMAN);
    assert.equal(printed(ZWNJ + MEEM + ZWNJ), MEEM);
  });

  test("neighbours are the characters that are printed", () => {
    assert.equal(printed(WOMAN + "\u200b" + ZWJ + "\u202e" + WOMAN), WOMAN + ZWJ + WOMAN);
    assert.equal(printed(MEEM + "\u0000" + ZWNJ + "\ud800" + MEEM), MEEM + ZWNJ + MEEM);
  });

  test("short texts match a character-by-character reading of the rules", () => {
    const alphabet = ["a", "1", " ", MEEM, HAMZA_ABOVE, WOMAN, TONE, VS16, ZWNJ, ZWJ, "\u200b", "\ud83d", "\udc69"];
    const hidden = ["\u200b", "\ud83d", "\udc69"];
    const expectedText = (raw: string): string | null => {
      // Spreading yields whole code points, so a surrogate half stands alone only when it is lone.
      const kept = [...raw].filter((character) => !hidden.includes(character));
      const text = kept.filter((character, at) => {
        let before = at - 1;
        if (character === ZWJ) {
          if (kept[before] === VS16 || kept[before] === TONE) before -= 1;
          return kept[before] === WOMAN && kept[at + 1] === WOMAN;
        }
        if (character === ZWNJ) {
          while (kept[before] === HAMZA_ABOVE || kept[before] === VS16) before -= 1;
          return kept[before] === MEEM && kept[at + 1] === MEEM;
        }
        return true;
      }).join("").trim();
      return text === "" ? null : text;
    };
    let texts = [""];
    let joined = 0;
    for (let length = 1; length <= 4; length += 1) {
      texts = texts.flatMap((text) => alphabet.map((character) => text + character));
      for (const text of texts) {
        const shown = field(text);
        const expected = expectedText(text);
        assert.equal(shown.state === "observed" ? shown.value : null, expected, JSON.stringify(text));
        if (expected === null) continue;
        escapeHtml(expected);
        assert.equal(expectedText(expected), expected, "printing twice changes nothing: " + JSON.stringify(text));
        if (expected.includes(ZWJ) || expected.includes(ZWNJ)) joined += 1;
      }
    }
    assert.equal(texts.length, alphabet.length ** 4);
    assert.ok(joined >= 50, "the texts must reach the kept joiners, got " + joined.toString());
  });
});

describe("plain names", () => {
  test("are printed unchanged", () => {
    for (const text of [
      "Bark Test",
      "Caf\u00e9 \u00c5ngstr\u00f6m",
      "Cafe\u0301", // decomposed accent
      "\u0627\u0644\u0639\u0631\u0628\u064a\u0629",
      "\u05e9\u05dc\u05d5\u05dd",
      "\u05e9\u05b8\u05c1\u05dc\u05d5\u05b9\u05dd", // with vowel points
      "\u718a\u732b\u5e01",
      "\u30d1\u30f3\u30c0",
      "\ud55c\uad6d\uc5b4",
      "\u{20bb7}\u91ce", // a CJK character outside the BMP
      "\u{1f415}\u{1f680}",
      "\u{1f1f8}\u{1f1ea}", // a flag
      "1" + VS16 + "\u20e3", // a keycap
      "100% <b>&\"'",
    ]) {
      assert.equal(printed(text), text);
      assert.deepEqual(field(text, entry("list-a", text)), onChainField(text));
    }
  });
});

describe("agreement is decided before the removal", () => {
  const claim = (value: string, source = "list-a") => ({ value, source, observedAt: NOW - 60 });

  test("a hidden character in the on-chain name still disagrees with the registry", () => {
    assert.deepEqual(field("US\u200BDC", entry("list-a", "USDC")), onChainField("USDC", [claim("USDC")]));
    assert.deepEqual(field("USDC", entry("list-a", "US\u200BDC")), onChainField("USDC", [claim("USDC")]));
  });

  test("so does every other removed character", () => {
    for (const character of REMOVED_CHARACTERS) {
      const shown = field("US" + character + "DC", entry("list-a", "USDC"), entry("list-b", "US" + character + "DC"));
      assert.deepEqual(shown, onChainField("USDC", [claim("USDC")]), codeOf(character));
    }
  });

  test("registries that differ only by a hidden character disagree", () => {
    for (const character of REMOVED_CHARACTERS) {
      const shown = field(null, entry("list-b", "USDC"), entry("list-a", "US" + character + "DC"));
      assert.deepEqual(shown, {
        state: "unknown",
        reason: "registries-disagree",
        text: IDENTITY_FIELD_TEXT["registries-disagree"],
        claims: [claim("USDC", "list-a"), claim("USDC", "list-b")],
      }, codeOf(character));
    }
  });

  test("registries with the same hidden character agree, and the newest is named", () => {
    const shown = field(null, entry("list-a", "US\u200bDC"), entry("list-b", "US\u200bDC", NOW - 5));
    assert.deepEqual(shown, registryField("USDC", "list-b", NOW - 5));
  });

  test("a kept joiner also counts as a difference", () => {
    const joined = MEEM + ZWNJ + MEEM;
    assert.deepEqual(field(joined, entry("list-a", MEEM + MEEM)), onChainField(joined, [claim(MEEM + MEEM)]));
  });

  test("padding is still no difference", () => {
    for (const padded of ["USDC\u0000\u0000", " USDC\t", "\ufeffUSDC", "USDC \u0000"]) {
      assert.deepEqual(field(padded, entry("list-a", "USDC")), onChainField("USDC"), JSON.stringify(padded));
      assert.deepEqual(field(null, entry("list-a", padded), entry("list-b", "USDC")), registryField("USDC", "list-a"));
    }
  });
});

describe("escapeHtml accepts every printed value", () => {
  test("from any source and in any state", () => {
    let checked = 0;
    for (const character of REMOVED_CHARACTERS) {
      const hostile = character + "<b>" + character + "\ud83dBark\u0000" + character;
      for (const shown of [
        field(hostile),
        field("Bark", entry("list-a", hostile)),
        field(null, entry("list-a", hostile)),
        field(null, entry("list-a", hostile), entry("list-b", "Bark")),
      ]) {
        for (const value of printedValues(shown)) {
          assert.equal(escapeHtml(value), value === "Bark" ? "Bark" : "&lt;b&gt;Bark", codeOf(character));
          checked += 1;
        }
      }
    }
    assert.equal(checked, REMOVED_CHARACTERS.length * 6);
  });
});
