import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { journalDigest } from "../src/binding.js";
import { amount, check, evidence, maximum } from "../src/guard.js";
import { outcome, type Branch } from "../src/outcome.js";
import type { InMemorySerializableStore } from "../src/store.js";
import { waterfall, type FeeSheet } from "../src/waterfall.js";

const labels = { synthetic: true, profile: "test", feeSheetStatus: "provisional" } as const;
const limit = 18_446_744_073_709_551_615n;
const outside = { name: "RangeError", message: "outside unsigned base-unit range" };

// check asserts a predicate. Its callers supply the amount and evidence rules.
test("check rejects every falsy predicate with the caller's reason", () => {
  for (const value of [false, undefined, null, "", 0, 0n, NaN]) {
    assert.throws(() => check(value, "missing proof"), { name: "RangeError", message: "missing proof" });
  }
  assert.doesNotThrow(() => check(evidence, "missing proof"));
});

test("amount preserves adjacent integers beyond safe number precision", () => {
  assert.equal(maximum, limit);
  for (const units of [1n << 53n, (1n << 53n) + 1n, limit - 1n, limit]) {
    assert.equal(amount(units), units);
  }
  for (const units of [-1n, limit + 1n, 1n << 128n, -1, 0.5, NaN, 1, "0", Object(1n), null]) {
    assert.throws(() => amount(units as bigint), outside);
  }
});

test("fee evidence is frozen and explicitly provisional", () => {
  assert.deepEqual(evidence, labels);
  assert.ok(Object.isFrozen(evidence));
});

test("sheet evidence and amount bounds apply independently at the u64 ceiling", () => {
  const sheet: FeeSheet = {
    synthetic: true, profile: "test", provisional: true, version: "synthetic-v1",
    stages: [[{ category: "service", bps: 0n }]],
  };
  const result = waterfall(limit, sheet);
  assert.deepEqual([result.net, result.total, result.rows[0].units], [limit, 0n, 0n]);
  assert.deepEqual([result.synthetic, result.profile, result.feeSheetStatus], [true, "test", "provisional"]);
  assert.throws(() => waterfall(limit + 1n, sheet), outside);
  for (const patch of [{ synthetic: undefined }, { provisional: undefined }, { profile: undefined },
    { synthetic: 1 }, { provisional: "true" }, { profile: "unknown" }]) {
    for (const gross of [0n, limit, limit + 1n]) {
      assert.throws(() => waterfall(gross, { ...sheet, ...patch } as FeeSheet),
        { name: "RangeError", message: "missing provisional sheet" });
    }
  }
});

const empty: Required<Branch> = { principal: [], charges: [], reserves: [], receipts: [] };
const debit = (resource: string, units: bigint) => ({ resource, units });
const receipt = { destination: "recipient/Y", gross: 11n, withholding: 3n, minimum: 8n };

test("all sixteen Branch combinations produce one complete projection each", () => {
  // Distinct weights identify each subset of debits by its total.
  for (const principal of [0n, 1n]) for (const charge of [0n, 2n]) {
    for (const reserve of [0n, 4n]) for (const credit of [false, true]) {
      const branch = {
        principal: principal ? [debit("payer/X", principal)] : [],
        charges: charge ? [debit("payer/X", charge)] : [],
        reserves: reserve ? [{ ...debit("payer/X", reserve), recovery: "payer" }] : [],
        receipts: credit ? [receipt] : [],
      };
      const units = principal + charge + reserve;
      assert.deepEqual(outcome(branch), {
        ...labels, gross: units ? [debit("payer/X", units)] : [],
        receipts: credit ? [{ ...receipt, net: 8n }] : [],
        expense: [
          ...(charge ? [{ ...debit("payer/X", 2n), basis: "debit" }] : []),
          ...(credit ? [{ ...debit("recipient/Y", 3n), basis: "proceeds" }] : []),
        ],
        reserve: reserve ? [{ ...debit("payer/X", 4n), recovery: "payer" }] : [], incurred: [],
      }, "gross " + units + ", receipt " + credit);
    }
  }
});

