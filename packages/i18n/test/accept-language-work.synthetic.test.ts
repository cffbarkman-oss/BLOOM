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
