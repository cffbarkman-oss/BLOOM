import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createDisclosure, evaluateQuotePreflight, quoteHash, validateDisclosure } from "../src/index.js";
import type {
  DisclosureData, Quote, QuoteAgeNow, QuoteAgeStamp, QuoteFreshnessLimits, QuotePreflightInput,
  QuotePreflightRefusal, QuotePreflightVerdict,
} from "../src/index.js";
import { syntheticQuote } from "./fixtures/quote.synthetic.js";

// Synthetic observations only: no clock, no RPC, no network, no environment reads, no files.
// The fixture quote was priced at Unix second 1_000 and expires at second 2_000. These tests
// place that price at slot 5_000 and observe it at slot 5_010, second 1_004.
const stamp: QuoteAgeStamp = { quotedSlot: 5_000n, quotedAt: 1_000 };
const limits: QuoteFreshnessLimits = { maxAgeSlots: 150n, maxAgeSeconds: 60 };
const at = (slot: QuoteAgeNow["slot"], now: QuoteAgeNow["now"]): QuoteAgeNow => ({ slot, now });
const current = at(5_010n, 1_004);
// quoteHash(syntheticQuote()), pinned independently in hash-hardening.synthetic.test.ts.
const pinnedSyntheticQuoteHash = "8d8fc1feb64d2aa8f4ccfeefffffb13befd95138605666073439e0fd495fb3f0";

type Accepted = Extract<QuotePreflightVerdict, { readonly ok: true }>;
type Stage = QuotePreflightRefusal["stage"];
type Refused<S extends Stage> = Extract<QuotePreflightRefusal, { readonly stage: S }>;

function preflight(overrides: Partial<QuotePreflightInput> = {}): QuotePreflightVerdict {
  return evaluateQuotePreflight({ disclosure: syntheticQuote(), stamp, now: current, limits, ...overrides });
}

function accepted(verdict: QuotePreflightVerdict): Accepted {
  if (!verdict.ok) assert.fail("expected ok, got a " + verdict.stage + " refusal");
  return verdict;
}

function refused<S extends Stage>(verdict: QuotePreflightVerdict, stage: S): Refused<S> {
  if (verdict.ok) assert.fail("expected a " + stage + " refusal, got ok");
  assert.equal(verdict.stage, stage);
  assert.ok(Object.isFrozen(verdict), "a refusal is frozen");
  return verdict as Refused<S>;
}

/** Mutable deep copy of the fixture, for tests that delete or rewrite fields. */
function editable(): Record<string, any> {
  return syntheticQuote() as unknown as Record<string, any>;
}

function asData(value: unknown): DisclosureData {
  return value as DisclosureData;
}

/** Rebuild plain data with each object's keys in the order that `order` gives. */
function permuteKeys(value: unknown, order: (keys: string[]) => string[]): unknown {
  if (Array.isArray(value)) return value.map(item => permuteKeys(item, order));
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(order(Object.keys(record)).map(key => [key, permuteKeys(record[key], order)]));
  }
  return value;
}

/** A disclosure whose first touch throws, which shows the stages that read it. */
function untouchable(): DisclosureData {
  const boom = (): never => {
    throw new Error("disclosure was read");
  };
  return asData(new Proxy({}, {
    get: boom, has: boom, ownKeys: boom, getOwnPropertyDescriptor: boom, getPrototypeOf: boom,
  }));
}

