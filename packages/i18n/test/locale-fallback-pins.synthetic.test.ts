// Synthetic, offline pins for the fallback side of negotiateLocale. Input that names no
// supported language still gives a supported locale. A region never changes a language.
// Header grammar, weights, size caps and control characters are pinned elsewhere:
// in locale-hardening, locale-negotiation-matrix and accept-language-work.
import assert from "node:assert/strict";
import { test } from "node:test";
import { negotiateLocale, translate, withLocale, type Locale } from "../src/index.js";

const cast = <T>(value: unknown): T => value as T;
const bases = ["en", "sv"] as const;
const other = (locale: Locale): Locale => locale === "en" ? "sv" : "en";

/** The preference selects nothing: the default stands alone, and each header still
 * decides. The Swedish header matters, because English is also the default. */
function assertPreferenceIgnored(preference: unknown, label: string): void {
  const value = cast<string>(preference);
  assert.equal(negotiateLocale(value), "en", label);
  assert.equal(negotiateLocale(value, null), "en", label);
  assert.equal(negotiateLocale(value, "sv-SE"), "sv", label);
  assert.equal(negotiateLocale(value, "en-GB,sv;q=0.9"), "en", label);
}

/** The header selects nothing: the default stands, and a preference still decides. */
function assertHeaderIgnored(header: unknown, label: string): void {
  const value = cast<string>(header);
  assert.equal(negotiateLocale(undefined, value), "en", label);
  assert.equal(negotiateLocale(null, value), "en", label);
  assert.equal(negotiateLocale("sv-SE", value), "sv", label);
}

/** As a preference or as one header range, the tag means exactly this language. */
function assertNames(tag: string, language: Locale): void {
  assert.equal(negotiateLocale(tag, other(language)), language, tag);
  // The other language stands behind the tag, so the default cannot answer for it.
  assert.equal(negotiateLocale(null, tag + "," + other(language) + ";q=0.5"), language, tag);
}

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** All white space that String.prototype.trim removes, except control characters. */
const wideSpaces = [0x20, 0xa0, 0x1680, ...Array.from({ length: 11 }, (_, index) => 0x2000 + index), 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]
  .map(code => String.fromCharCode(code));

test("a white space only value of any kind counts as missing", () => {
  assert.equal(wideSpaces.length, 20);
  for (const unit of [...wideSpaces, "\t", "\n", "\v", "\f", "\r", "\r\n", " \t \n ", wideSpaces.join("")]) {
    for (const value of [unit, unit.repeat(3), unit.repeat(500)]) {
      const label = JSON.stringify(value.slice(0, 12)) + " x " + value.length;
      assert.equal(value.trim(), "", label);
      assertPreferenceIgnored(value, label);
      assertHeaderIgnored(value, label);
    }
  }
  // Padding is not content: the same characters around a tag do not hide it.
  for (const unit of wideSpaces) assert.equal(negotiateLocale(unit + "sv-SE" + unit, "en"), "sv", JSON.stringify(unit));
});

test("a value of another type that spells Swedish is still ignored", () => {
  const values: [name: string, value: unknown][] = [["NaN", NaN], ["-0", -0], ["Infinity", Infinity], ["false", false], ["Date", new Date(0)],
    ["RegExp", /sv/], ["Buffer", Buffer.from("sv")], ["Set", new Set(["sv"])], ["nested array", [["sv"]]], ["two tags", ["sv", "en"]],
    ["Intl.Locale", new Intl.Locale("sv-SE")], ["Error", new Error("sv")], ["function", () => "sv"], ["class", class sv {}],
    ["String prototype", Object.create(String.prototype)], ["null prototype", Object.create(null)], ["Promise", Promise.resolve("sv")]];
  for (const [name, value] of values) {
    assertPreferenceIgnored(value, name);
    assertHeaderIgnored(value, name);
  }
});

test("hostile objects are refused without a single operation on them", () => {
  const touched: string[] = [];
  // Every proxy trap reports itself, so any read, write, coercion or call is seen.
  const spyOn = (target: object): object => new Proxy(target, new Proxy({}, {
    get: (_handler, trap) => { touched.push(String(trap)); return undefined; },
  }));
  const explode = (): never => { throw new Error("synthetic: the value was converted"); };
  const thrower = Object.freeze({ toString: explode, valueOf: explode, toJSON: explode, [Symbol.toPrimitive]: explode,
    get length(): number { return explode(); }, get trim(): never { return explode(); }, get split(): never { return explode(); } });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const values: [name: string, value: unknown][] = [["object", spyOn({})], ["array", spyOn(["sv"])], ["function", spyOn(() => "sv")],
    ["boxed", spyOn(new String("sv"))], ["thrower", thrower], ["revoked", revoked.proxy]];
  for (const [name, value] of values) {
    assertPreferenceIgnored(value, name);
    assertHeaderIgnored(value, name);
    assert.equal(negotiateLocale(cast<string>(value), cast<string>(value)), "en", name);
  }
  assert.deepEqual(touched, []);
  // The spy and the thrower do work: one ordinary conversion sets off each of them.
  assert.throws(() => String(thrower), /the value was converted/);
  Reflect.ownKeys(spyOn({}));
  assert.deepEqual(touched, ["ownKeys"]);
});

