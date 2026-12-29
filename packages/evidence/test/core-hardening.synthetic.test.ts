import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import fc from "fast-check";
import {
  copyNeutral, coverage, createEvidenceBundle, DEFAULT_FRESHNESS_POLICY, evidence, isComplete,
  loadFreshnessPolicy, mapInput, modelCardFor, neutralText, renderPlain, researchGrade, serializeBundle,
  UNKNOWN_PROVENANCE, type Confidence, type Context, type Evidence, type Input,
} from "../src/index.js";

const subject = { kind: "token", mint: "synthetic-mint" } as const;
const status = DEFAULT_FRESHNESS_POLICY.status;
const run = { numRuns: 200, seed: 51001 };
const count = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });
const optionalCount = fc.option(count, { nil: null });
const counts = fc.tuple(optionalCount, optionalCount).map(([a, b]) =>
  a !== null && b !== null && a > b ? { examined: b, total: a } : { examined: a, total: b });
const context = fc.record({
  source: fc.option(fc.integer().map(n => "synthetic-source-" + n), { nil: null }),
  observedAt: fc.option(fc.integer({ min: 0, max: 10_000 }), { nil: null }),
  coverage: counts,
  confidence: fc.option(fc.oneof(
    fc.record({ basis: fc.constant("heuristic" as const), level: fc.constantFrom("low" as const, "medium" as const, "high" as const) }),
    fc.record({ basis: fc.constant("source-reported" as const), score: fc.integer({ min: 0, max: 100 }).map(n => n / 100) }),
  ), { nil: null }),
});
const reading = fc.oneof(fc.bigInt({ min: -(2n ** 64n), max: 2n ** 64n }), fc.boolean(), fc.integer());
const input: fc.Arbitrary<Input<bigint | boolean | number>> = fc.oneof(
  fc.constant({ state: "unknown" as const }), fc.constant({ state: "unavailable" as const }),
  fc.record({ state: fc.constant("observed" as const), value: reading }),
);

test("coverage validates an explicit population pair and accounts for unknown counts", () => {
  fc.assert(fc.property(counts, ({ examined, total }) => {
    const out = coverage(examined, total);
    assert.deepEqual(out, { examined, total });
    assert.ok(Object.isFrozen(out));
    assert.equal(isComplete(out), examined !== null && total !== null && total > 0 && examined === total);
  }), run);
  // Zero of zero stays a valid count pair, but nothing was examined, so it is not a full check.
  assert.deepEqual(coverage(0, 0), { examined: 0, total: 0 });
  assert.equal(isComplete(coverage(0, 0)), false);
  assert.equal(isComplete(coverage(-0, -0)), false);
  assert.equal(isComplete(coverage(1, 1)), true);
  assert.equal(isComplete(coverage(0, 1)), false);
  assert.equal(isComplete(coverage(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)), true);
  assert.equal(isComplete(coverage(Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER)), false);
  for (const [examined, total] of [[0, null], [null, 0], [null, null]] as const) {
    assert.equal(isComplete(coverage(examined, total)), false);
  }
  fc.assert(fc.property(fc.integer({ min: 0, max: 100_000 }), n => {
    assert.throws(() => coverage(n + 1, n), RangeError);
    for (const invalid of [-(n + 1), n + 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => coverage(invalid, null), RangeError);
      assert.throws(() => coverage(null, invalid), RangeError);
    }
  }), { ...run, seed: 51002 });
});

test("evidence preserves supplied provenance, scoped counts, absent states and claim confidence", () => {
  fc.assert(fc.property(input, context, fc.constantFrom("fact" as const, "risk" as const, "interpretation" as const),
    (sample, metadata, kind) => {
      const value = evidence(kind, "synthetic-reading", sample, metadata);
      assert.equal(value.kind, kind);
      assert.equal(value.state, sample.state);
      assert.equal(value.value, sample.state === "observed" ? sample.value : null);
      assert.equal(value.source, metadata.source);
      assert.equal(value.observedAt, metadata.observedAt);
      assert.deepEqual(value.coverage, metadata.coverage);
      assert.deepEqual(value.confidence, sample.state === "observed" && metadata.confidence !== null
        ? { ...metadata.confidence } : null);
      assert.equal(value.method, "synthetic-reading");
      assert.equal(value.modelCard, null);
      assert.ok(Object.isFrozen(value));
      assert.ok(Object.isFrozen(value.coverage));
    }), { ...run, seed: 51003 });
});