describe("quote preflight: quotes that pass", () => {
  test("a fresh, complete quote passes with its freshness, frozen snapshot and pinned hash", () => {
    const verdict = accepted(preflight());
    assert.deepEqual(Object.keys(verdict).sort(), ["disclosure", "freshness", "hash", "ok"]);
    assert.deepEqual(verdict.freshness, {
      state: "fresh",
      slots: { state: "fresh", ageSlots: 10n, maxAgeSlots: 150n },
      time: { state: "fresh", ageSeconds: 4, maxAgeSeconds: 60 },
    });
    assert.deepEqual(verdict.disclosure, syntheticQuote());
    assert.equal(verdict.hash, pinnedSyntheticQuoteHash);
    assert.equal(quoteHash(verdict.disclosure), verdict.hash);
    for (const part of [verdict, verdict.freshness, verdict.disclosure, verdict.disclosure.expiry,
      verdict.disclosure.aggregateRetryBound.totalPotentialDebit[0]]) {
      assert.ok(Object.isFrozen(part));
    }
  });

  test("ages equal to both limits still pass, since limits are inclusive", () => {
    const verdict = accepted(preflight({ now: at(5_150n, 1_060) }));
    assert.deepEqual(verdict.freshness.slots, { state: "fresh", ageSlots: 150n, maxAgeSlots: 150n });
    assert.deepEqual(verdict.freshness.time, { state: "fresh", ageSeconds: 60, maxAgeSeconds: 60 });
    assert.equal(verdict.hash, pinnedSyntheticQuoteHash);
  });

  test("zero limits pass only a quote observed at its own slot and second", () => {
    const zero: QuoteFreshnessLimits = { maxAgeSlots: 0n, maxAgeSeconds: 0 };
    accepted(preflight({ now: at(5_000n, 1_000), limits: zero }));
    assert.deepEqual(refused(preflight({ now: at(5_001n, 1_000), limits: zero }), "freshness").verdict.reasons,
      ["slot-age-over-limit"]);
    assert.deepEqual(refused(preflight({ now: at(5_000n, 1_001), limits: zero }), "freshness").verdict.reasons,
      ["time-age-over-limit"]);
  });

  test("a buy quote that carries its retry bound passes and hashes exactly like quoteHash", () => {
    const data = editable();
    data.action = "buy";
    data.route = { kind: "venue", id: "synthetic-venue" };
    const verdict = accepted(preflight({ disclosure: asData(data) }));
    assert.equal(verdict.disclosure.action, "buy");
    assert.equal(verdict.hash, quoteHash(data as Quote));
    assert.notEqual(verdict.hash, pinnedSyntheticQuoteHash);
  });

  test("fees, costs and the preview disclosed as unknown pass and are kept as unknown", () => {
    const data = editable();
    for (const key of Object.keys(data.waterfall)) data.waterfall[key] = "unknown";
    data.costs = { actualCost: "unknown", potentialCost: "unknown", recoverableReserve: "unknown" };
    data.orderEntryPreview = "unknown";
    const verdict = accepted(preflight({ disclosure: asData(data) }));
    assert.equal(verdict.disclosure.waterfall.service, "unknown");
    assert.equal(verdict.disclosure.waterfall.financing, "unknown");
    assert.equal(verdict.disclosure.costs.actualCost, "unknown");
    assert.equal(verdict.disclosure.orderEntryPreview, "unknown");
    assert.equal(verdict.hash, quoteHash(data as Quote));
  });
});