test("gross limits apply per resource across all three debit legs", () => {
  const branch = {
    ...empty, principal: [debit("z/X", limit - 3n), debit("a/X", limit)],
    charges: [debit("z/X", 1n), debit("z/X", 1n)],
    reserves: [{ ...debit("z/X", 1n), recovery: "z" }],
  };
  const result = outcome(branch);
  assert.deepEqual(result.gross, [debit("z/X", limit), debit("a/X", limit)]);
  assert.deepEqual(result.expense, [
    { ...debit("z/X", 1n), basis: "debit" }, { ...debit("z/X", 1n), basis: "debit" },
  ]);
  for (const leg of ["principal", "charges", "reserves"] as const) {
    const extra = { ...debit("z/X", 1n), recovery: "z" };
    assert.throws(() => outcome({ ...branch, [leg]: [...branch[leg], extra] }), outside, leg);
  }
});

test("each debit must be valid before aggregation", () => {
  for (const leg of ["principal", "charges", "reserves"] as const) {
    for (const units of [-1n, limit + 1n, NaN, 0.5, "1"]) {
      const bad = { resource: "payer/X", units, recovery: "payer" };
      const branch = { ...empty, [leg]: [{ ...debit("payer/X", 1n), recovery: "payer" }, bad] };
      assert.throws(() => outcome(branch), outside, leg);
    }
  }
});

test("zero debits still require sources and reserve recovery authority", () => {
  for (const leg of ["principal", "charges", "reserves"] as const) {
    assert.throws(() => outcome({ ...empty, [leg]: [{ ...debit(" \t", 0n), recovery: "payer" }] }),
      /missing source/, leg);
  }
  assert.throws(() => outcome({ ...empty, reserves: [{ ...debit("payer/X", 0n), recovery: " " }] }),
    /missing recovery authority/);
});

test("each receipt amount is checked before calculating shortfall", () => {
  for (const field of ["gross", "withholding", "minimum"] as const) {
    for (const units of [-1n, limit + 1n, NaN, 1.5, "1"]) {
      assert.throws(() => outcome({ ...empty, receipts: [{ ...receipt, [field]: units }] }), outside, field);
    }
  }
});

test("full withholding can reach zero but cannot create debt", () => {
  const full = { ...receipt, gross: limit, withholding: limit, minimum: 0n };
  const other = { destination: "other/Y", gross: limit, withholding: 0n, minimum: limit };
  const result = outcome({ ...empty, receipts: [full, other] });
  assert.deepEqual(result.receipts, [{ ...full, net: 0n }, { ...other, net: limit }]);
  assert.deepEqual(result.expense, [{ ...debit("recipient/Y", limit), basis: "proceeds" }]);
  for (const change of [{ gross: limit - 1n }, { minimum: 1n }, { destination: " " }]) {
    assert.throws(() => outcome({ ...empty, receipts: [{ ...full, ...change }] }), /recipient shortfall/);
  }
  assert.throws(() => outcome({ ...empty, receipts: [full, receipt] }), /duplicate destination/);
});

test("one base unit of withholding is recorded as proceeds expense", () => {
  const one = { destination: "recipient/one", gross: 1n, withholding: 1n, minimum: 0n };
  const zero = { destination: "recipient/zero", gross: 1n, withholding: 0n, minimum: 1n };
  const result = outcome({ ...empty, receipts: [one, zero] });
  assert.deepEqual(result.receipts, [{ ...one, net: 0n }, { ...zero, net: 1n }]);
  assert.deepEqual(result.expense, [{ ...debit("recipient/one", 1n), basis: "proceeds" }]);
});

test("unknown branches and missing vectors cannot imply zero exposure", () => {
  for (const value of [null, "unknown", {}, { kind: "unknown" }]) {
    assert.throws(() => outcome(value as Branch), TypeError);
  }
  for (const field of Object.keys(empty)) {
    for (const value of [undefined, null, "unknown"]) {
      assert.throws(() => outcome({ ...empty, [field]: value }), TypeError, field);
    }
  }
});

