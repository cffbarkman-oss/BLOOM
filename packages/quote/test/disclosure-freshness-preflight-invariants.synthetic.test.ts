import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  canonicalJson, checkQuoteFreshness, createDisclosure, DisclosureValidationError,
  evaluateQuotePreflight, quoteHash, validateDisclosure,
} from "../src/index.js";
import type {
  DisclosureData, DisclosureIssue, Quote, QuoteAgeNow, QuoteAgeStamp, QuoteFreshnessReason,
} from "../src/index.js";
import { syntheticQuoteRecord } from "./fixtures/quote.synthetic.js";

// Both ages start at their inclusive limits, one second before expiry.
const stamp = { quotedSlot: (1n << 64n) - 9n, quotedAt: Number.MAX_SAFE_INTEGER - 6 };
const observation = { slot: (1n << 64n) - 2n, now: Number.MAX_SAFE_INTEGER - 2 };
const limits = { maxAgeSlots: 7n, maxAgeSeconds: 4 };

function syntheticTerms() {
  const quote = structuredClone(syntheticQuoteRecord.quote);
  return {
    ...quote,
    route: { kind: "directPool", id: "synthetic-pool" },
    expiry: { expiresAt: observation.now + 1, freshness: { quotedAt: stamp.quotedAt, lastValidBlockHeight: 300n } },
    minimumReceipt: { ...quote.minimumReceipt, units: (1n << 63n) + 1n },
    waterfall: {
      ...quote.waterfall,
      service: { amount: { asset: { ...quote.asset }, units: 0n }, exactUnits: { numerator: 0n, denominator: 1n } },
    },
  } satisfies Quote;
}

function preflight(disclosure: unknown, priced: QuoteAgeStamp = stamp, current: QuoteAgeNow = observation) {
  return evaluateQuotePreflight({ disclosure: disclosure as DisclosureData, stamp: priced, now: current, limits });
}

function reviewedHash(quote: Quote, priced: QuoteAgeStamp = stamp): string {
  const result = preflight(quote, priced);
  if (!result.ok) assert.fail("unexpected refusal at " + result.stage);
  assert.deepEqual(result.disclosure, quote);
  assert.equal(result.hash, quoteHash(quote));
  assert.equal(result.hash, createHash("sha256").update(canonicalJson(result.disclosure), "utf8").digest("hex"));
  return result.hash;
}

function disclosureFailure(input: unknown, ...issues: DisclosureIssue[]): void {
  assert.deepEqual(validateDisclosure(input), issues);
  assert.throws(() => createDisclosure(input), error => {
    assert.ok(error instanceof DisclosureValidationError);
    assert.deepEqual(error.issues, issues);
    return true;
  });
  assert.deepEqual(preflight(input), { ok: false, stage: "disclosure", issues });
}

// Visit object fields inside lists too. Each edit gets an independent quote.
function fieldPaths(node: object, prefix = ""): string[] {
  return Object.entries(node).flatMap(([key, value]) => {
    const path = prefix ? prefix + "." + key : key;
    const children = value !== null && typeof value === "object" ? fieldPaths(value, path) : [];
    return Array.isArray(node) ? children : [path, ...children];
  });
}

const paths = fieldPaths(syntheticTerms());

function fieldAt(path: string) {
  const quote = syntheticTerms();
  const parts = path.split(".");
  const key = parts.pop()!;
  const parent = parts.reduce<object>((node, part) => Reflect.get(node, part), quote);
  const value: unknown = Reflect.get(parent, key);
  return { quote, parent, key, value };
}

test("reordered terms and shared assets retain identical wire bytes through preflight", () => {
  const quote = syntheticTerms();
  const { waterfall, ...rest } = quote;
  const reordered = {
    waterfall: {
      ...waterfall,
      service: { exactUnits: { denominator: 1n, numerator: 0n }, amount: { units: 0n, asset: quote.asset } },
    },
    ...rest,
  };
  assert.notDeepEqual(Object.keys(reordered), Object.keys(quote));
  assert.equal(canonicalJson(reordered), canonicalJson(quote));
  assert.equal(canonicalJson(quote.minimumReceipt),
    '{"asset":{"assetId":"synthetic-token","chain":"synthetic-chain","decimals":6},"units":"9223372036854775809"}');
  assert.equal(reviewedHash(reordered), reviewedHash(quote));
});

test("each single scalar edit produces a distinct reviewed digest", () => {
  // Structural review binds fee amounts and fractions independently, without reconciling them.
  const seen = new Set([reviewedHash(syntheticTerms())]);
  const alternatives: Record<string, string> = {
    action: "buy", "route.kind": "curve", "reserve.graduationFunding": "unknown",
  };
  for (const path of paths) {
    const { quote, parent, key, value } = fieldAt(path);
    if (typeof value === "object") continue;
    const next = typeof value === "bigint" ? value + 1n : typeof value === "number" ? value + 1
      : alternatives[path] ?? value + "-synthetic";
    Reflect.set(parent, key, next);
    // Keep the external stamp bound when the disclosed price time changes.
    const hash = reviewedHash(quote, { ...stamp, quotedAt: quote.expiry.freshness.quotedAt });
    assert.ok(!seen.has(hash), path);
    seen.add(hash);
  }
  assert.ok(seen.size > 100, "full synthetic quote coverage");
});