test("mutable inputs keep their content and get the same answer again", () => {
  const list = ["sv", "en;q=0.5"];
  const boxed = Object.assign(new String("sv-SE"), { note: "kept" });
  const tagged = { language: "sv", nested: { region: "SE" } };
  const pattern = /sv/g;
  pattern.lastIndex = 1;
  for (let round = 0; round < 3; round++) {
    for (const value of [list, boxed, tagged, pattern]) {
      assertPreferenceIgnored(value, "round " + round);
      assertHeaderIgnored(value, "round " + round);
    }
  }
  assert.deepEqual(list, ["sv", "en;q=0.5"]);
  assert.deepEqual([String(boxed), boxed.note, Object.keys(boxed).length], ["sv-SE", "kept", 6]);
  assert.deepEqual(tagged, { language: "sv", nested: { region: "SE" } });
  assert.equal(pattern.lastIndex, 1);
});

test("a valid tag of another language never borrows English or Swedish", () => {
  // The supported language stands in the region, script, extension or private part, or is a near miss.
  const tags = ["es-SV", "de-SV", "es-419", "fi-SE", "se-SE", "smj-SE", "fr-x-sv", "de-x-en-GB", "fr-t-sv", "ja-t-en-us", "da-u-rg-sezzzz",
    "da", "nb", "nn-NO", "no", "is", "fo", "de-AT", "cy-GB", "gd-GB", "ga-IE", "hi-Latn-IN", "ar-001", "zh-Hant-TW", "enm", "ang", "svk", "svm",
    "gsw", "sq", "xx", "xx-YY", "qaa", "tlh", "und-Latn-US", "mul", "zxx", "posix"];
  for (const tag of tags) {
    // Each one is a real tag, so this is about the language and not about bad syntax.
    assert.doesNotThrow(() => new Intl.Locale(tag), tag);
    assertPreferenceIgnored(tag, tag);
    assertHeaderIgnored(tag, tag);
  }
});

test("system locale names and look-alike letters are never repaired", () => {
  const values = ["C", "C.UTF-8", "sv_SE.UTF-8", "sv-SE.UTF-8", "sv.UTF-8", "sv@euro", "sv_SE@euro", "sv:en", "sv|en", "sv SE", "lang=sv", "'sv'", "<sv>",
    "s-v", "sv-S", "sv-SE-", "sv-SE-SE", "sv-SEE", "sv-1", "sv-u", "sv-x", "sv-toolongsubtag", "sv-1996-1996", "sv-a-bb-a-cc", "null", "undefined", "NaN",
    "[object Object]", "%73%76", "sv%00", "../sv", "sv.json", "\u017fv", "\u017fv-SE", "\u0455v", "s\u03bd", "sv\u200b", "\u200esv", "s\u00adv", "sv\u0301",
    "sv\u2010SE", "sv\u2013SE", "sv\u2212SE", "\u{1d42c}\u{1d42f}", "\u{1f1f8}\u{1f1ea}"];
  for (const value of values) {
    assertPreferenceIgnored(value, JSON.stringify(value));
    assertHeaderIgnored(value, JSON.stringify(value));
  }
});

test("every region code resolves to the base language", () => {
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  // Unassigned codes count too: they are still only regions. So "en-SV" is English.
  const regions = [...letters.flatMap(a => letters.map(b => a + b)), ...Array.from({ length: 1000 }, (_, code) => String(code).padStart(3, "0"))];
  assert.equal(regions.length, 1676);
  for (const base of bases) for (const region of regions) assertNames(base + "-" + region, base);
});

test("letter case never changes the language of a region variant", () => {
  const spellings = (tag: string): string[] => [...tag].reduce<string[]>((made, letter) => {
    const forms = letter === "-" ? [letter] : [letter.toLowerCase(), letter.toUpperCase()];
    return made.flatMap(start => forms.map(form => start + form));
  }, [""]);
  assert.ok(spellings("en-gb").includes("EN-gb") && spellings("en-us").includes("EN-us"));
  for (const [tag, language] of [["en-gb", "en"], ["en-us", "en"], ["eng-gb", "en"], ["sv-se", "sv"], ["sv-fi", "sv"], ["swe-ax", "sv"]] as const) {
    const all = spellings(tag);
    assert.equal(new Set(all).size, 2 ** (tag.length - 1), tag);
    for (const spelling of all) assertNames(spelling, language);
  }
});

