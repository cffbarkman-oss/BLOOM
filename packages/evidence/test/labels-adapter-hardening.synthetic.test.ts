import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  adaptHistoricalLabel, adaptLabel, adaptLabelProgress, adaptLabelResolution,
  UNKNOWN_PROVENANCE, type Evidence, type Input,
} from "../src/index.js";
import { labelsTokenpageFixture as f } from "./fixtures/labels-tokenpage.synthetic.js";

/** Synthetic only: every value below is made up and offline. */
type Adapter = (input: never, context?: never) => Evidence<unknown>;

/** Hands a deliberately malformed value past the static types. */
function loose(value: unknown): never {
  return value as never;
}

function observed<T>(value: T): Input<T> {
  return { state: "observed", value };
}

const adapters: readonly (readonly [string, Adapter, unknown])[] = [
  ["adaptLabel", adaptLabel, f.label],
  ["adaptLabelResolution", adaptLabelResolution, f.resolution],
  ["adaptHistoricalLabel", adaptHistoricalLabel, f.historicalLabel],
  ["adaptLabelProgress", adaptLabelProgress, f.labelProgress],
];

const ENVELOPE = /^Label evidence input must be an object$/;
const STATE = /^Label evidence input state must be unknown, unavailable or observed$/;
const VALUE = /^Observed label evidence input must carry a record value$/;
const CONTEXT = /^Label evidence context must be an object$/;
const ZONE = /^Historical label time needs an ISO-8601 instant with an explicit zone$/;

function refuses(run: () => unknown, kind: typeof TypeError | typeof RangeError, message: RegExp, label: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof kind, label + ": wrong error class");
    assert.match(error.message, message, label);
    return true;
  });
}

function historical(labelledAt: unknown): Evidence<unknown> {
  return adaptHistoricalLabel(loose(observed({ ...f.historicalLabel, labelledAt })), f.context);
}

describe("label adapter envelopes", () => {
  test("non-object envelopes are refused, never emitted as evidence", () => {
    for (const [name, adapt] of adapters) {
      for (const bad of [null, undefined, 0, 42, "observed", true, [], [{ state: "observed" }], () => undefined]) {
        refuses(() => adapt(loose(bad), loose(f.context)), TypeError, ENVELOPE, name);
      }
    }
  });

  test("a state outside unknown, unavailable and observed is refused", () => {
    for (const [name, adapt, value] of adapters) {
      for (const state of [undefined, null, "", "OBSERVED", "observed ", "pending", 1]) {
        refuses(() => adapt(loose({ state, value }), loose(f.context)), TypeError, STATE, name);
      }
      refuses(() => adapt(loose({}), loose(f.context)), TypeError, STATE, name);
    }
  });

  test("an observed envelope without a record value is refused", () => {
    for (const [name, adapt] of adapters) {
      refuses(() => adapt(loose({ state: "observed" }), loose(f.context)), TypeError, VALUE, name);
      for (const value of [null, undefined, 0, "synthetic-record", false, [], [f.label]]) {
        refuses(() => adapt(loose({ state: "observed", value }), loose(f.context)), TypeError, VALUE, name);
      }
    }
  });

  test("a supplied context must be an object in every state", () => {
    for (const [name, adapt, value] of adapters) {
      for (const input of [{ state: "unknown" }, { state: "unavailable" }, { state: "observed", value }]) {
        for (const context of [null, 0, "synthetic-context", true, [], [f.context]]) {
          refuses(() => adapt(loose(input), loose(context)), TypeError, CONTEXT, name + " " + input.state);
        }
      }
    }
  });

  test("named states and an omitted context keep their documented behaviour", () => {
    for (const [name, adapt, value] of adapters) {
      for (const state of ["unknown", "unavailable"] as const) {
        for (const entry of [adapt(loose({ state })), adapt(loose({ state }), loose(undefined))]) {
          assert.equal(entry.state, state, name);
          assert.equal(entry.value, null, name);
          assert.equal(entry.observedAt, UNKNOWN_PROVENANCE.observedAt, name);
          assert.equal(entry.source, UNKNOWN_PROVENANCE.source, name);
        }
        const withContext = adapt(loose({ state }), loose(f.context));
        assert.equal(withContext.observedAt, f.context.observedAt, name);
      }
      assert.equal(adapt(loose(observed(value)), loose(f.context)).state, "observed", name);
    }
  });

  test("refusal messages are fixed text and never echo input", () => {
    const marker = "synthetic-echo-marker";
    const attempts: (() => unknown)[] = [
      () => adaptLabel(loose(marker)),
      () => adaptLabel(loose({ state: marker })),
      () => adaptLabel(loose({ state: "observed", value: marker })),
      () => adaptLabel(loose({ state: "unknown" }), loose(marker)),
      () => historical(marker),
      () => adaptLabelResolution(loose(observed({ ...f.resolution, best: marker }))),
      () => adaptLabelResolution(loose(observed({ ...f.resolution, conflicts: marker }))),
    ];
    for (const attempt of attempts) {
      assert.throws(attempt, (error: unknown) => error instanceof Error && !error.message.includes(marker));
    }
  });
});