test("boolean flags affect raw hashes but cannot extend the disclosure contract", () => {
  // Quote has no boolean field. Both values are unreviewed extensions.
  const off = { ...syntheticTerms(), feeWaived: false };
  const on = { ...off, feeWaived: true };
  assert.notEqual(quoteHash(off), quoteHash(on));
  for (const data of [off, on]) disclosureFailure(data, { path: "feeWaived", message: "unexpected field" });
});

test("every required field omission reaches preflight with its exact issue", () => {
  for (const path of paths) {
    if (path === "orderEntryPreview") continue;
    const { quote, parent, key } = fieldAt(path);
    Reflect.deleteProperty(parent, key);
    disclosureFailure(quote, { path, message: "required field" });
  }
});

test("matching wire hashes cannot substitute decimal text for runtime bigints", () => {
  const original = syntheticTerms();
  const digest = reviewedHash(original);
  const checked = new Set<string>();
  for (const path of paths) {
    const { quote, parent, key, value } = fieldAt(path);
    if (typeof value !== "bigint") continue;
    Reflect.set(parent, key, value.toString(10));
    assert.equal(canonicalJson(quote), canonicalJson(original), path);
    assert.equal(quoteHash(quote), digest, path);
    disclosureFailure(quote, { path, message: "expected bigint base units" });
    checked.add(path);
  }
  for (const path of ["waterfall.service.amount.units", "waterfall.financing.exactUnits.denominator",
    "aggregateRetryBound.totalPotentialDebit.0.units", "expiry.freshness.lastValidBlockHeight"]) {
    assert.ok(checked.has(path), path);
  }
});

test("missing preview and unknown fee evidence retain distinct review hashes", () => {
  const quote = syntheticTerms();
  const { orderEntryPreview: _preview, ...absent } = quote;
  const { service } = quote.waterfall;
  const hashes = [
    reviewedHash(quote), reviewedHash(absent), reviewedHash({ ...absent, orderEntryPreview: "unknown" }),
    reviewedHash({ ...quote, waterfall: { ...quote.waterfall, service: "unknown" } }),
    reviewedHash({ ...quote, waterfall: { ...quote.waterfall, service: { ...service, exactUnits: "unknown" } } }),
  ];
  assert.equal(new Set(hashes).size, 5);
});

test("preflight reports invalid fees and mismatched curve funding together", () => {
  const quote = syntheticTerms();
  quote.waterfall.service.exactUnits.denominator = 0n;
  const malformed = {
    ...quote, route: { ...quote.route, kind: "curve" },
    reserve: { ...quote.reserve, graduationFunding: "not-applicable" },
    totalPotentialDebit: [...quote.totalPotentialDebit, { ...quote.minimumReceipt, units: -1n }],
  };
  disclosureFailure(malformed,
    { path: "totalPotentialDebit.2.units", message: "expected a nonnegative bigint" },
    { path: "waterfall.service.exactUnits.denominator", message: "expected a positive bigint denominator" },
    { path: "reserve.graduationFunding", message: "expected one of buyers-over-time" });
});

test("every noncreation action needs a retry bound before hashing", () => {
  const { payer, gas, reserve, minimums, aggregateRetryBound, ...common } = syntheticTerms();
  for (const action of ["buy", "sell", "swap", "transfer", "claim", "bridge"] as const) {
    const data = { ...common, action };
    assert.deepEqual(validateDisclosure(data), []);
    assert.deepEqual(createDisclosure(data), data);
    assert.deepEqual(preflight(data), {
      ok: false, stage: "disclosure", issues: [{ path: "aggregateRetryBound", message: "required field" }],
    });
    reviewedHash({ ...data, aggregateRetryBound });
  }
});

function ageFailure(priced: QuoteAgeStamp, current: QuoteAgeNow, state: "stale" | "unknown",
  ...reasons: QuoteFreshnessReason[]): void {
  const verdict = checkQuoteFreshness(priced, current, limits);
  assert.equal(verdict.state, state);
  assert.deepEqual(verdict.reasons, reasons);
  assert.deepEqual(preflight(syntheticTerms(), priced, current), { ok: false, stage: "freshness", verdict });
}

test("both inclusive age limits pass one second before exclusive expiry", () => {
  const quote = syntheticTerms();
  const verdict = checkQuoteFreshness(stamp, observation, limits);
  assert.deepEqual(verdict, {
    state: "fresh",
    slots: { state: "fresh", ageSlots: 7n, maxAgeSlots: 7n },
    time: { state: "fresh", ageSeconds: 4, maxAgeSeconds: 4 },
  });
  assert.deepEqual(preflight(quote), { ok: true, freshness: verdict, disclosure: quote, hash: quoteHash(quote) });
  // Age alone cannot detect an expired disclosure.
  for (const expiresAt of [observation.now, observation.now - 1]) {
    quote.expiry.expiresAt = expiresAt;
    assert.deepEqual(preflight(quote), {
      ok: false, stage: "expiry", reason: "quote-expired", expiresAt, now: observation.now,
    });
  }
});