test("an empty string cannot stand in for principal", {
  todo: "F3 accepts empty string principal as zero, packages/frontier-fees/src/outcome.ts:13",
}, () => {
  const malformed = { ...empty, principal: "", charges: [debit("payer/X", 1n)] };
  assert.throws(() => outcome(malformed as unknown as Branch));
});

type Snapshot = ReturnType<InMemorySerializableStore["checkpoint"]>["snapshot"];
const operation = "synthetic-transfer";
const key = "attempt-1";
const terminal = {
  synthetic: true, profile: "test", type: "terminal", operation, key, outcome: "success",
  actual: [debit("payer/X", limit - 1n), debit("payer/G", 3n)],
} as const;
const journal = {
  synthetic: true, profile: "test", highTime: 123,
  events: [
    { ...labels, type: "reserve", operation, ordinal: 1n, idempotencyKey: key, grant: "review-1",
      fingerprint: "a".repeat(64), gross: [debit("payer/X", limit), debit("payer/G", 3n)] },
    terminal,
    { synthetic: true, profile: "test", type: "conflict", operation,
      disputed: { ...terminal, outcome: "failed", actual: [debit("payer/X", 0n), debit("payer/G", 3n)] } },
    { synthetic: true, profile: "test", type: "quarantine", operation, key,
      evidenceDigest: "b".repeat(64), resources: ["payer/X", "payer/G"] },
  ],
} satisfies Snapshot;

test("journal digests match a hand-written typed record with domain prefix", () => {
  const domain = "bark/f3/synthetic-review/bound-v1\0";
  const value = { units: 9_007_199_254_740_993n, tags: [true, "X"] };
  const wire = '["record",[["tags",["array",[["boolean",true],["string","X"]]]],["units",["bigint","9007199254740993"]]]]';
  assert.equal(journalDigest(value), createHash("sha256").update(wire).digest("hex"));
  assert.equal(journalDigest(value, domain), createHash("sha256").update(domain + wire).digest("hex"));
});

test("every scalar in the journal snapshot binds its digest", () => {
  const baseline = journalDigest(journal);
  const copy = structuredClone(journal);
  let changes = 0;
  function visit(node: object, path: string) {
    for (const [key, value] of Object.entries(node)) {
      const field = path + "." + key;
      if (value !== null && typeof value === "object") {
        visit(value, field);
        continue;
      }
      const changed = typeof value === "bigint" ? value + 1n :
        typeof value === "number" ? value + 1 : typeof value === "boolean" ? !value : value + "-changed";
      Reflect.set(node, key, changed);
      assert.notEqual(journalDigest(copy), baseline, field);
      Reflect.set(node, key, value);
      changes++;
    }
  }
  visit(copy, "snapshot");
  // Envelope, reservation, terminal, conflict and quarantine.
  assert.equal(changes, 3 + 13 + 10 + 14 + 8);
  assert.equal(journalDigest(copy), baseline);
});

test("journal order ignores record insertion but preserves array positions", () => {
  const baseline = journalDigest(journal);
  const reordered = {
    highTime: journal.highTime, events: journal.events.map(event => event.type === "terminal"
      ? { ...event, actual: event.actual.map(({ resource, units }) => ({ units, resource })) } : event),
    profile: "test", synthetic: true,
  };
  assert.equal(journalDigest(reordered), baseline);
  assert.notEqual(journalDigest({ ...journal, events: [...journal.events].reverse() }), baseline);
  assert.notEqual(journalDigest({ ...terminal, actual: [...terminal.actual].reverse() }), journalDigest(terminal));
});

test("native units cannot be replaced by wire strings or numbers", () => {
  const variants = [1n, "1", 1, true, null, [1n], { 0: 1n }];
  const digests = variants.map(units => journalDigest({ units }));
  assert.equal(new Set(digests).size, variants.length);
  assert.notEqual(journalDigest({ units: 1n }), journalDigest({ amount: 1n }));
  assert.notEqual(journalDigest({ units: 0n }), journalDigest({}));
});

test("invalid journal scalars cannot silently disappear", () => {
  for (const units of [NaN, Infinity, -Infinity, undefined]) {
    assert.throws(() => journalDigest({ actual: [{ units }] }), TypeError);
  }
});
