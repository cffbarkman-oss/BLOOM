import assert from "node:assert/strict";
import { test } from "node:test";
import { conservativeContentDecision, type MarkupNode } from "../src/index.js";

// Synthetic text only. The link hold must decide exactly as the plain expressions below, which
// read every start and every label, and must read a long text in linear time. A rule added to
// the policy on purpose is added here too, in the same plain form.
const OLD = [
  /[a-z][a-z0-9+.-]*:\/\/|www\./i,
  /(?<![\p{L}\p{N}-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+(?:\p{L}{2,63}|[xX][nN][-]{2}[A-Za-z0-9-]{0,58}[A-Za-z0-9])(?![\p{L}\p{N}-])/u,
  /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?=[:/])/,
] as const;
const oldDecision = (content: readonly MarkupNode[], structured: boolean): string => {
  const visible = content.map(node => node.text).join("").normalize("NFKC")
    .replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu, "").replace(/[\u3002\uff0e\uff61]/g, ".");
  return content.some(node => node.kind === "link" && !structured) || OLD.some(pattern => pattern.test(visible)) ||
    OLD[1].test(visible.replace(/\p{M}/gu, "")) ? "hold" : "allow";
};
const nodes = (text: string): MarkupNode[] => [{ kind: "text", text }];

/** The expressions the policy really runs, in order, read from an allowed text. */
function livePatterns(): RegExp[] {
  const native = RegExp.prototype.test, seen: RegExp[] = [];
  RegExp.prototype.test = function (this: RegExp, text: string) { seen.push(this); return native.call(this, text); };
  try { assert.equal(conservativeContentDecision(nodes("plain words")).decision, "allow"); }
  finally { RegExp.prototype.test = native; }
  assert.equal(seen.length, OLD.length);
  return seen;
}
const NOW = livePatterns();

function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let v = Math.imul(seed ^ (seed >>> 15), seed | 1);
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

function sameNodes(content: readonly MarkupNode[], structured: boolean): string {
  const expected = oldDecision(content, structured);
  if (conservativeContentDecision(content, structured).decision !== expected) assert.fail("was " + expected + ": " + JSON.stringify(content));
  return expected;
}

/** Same decision, and each expression alone gives the same answer on the raw text. */
function same(text: string): boolean {
  OLD.forEach((pattern, i) => { if (NOW[i]!.test(text) !== pattern.test(text)) assert.fail(NOW[i]!.source + " differs on " + JSON.stringify(text)); });
  return sameNodes(nodes(text), false) === "hold";
}

test("synthetic: every string of up to six link characters is decided as before", () => {
  const alphabet = ["a", "w", "1", "-", ".", ":", "/"];
  let level = [""], held = 0;
  for (let length = 1; length <= 6; length++) {
    level = level.flatMap(head => alphabet.map(tail => head + tail));
    for (const text of level) if (same(text)) held++;
  }
  assert.ok(held > 1000);
});

test("synthetic: each short xn-- tail is decided as before", () => {
  const alphabet = ["x", "N", "-", ".", "1"];
  let level = [""], held = 0, ascii = 0;
  for (let length = 1; length <= 6; length++) {
    level = level.flatMap(head => alphabet.map(tail => head + tail));
    for (const tail of level) {
      if (!same("a." + tail)) continue;
      held++;
      if (/^xN--[xN1-]*$/.test(tail)) ascii++;
    }
  }
  // One character gives three endings; two characters give four times three.
  assert.equal(ascii, 3 + 4 * 3);
  assert.ok(held > 500, "names are covered: " + held);
});

