// Blank launch symbols and malformed merge options. Every fixture below is made up, never chain data.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { labelsFromLaunches, mergeEntityLabels, type LabelRecord, type LaunchRecord } from "../src/index.js";
import { auditLaunchTradeLabels } from "../src/provenance-audit.js";

const CREATOR = "C".repeat(32);
const MINT = "M".repeat(32);
const PLAIN = "creator of MMMMMM...";
const SEED = 20261228;

/** Every code point that ECMAScript counts as white space or a line terminator. */
const WHITESPACE = [
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006,
  0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
].map((code) => String.fromCodePoint(code));

function launch(fields: Record<string, unknown> = {}): LaunchRecord {
  return { mint: MINT, creator: CREATOR, observedAt: 90, ...fields } as unknown as LaunchRecord;
}

function labelFor(symbol: unknown): string {
  return labelsFromLaunches([launch({ symbol })])[0]!.label;
}

/** Runs the merge on one good claim with options that TypeScript would refuse. */
function mergeWith(options: unknown): ReturnType<typeof mergeEntityLabels> {
  return mergeEntityLabels(labelsFromLaunches([launch()]), options as { now?: number });
}

// ---- symbols --------------------------------------------------------------------------------------

test("a missing, null, empty or whitespace symbol gives the same record as no symbol", () => {
  const without = labelsFromLaunches([launch()]);
  assert.deepStrictEqual(without, [{
    address: CREATOR, label: PLAIN, kind: "creator", source: "launch-index", confidence: 1, observedAt: 90, evidence: "mint:" + MINT,
  }]);
  const blanks: unknown[] = [undefined, null, "", "   ", " \t\r\n ", WHITESPACE.join(""), ...WHITESPACE];
  for (const symbol of blanks) {
    assert.deepStrictEqual(labelsFromLaunches([launch({ symbol })]), without, "symbol " + JSON.stringify(symbol));
  }
  // The launch index stores JSON, where a provider's missing symbol arrives as null.
  const parsed = JSON.parse(JSON.stringify([launch({ symbol: null }), launch({ symbol: "" })])) as LaunchRecord[];
  assert.deepStrictEqual(labelsFromLaunches(parsed), [...without, ...without]);
});

test("any other symbol is written exactly as given", () => {
  const written = [
    "SYN", " SYN ", "\tSYN\n", "A B", "null", "undefined", "0", "()", ")", "$1", "\u200b", "e\u0301", "\u{1f415}", "\ud83d",
    "x".repeat(5_000),
  ];
  for (const symbol of written) assert.equal(labelFor(symbol), PLAIN + " (" + symbol + ")");
  // Untyped values that JSON can hold keep their text: zero and false are not "absent".
  assert.equal(labelFor(0), PLAIN + " (0)");
  assert.equal(labelFor(false), PLAIN + " (false)");
  assert.equal(labelFor(42), PLAIN + " (42)");
  // An empty JSON list has no text at all, so it cannot bring the empty brackets back.
  assert.equal(labelFor([]), PLAIN);
});

test("the suffix appears for exactly those symbols that hold more than white space", () => {
  let blank = 0;
  let shown = 0;
  const character = fc.oneof(fc.constantFrom(...WHITESPACE), fc.constantFrom(...WHITESPACE), fc.constantFrom("S", "(", ")", "\u200b"));
  fc.assert(fc.property(fc.array(character, { maxLength: 4 }), (characters) => {
    const symbol = characters.join("");
    // The oracle looks for a character outside the list above; it never trims.
    const named = characters.some((one) => !WHITESPACE.includes(one));
    if (named) shown += 1;
    else blank += 1;
    assert.equal(labelFor(symbol), named ? PLAIN + " (" + symbol + ")" : PLAIN);
  }), { seed: SEED, numRuns: 500 });
  assert.ok(blank >= 50 && shown >= 50, blank + " blank and " + shown + " shown symbols");
});

test("a symbol is read once, so the check and the text see one value", () => {
  let reads = 0;
  const shifting = {
    mint: MINT,
    creator: CREATOR,
    observedAt: 90,
    get symbol(): string {
      reads += 1;
      return reads === 1 ? "SYN" : "";
    },
  };
  assert.equal(labelsFromLaunches([shifting])[0]!.label, PLAIN + " (SYN)");
  assert.equal(reads, 1);
});

