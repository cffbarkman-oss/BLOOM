// Synthetic, offline checks for the Accept-Language parser: the same answer as the
// previous parser for every header, and a bounded amount of matching work. No clocks.
import assert from "node:assert/strict";
import { test } from "node:test";
import { negotiateLocale, type Locale } from "../src/index.js";

/** The range pattern before 10wh-accept-language, kept as the reference. */
const OLD_RANGE = /^[ \t]*([A-Za-z0-9-]+|\*)[ \t]*(?:;[ \t]*q[ \t]*=[ \t]*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?[ \t]*$/i;

/** Reference: a copy of the previous parser, header part only. */
function oldParser(header: string): Locale {
  if (header.length > 4096) return "en";
  const language = (tag: string): Locale | undefined => {
    if (tag.length > 100) return undefined;
    try {
      const found = new Intl.Locale(tag).language;
      return found === "en" || found === "sv" ? found : undefined;
    } catch { return undefined; }
  };
  const explicit = new Map<Locale, { quality: number; index: number }>();
  let wildcard: { quality: number; index: number } | undefined;
  for (const [index, entry] of header.split(",").entries()) {
    const match = OLD_RANGE.exec(entry);
    if (!match) continue;
    const next = { quality: match[2] === undefined ? 1 : Number(match[2]), index };
    if (match[1] === "*") {
      if (wildcard === undefined || next.quality > wildcard.quality) wildcard = next;
    } else {
      const found = language(match[1]!);
      const previous = found === undefined ? undefined : explicit.get(found);
      if (found !== undefined && (previous === undefined || next.quality > previous.quality)) explicit.set(found, next);
    }
  }
  const ranked = (["en", "sv"] as const).flatMap(locale => {
    const found = explicit.get(locale) ?? wildcard;
    return found === undefined || found.quality === 0 ? [] : [{ locale, ...found }];
  }).sort((a, b) => b.quality - a.quality || a.index - b.index);
  return ranked[0]?.locale ?? "en";
}

/** Every pattern the real parser runs on a header, with the text it runs it on. */
function patternsUsed(header: string): { pattern: RegExp; text: string }[] {
  const used: { pattern: RegExp; text: string }[] = [];
  const original = RegExp.prototype.exec;
  RegExp.prototype.exec = function (this: RegExp, text: string) {
    used.push({ pattern: this, text });
    return original.call(this, text);
  };
  try { negotiateLocale(null, header); } finally { RegExp.prototype.exec = original; }
  return used;
}

type Next = (at: number) => boolean;
type Node = (at: number, next: Next) => boolean;

/** Counts the steps a backtracking engine needs. Knows only the syntax these patterns
 * use, and throws on anything else, so a rewritten pattern cannot go unmeasured. */
function matchWork(pattern: RegExp, text: string): { matched: boolean; steps: number } {
  assert.equal(pattern.flags, "i");
  const source = pattern.source;
  let steps = 0;
  let pos = 0;
  const quantifier = (): [number, number] => {
    const found = /^(?:[*+?]|\{(\d+),(\d+)\})/.exec(source.slice(pos));
    if (!found) return [1, 1];
    pos += found[0].length;
    if (found[0] === "*") return [0, Infinity];
    if (found[0] === "+") return [1, Infinity];
    return found[0] === "?" ? [0, 1] : [Number(found[1]), Number(found[2])];
  };
  function alternatives(): Node {
    const branches = [sequence()];
    while (source[pos] === "|") { pos += 1; branches.push(sequence()); }
    return (at, next) => branches.some(branch => branch(at, next));
  }
  function sequence(): Node {
    const parts: Node[] = [];
    while (pos < source.length && source[pos] !== "|" && source[pos] !== ")") parts.push(part());
    return (at, next) => {
      const run = (index: number, from: number): boolean =>
        index === parts.length ? next(from) : parts[index]!(from, to => run(index + 1, to));
      return run(0, at);
    };
  }
  function part(): Node {
    if (source[pos] === "^") { pos += 1; return (at, next) => at === 0 && next(at); }
    if (source[pos] === "$") { pos += 1; return (at, next) => at === text.length && next(at); }
    if (source[pos] === "(") {
      pos += source.startsWith("(?:", pos) ? 3 : 1;
      const inner = alternatives();
      assert.equal(source[pos], ")");
      pos += 1;
      const [min, max] = quantifier();
      assert.ok(max === 1, "repeated groups are not modelled");
      return (at, next) => { steps += 1; return inner(at, next) || (min === 0 && next(at)); };
    }
    const atom = /^(?:\[(?!\^)(?:\\t|[^\]\\])+\]|\\[d.*]|[;=\w])/.exec(source.slice(pos));
    assert.ok(atom, "pattern syntax not modelled at " + source.slice(pos));
    pos += atom[0].length;
    const accepts = new RegExp("^" + atom[0] + "$", "i");
    const [min, max] = quantifier();
    return (at, next) => {
      let count = 0;
      while (count < max && at + count < text.length && accepts.test(text[at + count]!)) { count += 1; steps += 1; }
      for (; count >= min; count -= 1) { steps += 1; if (next(at + count)) return true; }
      return false;
    };
  }
  const root = alternatives();
  assert.equal(pos, source.length);
  return { matched: root(0, () => true), steps };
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

const spaces = (count: number): string => " ".repeat(count);
/** Longest headers the parser accepts (4,096 characters), each stressing one white space position. */
const hostile = [
  "a" + spaces(4094) + "b", "a" + "\t".repeat(4094) + "b", "a" + " \t".repeat(2047) + "b", spaces(4095) + "!",
  "*" + spaces(4094) + "*", "a".repeat(4095) + "!", "a" + spaces(2040) + ";q=1" + spaces(2040) + "b",
  "a;" + spaces(4090) + "x", "a;q" + spaces(4090) + "x", "a;q=" + spaces(4090) + "x", "a;q=1.000" + spaces(4080) + "x",
  spaces(800) + "a" + spaces(800) + ";" + spaces(800) + "q" + spaces(800) + "=" + spaces(800) + "2",
  ("a" + spaces(62) + "b,").repeat(63), "sv" + spaces(4094), spaces(4094) + "sv",
  "sv" + spaces(2040) + ";q=1" + spaces(2040), "en;q=0.5,sv" + spaces(4000) + ";q=0.6",
];

test("random headers: same language as the previous parser", () => {
  const random = seeded(1002);
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
  const tokens = ["en", "sv", "en-US", "sv-SE", "EN", "swe", "eng", "fr", "a", "*", "-", "x_y", " ", "  ", "\t", " \t ",
    ";", ";q=", "; Q = ", "q", "=", "0", "1", "0.8", "0.", "1.", "0.123", "1.000", "1.001", "0.1234", ".5", "2",
    ",", ",", ",", "\n", "\v", "\u00a0", "\u2003", "\ufeff", ";level=1", "\u017f\u212a"];
  const space = (): string => pick(["", "", " ", "\t", "   ", " \t \t", spaces(40), "\u00a0", "\n"]);
  const quality = (): string => pick(["0", "0.0", "0.000", "0.001", "0.5", "0.9", "0.999", "1", "1.", "1.000", "1.001", "0.1234", ""]);
  const seen = { en: 0, sv: 0 };
  for (let round = 0; round < 60_000; round++) {
    const header = round % 2 === 0
      ? Array.from({ length: Math.floor(random() * 14) }, () => pick(tokens)).join("")
      : Array.from({ length: 1 + Math.floor(random() * 5) }, () => space() + pick(["en", "sv", "sv-SE", "en-GB", "fr", "*", "a"]) + space() +
        (random() < 0.7 ? ";" + space() + pick(["q", "Q"]) + space() + "=" + space() + quality() + space() : "")).join(",");
    const expected = oldParser(header);
    assert.equal(negotiateLocale(null, header), expected, JSON.stringify(header));
    seen[expected] += 1;
  }
  // Swedish is never a fallback, so these are real choices.
  assert.ok(seen.sv > 5_000 && seen.en > 5_000, JSON.stringify(seen));
  for (const header of [...hostile, "sv" + spaces(4095)]) assert.equal(negotiateLocale(null, header), oldParser(header));
});

test("every white space placement matches like the previous pattern", () => {
  const pattern = patternsUsed("sv")[0]!.pattern;
  const gaps = ["", " ", "\t ", "\u00a0", "\n"];
  let matched = 0;
  for (const a of gaps) for (const b of gaps) for (const c of gaps) for (const d of gaps) for (const e of gaps) for (const f of gaps) {
    for (const text of [a + "sv" + b + ";" + c + "q" + d + "=" + e + "0.5" + f, a + "*" + b + ";" + c + "Q" + d + "=" + e + "1.000" + f,
      a + "sv" + b + c + "en" + d, a + "sv" + b + f, a + "sv" + b + ";" + c, a + "sv" + b + ";" + c + "q" + d + "=" + e + "1.5" + f]) {
      const before = OLD_RANGE.exec(text);
      const after = pattern.exec(text);
      assert.deepEqual(after && [...after], before && [...before], JSON.stringify(text));
      if (before) matched += 1;
    }
  }
  assert.ok(matched > 1_000);
});

test("matching work is linear in the header length", () => {
  for (const header of hostile) {
    assert.ok(header.length <= 4096);
    const used = patternsUsed(header);
    assert.ok(used.length > 0, "the parser no longer uses a pattern: replace this work count");
    let steps = 0;
    for (const { pattern, text } of used) {
      const work = matchWork(pattern, text);
      assert.equal(work.matched, pattern.test(text));
      steps += work.steps;
    }
    assert.ok(steps <= 8 * header.length + 64, steps + " steps for " + JSON.stringify(header.slice(0, 20)));
  }
  // The counter does see the old problem: about n * n / 2 steps.
  assert.ok(matchWork(OLD_RANGE, hostile[0]!).steps > 8_000_000);
});

/** The longest header made of distinct tags that the parser accepts. */
function fill(tag: (index: number) => string): string {
  let header = "";
  for (let index = 0; ; index++) {
    const longer = header + tag(index) + ",";
    if (longer.length > 4096) return header;
    header = longer;
  }
}
const name = (index: number): string => (index + 36).toString(36);
/** Sixteen better tags use up the direct lookups, so the next tag meets the cheap check. */
const afterDirect = (tag: string): string => "1,".repeat(16) + tag + ";q=0.5,en;q=0.1";

/** Subtags with a meaning somewhere in the tag grammar, and some with none. */
const subtags = ["u", "t", "x", "a", "z", "1", "aa", "bb", "ca", "gb", "0a", "a0", "m0", "00", "abc", "123", "12a", "latn", "1996", "a1aa",
  "posix", "abcde", "abcdefgh", "abcdefghi", "en", "lvariant", ""];

test("single odd tags: same language as the previous parser", () => {
  const random = seeded(1003);
  const seen = { en: 0, sv: 0 };
  const compare = (tag: string): void => {
    const expected = oldParser(afterDirect(tag));
    assert.equal(negotiateLocale(null, afterDirect(tag)), expected, tag);
    seen[expected] += 1;
  };
  for (const tag of ["sv", "SV", "swe", "Swe-SE", "sve", "s", "svx", "swe1", "sv-", "sv--se", "sv-latn", "sv-se", "sv-752", "sv-latn-se-1996",
    "sv-se-latn", "sv-1996-1996", "sv-1996-abcde-1996", "sv-a", "sv-a-b", "sv-a-bb", "sv-a-bb-a-cc", "sv-a-bb-b-cc", "sv-x", "sv-x-a",
    "sv-x-a-a", "sv-x-abcdefghi", "sv-x-lvariant", "sv-x-lvariant-1996", "sv-x-lvariant-1996-a", "sv-t", "sv-t-aa", "sv-t-abcd", "sv-t-m0",
    "sv-t-m0-abc", "sv-t-m0-ab", "sv-t-aa-m0-abc", "sv-t-aa-posix", "sv-t-aa-posix-1996", "sv-t-aa-1996-1996", "sv-u", "sv-u-abc", "sv-u-a0",
    "sv-u-abc-a0", "sv-u-ca-a0", "sv-u-ca-ca", "sv-u-ca-ca-a0", "sv-u-ca-ca-bb-a0", "sv-u-ca-ca-bb-bb-a0", "sv-u-ca-abc-a0", "sv-u-ca-t-aa",
    "sv-a-" + "bb-".repeat(30) + "bb", "sv-a-" + "bb-".repeat(31) + "bb", "sv-a-" + "bb-".repeat(31) + "bbb"]) compare(tag);
  for (let round = 0; round < 3_000; round++) {
    let tag = random() < 0.7 ? "sv" : "swe";
    for (let left = 1 + Math.floor(random() * 5); left > 0; left--) tag += "-" + subtags[Math.floor(random() * subtags.length)];
    compare(tag);
  }
  assert.ok(seen.sv > 500 && seen.en > 500, JSON.stringify(seen));
});

test("headers with thousands of tags: same language as the previous parser", () => {
  const random = seeded(1004);
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
  const seen = { en: 0, sv: 0 };
  let most = 0;
  for (let round = 0; round < 200; round++) {
    // Few supported tags, so the choice often depends on one tag deep in the header.
    const supported = pick([0, 0.002, 0.02, 0.5]);
    const weighted = pick([0, 0.1, 0.9]);
    const limit = pick([200, 1_000, 4_096]);
    let header = "";
    for (;;) {
      const odd = pick(["en", "sv", "eng", "swe"]) + "-" + pick(subtags) + "-" + pick(subtags);
      const next = (random() < supported ? pick(["en", "sv", "sv-SE", "en-GB", "swe", "ENG", odd])
        : pick(["a", "b", "1", "fr", "de", "en-1", "sv-a", "sv-u-a0", "x", random() < 0.05 ? "*" : "nb"])) +
        (random() < weighted ? ";q=" + pick(["0", "0.1", "0.5", "0.55", "0.999", "1", "2"]) : "") + ",";
      if (header.length + next.length > limit) break;
      header += next;
    }
    const expected = oldParser(header);
    assert.equal(negotiateLocale(null, header), expected, JSON.stringify(header));
    seen[expected] += 1;
    most = Math.max(most, header.split(",").length);
  }
  assert.ok(most > 1_000 && seen.sv > 25 && seen.en > 25, JSON.stringify({ most, ...seen }));
});

test("the number of locale lookups does not grow with the header", () => {
  const headers = [fill(() => "a"), fill(name), fill(index => "en-" + index.toString(36)), fill(index => "sv-a-" + name(index)),
    fill(index => "en-u-a" + index % 10 + "-" + name(index)), fill(index => "en-t-aa-posix-a-" + name(index)),
    fill(index => "en-1996-1996-a-" + name(index)), fill(index => "en-a-bb-a-" + name(index)), fill(index => "en-t-" + name(index) + "-m0"),
    Array.from({ length: 372 }, (_, index) => "en;q=0." + String(index + 1).padStart(3, "0")).join(","),
    fill(index => (index % 2 ? "sv-" : "en-") + name(index) + "-"), 
    fill(index => "en-a-" + name(index) + "-x"), fill(index => "en-x-" + name(index) + "-"), fill(index => "en-u-aa-aa-bb-a0-" + name(index)),
    fill(index => "en-x-" + "a-".repeat(60) + index), "en-x-" + "a-".repeat(2_000) + "a"];
  const original = Intl.Locale;
  const holder: { Locale: typeof Intl.Locale } = Intl;
  for (const header of headers) {
    const expected = oldParser(header);
    let lookups = 0;
    holder.Locale = new Proxy(original, { construct(target, args: [string]) { lookups += 1; return new target(...args); } });
    let used: { pattern: RegExp; text: string }[];
    try {
      assert.equal(negotiateLocale(null, header), expected);
      const counted = lookups;
      used = patternsUsed(header);
      lookups = counted;
    } finally { holder.Locale = original; }
    // Sixteen direct lookups, then at most one that succeeds for each language.
    assert.ok(lookups <= 18, lookups + " lookups for " + header.slice(0, 30));
    // The cheap check looks at each subtag a fixed number of times.
    assert.ok(used.length <= 3 * header.length, used.length + " pattern uses for " + header.slice(0, 30));
  }
});
