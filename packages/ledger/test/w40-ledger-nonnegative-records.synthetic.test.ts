/** No ledger quantity is negative, and a scoped claim read agrees with the log. All records are fabricated. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import fc from "fast-check";
import {
  checkClaimConsistency, claimStatus, FileLedgerStore, InMemoryLedgerStore, recordClaimReceipt,
} from "@bark/ledger";
import type { ClaimConsistency, ClaimFact, LedgerReadStore, LedgerRecord, LedgerStore } from "@bark/ledger";
import { decodeRecord, encodeRecord, parseRecord } from "../src/codec.js";
import {
  SYNTHETIC_BENEFICIARY, SYNTHETIC_PROJECT, syntheticEntitlement, syntheticJournal, syntheticPeriod,
  syntheticReceipt, syntheticReference,
} from "./fixtures/records.synthetic.js";

const WIDE = 10n ** 80n + 1n;
const OTHER_PERSON = "synthetic-other-beneficiary";
const NOT_COMPARED = { status: "unavailable", reason: "Ledger records could not be read and compared" };

/** Each place where a record holds a bigint, with a builder that puts a value there. */
const QUANTITIES: readonly (readonly [place: string, build: (units: bigint) => LedgerRecord])[] = [
  ["journalEntry.amount", amount => syntheticJournal({ amount })],
  ["entitlement.amount", amount => syntheticEntitlement({ amount })],
  ["entitlement.carriedFraction.millionthsOfBaseUnit",
    millionthsOfBaseUnit => syntheticEntitlement({ carriedFraction: { millionthsOfBaseUnit } })],
  ["claimReceipt.amount", amount => syntheticReceipt({ amount })],
];

function refusal(place: string): RegExp {
  return new RegExp("^Error: Expected nonnegative ledger quantity: " + place.split(".").at(-1)! + "$");
}

function journalPath(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-nonnegative-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "nested", "ledger.synthetic.jsonl");
}

function filled<S extends LedgerStore>(store: S, records: readonly LedgerRecord[]): S {
  for (const record of records) assert.equal(store.append(record), "appended");
  return store;
}

function bigintPlaces(value: unknown, path: string): string[] {
  if (typeof value === "bigint") return [path];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([name, child]) => bigintPlaces(child, path + "." + name));
}

test("the quantity list covers every bigint of the four record kinds", () => {
  const records = [syntheticJournal(), syntheticEntitlement(), syntheticPeriod(), syntheticReceipt()];
  // A later bigint field fails here until somebody decides whether it may be negative.
  assert.deepEqual(records.flatMap(record => bigintPlaces(record, record.kind)), QUANTITIES.map(([place]) => place));
});

test("the codec refuses a negative quantity in both directions and names the field", () => {
  for (const [place, build] of QUANTITIES) {
    for (const units of [1n, 2n ** 64n, WIDE]) {
      const valid = build(units);
      const negative = build(-units);
      const before = structuredClone(negative);
      assert.throws(() => parseRecord(negative, false), refusal(place), place);
      assert.throws(() => encodeRecord(negative), refusal(place), place);
      const wire = encodeRecord(valid);
      const negativeWire = wire.replace('"' + units + '"', '"-' + units + '"');
      assert.notEqual(negativeWire, wire, place);
      assert.throws(() => decodeRecord(negativeWire), refusal(place), place);
      assert.throws(() => parseRecord(JSON.parse(negativeWire), true), refusal(place), place);
      assert.deepEqual(negative, before);
    }
  }
});

test("zero, one and wide quantities pass the codec unchanged", () => {
  for (const [place, build] of QUANTITIES) {
    for (const units of [0n, 1n, 2n ** 53n + 1n, 2n ** 64n, WIDE]) {
      const record = build(units);
      assert.deepEqual(parseRecord(record, false), record, place);
      assert.deepEqual(decodeRecord(encodeRecord(record)), record, place);
      assert.equal(record.synthetic, true);
    }
  }
});

test("a refused negative record changes no store and leaves its id and key free", t => {
  for (const [place, build] of QUANTITIES) {
    const path = journalPath(t);
    const first = new FileLedgerStore(path);
    assert.throws(() => first.append(build(-1n)), refusal(place));
    assert.equal(existsSync(path), false, "a refused first record must not create the journal");

    const earlier = syntheticPeriod({ id: "synthetic-earlier" });
    for (const store of [filled(new InMemoryLedgerStore(), [earlier]), filled(first, [earlier])]) {
      const bytes = readFileSync(path);
      for (const units of [-1n, -WIDE]) assert.throws(() => store.append(build(units)), refusal(place));
      assert.deepEqual(store.records(), [earlier]);
      assert.deepEqual(readFileSync(path), bytes);
      // Not poisoned either: the same id and key still take the valid record.
      assert.equal(store.append(build(WIDE)), "appended");
      assert.throws(() => store.append(build(-WIDE)), refusal(place));
      assert.equal(store.append(build(WIDE)), "duplicate");
      assert.deepEqual(store.records(), [earlier, build(WIDE)]);
    }
    assert.deepEqual(new FileLedgerStore(path).records(), [earlier, build(WIDE)]);
  }
});

