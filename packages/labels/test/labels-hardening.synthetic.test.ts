// Synthetic fixtures only: the addresses, labels, sources and evidence below are made-up strings, not chain data.
import assert from "node:assert/strict";
import { test } from "node:test";
import { describe, resolve, validateLabel, type LabelRecord, type Resolution } from "../src/labels.js";

const ADDRESS = "Synth" + "1".repeat(35);
const OTHER_ADDRESS = "Synth" + "2".repeat(35);
const NOW = 1_700_000_000;
const DAY = 86_400;

function label(overrides: Record<string, unknown> = {}): LabelRecord {
  const fields = {
    address: ADDRESS,
    label: "Exchange hot wallet",
    kind: "exchange",
    source: "manual-review",
    confidence: 0.8,
    observedAt: NOW - 1_000,
  };
  return { ...fields, ...overrides } as unknown as LabelRecord;
}

function codes(record: unknown, now?: unknown): string[] {
  return validateLabel(record as LabelRecord, now as number | undefined).map((error) => error.code);
}

function resolution(overrides: Record<string, unknown> = {}): Resolution {
  return { best: label(), conflicts: [], stale: false, considered: [label()], ...overrides } as unknown as Resolution;
}

function rejects(run: () => unknown, name: "RangeError" | "TypeError", message: RegExp): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof Error, "throws an Error");
    assert.equal(error.name, name);
    assert.match(error.message, message);
    return true;
  });
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  const orders: T[][] = [];
  items.forEach((item, i) => {
    for (const rest of permutations([...items.slice(0, i), ...items.slice(i + 1)])) orders.push([item, ...rest]);
  });
  return orders;
}

// ---- normal ---------------------------------------------------------------------------------------

test("a well-formed label validates with and without a clock", () => {
  assert.deepEqual(codes(label(), NOW), []);
  assert.deepEqual(codes(label()), []);
  assert.deepEqual(codes(label({ confidence: 0.95, evidence: "synthetic-proof" }), NOW), []);
  for (const kind of ["exchange", "creator", "fund", "bot", "team", "personal", "contract", "behavior"]) {
    assert.deepEqual(codes(label({ kind }), NOW), [], kind);
  }
});

test("resolve ranks confidence, then recency, then source", () => {
  const strong = label({ label: "Fund", kind: "fund", confidence: 0.9, evidence: "sig", observedAt: NOW - 5_000 });
  const recent = label({ label: "Bot", kind: "bot", confidence: 0.6, observedAt: NOW - 10 });
  assert.equal(resolve([recent, strong], ADDRESS, NOW).best, strong);

  const older = label({ label: "Old", confidence: 0.7, observedAt: NOW - 9_000 });
  const newer = label({ label: "New", confidence: 0.7, observedAt: NOW - 10 });
  assert.equal(resolve([older, newer], ADDRESS, NOW).best, newer);

  const beta = label({ source: "beta" });
  const alpha = label({ source: "alpha" });
  assert.deepEqual(resolve([beta, alpha], ADDRESS, NOW).considered, [alpha, beta]);
});

test("describe renders provenance, staleness and conflicts", () => {
  const best = label({ confidence: 0.84, observedAt: NOW - 40 * DAY });
  const rival = label({ label: "Market maker", confidence: 0.7, observedAt: NOW - 40 * DAY });
  const other = label({ address: OTHER_ADDRESS, label: "Ignored", confidence: 0.99, evidence: "sig" });
  const result = resolve([rival, other, best], ADDRESS, NOW);
  assert.deepEqual(result.considered, [best, rival]);
  assert.equal(describe(result), "Exchange hot wallet (manual-review, 84%) - stale - 1 conflicting");
});

// ---- edge -----------------------------------------------------------------------------------------

test("a TTL of zero marks anything older than now stale", () => {
  assert.equal(resolve([label({ observedAt: NOW })], ADDRESS, NOW, 0).stale, false);
  assert.equal(resolve([label({ observedAt: NOW - 1 })], ADDRESS, NOW, 0).stale, true);
  assert.equal(resolve([label({ observedAt: NOW - 1 })], ADDRESS, NOW, -0).stale, true);
});

test("an omitted or undefined TTL falls back to thirty days", () => {
  const edge = label({ observedAt: NOW - 30 * DAY });
  const past = label({ observedAt: NOW - 30 * DAY - 1 });
  assert.equal(resolve([edge], ADDRESS, NOW).stale, false);
  assert.equal(resolve([past], ADDRESS, NOW).stale, true);
  assert.equal(resolve([edge], ADDRESS, NOW, undefined).stale, false);
  assert.equal(resolve([past], ADDRESS, NOW, undefined).stale, true);
});

test("an empty list or an unknown address resolves to unlabelled", () => {
  assert.deepEqual(resolve([], ADDRESS, NOW), { best: null, conflicts: [], stale: false, considered: [] });
  assert.equal(describe(resolve([label()], OTHER_ADDRESS, NOW)), "unlabelled");
});