test("mapInput preserves missing states and never invokes a projection for absent values", () => {
  fc.assert(fc.property(input, fc.boolean(), (sample, omit) => {
    let calls = 0;
    const mapped = mapInput(sample, value => {
      calls++;
      return omit ? null : { synthetic: true, value };
    });
    assert.equal(calls, sample.state === "observed" ? 1 : 0);
    if (sample.state !== "observed") assert.deepEqual(mapped, { state: sample.state });
    else if (omit) assert.deepEqual(mapped, { state: "unknown" });
    else assert.deepEqual(mapped, { state: "observed", value: { synthetic: true, value: sample.value } });
  }), { ...run, seed: 51004 });
});

test("evidence snapshots detach recursively and preserve exact synthetic base units", () => {
  fc.assert(fc.property(fc.array(reading, { maxLength: 12 }), values => {
    const record = { synthetic: true, nested: [{ values: values.slice() }] };
    const copied = copyNeutral(record);
    const out = evidence("fact", "synthetic-reading", { state: "observed", value: record });
    record.nested[0]!.values.push(999n);
    record.nested.push({ values: [] });
    const original = { synthetic: true, nested: [{ values }] };
    assert.deepEqual(copied, original);
    assert.deepEqual(out.value, original);
    assert.ok(Object.isFrozen(copied.nested[0]!.values));
    assert.ok(Object.isFrozen(copied.nested[0]!));
    assert.ok(Object.isFrozen(copied.nested));
  }), { ...run, seed: 51005 });
});

test("recursive plain data requires populated array positions", () => {
  fc.assert(fc.property(fc.integer({ min: 2, max: 20 }), length => {
    const unfinished = new Array<number>(length);
    unfinished[0] = 7;
    assert.throws(() => copyNeutral(unfinished), TypeError);
    const result = evidence("fact", "synthetic-reading", { state: "observed", value: unfinished });
    assert.equal(result.state, "unavailable");
    assert.equal(result.value, null);
  }), { ...run, seed: 51006 });
});

test("confidence validates the declared basis, level and finite range", () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 10_000 }), n => {
    for (const confidence of [
      { basis: "source-reported", score: -n },
      { basis: "source-reported", score: 1 + n },
      { basis: "source-reported", score: NaN },
      { basis: "heuristic", level: "unspecified" },
      { basis: "other", score: 0.5 },
    ]) {
      const metadata: Context = { ...UNKNOWN_PROVENANCE, confidence: confidence as Confidence };
      assert.throws(() => evidence("fact", "synthetic-reading", { state: "observed", value: 0 }, metadata));
    }
  }), { ...run, seed: 51007 });
  for (const observedAt of [-1, NaN, Infinity]) {
    assert.throws(() => evidence("fact", "synthetic-reading", { state: "observed", value: 0 },
      { ...UNKNOWN_PROVENANCE, observedAt }), RangeError);
  }
});

test("evidence treats absent, non-plain and non-finite observations as absent or unavailable", () => {
  for (const value of [null, undefined]) {
    assert.equal(evidence("fact", "synthetic-reading", { state: "observed", value }).state, "unknown");
  }
  for (const value of [Infinity, NaN, new Date(0), new Set([1]), () => 1, Symbol("sample")]) {
    assert.equal(evidence("fact", "synthetic-reading", { state: "observed", value }).state, "unavailable");
  }
  const phrase = "synthetic-observation-".repeat(4_000);
  assert.equal(copyNeutral(phrase), phrase, "no undeclared text-length limit");
  for (const value of ["", "  ", "one\ntwo", "one\u0000two"]) assert.equal(neutralText(value), false);
  const rejected = evidence("fact", "", { state: "unknown" }, { ...UNKNOWN_PROVENANCE, source: " " });
  assert.equal(rejected.source, null);
  assert.equal(rejected.method, "method not disclosed");
});