test("a journal with a negative quantity does not open, and its bytes stay as they were", t => {
  for (const [place, build] of QUANTITIES) {
    const path = journalPath(t);
    filled(new FileLedgerStore(path), [syntheticPeriod(), build(WIDE)]);
    const planted = readFileSync(path, "utf8").replace('"' + WIDE + '"', '"-' + WIDE + '"');
    writeFileSync(path, planted);
    assert.throws(() => new FileLedgerStore(path), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, "Invalid ledger record log at line 2");
      assert.match(String(error.cause), refusal(place));
      return true;
    });
    assert.equal(readFileSync(path, "utf8"), planted);
  }
});

test("recordClaimReceipt refuses a negative claim before it writes", () => {
  const store = new InMemoryLedgerStore();
  assert.throws(() => recordClaimReceipt(store, syntheticReceipt({ amount: -1n })), refusal("claimReceipt.amount"));
  assert.deepEqual(store.records(), []);
  assert.deepEqual(recordClaimReceipt(store, syntheticReceipt()), { write: "appended", claim: "evidenced" });
});

const receipt = (n: number, overrides = {}): ClaimFact =>
  syntheticReceipt({ id: "synthetic-receipt-" + n, idempotencyKey: "synthetic-key-" + n, amount: BigInt(n), ...overrides });
const journal = (n: number, overrides = {}): ClaimFact =>
  syntheticJournal({ id: "synthetic-journal-" + n, idempotencyKey: "synthetic-key-" + n, amount: BigInt(n), ...overrides });
const named = (...facts: readonly LedgerRecord[]) => facts.map(({ kind, id }) => ({ kind, id }));

const [A, B, C] = [receipt(1, { evidence: { status: "unknown" } }), journal(2), receipt(3)];
const FOREIGN = receipt(4, { beneficiaryId: OTHER_PERSON });
const OTHER_PROJECT = receipt(5, { projectId: "synthetic-other-project" });
const UNNAMED = journal(6, { beneficiary: { status: "unknown" } });
const LOG: readonly LedgerRecord[] = [syntheticEntitlement(), A, FOREIGN, B, syntheticPeriod(), OTHER_PROJECT, C, UNNAMED];

function check(store: LedgerReadStore): ClaimConsistency {
  return checkClaimConsistency(store, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY);
}
/** A store whose scoped read gives exactly these rows, whatever its log holds. */
function giving(returned: unknown, log: unknown = LOG): LedgerReadStore {
  return { records: () => log as readonly LedgerRecord[], claimFacts: () => returned as readonly ClaimFact[] };
}
function inconsistent(found: { missing?: unknown[]; duplicated?: unknown[]; mismatched?: unknown[] }): unknown {
  return { status: "inconsistent", missing: [], duplicated: [], mismatched: [], ...found };
}

test("the built-in stores agree with their own log, before and after a restart", t => {
  const path = journalPath(t);
  for (const store of [filled(new InMemoryLedgerStore(), LOG), filled(new FileLedgerStore(path), LOG), new FileLedgerStore(path)]) {
    assert.deepEqual(check(store), { status: "consistent", compared: 3 });
    assert.deepEqual(checkClaimConsistency(store, SYNTHETIC_PROJECT, OTHER_PERSON), { status: "consistent", compared: 1 });
    // No fact on either side is unknown, and never reads as an agreement about zero claims.
    assert.deepEqual(checkClaimConsistency(store, SYNTHETIC_PROJECT, "synthetic-absent"), { status: "unknown" });
    assert.deepEqual(store.records(), LOG);
  }
  assert.deepEqual(check(new InMemoryLedgerStore()), { status: "unknown" });
});