test("synthetic: seeded texts built from link parts, unicode and long runs are decided as before", () => {
  const parts = [
    "a", "Z", "w", "www", "WWW.", "www.", "http", "https://", "x+y-z.1", "1", "9", "-", "+", ".", "..", ":", "/", "//", "://", ":/",
    " ", "\n", "_", "@", "com", "co", "e.g.", "end.Start", "1.2.3.4", "255.255.255.255", "1234", ":80",
    "xn--", "XN--", "xn", "--", ".xn--p1ai", "evil.xn--90ae", "ｘｎ－－", "\u20dd", "\u093f", "डेटा", ".भारत",
    "ö", "é", "e\u0301", "привет", "例え", "中", "٣", "𝐚", "𐐷", "😀", "\ud83d", "\ude00", "K", "\u212a", "\u017f", "ﬁ", "㎭", "㏂", "⒈", "ﷺ",
    "\u200b", "\u200d", "\u00ad", "\ufe0f", "\u3002", "\uff0e", "\uff61", "\uff1a", "\uff0f", "\u2024", "\u2025", "½",
    ...[1, 2, 61, 62, 63, 64, 65].flatMap(n => ["a".repeat(n), "é".repeat(n), "a" + "-".repeat(n), "1".repeat(n)]),
  ];
  const next = random(20261226), pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)]!;
  const kinds = ["text", "strong", "emphasis", "code", "link"] as const;
  let held = 0;
  const total = 20_000;
  for (let i = 0; i < total; i++) {
    const text = Array.from({ length: 1 + Math.floor(next() * 9) }, () => pick(parts)).join("");
    if (same(text)) held++;
    // The same text split over markup nodes, with and without the structured-link exception.
    const at = Math.floor(next() * (text.length + 1)), kind = pick(kinds);
    const split: MarkupNode[] = [{ kind: "text", text: text.slice(0, at) }, kind === "link"
      ? { kind, text: text.slice(at), href: "https://docs.example/" } : { kind, text: text.slice(at) }];
    sameNodes(split, false);
    sameNodes(split, true);
  }
  assert.ok(held > total / 5 && held < total * 4 / 5, "both answers are covered: " + held);
});

test("synthetic: length boundaries and long near misses are decided as before", () => {
  for (const n of [1, 2, 61, 62, 63, 64, 65, 127]) {
    for (const c of ["a", "1", "é", "-", "a-", "a.", "1.", "a1", ".", "w", "ww."]) {
      for (const before of ["", " ", ".", "-", "a", "1", "a."]) for (const after of ["", ".", ".a", ".co", ".co-", ".co1", ".com.", "://", ":/", " ://", "1://", "é://", "/", ":"]) {
        same(before + c.repeat(n) + after);
      }
    }
  }
  for (const n of [0, 1, 2, 57, 58, 59, 60, 61, 64]) {
    for (const start of ["a.xn--", "a.XN--", ".xn--", "a.xn-", "é.xn--", "a".repeat(63) + ".xn--", "a".repeat(64) + ".xn--"]) {
      for (const c of ["a", "1", "-", "é", "a-"]) for (const after of ["", "a", "-", "é", ".", ".a", ".co", "/", ":80"]) same(start + c.repeat(n) + after);
    }
  }
  for (const unit of ["a", "a.", "é", "1.", "a-"]) for (const after of ["", ".co", "://", "1.a"]) same(unit.repeat(3000) + after);
  for (const unit of ["xn--", "a.xn--", "xn--a."]) for (const after of ["", ".co", ".xn--a", ".xn--a-"]) same(unit.repeat(500) + after);
});

// What reaches normalize() decides what sorting the marks can cost.
test("synthetic: normalization never sees a long run of marks, and other text reaches it unchanged", () => {
  const native = String.prototype.normalize, mark = /(?:(?!\p{Default_Ignorable_Code_Point})[\p{M}\uff9e\uff9f]){33}/u;
  const seen = (text: string): string => {
    let input: string | undefined;
    String.prototype.normalize = function (this: string, form?: string) { input = String(this); return native.call(this, form); };
    try { assert.equal(conservativeContentDecision(nodes(text)).decision, "allow"); } finally { String.prototype.normalize = native; }
    return input!;
  };
  for (const run of ["\u0344".repeat(7999) + "\u0327".repeat(8000), "\u0301\u0334".repeat(8000), "\uff9e\u0334".repeat(8000), "\u{1d165}\u0334".repeat(5000)]) {
    assert.ok(mark.test("a" + run));
    const input = seen("a" + run + "b");
    assert.ok(!mark.test(input) && input.startsWith("a" + run.slice(0, 32)) && input.endsWith("b"));
    // The shortest promised run is found wherever it starts.
    for (let at = 0; at < 129; at++) assert.ok(!mark.test(seen(" ".repeat(at) + [...run].slice(0, 191).join("") + "b")), "start " + at);
  }
  const kept = "e" + "\u0301\u0327".repeat(16) + " x" + "\ufe0f".repeat(100) + "\u0301" + "\u200d".repeat(100);
  assert.equal(seen(kept), kept);
});

