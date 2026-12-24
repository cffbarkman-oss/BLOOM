import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import fc from "fast-check";
import {
  copyNeutral, coverage, createEvidenceBundle, DEFAULT_FRESHNESS_POLICY, evidence, freshness, isComplete,
  loadFreshnessPolicy, mapInput, modelCardFor, neutralText, parseFreshnessPolicy, renderPlain, researchGrade,
  serializeBundle, UNKNOWN_PROVENANCE, withFreshness, type Confidence, type Context, type Evidence, type Input,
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

test("freshness gives exact age across explicit clock skew, missing clocks and threshold boundaries", () => {
  const time = fc.option(fc.integer({ min: 0, max: 1_000_000 }), { nil: null });
  fc.assert(fc.property(time, time, time, (observedAt, asOf, limitSeconds) => {
    const ageSeconds = observedAt === null || asOf === null || observedAt > asOf ? null : asOf - observedAt;
    assert.deepEqual(freshness(observedAt, asOf, limitSeconds), {
      ageSeconds, limitSeconds, state: ageSeconds === null || limitSeconds === null ? "unknown"
        : ageSeconds > limitSeconds ? "stale" : "fresh",
    });
  }), { ...run, seed: 51011 });
  assert.deepEqual(freshness(20, 20, 0), { ageSeconds: 0, limitSeconds: 0, state: "fresh" });
  for (const invalid of [-1, NaN, Infinity]) {
    assert.equal(freshness(invalid, 0, 1).state, "unknown");
    assert.throws(() => freshness(0, invalid, 1), RangeError);
    assert.throws(() => freshness(0, 0, invalid), RangeError);
  }
});

test("freshness policy parsing copies exact per-method limits without inferring defaults", () => {
  fc.assert(fc.property(fc.array(optionalCount, { maxLength: 15 }), limits => {
    const raw = { status, freshnessSeconds: Object.fromEntries(limits.map((limit, i) => ["synthetic-method-" + i, limit])) };
    const parsed = parseFreshnessPolicy(raw);
    assert.deepEqual(parsed, raw);
    assert.ok(Object.isFrozen(parsed));
    assert.ok(Object.isFrozen(parsed.freshnessSeconds));
    raw.freshnessSeconds["synthetic-new-method"] = 0;
    assert.equal(Object.hasOwn(parsed.freshnessSeconds, "synthetic-new-method"), false);
  }), { ...run, seed: 51012 });
  assert.deepEqual(parseFreshnessPolicy(DEFAULT_FRESHNESS_POLICY), DEFAULT_FRESHNESS_POLICY);
});

test("freshness policy rejects malformed schema and non-record limit containers", () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 100_000 }), n => {
    for (const limits of [null, [], new Date(0), new Map(), { sample: -n }, { sample: n + 0.5 },
      { sample: Infinity }, { sample: String(n) }]) {
      assert.throws(() => parseFreshnessPolicy({ status, freshnessSeconds: limits }), TypeError);
    }
  }), { ...run, seed: 51013 });
  for (const input of [null, "sample", [], {}, { status: "unapproved", freshnessSeconds: {} },
    { status, freshnessSeconds: {}, extra: true }]) assert.throws(() => parseFreshnessPolicy(input), TypeError);
});

test("freshness decoration uses independently observed times in nested evidence, not the enclosing time", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 1_000 }), fc.integer({ min: 0, max: 1_000 }), (nestedTime, parentTime) => {
    const nested = evidence("fact", "synthetic-nested", { state: "observed", value: true },
      { ...UNKNOWN_PROVENANCE, observedAt: nestedTime });
    const entry = evidence("fact", "synthetic-parent", { state: "observed", value: [nested] },
      { ...UNKNOWN_PROVENANCE, observedAt: parentTime });
    const policy = parseFreshnessPolicy({ status, freshnessSeconds: { "synthetic-nested": 50 } });
    const decorated = withFreshness(entry, 500, policy);
    assert.deepEqual(decorated.freshness, freshness(parentTime, 500, null));
    assert.equal(decorated.state, "observed");
    const item = decorated.value![0]! as typeof nested & { freshness: ReturnType<typeof freshness> };
    assert.deepEqual(item.freshness, freshness(nestedTime, 500, 50));
    assert.equal(Object.hasOwn(nested, "freshness"), false);
    assert.ok(Object.isFrozen(item.freshness));
  }), { ...run, seed: 51014 });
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
