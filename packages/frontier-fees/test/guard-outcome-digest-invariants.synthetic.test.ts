import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { journalDigest } from "../src/binding.js";
import { amount, check, evidence, maximum } from "../src/guard.js";
import { outcome, type Branch } from "../src/outcome.js";
import { waterfall, type FeeSheet } from "../src/waterfall.js";
import { clock, fixture, grant, InMemorySerializableStore, request, sheet } from "./fixtures.synthetic.js";

const u64 = 18_446_744_073_709_551_615n;
const outside = new RangeError("outside unsigned base-unit range");
const labels = { synthetic: true, profile: "test", feeSheetStatus: "provisional" };
const zeroSheet: FeeSheet = {
  ...sheet(), stages: [sheet().stages[0].map(row => ({ ...row, bps: 0n }))],
};

// check receives a predicate. Its callers supply the amount and evidence rules.
test("check preserves the refusal reason for every falsy predicate", () => {
  for (const predicate of [false, null, undefined, "", 0, 0n, NaN]) {
    assert.throws(() => check(predicate, "missing proof"), new RangeError("missing proof"));
  }
  assert.doesNotThrow(() => check("payer/X", "missing source"));
});

test("amount preserves adjacent integers beyond Number precision", () => {
  assert.equal(maximum, u64);
  for (const n of [1n << 53n, (1n << 53n) + 1n, u64 - 1n, u64]) assert.equal(amount(n), n);
  for (const n of [u64 + 1n, 1n << 128n, -1n, -1, 0.5, 1, NaN, "0", null, undefined, Object(1n)]) {
    assert.throws(() => amount(n as bigint), outside, String(n));
  }
});

test("only a qualified sheet can price the last unsigned unit", () => {
  assert.deepEqual(evidence, labels);
  assert.ok(Object.isFrozen(evidence));
  const { synthetic, profile, feeSheetStatus, gross, total, net } = waterfall(u64, zeroSheet);
  assert.deepEqual({ synthetic, profile, feeSheetStatus }, labels);
  assert.deepEqual([gross, total, net], [u64, 0n, u64]);
  assert.throws(() => waterfall(u64 + 1n, zeroSheet), outside);
  for (const field of ["synthetic", "profile", "provisional"] as const) {
    for (const value of [undefined, "unknown"]) {
      const unqualified = { ...zeroSheet, [field]: value };
      for (const n of [u64, u64 + 1n]) {
        assert.throws(() => waterfall(n, unqualified), new RangeError("missing provisional sheet"), field);
      }
    }
  }
});

const empty: Branch = { principal: [], charges: [], reserves: [], receipts: [] };
const debit = (resource: string, units: bigint) => ({ resource, units });
const receipt = { destination: "recipient/Y", gross: 11n, withholding: 2n, minimum: 9n };

test("each combination of Branch collections has one complete projection", () => {
  // Branch has four independent collections. Exercise all sixteen presence masks.
  for (let mask = 0; mask < 16; mask++) {
    const branch: Branch = {
      principal: mask & 1 ? [debit("payer/X", 8n)] : [],
      charges: mask & 2 ? [debit("sponsor/G", 3n)] : [],
      reserves: mask & 4 ? [{ ...debit("rent/G", 5n), recovery: "owner" }] : [],
      receipts: mask & 8 ? [receipt] : [],
    };
    const expected = {
      ...labels,
      gross: [
        ...(mask & 1 ? [debit("payer/X", 8n)] : []),
        ...(mask & 2 ? [debit("sponsor/G", 3n)] : []),
        ...(mask & 4 ? [debit("rent/G", 5n)] : []),
      ],
      expense: [
        ...(mask & 2 ? [{ ...debit("sponsor/G", 3n), basis: "debit" }] : []),
        ...(mask & 8 ? [{ ...debit("recipient/Y", 2n), basis: "proceeds" }] : []),
      ],
      reserve: mask & 4 ? [{ ...debit("rent/G", 5n), recovery: "owner" }] : [],
      receipts: mask & 8 ? [{ ...receipt, net: 9n }] : [],
      incurred: [],
    };
    assert.deepEqual(outcome(branch), expected, "branch mask " + mask);
    assert.deepEqual(outcome(structuredClone(branch)), expected, "replay mask " + mask);
  }
});