test("synthetic: long runs of marks around link parts are decided as before", () => {
  const next = random(20261227), pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)]!;
  const parts = ["a", "w", "ww", "www", ".", "a.co", "xn--", "a.xn--p1ai", "a.xn--", "ट", ".भारत", "http", "://", ":", "/", "1", "1.2.3.4", "-", "é", "ǟ", "ß", "か", "ｶ", "\u1100", "\u1161", "\u11a8", "가",
    "\u09c7", "\u{16d63}", "\u{16d67}", "=", "¨", " ", "\u2167", "\u034f", "\ufe0f", "\u200d", "\u00ad", "\ud800"];
  const marks = ["\u0301", "\u0300", "\u0327", "\u0334", "\u0344", "\u0345", "\u0338", "\u0308", "\u3099", "\uff9e", "\uff9f", "\u09be", "\u09c7", "\u0dcf", "\u20dd", "\u{1d165}", "\u05b0", "\u0f71"];
  let held = 0;
  const run = () => {
    if (next() < 0.2) return pick(["\ufe0f", "\u034f"]).repeat(pick([31, 32, 40, 90, 191])) + pick(["", "\u0301"]); // removed signs, then maybe a mark
    const some = [pick(marks), pick(marks), pick(marks)];
    return Array.from({ length: pick([1, 3, 31, 32, 33, 34, 40, 63, 64, 90, 191, 250]) }, () => pick(some)).join("");
  };
  for (let i = 0; i < 20_000; i++) {
    const text = Array.from({ length: 2 + Math.floor(next() * 7) }, () => next() < 0.3 ? run() : pick(parts)).join("");
    if (sameNodes(nodes(text), false) === "hold") held++;
  }
  assert.ok(held > 500, "both answers are covered: " + held);
});

test("the Unicode facts the mark cap rests on hold for every code point of this engine", () => {
  const mark = /^(?!\p{Default_Ignorable_Code_Point})[\p{M}\uff9e\uff9f]$/u, removed = /^[\p{Default_Ignorable_Code_Point}\p{Cf}]$/u;
  const marks = (text: string) => [...text].every(char => mark.test(char) && !removed.test(char));
  const kind = (char: string) => /\p{L}/u.test(char) ? "letter" : /\p{N}/u.test(char) ? "number" : "other";
  // A character is sorted by normalize() when it changes places with a neighbour of another class.
  const sorted = (char: string) => ("\u0345" + char).normalize("NFD") !== "\u0345" + char.normalize("NFD") ||
    (char + "\u0334").normalize("NFD") !== char.normalize("NFD") + "\u0334";
  let composed = 0, sortable = 0;
  for (let code = 0; code <= 0x10ffff; code++) {
    if (code >= 0xd800 && code < 0xe000) continue;
    const char = String.fromCodePoint(code), name = code.toString(16), first = String.fromCodePoint(char.normalize("NFKD").codePointAt(0)!);
    if (mark.test(char)) {
      assert.ok(marks(char.normalize("NFKD")) && marks(char.normalize("NFKC")), name + ": a mark stays a mark");
      assert.equal(char.normalize("NFKC").replace(/\p{M}/gu, ""), "", name + ": removing the marks leaves nothing of it");
    }
    else assert.ok(!sorted(first), name + ": sorting never crosses the end of a run");
    if (sorted(char)) sortable++;
    const pieces = [...char.normalize("NFD")];
    if (pieces.length < 2 || char.normalize("NFC") !== char) continue;
    composed++;
    assert.ok(pieces.length <= 4, name + ": a character takes in at most three marks");
    assert.equal(kind(char), kind(pieces[0]!), name + ": taking in a mark keeps the kind");
    assert.ok(!/[-0-9+.:/]/.test(pieces[0]!) && !removed.test(pieces[0]!) && !removed.test(char), name + ": link signs take in no mark");
    assert.equal(marks(char), marks(pieces[0]!), name);
    if (marks(pieces[0]!)) assert.ok(marks(pieces.join("")), name + ": a mark takes in only marks");
  }
  assert.ok(composed > 10_000 && sortable > 900);
});

/** Steps a plain backtracking matcher takes to search `text`, so that cost is counted, not timed.
 * It reads only the syntax these expressions use and refuses anything else. */
