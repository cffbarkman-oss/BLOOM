// Synthetic fixtures only: addresses, labels and sources below are made-up strings, not chain data.
import assert from "node:assert/strict";
import { test } from "node:test";
import { toArkhamRecords, type ArkhamEntityRecord } from "../src/arkham.js";
import type { LabelRecord } from "../src/labels.js";

function rec(overrides: Record<string, unknown> = {}): LabelRecord {
  const fields = { address: "addr-a", label: "early buyer", kind: "behavior", source: "detector", confidence: 0.5, observedAt: 1 };
  return { ...fields, ...overrides } as unknown as LabelRecord;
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

test("each Bark kind maps through the adapter to its Arkham tag", () => {
  const expected: Array<[string, string]> = [
    ["exchange", "exchange"],
    ["creator", "creator"],
    ["fund", "fund"],
    ["bot", "bot"],
    ["team", "team"],
    ["personal", "person"],
    ["contract", "contract"],
    ["behavior", "behavioral"],
  ];
  for (const [kind, tag] of expected) {
    assert.deepEqual(toArkhamRecords([rec({ kind, confidence: 0.25 })]), [
      { address: "addr-a", labels: [{ label: "early buyer", tag, confidence: 0.25, sources: ["detector"] }] },
    ]);
  }
});

test("duplicates merge to the highest confidence and code-unit sorted sources", () => {
  const records = [
    rec({ source: "detector-2", confidence: 0.6 }),
    rec({ source: "detector-1", confidence: 0.8 }),
    rec({ source: "detector-3", confidence: 0.7 }),
  ];
  assert.deepEqual(toArkhamRecords(records), [
    { address: "addr-a", labels: [{ label: "early buyer", tag: "behavioral", confidence: 0.8, sources: ["detector-1", "detector-2", "detector-3"] }] },
  ]);
});

test("an empty list gives an empty export", () => {
  assert.deepEqual(toArkhamRecords([]), []);
});

test("the input array and its records are left unchanged", () => {
  const records = [rec({ source: "detector-2" }), rec({ source: "detector-1", confidence: 0.9 }), rec({ address: "addr-b" })];
  const before = structuredClone(records);
  toArkhamRecords(records);
  assert.deepEqual(records, before);
});

// ---- edge -----------------------------------------------------------------------------------------

test("confidence bounds 0 and 1 are accepted exactly", () => {
  const out = toArkhamRecords([rec({ label: "low", confidence: 0 }), rec({ label: "high", confidence: 1 }), rec({ label: "neg", confidence: -0 })]);
  // -0 lies in [0, 1] and passes through untouched; JSON writes it as 0.
  assert.deepEqual(out[0]!.labels.map((entry) => [entry.label, entry.confidence]), [["high", 1], ["low", 0], ["neg", -0]]);
});

test("a repeated source on one pair is listed once", () => {
  const out = toArkhamRecords([rec({ confidence: 0.4 }), rec({ confidence: 0.6 })]);
  assert.deepEqual(out[0]!.labels, [{ label: "early buyer", tag: "behavioral", confidence: 0.6, sources: ["detector"] }]);
});

// ---- kinds ----------------------------------------------------------------------------------------

test("kinds inherited from Object.prototype are refused, not mapped to a function", () => {
  const inherited = Object.getOwnPropertyNames(Object.prototype);
  for (const name of ["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf"]) {
    assert.ok(inherited.includes(name), name + " is an Object.prototype key");
  }
  for (const kind of inherited) {
    const message = new RegExp('^toArkhamRecords: no Arkham tag for label kind "' + kind + '" at records\\[1\\]$');
    rejects(() => toArkhamRecords([rec(), rec({ kind })]), "RangeError", message);
  }
});

test("an unknown string kind keeps the no Arkham tag refusal", () => {
  // "person" is an Arkham tag but not a Bark kind; case and padding are not forgiven.
  for (const kind of ["whale", "", "Exchange", " exchange", "person", "behavioral"]) {
    rejects(() => toArkhamRecords([rec({ kind })]), "RangeError", /no Arkham tag for label kind ".*" at records\[0\]/);
  }
});

test("a kind that is not a string is refused with TypeError", () => {
  // An array or a String object would coerce to the property key "exchange" and slip through a plain lookup.
  const kinds: unknown[] = [undefined, null, 1, true, Symbol("exchange"), ["exchange"], new String("exchange"), { toString: () => "exchange" }];
  for (const kind of kinds) {
    rejects(() => toArkhamRecords([rec({ kind })]), "TypeError", /^toArkhamRecords: records\[0\]\.kind must be a string$/);
  }
});

// ---- confidence -----------------------------------------------------------------------------------

test("NaN and infinite confidences throw RangeError instead of poisoning the merge", () => {
  const message = /^toArkhamRecords: records\[1\]\.confidence must be a finite number in \[0, 1\]$/;
  for (const confidence of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    // Same (label, tag) pair as records[0], so the merge reaches Math.max.
    rejects(() => toArkhamRecords([rec({ confidence: 0.6 }), rec({ source: "detector-2", confidence })]), "RangeError", message);
    rejects(() => toArkhamRecords([rec({ address: "addr-b" }), rec({ confidence })]), "RangeError", message);
  }
});

test("confidence outside [0, 1] throws RangeError", () => {
  for (const confidence of [-0.01, 1.01, -1, 2, -Number.MIN_VALUE, 1 + Number.EPSILON, Number.MAX_VALUE]) {
    rejects(() => toArkhamRecords([rec({ confidence })]), "RangeError", /records\[0\]\.confidence must be a finite number in \[0, 1\]/);
  }
});

test("a confidence that is not a number throws TypeError", () => {
  for (const confidence of ["0.5", null, undefined, 1n, true, new Number(0.5)]) {
    rejects(() => toArkhamRecords([rec({ confidence })]), "TypeError", /^toArkhamRecords: records\[0\]\.confidence must be a number$/);
  }
});

// ---- text fields ----------------------------------------------------------------------------------

test("blank address, label or source throws RangeError", () => {
  for (const blank of ["", " ", "\t\n", "\u00a0", "\ufeff"]) {
    for (const field of ["address", "label", "source"]) {
      const message = new RegExp("^toArkhamRecords: records\\[0\\]\\." + field + " must not be blank$");
      rejects(() => toArkhamRecords([rec({ [field]: blank })]), "RangeError", message);
    }
  }
});

test("padded address, label or source throws RangeError instead of splitting entries", () => {
  for (const padded of [" addr-a", "addr-a ", "\taddr-a", "addr-a\n", "\u00a0addr-a", "addr-a\ufeff"]) {
    for (const field of ["address", "label", "source"]) {
      const message = new RegExp("^toArkhamRecords: records\\[1\\]\\." + field + " must not have leading or trailing whitespace$");
      rejects(() => toArkhamRecords([rec(), rec({ [field]: padded })]), "RangeError", message);
    }
  }
});

test("non-string address, label or source throws TypeError", () => {
  for (const value of [undefined, null, 7, ["addr-a"], new String("addr-a"), {}]) {
    for (const field of ["address", "label", "source"]) {
      const message = new RegExp("^toArkhamRecords: records\\[0\\]\\." + field + " must be a string$");
      rejects(() => toArkhamRecords([rec({ [field]: value })]), "TypeError", message);
    }
  }
});

// ---- list and record shape ------------------------------------------------------------------------

test("records that are not an array throw TypeError", () => {
  for (const records of [null, undefined, {}, "addr-a", 3, { length: 1, 0: rec() }]) {
    rejects(() => toArkhamRecords(records as unknown as LabelRecord[]), "TypeError", /^toArkhamRecords: records must be an array$/);
  }
});

test("a hole in a sparse array is refused, not skipped", () => {
  const middle: LabelRecord[] = [rec()];
  middle[2] = rec({ address: "addr-c" });
  rejects(() => toArkhamRecords(middle), "TypeError", /^toArkhamRecords: records\[1\] is a hole; sparse arrays are refused$/);
  const empty: LabelRecord[] = [];
  empty.length = 1;
  rejects(() => toArkhamRecords(empty), "TypeError", /records\[0\] is a hole/);
  const literal = [rec(), , rec()] as LabelRecord[];
  rejects(() => toArkhamRecords(literal), "TypeError", /records\[1\] is a hole/);
});

test("a non-object element throws TypeError naming its index", () => {
  for (const element of [null, undefined, 3, "addr-a", true, 1n]) {
    rejects(() => toArkhamRecords([rec(), element as unknown as LabelRecord]), "TypeError", /^toArkhamRecords: records\[1\] must be an object$/);
  }
});

test("fields are read once, so a shifting getter cannot slip past the checks", () => {
  const firstThenLater: Record<string, [unknown, unknown]> = {
    address: ["addr-a", " "],
    label: ["early buyer", ""],
    kind: ["behavior", "toString"],
    source: ["detector", "\t"],
    confidence: [0.5, Number.NaN],
  };
  const reads: Record<string, number> = {};
  const record = {};
  for (const [field, [first, later]] of Object.entries(firstThenLater)) {
    Object.defineProperty(record, field, {
      enumerable: true,
      get: () => {
        reads[field] = (reads[field] ?? 0) + 1;
        return reads[field] === 1 ? first : later;
      },
    });
  }
  assert.deepEqual(toArkhamRecords([record as LabelRecord]), [
    { address: "addr-a", labels: [{ label: "early buyer", tag: "behavioral", confidence: 0.5, sources: ["detector"] }] },
  ]);
  assert.deepEqual(reads, { address: 1, label: 1, kind: 1, source: 1, confidence: 1 });
});

// ---- deterministic ordering -----------------------------------------------------------------------

test("addresses sort by UTF-16 code unit, not by locale", () => {
  // Locale collation puts "a" before "B" and "e-acute" before "f"; code units put "B", "Z", "f" first.
  const out = toArkhamRecords(["a", "B", "\u00e9", "f", "Z"].map((address) => rec({ address })));
  assert.deepEqual(out.map((entity) => entity.address), ["B", "Z", "a", "f", "\u00e9"]);
});

test("labels of equal confidence sort by code unit, then by tag", () => {
  const records = [
    rec({ label: "b", kind: "bot" }),
    rec({ label: "a", kind: "exchange" }),
    rec({ label: "a", kind: "bot" }),
    rec({ label: "B", kind: "bot" }),
    rec({ label: "a", kind: "behavior" }),
    rec({ label: "z", kind: "bot", confidence: 0.9 }),
  ];
  const out = toArkhamRecords(records);
  assert.deepEqual(out[0]!.labels.map((entry) => [entry.label, entry.tag]), [
    ["z", "bot"],
    ["B", "bot"],
    ["a", "behavioral"],
    ["a", "bot"],
    ["a", "exchange"],
    ["b", "bot"],
  ]);
});

test("astral characters sort by code unit, not by code point", () => {
  // U+1F600 is the surrogate pair D83D DE00, which sorts before U+FFFF by code unit.
  const astral = "\u{1F600}";
  const bmp = "\uffff";
  const out = toArkhamRecords([
    rec({ address: bmp }),
    rec({ address: astral }),
    rec({ label: bmp }),
    rec({ label: astral }),
    rec({ label: "shared", source: bmp }),
    rec({ label: "shared", source: astral }),
  ]);
  assert.deepEqual(out.map((entity) => entity.address), ["addr-a", astral, bmp]);
  assert.deepEqual(out[0]!.labels.map((entry) => entry.label), ["shared", astral, bmp]);
  assert.deepEqual(out[0]!.labels[0]!.sources, [astral, bmp]);
});

test("sources follow the default code-unit sort for mixed strings", () => {
  const sources = ["b", "B", "a", "_", "0", "Z", "\u00e9", "e", "\u{1F600}", "\uffff", "aa", "A"];
  const out = toArkhamRecords(sources.map((source) => rec({ source })));
  assert.deepEqual(out[0]!.labels[0]!.sources, [...sources].sort());
});

test("export never calls localeCompare", (t) => {
  t.mock.method(String.prototype, "localeCompare", () => {
    throw new Error("localeCompare must not decide the export order");
  });
  const out = toArkhamRecords([
    rec({ address: "addr-c" }),
    rec({ address: "addr-a", label: "b" }),
    rec({ address: "addr-a", label: "a" }),
    rec({ address: "addr-b", source: "s-2" }),
    rec({ address: "addr-b", source: "s-1" }),
  ]);
  assert.deepEqual(out.map((entity) => entity.address), ["addr-a", "addr-b", "addr-c"]);
  assert.deepEqual(out[0]!.labels.map((entry) => entry.label), ["a", "b"]);
  assert.deepEqual(out[1]!.labels[0]!.sources, ["s-1", "s-2"]);
});

test("the export ignores input order, including tag ties", () => {
  const records = [
    rec({ address: "addr-b", label: "whale", kind: "fund", source: "provider-1", confidence: 0.7 }),
    rec({ address: "addr-b", label: "whale", kind: "exchange", source: "provider-2", confidence: 0.7 }),
    rec({ address: "addr-a", source: "detector-2", confidence: 0.6 }),
    rec({ address: "addr-a", source: "detector-1", confidence: 0.8 }),
    rec({ address: "addr-a", label: "Early buyer", source: "detector-1", confidence: 0.8 }),
    rec({ address: "Addr-c", label: "bot", kind: "bot", source: "manual", confidence: 0.9 }),
  ];
  const expected: ArkhamEntityRecord[] = [
    { address: "Addr-c", labels: [{ label: "bot", tag: "bot", confidence: 0.9, sources: ["manual"] }] },
    {
      address: "addr-a",
      labels: [
        { label: "Early buyer", tag: "behavioral", confidence: 0.8, sources: ["detector-1"] },
        { label: "early buyer", tag: "behavioral", confidence: 0.8, sources: ["detector-1", "detector-2"] },
      ],
    },
    {
      address: "addr-b",
      labels: [
        { label: "whale", tag: "exchange", confidence: 0.7, sources: ["provider-2"] },
        { label: "whale", tag: "fund", confidence: 0.7, sources: ["provider-1"] },
      ],
    },
  ];
  const orders = permutations(records);
  assert.equal(orders.length, 720);
  for (const order of orders) assert.deepEqual(toArkhamRecords(order), expected);
});