describe("quote preflight: freshness stage", () => {
  test("slot age one past its limit is stale while wall time is still fresh", () => {
    const { verdict } = refused(preflight({ now: at(5_151n, 1_000) }), "freshness");
    assert.equal(verdict.state, "stale");
    assert.deepEqual(verdict.reasons, ["slot-age-over-limit"]);
    assert.deepEqual(verdict.slots,
      { state: "stale", reason: "slot-age-over-limit", ageSlots: 151n, maxAgeSlots: 150n });
    assert.deepEqual(verdict.time, { state: "fresh", ageSeconds: 0, maxAgeSeconds: 60 });
  });

  test("wall age one past its limit is stale while slot age is still fresh", () => {
    const { verdict } = refused(preflight({ now: at(5_000n, 1_061) }), "freshness");
    assert.equal(verdict.state, "stale");
    assert.deepEqual(verdict.reasons, ["time-age-over-limit"]);
    assert.deepEqual(verdict.slots, { state: "fresh", ageSlots: 0n, maxAgeSlots: 150n });
    assert.deepEqual(verdict.time,
      { state: "stale", reason: "time-age-over-limit", ageSeconds: 61, maxAgeSeconds: 60 });
  });

  test("a stamp later than the current slot or second is unknown, never fresh", () => {
    const cases: [QuoteAgeNow, string[]][] = [
      [at(4_999n, 1_004), ["quote-slot-after-current"]],
      [at(5_010n, 999), ["quote-time-after-current"]],
      [at(4_999n, 999), ["quote-slot-after-current", "quote-time-after-current"]],
    ];
    for (const [now, reasons] of cases) {
      const { verdict } = refused(preflight({ now }), "freshness");
      assert.equal(verdict.state, "unknown", reasons.join());
      assert.deepEqual(verdict.reasons, reasons);
    }
  });

  test("unknown, missing or malformed observations refuse as unknown without throwing", () => {
    const anyStamp = (value: unknown) => value as QuoteAgeStamp;
    const anyNow = (value: unknown) => value as QuoteAgeNow;
    const cases: [Partial<QuotePreflightInput>, string[]][] = [
      [{ stamp: { quotedSlot: "unknown", quotedAt: 1_000 } }, ["quote-slot-unknown"]],
      [{ stamp: { quotedSlot: 5_000n, quotedAt: "unknown" } }, ["quote-time-unknown"]],
      [{ now: at("unknown", 1_004) }, ["current-slot-unknown"]],
      [{ now: at(5_010n, "unknown") }, ["current-time-unknown"]],
      [{ stamp: anyStamp(null) }, ["quote-slot-unknown", "quote-time-unknown"]],
      [{ stamp: anyStamp({}) }, ["quote-slot-unknown", "quote-time-unknown"]],
      [{ now: anyNow(undefined) }, ["current-slot-unknown", "current-time-unknown"]],
      [{ stamp: anyStamp({ quotedSlot: 5_000, quotedAt: 1_000 }) }, ["quote-slot-unknown"]],
      [{ stamp: anyStamp({ quotedSlot: -1n, quotedAt: 1_000 }) }, ["quote-slot-unknown"]],
      [{ stamp: anyStamp({ quotedSlot: 5_000n, quotedAt: 1_000.5 }) }, ["quote-time-unknown"]],
      [{ now: anyNow({ slot: 5_010n, now: Number.NaN }) }, ["current-time-unknown"]],
    ];
    for (const [overrides, reasons] of cases) {
      const { verdict } = refused(preflight(overrides), "freshness");
      assert.equal(verdict.state, "unknown", reasons.join());
      assert.deepEqual(verdict.reasons, reasons);
    }
  });

  test("freshness is decided before the disclosure is read at all", () => {
    const stale = refused(preflight({ disclosure: untouchable(), now: at(9_000n, 1_004) }), "freshness");
    assert.deepEqual(stale.verdict.reasons, ["slot-age-over-limit"]);
    const unknown = refused(preflight({ disclosure: untouchable(), now: at("unknown", 1_004) }), "freshness");
    assert.deepEqual(unknown.verdict.reasons, ["current-slot-unknown"]);
    // Once fresh, the disclosure is read, and an error from caller code propagates unchanged.
    assert.throws(() => preflight({ disclosure: untouchable() }), { message: "disclosure was read" });
  });

  test("invalid or missing limits throw a RangeError before any disclosure field is read", () => {
    const anyLimits = (value: unknown) => value as QuoteFreshnessLimits;
    for (const bad of [
      { maxAgeSlots: 150n, maxAgeSeconds: -1 },
      { maxAgeSlots: 150n, maxAgeSeconds: 1.5 },
      { maxAgeSlots: 150, maxAgeSeconds: 60 },
      { maxAgeSlots: -1n, maxAgeSeconds: 60 },
      { maxAgeSlots: 150n },
      null,
    ]) {
      assert.throws(() => preflight({ disclosure: untouchable(), limits: anyLimits(bad) }), RangeError);
    }
  });
});