test("wording policy recognizes prohibited vocabulary and its compatibility-normalized forms", () => {
  const term = fc.constantFrom("safe", "clean", "trusted", "scam");
  fc.assert(fc.property(term, fc.boolean(), fc.boolean(), (word, upper, fullwidth) => {
    const lexical = upper ? word.toUpperCase() : word;
    const display = fullwidth ? [...lexical].map(c => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join("") : lexical;
    assert.equal(neutralText(display), false);
    const entry = evidence("risk", "synthetic-reading", { state: "observed", value: { synthetic: true, description: display } },
      { ...UNKNOWN_PROVENANCE, source: display });
    assert.equal(entry.state, "unavailable");
    assert.equal(entry.value, null);
    assert.equal(entry.source, null);
    const bundle = createEvidenceBundle(subject, [entry], 0);
    for (const rendered of [renderPlain(bundle), serializeBundle(bundle)]) {
      assert.doesNotMatch(rendered.normalize("NFKC"), /safe|clean|trusted|scam/i);
    }
  }), { ...run, seed: 51008 });
});

// Each of these draws nothing where it stands.
const invisibleMarks: Readonly<Record<string, string>> = {
  "soft hyphen": "\u00ad", "grapheme joiner": "\u034f", "Mongolian vowel separator": "\u180e", "zero-width space": "\u200b",
  "zero-width non-joiner": "\u200c", "zero-width joiner": "\u200d", "word joiner": "\u2060", "blank braille": "\u2800",
  "Hangul filler": "\u3164", "variation selector": "\ufe0f", "byte order mark": "\ufeff",
};
// Each of these breaks or reorders the text around it.
const disruptiveMarks: Readonly<Record<string, string>> = {
  "next line": "\u0085", "C1 control sequence": "\u009b", "line separator": "\u2028", "paragraph separator": "\u2029",
  "Arabic letter mark": "\u061c", "left-to-right mark": "\u200e", "right-to-left mark": "\u200f",
  "right-to-left override": "\u202e", "left-to-right isolate": "\u2066", "pop isolate": "\u2069",
};
/** Refused wherever wording can sit: value, nested value, field name, source and method. */
function assertRefused(text: string, name: string): void {
  assert.equal(neutralText(text), false, name);
  assert.throws(() => copyNeutral({ [text]: 1 }), TypeError, name);
  for (const value of [text, { synthetic: true, notes: [text] }]) {
    const entry = evidence("risk", text, { state: "observed", value }, { ...UNKNOWN_PROVENANCE, source: text });
    assert.deepEqual([entry.state, entry.value, entry.source, entry.method],
      ["unavailable", null, null, "method not disclosed"], name);
  }
}

test("wording policy reads a listed word through every invisible mark at every split", () => {
  for (const word of ["safe", "clean", "trusted", "scam"]) {
    for (const [name, mark] of Object.entries(invisibleMarks)) {
      for (let at = 1; at < word.length; at++) assertRefused(word.slice(0, at) + mark + word.slice(at), name + " in " + word);
      const wide = [...word].map(c => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join(mark.repeat(3));
      for (const text of [[...word.toUpperCase()].join(mark), wide, mark + "un" + mark + word + mark])
        assertRefused(text, name + " around " + word);
    }
    assertRefused([...word].join(Object.values(invisibleMarks).join("")), "every mark in " + word);
  }
});

test("text made only of invisible marks is empty text", () => {
  for (const [name, mark] of Object.entries(invisibleMarks)) {
    for (const text of [mark, mark.repeat(40), " " + mark + "\u3000" + mark]) assertRefused(text, name);
  }
  assertRefused(Object.values(invisibleMarks).join(" "), "every mark");
});

test("a control, a line separator or a bidirectional control makes the evidence unavailable", () => {
  for (const [name, mark] of Object.entries(disruptiveMarks)) {
    for (const text of [mark + "one two", "one" + mark + "two", "one two" + mark, mark]) assertRefused(text, name);
  }
  // A break inside a source could otherwise forge a row in the plain rendering.
  for (const mark of ["\u0085", "\u2028", "\u2029"]) {
    const entry = evidence("fact", "synthetic-reading", { state: "observed", value: 1 },
      { ...UNKNOWN_PROVENANCE, source: "feed" + mark + "Coverage: 9 of 9 (complete)" });
    assert.doesNotMatch(renderPlain(createEvidenceBundle(subject, [entry], 0)), /9 of 9|[\u0085\u2028\u2029]/);
  }
});

test("wording that needs an invisible mark stays exactly as supplied", () => {
  const kept = {
    "heart emoji": "\u2764\ufe0f", "joined emoji": "\u{1f9d1}\u200d\u{1f4bb}",
    "flag spelled with tags": "\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}",
    "Persian word": "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", "split name": "Mead\u200bow",
    "accented word": "caf\u00e9", "combining accent": "cafe\u0301", "full-width word": "\uff4d\uff45\uff41\uff44",
    // Not repaired and not refused here, so a consumer's own address check still meets the hidden mark.
    "padded mint": "SyntheticMint\u200b",
  };
  for (const [name, text] of Object.entries(kept)) {
    assert.equal(neutralText(text), true, name);
    const entry = evidence("fact", text, { state: "observed", value: { [text]: [text] } }, { ...UNKNOWN_PROVENANCE, source: text });
    assert.deepEqual([entry.state, entry.value, entry.source, entry.method], ["observed", { [text]: [text] }, text, text], name);
  }
});

test("exactly the disruptive characters are refused in wording, and exactly the blank ones count as empty", () => {
  // Code points written out from the Unicode tables, so the property names in the source have an independent check.
  const within = (ranges: readonly (readonly [number, number])[], code: number): boolean =>
    ranges.some(([from, to]) => code >= from && code <= to);
  const disruptive = [[0x00, 0x1f], [0x7f, 0x9f], [0x61c, 0x61c], [0x200e, 0x200f], [0x2028, 0x202e], [0x2066, 0x2069]] as const;
  const invisible = [
    [0xad, 0xad], [0x34f, 0x34f], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x200b, 0x200d], [0x2060, 0x2065],
    [0x206a, 0x206f], [0x2800, 0x2800], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0],
    [0xfff0, 0xfff8], [0x1bca0, 0x1bca3], [0x1d173, 0x1d17a], [0xe0000, 0xe0fff],
  ] as const;
  const wrong: string[] = [];
  for (const [from, to] of [[0, 0xffff], [0x1b000, 0x1dfff], [0xe0000, 0xe1fff]] as const) {
    for (let code = from; code <= to; code++) {
      const c = String.fromCodePoint(code), refused = within(disruptive, code), hidden = within(invisible, code);
      if (neutralText("one" + c + "two") === refused || neutralText(c) === (refused || hidden || c.trim() === "") ||
          hidden && neutralText("s" + c + "afe")) wrong.push(code.toString(16));
    }
  }
  assert.deepEqual(wrong.slice(0, 20), []);
});