test("one excess slot or second refuses before expiry evaluation", () => {
  ageFailure(stamp, { ...observation, slot: observation.slot + 1n }, "stale", "slot-age-over-limit");
  ageFailure(stamp, { ...observation, now: observation.now + 1 }, "stale", "time-age-over-limit");
  ageFailure(stamp, { slot: observation.slot + 1n, now: observation.now + 1 }, "stale",
    "slot-age-over-limit", "time-age-over-limit");
});

test("negative and future observations fail closed on either clock", () => {
  ageFailure({ ...stamp, quotedSlot: -1n }, observation, "unknown", "quote-slot-unknown");
  ageFailure({ ...stamp, quotedAt: -1 }, observation, "unknown", "quote-time-unknown");
  ageFailure(stamp, { ...observation, slot: -1n }, "unknown", "current-slot-unknown");
  ageFailure(stamp, { ...observation, now: -1 }, "unknown", "current-time-unknown");
  ageFailure(stamp, { ...observation, slot: stamp.quotedSlot - 1n }, "unknown", "quote-slot-after-current");
  ageFailure(stamp, { ...observation, now: stamp.quotedAt - 1 }, "unknown", "quote-time-after-current");
  ageFailure(stamp, { slot: stamp.quotedSlot - 1n, now: observation.now + 1 }, "stale",
    "quote-slot-after-current", "time-age-over-limit");
});

test("negative limits throw even with unknown observations and invalid fees", () => {
  const disclosure = syntheticTerms();
  disclosure.waterfall.service.amount.units = -1n;
  const missing = { quotedAt: "unknown", quotedSlot: "unknown" } as const;
  for (const bad of [{ ...limits, maxAgeSlots: -1n }, { ...limits, maxAgeSeconds: -1 }]) {
    assert.throws(() => checkQuoteFreshness(missing, observation, bad), RangeError);
    assert.throws(() => evaluateQuotePreflight({ disclosure, stamp: missing, now: observation, limits: bad }), RangeError);
  }
});

test("a fresh stamp cannot rescue stale or undisclosed pricing time", () => {
  const quote = syntheticTerms();
  const disclosedQuotedAt = stamp.quotedAt - 1;
  quote.expiry.freshness.quotedAt = disclosedQuotedAt;
  assert.equal(checkQuoteFreshness({ ...stamp, quotedAt: disclosedQuotedAt }, observation, limits).state, "stale");
  assert.deepEqual(preflight(quote), {
    ok: false, stage: "binding", reason: "quote-time-mismatch", quotedAt: stamp.quotedAt, disclosedQuotedAt,
  });
  const unknown = { ...quote, expiry: { ...quote.expiry, freshness: "unknown" } } satisfies Quote;
  assert.deepEqual(createDisclosure(unknown), unknown);
  assert.deepEqual(preflight(unknown), {
    ok: false, stage: "binding", reason: "disclosed-quote-time-unknown",
    quotedAt: stamp.quotedAt, disclosedQuotedAt: "unknown",
  });
});

test("an incomplete surrogate pair in preview text blocks the digest", () => {
  const quote = syntheticTerms();
  quote.orderEntryPreview.sentence += "\uD83D";
  assert.deepEqual(createDisclosure(quote), quote);
  assert.throws(() => quoteHash(quote), TypeError);
  assert.deepEqual(preflight(quote), {
    ok: false, stage: "hash", reason: "not-canonically-hashable",
    message: "lone UTF-16 surrogate in canonical JSON string",
  });
  quote.orderEntryPreview.sentence += "\uDE80";
  assert.notEqual(reviewedHash(quote), reviewedHash(syntheticTerms()));
});

test("preflight returns the first failing stage across all fault combinations", () => {
  const stages = ["freshness", "disclosure", "binding", "expiry", "hash"] as const;
  for (let mask = 0; mask < 2 ** stages.length; mask++) {
    const faults = stages.filter((_, index) => (mask & (1 << index)) !== 0);
    const quote = syntheticTerms();
    const current = { ...observation };
    if (faults.includes("freshness")) current.slot += 1n;
    if (faults.includes("disclosure")) quote.waterfall.service.exactUnits.denominator = 0n;
    if (faults.includes("binding")) quote.expiry.freshness.quotedAt += 1;
    if (faults.includes("expiry")) quote.expiry.expiresAt = current.now;
    if (faults.includes("hash")) quote.orderEntryPreview.sentence += "\uDFFF";
    const result = preflight(quote, stamp, current);
    assert.equal(result.ok ? "accepted" : result.stage, faults[0] ?? "accepted", faults.join(", "));
    if (!result.ok) assert.equal(Object.hasOwn(result, "hash"), false);
  }
});