test("source ties break by UTF-16 code unit, not locale collation", () => {
  // localeCompare gives alpha, Beta, étude, Zeta; code units sort capitals first, é last
  const records = ["étude", "alpha", "Zeta", "Beta"].map((source) => label({ source }));
  const expected = ["Beta", "Zeta", "alpha", "étude"];
  for (const order of permutations(records)) {
    const result = resolve(order, ADDRESS, NOW);
    assert.deepEqual(result.considered.map((record) => record.source), expected);
    assert.equal(result.best?.source, "Beta");
  }
});

test("equal confidence, time and source still give one order", () => {
  const records = [
    label({ label: "Team", kind: "team" }),
    label({ label: "Fund", kind: "fund" }),
    label({ label: "Fund", kind: "bot" }),
    label({ label: "Bot", kind: "bot", evidence: "proof-b" }),
    label({ label: "Bot", kind: "bot" }),
  ];
  const expected = [records[4], records[3], records[2], records[1], records[0]];
  for (const order of permutations(records)) {
    const result = resolve(order, ADDRESS, NOW);
    assert.deepEqual(result.considered, expected);
    assert.equal(result.best, records[4]);
    assert.deepEqual(result.conflicts, [records[2]]);
  }
});

test("resolve leaves the caller's array in its original order", () => {
  const low = label({ label: "Low", confidence: 0.3 });
  const high = label({ label: "High", confidence: 0.85 });
  const input = [low, high];
  resolve(input, ADDRESS, NOW);
  assert.deepEqual(input, [low, high]);
});

// ---- adversarial ----------------------------------------------------------------------------------

test("validateLabel reports a non-object record as invalid-schema", () => {
  for (const value of [null, undefined, 42, "label", true, [], [label()]]) {
    assert.deepEqual(codes(value), ["invalid-schema"], String(value));
    assert.deepEqual(codes(value, NOW), ["invalid-schema"], String(value));
  }
  assert.match(validateLabel(null as unknown as LabelRecord)[0]!.message, /must be an object/);
});

test("wrongly typed fields are schema errors, never crashes", () => {
  const cases: Array<[Record<string, unknown>, RegExp]> = [
    [{ address: [ADDRESS] }, /address must be a string/],
    [{ address: 42 }, /address must be a string/],
    [{ label: 42 }, /label must be a string/],
    [{ label: null }, /label must be a string/],
    [{ kind: "scammer" }, /kind must be a known label kind/],
    [{ kind: "toString" }, /kind must be a known label kind/],
    [{ kind: undefined }, /kind must be a known label kind/],
    [{ source: {} }, /source must be a string/],
    [{ source: undefined }, /source must be a string/],
    [{ evidence: 5 }, /evidence must be a string when present/],
    [{ evidence: null }, /evidence must be a string when present/],
    [{ evidence: {}, confidence: 0.95 }, /evidence must be a string when present/],
  ];
  for (const [overrides, message] of cases) {
    const errors = validateLabel(label(overrides), NOW);
    assert.deepEqual(errors.map((error) => error.code), ["invalid-schema"], JSON.stringify(overrides));
    assert.match(errors[0]!.message, message);
  }
});

test("a clock that is not finite is reported, not ignored", () => {
  for (const now of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, null, "1700000000"]) {
    assert.deepEqual(codes(label(), now), ["invalid-clock"], String(now));
    // without a clock the future check cannot run, so this must not pass
    assert.deepEqual(codes(label({ observedAt: NOW + 10 * DAY }), now), ["invalid-clock"], String(now));
  }
  assert.deepEqual(codes(label({ observedAt: NOW + 3_600 }), NOW), ["future-observation"]);
  assert.deepEqual(codes(label({ observedAt: NOW + 60 }), NOW), []);
});

test("resolve refuses records that are not an array", () => {
  const arrayLike = { length: 1, 0: label() };
  for (const value of [null, undefined, {}, "records", 42, arrayLike]) {
    rejects(() => resolve(value as unknown as LabelRecord[], ADDRESS, NOW), "TypeError", /records must be an array/);
  }
});

test("resolve refuses an address that is not a string", () => {
  for (const value of [null, undefined, 42, [ADDRESS]]) {
    rejects(() => resolve([label()], value as unknown as string, NOW), "TypeError", /address must be a string/);
  }
});

test("resolve refuses a clock that is not a finite number", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    rejects(() => resolve([label()], ADDRESS, value), "RangeError", /now must be finite/);
  }
  for (const value of [null, undefined, "1700000000", 1_700_000_000n]) {
    rejects(() => resolve([label()], ADDRESS, value as unknown as number), "TypeError", /now must be a number/);
  }
});