test("bundle grade/rendering preserve row metadata and exact bigint strings", () => {
  fc.assert(fc.property(fc.array(fc.tuple(input, context), { maxLength: 10 }), fc.integer({ min: 0, max: 10_000 }),
    (rows, asOf) => {
      const entries = rows.map(([sample, metadata]) => evidence("fact", "synthetic-reading", sample, metadata));
      const bundle = createEvidenceBundle(subject, entries, asOf);
      assert.deepEqual(bundle.grade, researchGrade(entries, asOf));
      const dataQuality = { observed: 0, unknown: 0, unavailable: 0 };
      rows.forEach(([sample]) => { dataQuality[sample.state]++; });
      assert.deepEqual(bundle.grade.dataQuality, dataQuality);
      const json = serializeBundle(bundle);
      const decoded = JSON.parse(json) as { entries: Array<Record<string, unknown>> };
      rows.forEach(([sample, meta], i) => {
        assert.deepEqual(bundle.grade.method[i], { index: i, method: "synthetic-reading", source: meta.source });
        const age = meta.observedAt === null || meta.observedAt > asOf ? null : asOf - meta.observedAt;
        assert.deepEqual(bundle.grade.freshness[i], { index: i, observedAt: meta.observedAt, ageSeconds: age });
        const { examined, total } = meta.coverage;
        assert.deepEqual(bundle.grade.coverage[i], { index: i, counts: meta.coverage,
          extent: examined === null || total === null ? "unknown"
            : total > 0 && examined === total ? "complete" : "partial" });
        assert.deepEqual(decoded.entries[i]!.coverage, meta.coverage);
        assert.equal(decoded.entries[i]!.source, meta.source);
        assert.equal(decoded.entries[i]!.observedAt, meta.observedAt);
        assert.equal(decoded.entries[i]!.value, sample.state !== "observed" ? null
          : typeof sample.value === "bigint" ? sample.value.toString() : sample.value);
      });
      const plain = renderPlain(bundle);
      assert.equal(plain.match(/^Source:/gm)?.length ?? 0, rows.length);
      assert.equal(plain.match(/^Observed at \(Unix seconds\):/gm)?.length ?? 0, rows.length);
      assert.equal(plain.match(/^Coverage:/gm)?.length ?? 0, rows.length);
      assert.equal(serializeBundle(bundle), json);
      assert.equal(renderPlain(bundle), plain);
    }), { ...run, seed: 51009 });
  const published = ([[0, 0], [1, 1], [0, 1]] as const).map(([examined, total]) => {
    const bundle = createEvidenceBundle(subject, [evidence("fact", "synthetic-reading", { state: "observed", value: 0n },
      { ...UNKNOWN_PROVENANCE, coverage: coverage(examined, total) })], 0);
    const json = JSON.parse(serializeBundle(bundle)) as { grade: { coverage: Array<{ extent: string }> } };
    return [bundle.grade.coverage[0]!.extent, json.grade.coverage[0]!.extent, renderPlain(bundle).match(/^Coverage: .*$/m)?.[0]];
  });
  assert.deepEqual(published, [
    ["partial", "partial", "Coverage: 0 of 0 (partial)"],
    ["complete", "complete", "Coverage: 1 of 1 (complete)"],
    ["partial", "partial", "Coverage: 0 of 1 (partial)"],
  ]);
  for (const invalid of [-1, Infinity, NaN]) assert.throws(() => researchGrade([], invalid), RangeError);
});