test("each fault of a scoped read is reported under the record that has it", () => {
  const overstated = { ...A, amount: A.amount + 1n };
  const cases: readonly (readonly [name: string, returned: readonly LedgerRecord[], expected: unknown])[] = [
    ["nothing wrong", [A, B, C], { status: "consistent", compared: 3 }],
    ["one claim left out", [A, C], inconsistent({ missing: named(B) })],
    ["every claim left out", [], inconsistent({ missing: named(A, B, C) })],
    ["one claim twice", [A, B, C, A], inconsistent({ duplicated: named(A) })],
    ["one claim three times", [A, A, A, B, C], inconsistent({ duplicated: named(A) })],
    ["one base unit more", [overstated, B, C], inconsistent({ mismatched: named(A) })],
    ["negative amount", [A, B, { ...C, amount: -C.amount }], inconsistent({ mismatched: named(C) })],
    ["unknown evidence shown as observed",
      [{ ...A, evidence: { status: "observed", reference: syntheticReference() } }, B, C], inconsistent({ mismatched: named(A) })],
    ["synthetic label dropped", [A, B, { ...C, synthetic: undefined }], inconsistent({ mismatched: named(C) })],
    ["claim moved to another person", [A, B, { ...C, beneficiaryId: OTHER_PERSON } as LedgerRecord],
      inconsistent({ mismatched: named(C) })],
    ["claim of another person", [A, FOREIGN, B, C], inconsistent({ mismatched: named(FOREIGN) })],
    ["journal entry that names nobody", [A, B, C, UNNAMED], inconsistent({ mismatched: named(UNNAMED) })],
    ["claim that the log never held", [A, B, C, receipt(9)], inconsistent({ mismatched: named(receipt(9)) })],
    ["same id under another kind", [journal(1, { id: A.id }), B, C],
      inconsistent({ missing: named(A), mismatched: named(journal(1, { id: A.id })) })],
    ["first claim last", [B, C, A], inconsistent({ mismatched: named(A) })],
    ["reversed", [C, B, A], inconsistent({ mismatched: named(B, A) })],
    ["a good copy and an altered copy", [A, overstated, B, C], inconsistent({ duplicated: named(A), mismatched: named(A) })],
    ["three faults at once", [overstated, C, C], inconsistent({ missing: named(B), duplicated: named(C), mismatched: named(A) })],
  ];
  for (const [name, returned, expected] of cases) assert.deepEqual(check(giving(returned)), expected, name);
});

test("a log that repeats an id or key is reported although the scoped read copies it exactly", () => {
  const sameKey = receipt(7, { idempotencyKey: C.idempotencyKey });
  const repeated = (log: readonly ClaimFact[]) => check(giving(log, log));
  assert.deepEqual(repeated([A, C, A]), inconsistent({ duplicated: named(A) }));
  assert.deepEqual(repeated([A, C, sameKey]), inconsistent({ duplicated: named(sameKey) }));
  // The same id under a new key contradicts the first record as well as repeating it.
  const sameId = receipt(1, { idempotencyKey: "synthetic-key-8" });
  assert.deepEqual(repeated([A, C, sameId]), inconsistent({ duplicated: named(A), mismatched: named(A) }));
  // Keys count within one record kind, as they do for append.
  assert.deepEqual(repeated([C, journal(7, { idempotencyKey: C.idempotencyKey })]), { status: "consistent", compared: 2 });
  // Once in the scoped read and twice in the log is still a repeat.
  assert.deepEqual(check(giving([A, C], [A, C, A])), inconsistent({ duplicated: named(A) }));
  assert.deepEqual(check(giving([A, C], [A, C, sameId])), inconsistent({ duplicated: named(A) }));
});

test("a claim without any record in the log is a mismatch, not unknown", () => {
  assert.deepEqual(check(giving([A], [])), inconsistent({ mismatched: named(A) }));
  assert.deepEqual(check(giving([], [])), { status: "unknown" });
  assert.deepEqual(check(giving([], [FOREIGN, UNNAMED])), { status: "unknown" });
});

test("a failed, absent or unreadable read is unavailable and never consistent", t => {
  const fail = (): never => { throw new Error("synthetic read failure"); };
  assert.deepEqual(check({ records: () => LOG }),
    { status: "unavailable", reason: "Ledger record store has no scoped claim read" });
  assert.deepEqual(check({ records: fail, claimFacts: () => [A, B, C] }), NOT_COMPARED);
  assert.deepEqual(check({ records: () => LOG, claimFacts: fail }), NOT_COMPARED);
  const unreadable: readonly (readonly [string, unknown])[] = [
    ["null", null], ["text", ""], ["set", new Set([A, B, C])], ["list-like object", { length: 0 }],
    ["hole", new Array(1)], ["null row", [A, null]], ["row without an id", [{ ...A, id: undefined }]],
    ["row without a kind", [{ ...A, kind: 1 }]], ["promise", Promise.resolve([A, B, C])], ["proxy", new Proxy([A, B, C], {})],
  ];
  for (const [name, rows] of unreadable) {
    assert.deepEqual(check(giving(rows)), NOT_COMPARED, "scoped read: " + name);
    assert.deepEqual(check(giving([A, B, C], rows)), NOT_COMPARED, "log: " + name);
  }
  // One invalid record, even an unrelated one, leaves open what the log holds.
  const damaged = [...LOG, { ...FOREIGN, id: "synthetic-damaged", amount: -1n }];
  assert.deepEqual(check(giving([A, B, C], damaged)), NOT_COMPARED);

  const path = journalPath(t);
  const store = filled(new FileLedgerStore(path), LOG);
  rmSync(path);
  mkdirSync(path);
  assert.throws(() => store.append(syntheticPeriod({ id: "synthetic-later" })));
  assert.deepEqual(check(store), NOT_COMPARED);
});