describe("quote preflight: disclosure stage", () => {
  test("an invalid disclosure returns its issues as frozen data and does not throw", () => {
    const data = editable();
    data.recipient = "   ";
    data.minimumReceipt.units = -1n;
    data.note = "not part of the contract";
    const verdict = refused(preflight({ disclosure: asData(data) }), "disclosure");
    assert.deepEqual(verdict.issues, [
      { path: "note", message: "unexpected field" },
      { path: "recipient", message: "expected nonempty text" },
      { path: "minimumReceipt.units", message: "expected a nonnegative bigint" },
    ]);
    assert.deepEqual(verdict.issues, validateDisclosure(data));
    assert.ok(Object.isFrozen(verdict.issues) && verdict.issues.every(issue => Object.isFrozen(issue)));
  });

  test("a disclosure that is not a plain object refuses with one root issue", () => {
    for (const value of [null, "quote", 7n, []]) {
      const verdict = refused(preflight({ disclosure: asData(value) }), "disclosure");
      assert.deepEqual(verdict.issues, [{ path: "$", message: "expected a plain object" }]);
    }
  });

  test("omitting a field that may be unknown is an issue, not an unknown value", () => {
    const data = editable();
    delete data.expiry.freshness;
    delete data.waterfall.gas;
    delete data.costs.potentialCost;
    const verdict = refused(preflight({ disclosure: asData(data) }), "disclosure");
    assert.deepEqual(verdict.issues, [
      { path: "expiry.freshness", message: "required field" },
      { path: "waterfall.gas", message: "required field" },
      { path: "costs.potentialCost", message: "required field" },
    ]);
  });

  test("a buy disclosure without a retry bound is reviewable but not a hashable quote", () => {
    const data = editable();
    data.action = "buy";
    delete data.aggregateRetryBound;
    assert.equal(createDisclosure(data).action, "buy");
    const verdict = refused(preflight({ disclosure: asData(data) }), "disclosure");
    assert.deepEqual(verdict.issues, [{ path: "aggregateRetryBound", message: "required field" }]);
  });

  test("a proxy disclosure that passes structural checks still refuses, since it cannot be copied", () => {
    const proxy = new Proxy(syntheticQuote(), {});
    assert.deepEqual(validateDisclosure(proxy), []);
    const verdict = refused(preflight({ disclosure: proxy }), "disclosure");
    assert.deepEqual(verdict.issues, [{ path: "$", message: "expected plain data that can be copied" }]);
  });
});

describe("quote preflight: binding and expiry", () => {
  test("a stamp whose quote time differs from the disclosed one is a mismatch", () => {
    for (const quotedAt of [1_001, 999]) {
      const verdict = refused(preflight({ stamp: { quotedSlot: 5_000n, quotedAt } }), "binding");
      assert.deepEqual(verdict, {
        ok: false, stage: "binding", reason: "quote-time-mismatch", quotedAt, disclosedQuotedAt: 1_000,
      });
    }
  });

  test("a disclosure with an unknown quote time cannot be bound to the stamp", () => {
    const data = editable();
    data.expiry.freshness = "unknown";
    assert.equal(createDisclosure(data).expiry.freshness, "unknown");
    const verdict = refused(preflight({ disclosure: asData(data) }), "binding");
    assert.deepEqual(verdict, {
      ok: false, stage: "binding", reason: "disclosed-quote-time-unknown",
      quotedAt: 1_000, disclosedQuotedAt: "unknown",
    });
  });

  test("a quote refuses at its expiry second and passes one second before it", () => {
    const wide: QuoteFreshnessLimits = { maxAgeSlots: 150n, maxAgeSeconds: 1_000 };
    const verdict = refused(preflight({ now: at(5_010n, 2_000), limits: wide }), "expiry");
    assert.deepEqual(verdict, { ok: false, stage: "expiry", reason: "quote-expired", expiresAt: 2_000, now: 2_000 });
    accepted(preflight({ now: at(5_010n, 1_999), limits: wide }));
  });

  test("a quote that expired before it was priced refuses even while it is fresh", () => {
    const data = editable();
    data.expiry.expiresAt = 500;
    const verdict = refused(preflight({ disclosure: asData(data) }), "expiry");
    assert.deepEqual(verdict, { ok: false, stage: "expiry", reason: "quote-expired", expiresAt: 500, now: 1_004 });
  });
});