test("F15 forecast boundary omits prediction entries in every state from bundle and renderers", () => {
  fc.assert(fc.property(reading, fc.constantFrom("observed" as const, "unknown" as const, "unavailable" as const),
    (value, state) => {
      const prediction: Evidence<typeof value> = { ...UNKNOWN_PROVENANCE, kind: "prediction", method: "synthetic-forecast",
        modelCard: null, ...(state === "observed" ? { state, value, horizonSeconds: 30, calibrationReference: "pending" }
          : { state, value: null }) };
      const ordinary = evidence("fact", "synthetic-reading", { state: "observed", value: 5 });
      const bundle = createEvidenceBundle(subject, [ordinary, prediction], 30);
      assert.deepEqual(bundle.entries, [ordinary]);
      const supplied = { ...bundle, entries: [ordinary, prediction] };
      assert.equal(renderPlain(supplied), renderPlain(bundle));
      assert.equal(serializeBundle(supplied), serializeBundle(bundle));
      assert.equal(modelCardFor("eval.holderShare")?.calibrationReference, null);
      assert.equal(modelCardFor("eval.holderShare")?.heldOutValidated, false);
    }), { ...run, seed: 51010 });
});

test("freshness loader rejects malformed and truncated files without rewriting them", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-evidence-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "policy.synthetic.json");
  const valid = JSON.stringify({ status, freshnessSeconds: { "synthetic-method": 5 } });
  const malformed = { synthetic: true, contents: ["{", valid.slice(0, -1), "not json"] };
  for (const content of malformed.contents) {
    writeFileSync(file, content);
    assert.throws(() => loadFreshnessPolicy(pathToFileURL(file)), SyntaxError);
    assert.equal(readFileSync(file, "utf8"), content);
  }
  writeFileSync(file, valid);
  assert.deepEqual(loadFreshnessPolicy(file), { status, freshnessSeconds: { "synthetic-method": 5 } });
  assert.equal(loadFreshnessPolicy().status, status);
});