test("the check reads each side once, changes nothing and exposes no foreign contents", () => {
  const calls: unknown[] = [];
  let amountReads = 0;
  const shifting = { ...C, get amount() { return amountReads++ === 0 ? C.amount : C.amount + 1n; } };
  const live = structuredClone(LOG);
  const store: LedgerReadStore = {
    records() { calls.push(["records", this === store]); return live; },
    claimFacts(...scope) { calls.push(["claimFacts", this === store, ...scope]); return [A, B, shifting]; },
  };
  assert.deepEqual(check(store), { status: "consistent", compared: 3 });
  assert.equal(amountReads, 1);
  assert.deepEqual(calls, [["claimFacts", true, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY], ["records", true]]);
  assert.deepEqual(live, LOG);

  const answer = check(giving([A, B, C, FOREIGN]));
  if (answer.status !== "inconsistent") assert.fail("expected a mismatch");
  assert.deepEqual(answer.mismatched, [{ kind: "claimReceipt", id: FOREIGN.id }]);
  // claimStatus leaves the reported record out as well.
  assert.deepEqual(claimStatus(giving([A, B, C, FOREIGN]), SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY),
    { status: "observed", facts: [A, B, C] });
});

test("generated scoped reads match a plain model of missing, duplicated and mismatched claims", () => {
  const seen = { consistent: 0, missing: 0, duplicated: 0, mismatched: 0 };
  const reads = fc.integer({ min: 1, max: 6 }).chain(size => fc.tuple(fc.constant(size), fc.oneof(
    fc.constant(Array.from({ length: size }, (_, place) => ({ place, altered: false }))),
    fc.array(fc.record({ place: fc.nat({ max: size - 1 }), altered: fc.nat({ max: 5 }).map(n => n === 0) }), { maxLength: 9 }),
  )));
  fc.assert(fc.property(reads, ([size, rows]) => {
    const log = Array.from({ length: size }, (_, n) => n % 2 === 0 ? receipt(n + 1) : journal(n + 1));
    const store = filled(new InMemoryLedgerStore(), log.flatMap((fact, n) => [fact, receipt(n + 20, { beneficiaryId: OTHER_PERSON })]));
    assert.deepEqual(check(store), { status: "consistent", compared: size });
    const returned = rows.map(({ place, altered }) => altered ? { ...log[place]!, recordedAt: "2026-02-01T00:00:00.000Z" } : log[place]!);

    // Stated once for each log place, straight from the contract and without the order of the walk.
    const places = log.map((_, place) => place);
    const missing = places.filter(place => !rows.some(row => row.place === place));
    const duplicated = places.filter(place => rows.filter(row => row.place === place).length > 1);
    const mismatched = places.filter(place => {
      const first = rows.findIndex(row => row.place === place);
      return rows.some(row => row.place === place && row.altered) ||
        rows.slice(0, Math.max(first, 0)).some(row => !row.altered && row.place > place);
    });
    const answer = check({ records: () => store.records(), claimFacts: () => returned });
    if (missing.length + duplicated.length + mismatched.length === 0) {
      assert.deepEqual(answer, { status: "consistent", compared: size });
      seen.consistent++;
      return;
    }
    if (answer.status !== "inconsistent") assert.fail("expected an inconsistency, got " + answer.status);
    const inLogOrder = (found: readonly { id: string }[]) => found.map(({ id }) => log.findIndex(fact => fact.id === id)).sort((a, b) => a - b);
    assert.deepEqual(answer.missing, named(...missing.map(place => log[place]!)));
    assert.deepEqual(inLogOrder(answer.duplicated), duplicated);
    assert.deepEqual(inLogOrder(answer.mismatched), mismatched);
    seen.missing += Number(missing.length > 0);
    seen.duplicated += Number(duplicated.length > 0);
    seen.mismatched += Number(mismatched.length > 0);
  }), { numRuns: 400, seed: 20270101 });
  // Without every kind of answer, the comparison would prove little.
  assert.ok(Object.values(seen).every(count => count > 50), JSON.stringify(seen));
});