test("gross is bounded per source across principal, charges and reserves", () => {
  const branch = (units: bigint): Branch => ({
    ...empty,
    principal: [debit("payer/X", u64 - 3n), debit("payer/Y", u64)],
    charges: [debit("payer/X", 1n)],
    reserves: [{ ...debit("payer/X", units), recovery: "payer" }],
  });
  assert.deepEqual(outcome(branch(2n)).gross, [debit("payer/X", u64), debit("payer/Y", u64)]);
  assert.throws(() => outcome(branch(3n)), outside);
  assert.throws(() => outcome(branch(-1n)), outside);
});

test("blank sources and recovery authorities cannot support a debit", () => {
  for (const units of [0n, u64, u64 + 1n]) {
    const missing = debit(" \t", units);
    assert.throws(() => outcome({ ...empty, principal: [missing] }), /missing source/);
    assert.throws(() => outcome({ ...empty, charges: [missing] }), /missing source/);
    assert.throws(() => outcome({ ...empty, reserves: [{ ...missing, recovery: "payer" }] }), /missing source/);
    const reserve = { ...debit("payer/X", units), recovery: " " };
    assert.throws(() => outcome({ ...empty, reserves: [reserve] }), units > u64 ? outside : /missing recovery authority/);
  }
});

test("each debit and receipt amount is checked before arithmetic", () => {
  for (const value of [-1n, u64 + 1n, NaN, 0.5, "1", undefined]) {
    const line = debit("payer/X", value as bigint);
    assert.throws(() => outcome({ ...empty, principal: [line] }), outside);
    assert.throws(() => outcome({ ...empty, charges: [line] }), outside);
    assert.throws(() => outcome({ ...empty, reserves: [{ ...line, recovery: "payer" }] }), outside);
    for (const field of ["gross", "withholding", "minimum"] as const) {
      assert.throws(() => outcome({ ...empty, receipts: [{ ...receipt, [field]: value }] }), outside, field);
    }
  }
});

test("a withholding of one base unit is still an expense", () => {
  for (const withholding of [0n, 1n]) {
    const row = { destination: "recipient/Y", gross: 1n, withholding, minimum: 0n };
    const result = outcome({ ...empty, receipts: [row] });
    assert.deepEqual(result.receipts, [{ ...row, net: 1n - withholding }]);
    assert.deepEqual(result.expense, withholding === 0n ? [] : [
      { resource: "recipient/Y", units: 1n, basis: "proceeds" },
    ]);
    assert.deepEqual(result.gross, []);
  }
});

test("withholding cannot breach zero or the recipient minimum", () => {
  for (const row of [
    { ...receipt, withholding: 3n },
    { ...receipt, gross: 0n, withholding: 1n, minimum: 0n },
    { ...receipt, destination: " " },
  ]) assert.throws(() => outcome({ ...empty, receipts: [row] }), /recipient shortfall/);
});

test("receipt destinations must be unique even with different amounts", () => {
  const second = { ...receipt, gross: u64, withholding: 0n, minimum: u64 };
  assert.throws(() => outcome({ ...empty, receipts: [receipt, second] }), /duplicate destination/);
  const other = { ...second, destination: "other/Y" };
  assert.deepEqual(outcome({ ...empty, receipts: [receipt, other] }).receipts,
    [{ ...receipt, net: 9n }, { ...other, net: u64 }]);
});

test("unknown branches and missing collections cannot produce an empty outcome", () => {
  const malformed: unknown[] = [null, undefined, "unknown", { kind: "unknown" }];
  for (const value of malformed) {
    assert.throws(() => outcome(value as Branch), TypeError);
  }
  for (const field of Object.keys(empty)) {
    assert.throws(() => outcome({ ...empty, [field]: undefined }), TypeError, field);
  }
});

test("only an array can state that there is no principal", () => {
  const refusal = new TypeError("principal must be an array");
  // The other collections are known, so accepting one would report the charge as the whole debit.
  const known: Branch = { ...empty, charges: [debit("sponsor/G", 3n)], receipts: [receipt] };
  const row = debit("payer/X", 8n);
  const refused: [string, unknown][] = [
    ["empty string", ""], ["empty Set", new Set()], ["empty Map", new Map()],
    ["empty bytes", new Uint8Array()], ["plain object", {}],
    // These pass a length or instanceof test but are not arrays.
    ["array-like", { length: 0 }], ["array prototype", Object.create(Array.prototype)],
    ["empty iterator", [].values()], ["Set of debits", new Set([row])], ["text", "x"],
    ["null", null], ["undefined", undefined], ["zero", 0n],
  ];
  for (const [name, principal] of refused) {
    for (const branch of [empty, known]) {
      assert.throws(() => outcome({ ...branch, principal: principal as Branch["principal"] }), refusal, name);
    }
  }
  // An empty array still states zero principal, and a listed debit is still counted.
  assert.deepEqual(outcome({ ...known, principal: Object.freeze([]) }).gross, known.charges);
  assert.deepEqual(outcome({ ...known, principal: Object.freeze([row]) }).gross, [row, ...known.charges]);
  // A changing getter: the list that passed the check must be the list that is counted.
  let reads = 0;
  const changing = { ...known, get principal() { return (reads++ === 0 ? [row] : "") as Branch["principal"]; } };
  assert.deepEqual(outcome(changing).gross, [row, ...known.charges]);
  assert.equal(reads, 1);
});