test("a region variant can replace its base language in any header", () => {
  const variants = { en: ["en-GB", "EN-us", "en-001", "en-Latn-AU", "eng-IE"], sv: ["sv-SE", "SV-fi", "sv-AX", "sv-Latn-SE", "swe-FI"] };
  const weights = ["", ";q=0", ";q=0.3", ";q=0.7", ";q=1"];
  const seen = { en: 0, sv: 0 };
  for (const base of bases) for (const mine of weights) for (const theirs of weights) for (const rest of ["", ",*;q=0.5", ",fr"]) {
    const headers = (tag: string): string[] => [tag + mine + "," + other(base) + theirs + rest, other(base) + theirs + "," + tag + mine + rest];
    const expected = headers(base).map(header => negotiateLocale(null, header));
    for (const locale of expected) seen[locale] += 1;
    for (const variant of variants[base]) {
      assert.deepEqual(headers(variant).map(header => negotiateLocale(null, header)), expected, headers(variant).join(" | "));
    }
  }
  assert.ok(seen.en > 50 && seen.sv > 50, JSON.stringify(seen));
});

test("generated tags: valid ones name their language, broken ones fall back", () => {
  const random = seeded(3901);
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
  // Built from the BCP 47 grammar, so no parser supplies the expected language.
  const valid = (): { tag: string; language: Locale } => {
    const language = pick(bases);
    const tag = [pick(language === "en" ? ["en", "eng"] : ["sv", "swe"]), pick(["", "", "Latn", "Cyrl"]), pick(["", "GB", "SE", "SV", "US", "150"]),
      pick(["", "", "scouse", "1996", "aland"]), pick(["", "", "u-ca-gregory", "u-hc-h12-nu-latn"]), pick(["", "", "x-sv", "x-en-1"])].filter(Boolean).join("-");
    return { tag: pick([tag, tag.toLowerCase(), tag.toUpperCase()]), language };
  };
  // Each edit breaks the grammar for every tag above, so none of these needs a parser either.
  const breaks: ((tag: string) => string)[] = [tag => tag + "-", tag => "-" + tag, tag => tag.slice(0, 2) + "--" + tag.slice(2), tag => tag + "_x",
    tag => tag + ".UTF-8", tag => tag + "-ninechars", tag => tag + "-\u00e5\u00e4", tag => "1" + tag, tag => tag + "/" + tag, tag => tag + "\u200d"];
  const answers = { en: 0, sv: 0 };
  for (let round = 0; round < 4_000; round++) {
    const { tag, language } = valid();
    assertNames(tag, language);
    answers[language] += 1;
    const broken = pick(breaks)(tag);
    assertPreferenceIgnored(broken, JSON.stringify(broken));
    assertHeaderIgnored(broken, JSON.stringify(broken));
  }
  assert.ok(answers.en > 1_500 && answers.sv > 1_500, JSON.stringify(answers));
});

test("answers do not depend on the order of calls", () => {
  const preferences: unknown[] = [undefined, null, "", "\u3000", 0, ["sv"], "fr-FR", "xx", "sv_SE", "en-GB", "EN-us", "sv-FI"];
  const headers: unknown[] = [undefined, null, "", " ", 7, ["sv"], "xx", "es-SV", "sv-SE,en;q=0.9", "en-US,sv;q=0.9", "en-1,".repeat(20) + "sv", "*;q=0.5,en-GB;q=0"];
  const calls = preferences.flatMap(preference => headers.map(header => ({ preference, header })));
  const answer = ({ preference, header }: (typeof calls)[number]): Locale => negotiateLocale(cast<string>(preference), cast<string>(header));
  const first = calls.map(answer);
  assert.deepEqual([...new Set(first)].sort(), ["en", "sv"]);
  const random = seeded(3902);
  for (let round = 0; round < 20; round++) {
    const order = calls.map((_, index) => ({ index, rank: random() })).sort((a, b) => a.rank - b.rank).map(({ index }) => index);
    for (const index of order) assert.equal(answer(calls[index]!), first[index], "call " + index);
  }
});

test("the fallback is a locale that the catalogues can render", () => {
  const id = "alert.graduation.imminent";
  const text = { en: translate(id, {}, "en"), sv: translate(id, {}, "sv") };
  assert.notEqual(text.en, text.sv);
  // The raw value is no catalogue key. Only the negotiated locale is safe to pass on.
  for (const value of [undefined, null, "", "  ", 42, {}, "xx", "sv_SE", "toString", "__proto__", "constructor"]) {
    const locale = negotiateLocale(cast<string>(value), cast<string>(value));
    assert.equal(translate(id, {}, locale), text.en, String(value));
    // An ambient Swedish request does not turn the default into Swedish.
    assert.equal(withLocale("sv", () => translate(id, {}, negotiateLocale(undefined, cast<string>(value)))), text.en, String(value));
  }
  for (const [tag, base] of [["en-GB", "en"], ["EN-us", "en"], ["sv-FI", "sv"], ["SV-ax", "sv"]] as const) {
    assert.throws(() => translate(id, {}, cast<Locale>(tag)), RangeError, tag);
    assert.equal(withLocale(negotiateLocale(tag), () => translate(id)), text[base], tag);
  }
});