test("sightings of one launch with different blank symbols become one claim", () => {
  const symbols = [undefined, null, "", " ", "\u00a0"];
  const merged = mergeEntityLabels(labelsFromLaunches([launch(), ...symbols.map((symbol) => launch({ symbol }))]), { now: 100 });
  assert.deepEqual(merged.rejected, []);
  assert.equal(merged.coverage.acceptedRows, 1);
  assert.equal(merged.coverage.duplicateRows, symbols.length);
  // A text such as "(null)" would stand here as a rival label of the same mint.
  assert.deepEqual(merged.entities[0]!.conflicts, []);
  assert.deepEqual(merged.entities[0]!.arkham.labels, [{ label: PLAIN, tag: "creator", confidence: 1, sources: ["launch-index"] }]);
});

test("the provenance audit backs a claim derived from a blank symbol", () => {
  for (const symbol of [undefined, null, "", "  "]) {
    const labels = labelsFromLaunches([launch({ symbol })]);
    const audit = auditLaunchTradeLabels({ launches: [launch()], labels, now: 100 });
    assert.deepEqual(audit.refused, [], "symbol " + JSON.stringify(symbol));
    assert.equal(audit.status, "conformant");
    assert.equal(audit.coverage.acceptedClaims, 1);
    assert.equal(audit.coverage.duplicateClaims, 1);
  }
  // A claim that does name a symbol still needs a launch that carries it.
  const named = auditLaunchTradeLabels({ launches: [launch()], labels: labelsFromLaunches([launch({ symbol: "SYN" })]), now: 100 });
  assert.deepEqual(named.refused.map((row) => [row.input, row.index, row.errors.map((error) => error.code)]), [
    ["labels", 0, ["unbacked-launch-claim"]],
  ]);
});

// ---- merge options --------------------------------------------------------------------------------

test("options that are not a plain object throw the TypeError of other malformed options", () => {
  class Settings {
    now = 100;
  }
  const refused: Array<[string, unknown]> = [
    ["an empty array", []],
    ["an array holding options", [{ now: 100 }]],
    ["an array with a clock property", Object.assign([], { now: 100 })],
    ["an array posing as a plain object", Object.setPrototypeOf([], Object.prototype)],
    ["an array without a prototype", Object.setPrototypeOf([], null)],
    ["a proxied array", new Proxy([], {})],
    ["a typed array", new Uint8Array(2)],
    ["a Map", new Map([["now", 100]])],
    ["a Date", new Date(100_000)],
    ["a boxed number", Object(100)],
    ["a class instance", new Settings()],
    ["an object that inherits its clock", Object.create({ now: 100 })],
    ["null", null],
    ["a string", "now"],
    ["a function", () => 100],
  ];
  for (const [what, options] of refused) {
    assert.throws(() => mergeWith(options), (error: unknown) => {
      assert.ok(error instanceof Error, what);
      assert.equal(error.constructor, TypeError, what);
      assert.match(error.message, /^mergeEntityLabels: options must be an object/, what);
      return true;
    }, what);
  }
});

test("refused options stop the merge before any record is read", () => {
  let reads = 0;
  const watched = {
    get address(): string {
      reads += 1;
      return CREATOR;
    },
  } as unknown as LabelRecord;
  assert.throws(() => mergeEntityLabels([watched], [] as { now?: number }), TypeError);
  assert.equal(reads, 0);
  mergeEntityLabels([watched], {});
  assert.equal(reads, 1, "the counter does see a read");
});

test("plain options objects are read, and absent options mean no clock", () => {
  const clock = { now: 100, ttlSeconds: 5 };
  const bare = Object.assign(Object.create(null), clock) as typeof clock;
  for (const options of [clock, bare, Object.freeze({ ...clock }), JSON.parse(JSON.stringify(clock)), structuredClone(clock)]) {
    // Observed at 90, ten seconds before the clock and outside the five second window.
    assert.equal(mergeWith(options).entities[0]!.freshness, "stale");
  }
  assert.equal(mergeWith({ now: 100 }).entities[0]!.freshness, "fresh");
  for (const options of [undefined, {}, Object.create(null), { now: undefined, ttlSeconds: undefined }]) {
    assert.equal(mergeWith(options).entities[0]!.freshness, "unknown");
  }
});