test("resolve refuses a TTL that is negative or not finite", () => {
  const old = label({ observedAt: NOW - 400 * DAY });
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, -0.5]) {
    rejects(() => resolve([old], ADDRESS, NOW, value), "RangeError", /ttlSeconds must be finite and at least 0/);
  }
  for (const value of [null, "86400", 86_400n]) {
    rejects(() => resolve([old], ADDRESS, NOW, value as unknown as number), "TypeError", /ttlSeconds must be a number/);
  }
});

test("records resolve cannot rank are skipped, never chosen", () => {
  const valid = label({ confidence: 0.5 });
  const malformed: unknown[] = [
    null,
    undefined,
    42,
    "row",
    [],
    [valid],
    label({ confidence: Number.NaN }),
    label({ confidence: Number.POSITIVE_INFINITY }),
    label({ confidence: Number.NEGATIVE_INFINITY }),
    label({ confidence: "0.99" }),
    label({ observedAt: Number.NaN }),
    label({ observedAt: Number.POSITIVE_INFINITY }),
    label({ observedAt: "1" }),
    label({ source: 7 }),
    label({ label: null }),
    label({ kind: undefined }),
    label({ evidence: 5 }),
  ];
  const result = resolve([...malformed, valid] as LabelRecord[], ADDRESS, NOW);
  assert.equal(result.best, valid);
  assert.deepEqual(result.considered, [valid]);
  assert.deepEqual(result.conflicts, []);
  assert.equal(describe(result), "Exchange hot wallet (manual-review, 50%)");

  const onlyMalformed = resolve(malformed as LabelRecord[], ADDRESS, NOW);
  assert.equal(onlyMalformed.best, null);
  assert.deepEqual(onlyMalformed.considered, []);
});

test("a NaN confidence cannot reorder the remaining labels", () => {
  const low = label({ label: "Low", confidence: 0.5 });
  const poison = label({ label: "Poison", confidence: Number.NaN });
  const high = label({ label: "High", confidence: 0.8 });
  const mid = label({ label: "Mid", confidence: 0.65 });
  const unranked = label({ label: "Unranked", observedAt: Number.NaN, confidence: 0.75 });
  for (const order of permutations([low, poison, high, mid, unranked])) {
    const result = resolve(order, ADDRESS, NOW);
    assert.deepEqual(result.considered.map((record) => record.label), ["High", "Mid", "Low"]);
    assert.equal(result.stale, false);
  }
});

test("describe never prints NaN for a hand-built resolution", () => {
  for (const confidence of [Number.NaN, Number.POSITIVE_INFINITY, "0.8"]) {
    assert.equal(
      describe(resolution({ best: label({ confidence }) })),
      "Exchange hot wallet (manual-review, confidence unknown)",
    );
  }
  assert.equal(
    describe(resolution({ best: label({ confidence: Number.NaN }), stale: true, conflicts: [label()] })),
    "Exchange hot wallet (manual-review, confidence unknown) - stale - 1 conflicting",
  );
});

test("describe refuses a malformed resolution instead of guessing", () => {
  const shapes: unknown[] = [
    null,
    undefined,
    42,
    [],
    { best: null, conflicts: [] },
    { best: null, stale: false },
    { best: null, stale: "no", conflicts: [] },
    { best: null, stale: false, conflicts: { length: 0 } },
  ];
  for (const shape of shapes) {
    rejects(() => describe(shape as Resolution), "TypeError", /describe: resolution needs a boolean stale flag/);
  }
  for (const best of [undefined, 42, "Fund", [label()], label({ label: 7 }), label({ source: null })]) {
    rejects(() => describe(resolution({ best })), "TypeError", /describe: best must be null or a label/);
  }
});

// ---- failure --------------------------------------------------------------------------------------

test("validateLabel returns errors for hostile field values without throwing", () => {
  const hostile: unknown[] = [null, Number.NaN, Number.POSITIVE_INFINITY, 42n, [], {}, Symbol("x"), () => "x"];
  for (const field of ["address", "label", "kind", "source", "confidence", "observedAt", "evidence"]) {
    for (const value of hostile) {
      const record = label({ [field]: value });
      let errors: string[] = [];
      assert.doesNotThrow(() => {
        errors = codes(record, NOW);
      }, field);
      assert.ok(errors.length > 0, field + " accepted a hostile value");
    }
  }
});

test("argument checks run before any record is read", () => {
  let reads = 0;
  const watched = {
    get address() {
      reads += 1;
      return ADDRESS;
    },
  };
  const records = [watched] as unknown as LabelRecord[];
  rejects(() => resolve(records, ADDRESS, Number.NaN), "RangeError", /now must be finite/);
  rejects(() => resolve(records, ADDRESS, NOW, Number.NaN), "RangeError", /ttlSeconds/);
  rejects(() => resolve(records, 42 as unknown as string, NOW), "TypeError", /address/);
  assert.equal(reads, 0);
});