async function reserveMaximum(id: string) {
  const g = grant(id, "op", u64, 40n, u64, undefined, undefined, zeroSheet);
  const store = new InMemorySerializableStore([g], g.review.caps, clock);
  const command = request(g);
  const { operation, idempotencyKey: key } = command;
  await store.commitReservation(command);
  const terminal = { ...fixture, type: "terminal", operation, key, outcome: "success", actual: g.review.gross } as const;
  return { g, store, command, terminal };
}

test("the maximum debit needs matching reservation evidence", async () => {
  const { store, terminal } = await reserveMaximum("boundary");
  const [principal, gas] = terminal.actual;
  assert.equal(principal.units, u64);
  const pending = store.checkpoint();
  for (const units of [u64, u64 + 1n]) {
    const actual = [{ ...principal, units }, gas];
    assert.throws(() => store.reconcile({ ...terminal, key: "unknown", actual }), /invalid terminal/);
    assert.throws(() => store.reconcile({ ...terminal, actual: [debit("other/X", units), gas] }),
      units === u64 ? /unqualified breach/ : outside);
  }
  assert.throws(() => store.reconcile({ ...terminal, actual: [{ ...principal, units: u64 + 1n }, gas] }), outside);
  assert.deepEqual(store.checkpoint(), pending);
  store.reconcile(terminal);
  assert.deepEqual(store.projection(terminal.operation).spent, terminal.actual);
});

test("journalDigest binds every scalar in the store snapshot", async () => {
  const { g, store, command, terminal } = await reserveMaximum("journal");
  store.quarantine(terminal.operation, terminal.key, journalDigest(command), terminal.actual.map(row => row.resource));
  store.reconcile(terminal);
  assert.throws(() => store.reconcile({ ...terminal, outcome: "partial" }), /conflicting terminal/);
  const { snapshot, anchor } = store.checkpoint();
  assert.deepEqual(snapshot.events.map(event => event.type), ["reserve", "quarantine", "terminal", "conflict"]);
  const journal = [[g], g.review.caps, snapshot];
  assert.equal(journalDigest(structuredClone(journal)), anchor);

  // Change one field at a time, including array slots and nested disputed debits.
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
      assert.notEqual(journalDigest(journal), anchor, field);
      Reflect.set(node, key, value);
    }
  }
  visit(snapshot, "snapshot");
  assert.equal(journalDigest(journal), anchor);
});

test("journalDigest sorts record keys recursively but retains array order", () => {
  const a = { resource: "payer/X", units: 1n };
  const b = { resource: "payer/Y", units: 2n };
  const digest = journalDigest({ gross: [a, b], ordinal: 1n });
  assert.equal(journalDigest({ ordinal: 1n, gross: [{ units: 1n, resource: "payer/X" }, b] }), digest);
  assert.notEqual(journalDigest({ gross: [b, a], ordinal: 1n }), digest);
  assert.notEqual(journalDigest({ gross: [a], ordinal: 1n }), digest);
  assert.notEqual(journalDigest({ actual: [a, b], ordinal: 1n }), digest);
});

test("journalDigest binds lexical key order and the exact domain prefix", () => {
  const value = { "2": 2, "10": 10n };
  const bytes = '["record",[["10",["bigint","10"]],["2",["number",2]]]]';
  for (const domain of ["", "synthetic/journal\0"]) {
    assert.equal(journalDigest(value, domain), createHash("sha256").update(domain + bytes).digest("hex"));
  }
});

test("journalDigest distinguishes native types and adjacent large units", () => {
  const values = [1n, "1", 1, true, null, [1n], { "0": 1n }, u64 - 1n, u64];
  const digests = values.map(units => journalDigest({ units }));
  assert.equal(new Set(digests).size, values.length);
});

test("journalDigest refuses unsupported or nonfinite journal fields", () => {
  for (const units of [undefined, NaN, Infinity, -Infinity]) {
    assert.throws(() => journalDigest({ gross: [{ units }] }), TypeError);
  }
});