describe("quote preflight: hash binding", () => {
  test("the hash does not change across four permutations of every object's key order", () => {
    const orders: [string, (keys: string[]) => string[]][] = [
      ["reversed", keys => [...keys].reverse()],
      ["sorted", keys => [...keys].sort()],
      ["sorted descending", keys => [...keys].sort().reverse()],
      ["rotated", keys => [...keys.slice(1), ...keys.slice(0, 1)]],
    ];
    const original = Object.keys(syntheticQuote());
    for (const [label, order] of orders) {
      const permuted = permuteKeys(syntheticQuote(), order) as Record<string, unknown>;
      assert.notDeepEqual(Object.keys(permuted), original, label + " really changes the key order");
      assert.equal(accepted(preflight({ disclosure: asData(permuted) })).hash, pinnedSyntheticQuoteHash, label);
    }
  });

  test("the hash changes when any disclosed value changes", () => {
    const edits: [string, (data: Record<string, any>) => void][] = [
      ["minimum receipt", data => { data.minimumReceipt.units += 1n; }],
      ["recipient", data => { data.recipient = "synthetic-recipient-2"; }],
      ["service fee", data => { data.waterfall.service = "unknown"; }],
      ["expiry", data => { data.expiry.expiresAt += 1; }],
      ["block height", data => { data.expiry.freshness.lastValidBlockHeight += 1n; }],
      ["retry bound", data => { data.aggregateRetryBound.maxAttempts += 1; }],
    ];
    const seen = new Set([pinnedSyntheticQuoteHash]);
    for (const [label, edit] of edits) {
      const data = editable();
      edit(data);
      const { hash } = accepted(preflight({ disclosure: asData(data) }));
      assert.match(hash, /^[0-9a-f]{64}$/, label);
      assert.ok(!seen.has(hash), label + " gives a new hash");
      seen.add(hash);
    }
  });

  test("text canonical JSON refuses becomes a hash-stage refusal, not a throw", () => {
    const data = editable();
    data.id = "synthetic-\uD800";
    assert.equal(createDisclosure(data).id, "synthetic-\uD800");
    const verdict = refused(preflight({ disclosure: asData(data) }), "hash");
    assert.deepEqual(verdict, {
      ok: false, stage: "hash", reason: "not-canonically-hashable",
      message: "lone UTF-16 surrogate in canonical JSON string",
    });
  });
});

describe("quote preflight: caller-owned inputs", () => {
  test("no clock is read: Date.now and performance.now are never called", t => {
    const date = t.mock.method(Date, "now", () => assert.fail("Date.now was called"));
    const perf = t.mock.method(performance, "now", () => assert.fail("performance.now was called"));
    assert.equal(accepted(preflight()).hash, pinnedSyntheticQuoteHash);
    assert.equal(date.mock.callCount(), 0);
    assert.equal(perf.mock.callCount(), 0);
  });

  test("each observation and limit is read exactly once, so no getter can split the checks apart", () => {
    const reads = new Map<string, number>();
    // Every getter answers its value on the first read and a different one afterwards.
    const once = <T>(name: string, first: T, later: T) => () => {
      const count = (reads.get(name) ?? 0) + 1;
      reads.set(name, count);
      return count === 1 ? first : later;
    };
    const verdict = accepted(evaluateQuotePreflight({
      disclosure: syntheticQuote(),
      stamp: Object.defineProperties({}, {
        quotedSlot: { get: once("quotedSlot", 5_000n, 0n) },
        quotedAt: { get: once("quotedAt", 1_000, 999) },
      }) as QuoteAgeStamp,
      now: Object.defineProperties({}, {
        slot: { get: once("slot", 5_010n, 0n) },
        now: { get: once("now", 1_004, 5_000) },
      }) as QuoteAgeNow,
      limits: Object.defineProperties({}, {
        maxAgeSlots: { get: once("maxAgeSlots", 150n, 0n) },
        maxAgeSeconds: { get: once("maxAgeSeconds", 60, 0) },
      }) as QuoteFreshnessLimits,
    }));
    assert.equal(verdict.hash, pinnedSyntheticQuoteHash);
    assert.deepEqual(Object.fromEntries(reads), {
      quotedSlot: 1, quotedAt: 1, slot: 1, now: 1, maxAgeSlots: 1, maxAgeSeconds: 1,
    });
  });

  test("the snapshot is detached: later edits to the input change neither result nor hash", () => {
    const data = editable();
    const verdict = accepted(preflight({ disclosure: asData(data) }));
    data.id = "edited-after-preflight";
    data.minimumReceipt.units = 0n;
    assert.equal(verdict.disclosure.id, "synthetic-quote-id");
    assert.equal(verdict.disclosure.minimumReceipt.units, 101n);
    assert.equal(quoteHash(verdict.disclosure), verdict.hash);
    assert.throws(() => { (verdict.disclosure as unknown as Record<string, unknown>).id = "x"; }, TypeError);
  });
});