describe("historical label time", () => {
  test("malformed or impossible times are refused with RangeError, never NaN", () => {
    for (const labelledAt of [
      "not-a-date", "", "2026-12-20", "2026-12-20T10:00:00", "2026-12-20T10:00Z", "2026-12-20 10:00:00Z",
      "2026-12-20t10:00:00z", "2026-12-20T10:00:00+0100", "2026-12-20T10:00:00+24:00", " 2026-12-20T10:00:00Z",
      "2026-12-20T10:00:00Z\n", "2026-02-30T00:00:00Z", "2025-02-29T00:00:00Z", "2026-13-01T00:00:00Z",
      "2026-00-10T00:00:00Z", "2026-12-00T00:00:00Z", "2026-12-20T24:00:00Z", "2026-12-20T10:60:00Z",
      "2026-12-20T10:00:60Z", "+010000-01-01T00:00:00.000Z", "Sun, 20 Dec 2026 10:00:00 GMT",
    ]) {
      refuses(() => historical(labelledAt), RangeError, ZONE, "time " + labelledAt);
    }
  });

  test("a non-string time is refused instead of being coerced", () => {
    for (const labelledAt of [0, 1_797_760_800, null, undefined, true, ["2026-12-20T10:00:00Z"], new Date(0)]) {
      refuses(() => historical(labelledAt), TypeError, /^Historical label time must be a string$/, String(labelledAt));
    }
  });

  test("a well-formed time before the Unix epoch is still refused", () => {
    for (const labelledAt of ["1969-12-31T23:59:59Z", "0000-01-01T00:00:00Z", "1970-01-01T00:30:00+01:00"]) {
      assert.throws(() => historical(labelledAt), RangeError, labelledAt);
    }
  });

  test("zoned instants become exact Unix seconds independent of the host zone", () => {
    const cases = [
      ["2026-12-20T10:00:00Z", 1_797_760_800],
      ["2026-12-20T11:00:00+01:00", 1_797_760_800],
      ["2026-12-20T04:30:00-05:30", 1_797_760_800],
      ["2026-12-20T10:00:00.5Z", 1_797_760_800.5],
      ["2026-12-20T00:00:00+23:59", 1_797_638_460],
      ["2024-02-29T00:00:00Z", 1_709_164_800],
      ["1970-01-01T00:00:00Z", 0],
      [f.historicalLabel.labelledAt, 80],
    ] as const;
    for (const [labelledAt, seconds] of cases) {
      const entry = historical(labelledAt);
      assert.equal(entry.state, "observed", labelledAt);
      assert.equal(entry.observedAt, seconds, labelledAt);
      assert.equal(entry.source, f.historicalLabel.verifier, labelledAt);
    }
  });

  test("any instant written in any zone offset maps to its seconds", () => {
    const pad = (n: number) => String(n).padStart(2, "0");
    fc.assert(fc.property(
      fc.integer({ min: 86_400, max: 253_402_214_399 }), fc.integer({ min: -(23 * 60 + 59), max: 23 * 60 + 59 }),
      (seconds, offset) => {
        const wall = new Date((seconds + offset * 60) * 1_000).toISOString().slice(0, 19);
        const zone = (offset < 0 ? "-" : "+") + pad(Math.floor(Math.abs(offset) / 60)) + ":" + pad(Math.abs(offset) % 60);
        const entry = historical(wall + zone);
        assert.equal(entry.observedAt, seconds);
        assert.ok(Number.isFinite(entry.observedAt));
      }), { seed: 20_261_220, numRuns: 300 });
  });
});

describe("label resolution claim lists", () => {
  const malformedLists: readonly unknown[] = [
    undefined, null, "synthetic-claims", 0, {}, { length: 0 }, { map: () => [] }, new Uint8Array(1),
  ];

  test("non-array conflicts are refused with or without a selected claim", () => {
    for (const best of [f.label, null]) {
      for (const conflicts of malformedLists) {
        refuses(() => adaptLabelResolution(loose(observed({ ...f.resolution, best, conflicts })), f.context),
          TypeError, /^Label resolution conflicts must be an array$/, String(best === null) + " " + typeof conflicts);
      }
    }
  });

  test("non-array considered claims are refused with or without a selected claim", () => {
    for (const best of [f.label, null]) {
      for (const considered of malformedLists) {
        refuses(() => adaptLabelResolution(loose(observed({ ...f.resolution, best, considered })), f.context),
          TypeError, /^Label resolution considered claims must be an array$/, String(best === null) + " " + typeof considered);
      }
    }
  });

  test("a best claim neither a record nor null is refused", () => {
    for (const best of [undefined, 0, "synthetic-claim", true, [], [f.label]]) {
      refuses(() => adaptLabelResolution(loose(observed({ ...f.resolution, best })), f.context),
        TypeError, /^Label resolution best claim must be a record or null$/, typeof best);
    }
  });

  test("well-formed resolutions keep their provenance and the empty case", () => {
    const selected = adaptLabelResolution(observed(f.resolution), f.context);
    assert.equal(selected.state, "observed");
    assert.equal(selected.observedAt, f.label.observedAt);
    assert.equal(selected.source, f.label.source);
    const empty = adaptLabelResolution(observed({ ...f.resolution, best: null, conflicts: [], considered: [] }), f.context);
    assert.equal(empty.state, "unknown");
    assert.equal(empty.value, null);
    assert.equal(empty.observedAt, f.context.observedAt);
  });
});