function steps(pattern: RegExp, text: string): number {
  type Next = (at: number) => boolean;
  type Match = (at: number, next: Next) => boolean;
  const chars = pattern.unicode ? [...text] : text.split(""), source = pattern.source;
  let i = 0, count = 0;
  const quantifier = (): [number, number] | null => {
    const found = /^(?:[*+?]|\{(\d+)(?:,(\d+))?\})/.exec(source.slice(i));
    if (!found) return null;
    i += found[0].length;
    assert.ok(source[i] !== "?" && source[i] !== "+", "unsupported quantifier");
    if (found[0] === "*") return [0, Infinity];
    if (found[0] === "+") return [1, Infinity];
    return found[0] === "?" ? [0, 1] : [Number(found[1]), Number(found[2] ?? found[1])];
  };
  const alternatives = (): Match => {
    const options: Match[] = [];
    do {
      const items: Match[] = [];
      while (i < source.length && source[i] !== "|" && source[i] !== ")") items.push(term());
      options.push((at, next) => {
        const run = (k: number, from: number): boolean => k === items.length ? next(from) : items[k]!(from, to => run(k + 1, to));
        return run(0, at);
      });
    } while (source[i] === "|" && ++i);
    return (at, next) => options.some(option => option(at, next));
  };
  const term = (): Match => {
    const group = /^\((\?:|\?=|\?!|\?<!)/.exec(source.slice(i));
    if (group) {
      i += group[0].length;
      const inner = alternatives();
      assert.equal(source[i++], ")");
      if (group[1] === "?=") return (at, next) => inner(at, () => true) && next(at);
      if (group[1] === "?!") return (at, next) => !inner(at, () => true) && next(at);
      // Every lookbehind here is one character wide.
      if (group[1] === "?<!") return (at, next) => !(at > 0 && inner(at - 1, to => to === at)) && next(at);
      const [min, max] = quantifier() ?? [1, 1];
      const loop = (done: number, at: number, next: Next): boolean =>
        (done < max && inner(at, to => to > at && loop(done + 1, to, next))) || (done >= min && next(at));
      return (at, next) => loop(0, at, next);
    }
    const atom = /^(?:\[(?:\\p\{\w+\}|\\.|[^\]\\])+\]|\\p\{\w+\}|\\[d./]|[\w:])/.exec(source.slice(i))?.[0];
    assert.ok(atom, "unsupported syntax: " + source.slice(i));
    i += atom.length;
    const one = new RegExp("^" + atom + "$", pattern.flags), known = new Map<string, boolean>();
    const accepts = (at: number): boolean => {
      count++;
      if (at >= chars.length) return false;
      const char = chars[at]!;
      let answer = known.get(char);
      if (answer === undefined) known.set(char, answer = one.exec(char) !== null);
      return answer;
    };
    const [min, max] = quantifier() ?? [1, 1];
    return (at, next) => {
      let end = at;
      while (end - at < max && accepts(end)) end++;
      for (; end - at >= min; end--) { count++; if (next(end)) return true; }
      return false;
    };
  };
  const whole = alternatives();
  assert.equal(i, source.length);
  let found = false;
  for (let at = 0; at <= chars.length && !found; at++) found = whole(at, () => true);
  assert.equal(found, pattern.test(text), "the counting matcher must agree with the engine");
  return count;
}

test("synthetic: the cost of a long text grows linearly", () => {
  const shapes = ["a", "a.", "1", "1.", "a-", "-", ".", "w", "ww", "www", "a1+", "http:/", "a:", "1.2.3.", "a".repeat(63) + ".", "a".repeat(64) + ".", "é.", "word ",
    "xn--", "a.xn--", "xn--a.", "a.xn--a-", "a.xn--" + "a-".repeat(29)];
  const fill = (unit: string, length: number) => unit.repeat(Math.ceil(length / unit.length)).slice(0, length - 1) + "1";
  const growth = (pattern: RegExp, unit: string) => steps(pattern, fill(unit, 1000)) / steps(pattern, fill(unit, 250));
  for (const pattern of NOW) for (const unit of shapes) {
    const ratio = growth(pattern, unit);
    assert.ok(ratio < 5, pattern.source + " on " + JSON.stringify(unit) + " grew " + ratio.toFixed(1) + "x for 4x the text");
  }
  // The count does see the cost that was removed.
  assert.ok(growth(OLD[0], "a") > 12);
  assert.ok(growth(OLD[1], "a.") > 12);
});
