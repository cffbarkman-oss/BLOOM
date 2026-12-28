/**
 * claimStatus may read through a scoped claimFacts. These tests hold it to the answers of the
 * implementation it replaced, which copied the whole log. Every record here is fabricated.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import fc from "fast-check";
import * as publicApi from "../src/index.js";
import { isClaimFact } from "../src/claim-facts.js";
import { claimStatus, createClaimStatusQuery } from "../src/status.js";
import type { ClaimFact, ClaimStatus } from "../src/status.js";
import { FileLedgerStore, InMemoryLedgerStore } from "../src/store.js";
import type { LedgerReadStore, LedgerStore } from "../src/store.js";
import type { BeneficiaryId, Evidence, LedgerRecord, ProjectId, RecordEvidence } from "../src/types.js";
import {
  SYNTHETIC_BENEFICIARY, SYNTHETIC_PROJECT, syntheticEntitlement, syntheticJournal, syntheticPeriod,
  syntheticReceipt, syntheticReference,
} from "./fixtures/records.synthetic.js";

const OTHER_PROJECT = "synthetic-other-project";
const OTHER_BENEFICIARY = "synthetic-other-beneficiary";
const UNAVAILABLE = { status: "unavailable", reason: "Ledger record store unavailable" };

/** The body of claimStatus as it stood before claimFacts, kept word for word as the reference answer. */
function originalClaimStatus(store: LedgerReadStore, projectId: ProjectId, beneficiary: BeneficiaryId): ClaimStatus {
  let records: ReturnType<LedgerReadStore["records"]>;
  try {
    records = store.records();
  } catch {
    return { status: "unavailable", reason: "Ledger record store unavailable" };
  }
  const facts = records.filter((record): record is ClaimFact => {
    if (record.projectId !== projectId) return false;
    switch (record.kind) {
      case "journalEntry":
        return record.beneficiary.status === "observed" && record.beneficiary.value === beneficiary;
      case "claimReceipt":
        return record.beneficiaryId === beneficiary;
      default:
        // No accrued entitlement or period is interpreted as a claimable amount.
        return false;
    }
  });
  return facts.length === 0 ? { status: "unknown" } : { status: "observed", facts: structuredClone(facts) };
}

function temporary(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-claim-facts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function filled<S extends LedgerStore>(store: S, records: readonly LedgerRecord[]): S {
  for (const record of records) assert.equal(store.append(record), "appended");
  return store;
}

function observedFacts(status: ClaimStatus): readonly ClaimFact[] {
  if (status.status !== "observed") assert.fail("expected observed facts, got " + status.status);
  return status.facts;
}

/** Only the evidence-qualified value counts as a beneficiary; the other two states name nobody. */
function observedAs(value: BeneficiaryId): Evidence<BeneficiaryId> {
  return { status: "observed", value, evidence: syntheticReference() };
}

// A small pool of identities makes collisions common. One pair differs only in letter case, and
// one is a prefix of another, so that a loose comparison gives a different answer.
const projects = ["synthetic-project", "synthetic-project-b", "Synthetic-project"] as const;
const people = ["synthetic-person", "synthetic-person-b", "Synthetic-person"] as const;
const absent = "synthetic-absent";
const evidenceState: fc.Arbitrary<RecordEvidence> = fc.constantFrom<RecordEvidence>(
  { status: "unknown" }, { status: "unavailable", reason: "synthetic missing evidence" },
  { status: "observed", reference: syntheticReference() },
);
const seededRecord = fc.record({
  kind: fc.constantFrom<LedgerRecord["kind"]>("journalEntry", "claimReceipt", "entitlement", "accrualPeriod"),
  projectId: fc.constantFrom(...projects),
  person: fc.constantFrom(...people),
  // Half of the journal entries name a person; the rest carry the two states that name nobody.
  mapping: fc.constantFrom("observed", "observed", "unknown", "unavailable"),
  evidence: evidenceState,
  amount: fc.bigInt({ min: -(2n ** 96n), max: 2n ** 96n }),
});
// The size is explicit because the default keeps logs so short that most queries match nothing.
const seededLog: fc.Arbitrary<LedgerRecord[]> = fc.array(seededRecord, { maxLength: 40, size: "max" }).map(rows => rows.map((row, n) => {
  // The position is the identity, so ids and keys repeat across kinds but never within one.
  const { projectId, evidence, amount } = row;
  const base = { id: "synthetic-row-" + n, projectId, evidence };
  const idempotencyKey = "synthetic-key-" + n;
  switch (row.kind) {
    case "journalEntry":
      return syntheticJournal({
        ...base, idempotencyKey, amount,
        beneficiary: row.mapping === "observed" ? observedAs(row.person)
          : row.mapping === "unknown" ? { status: "unknown" } : { status: "unavailable", reason: row.person },
      });
    case "claimReceipt": return syntheticReceipt({ ...base, idempotencyKey, amount, beneficiaryId: row.person });
    case "entitlement": return syntheticEntitlement({ ...base, amount, beneficiaryId: row.person });
    case "accrualPeriod": return syntheticPeriod(base);
  }
}));

test("claimStatus gives the original answer for every kind of store over seeded mixed records", t => {
  const dir = temporary(t);
  let files = 0;
  const seenKinds = new Set<string>();
  const seenAnswers = { unknown: 0, observed: 0, several: 0 };
  fc.assert(fc.property(seededLog, records => {
    const path = join(dir, "ledger-" + files++ + ".synthetic.jsonl");
    const memory = filled(new InMemoryLedgerStore(), records);
    const file = filled(new FileLedgerStore(path), records);
    const plain: LedgerReadStore = { records: () => records };
    assert.equal("claimFacts" in plain, false);
    const stores: readonly (readonly [string, LedgerReadStore])[] = [
      ["memory", memory], ["file", file], ["reopened file", new FileLedgerStore(path)], ["plain", plain],
    ];
    for (const record of records) seenKinds.add(record.kind);
    for (const projectId of [...projects, absent]) {
      for (const person of [...people, absent]) {
        const expected = originalClaimStatus(plain, projectId, person);
        for (const [name, store] of stores) {
          assert.deepEqual(claimStatus(store, projectId, person), expected, name);
          assert.deepEqual(originalClaimStatus(store, projectId, person), expected, name + " records()");
          assert.deepEqual(createClaimStatusQuery(store).claimStatus(projectId, person), expected, name + " query");
        }
        const facts = expected.status === "observed" ? expected.facts : [];
        assert.deepEqual(memory.claimFacts(projectId, person), facts);
        assert.deepEqual(file.claimFacts(projectId, person), facts);
        if (expected.status === "observed") seenAnswers.observed++;
        else seenAnswers.unknown++;
        if (facts.length > 1) seenAnswers.several++;
      }
    }
    // Reading is not a write: the log is the same after every query.
    assert.deepEqual(memory.records(), records);
    assert.deepEqual(file.records(), records);
  }), { numRuns: 60, seed: 20261227 });
  // The comparison is empty unless the seed reached every record kind and every kind of answer.
  assert.deepEqual([...seenKinds].sort(), ["accrualPeriod", "claimReceipt", "entitlement", "journalEntry"]);
  assert.ok(seenAnswers.observed > 100 && seenAnswers.unknown > 100 && seenAnswers.several > 100, JSON.stringify(seenAnswers));
});

/** Each row differs from the first journal entry or receipt in one way only, apart from its id and key. */
function lookalikes(): { readonly log: readonly LedgerRecord[]; readonly mine: readonly LedgerRecord[] } {
  const row = (n: number) => ({ id: "synthetic-row-" + n, idempotencyKey: "synthetic-key-" + n });
  const lateReceipt = syntheticReceipt({ ...row(1), recordedAt: "2026-03-01T00:00:00.000Z" });
  const firstJournal = syntheticJournal(row(1));
  const sameJournal = syntheticJournal(row(2));
  const earlyReceipt = syntheticReceipt({ ...row(2), recordedAt: "2025-01-01T00:00:00.000Z" });
  const log = [
    lateReceipt,
    syntheticEntitlement({ id: "synthetic-row-1" }),
    syntheticReceipt({ ...row(3), projectId: OTHER_PROJECT }),
    firstJournal,
    syntheticReceipt({ ...row(4), beneficiaryId: OTHER_BENEFICIARY }),
    syntheticJournal({ ...row(5), projectId: OTHER_PROJECT }),
    syntheticJournal({ ...row(6), beneficiary: observedAs(OTHER_BENEFICIARY) }),
    syntheticJournal({ ...row(7), beneficiary: { status: "unknown" } }),
    // The reason holds the queried name, which still identifies nobody.
    syntheticJournal({ ...row(8), beneficiary: { status: "unavailable", reason: SYNTHETIC_BENEFICIARY } }),
    sameJournal,
    syntheticPeriod({ id: "synthetic-row-2" }),
    earlyReceipt,
  ];
  return { log, mine: [lateReceipt, firstJournal, sameJournal, earlyReceipt] };
}

test("facts keep append order and exclude other projects, other people and unnamed beneficiaries", t => {
  const { log, mine } = lookalikes();
  const stores: readonly LedgerReadStore[] = [
    filled(new InMemoryLedgerStore(), log), filled(new FileLedgerStore(join(temporary(t), "ledger.synthetic.jsonl")), log),
    { records: () => log },
  ];
  for (const store of stores) {
    // Recorded times run against append order, so a sort by time would show here.
    assert.deepEqual(claimStatus(store, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY), { status: "observed", facts: mine });
    assert.deepEqual(observedFacts(claimStatus(store, OTHER_PROJECT, SYNTHETIC_BENEFICIARY)), [log[2], log[5]]);
    assert.deepEqual(observedFacts(claimStatus(store, SYNTHETIC_PROJECT, OTHER_BENEFICIARY)), [log[4], log[6]]);
    assert.deepEqual(claimStatus(store, OTHER_PROJECT, OTHER_BENEFICIARY), { status: "unknown" });
  }
});

test("a repeated fact is reported once for each time the store supplied it", () => {
  const receipt = syntheticReceipt();
  const twice = [receipt, syntheticPeriod(), receipt];
  const expected = { status: "observed", facts: [receipt, receipt] };
  assert.deepEqual(claimStatus({ records: () => twice }, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY), expected);
  assert.deepEqual(claimStatus({ records: () => [], claimFacts: () => [receipt, receipt] },
    SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY), expected);
});

test("the predicate accepts observed journal entries and receipts, and no other record kind", () => {
  const matches = (record: LedgerRecord): boolean => isClaimFact(record, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY);
  const { log, mine } = lookalikes();
  assert.deepEqual(log.filter(matches), mine);
  assert.equal(matches(syntheticEntitlement()), false);
  assert.equal(matches(syntheticPeriod()), false);
  // Supplied stores are not validated, so a stale name may sit beside a state that names nobody.
  for (const status of ["unknown", "unavailable"]) {
    const beneficiary = { ...observedAs(SYNTHETIC_BENEFICIARY), status } as unknown as Evidence<BeneficiaryId>;
    assert.equal(matches(syntheticJournal({ beneficiary })), false, status);
  }
  // A later record kind with familiar fields stays out until somebody decides otherwise.
  const futureKind = { ...syntheticReceipt(), beneficiary: observedAs(SYNTHETIC_BENEFICIARY), kind: "syntheticFutureKind" };
  assert.equal(matches(futureKind as unknown as LedgerRecord), false);
  assert.equal("isClaimFact" in publicApi, false);
});

test("changing a returned fact leaves the store and later answers alone", t => {
  const { log, mine } = lookalikes();
  for (const store of [
    filled(new InMemoryLedgerStore(), log), filled(new FileLedgerStore(join(temporary(t), "ledger.synthetic.jsonl")), log),
  ]) {
    for (const read of [
      () => observedFacts(claimStatus(store, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY)),
      () => store.claimFacts(SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY),
    ]) {
      const facts = read();
      const journal = facts[1]!;
      if (journal.kind !== "journalEntry") assert.fail("expected the journal entry second");
      Reflect.set(facts[0]!, "amount", 1n);
      Reflect.set(journal.creditAccount, "id", "synthetic-edited");
      Reflect.set(journal.beneficiary, "value", OTHER_BENEFICIARY);
      Reflect.set(facts, "length", 1);
      assert.deepEqual(read(), mine);
      assert.deepEqual(store.records(), log);
    }
  }
});

test("a scoped store that hands out its own objects still cannot be changed through the answer", () => {
  const live = syntheticJournal();
  const facts = observedFacts(claimStatus({ records: () => [live], claimFacts: () => [live] },
    SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY));
  Reflect.set(facts[0]!.asset, "decimals", 0);
  assert.deepEqual(live, syntheticJournal());
});

test("a file store is unavailable after a failed write, although its facts were readable", t => {
  const path = join(temporary(t), "ledger.synthetic.jsonl");
  const receipt = syntheticReceipt();
  const store = filled(new FileLedgerStore(path), [receipt]);
  const read = (): ClaimStatus => claimStatus(store, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY);
  assert.deepEqual(read(), { status: "observed", facts: [receipt] });
  // A directory in place of the log makes the next append fail on every platform and for every user.
  rmSync(path);
  mkdirSync(path);
  assert.throws(() => store.append(syntheticJournal()));
  rmSync(path, { recursive: true });
  assert.throws(() => store.claimFacts(SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY), /Ledger write failed previously/);
  assert.deepEqual(read(), UNAVAILABLE);
  assert.deepEqual(originalClaimStatus(store, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY), UNAVAILABLE);
  // A query without matches must not read as unknown either.
  assert.throws(() => store.claimFacts(OTHER_PROJECT, OTHER_BENEFICIARY), /Ledger write failed previously/);
  assert.deepEqual(claimStatus(store, OTHER_PROJECT, OTHER_BENEFICIARY), UNAVAILABLE);
});

test("claimStatus reads claimFacts once and leaves records() alone when both exist", t => {
  const receipt = syntheticReceipt();
  const calls: unknown[] = [];
  const store: LedgerReadStore = {
    records: () => { throw new Error("synthetic whole-log read"); },
    claimFacts(...scope) {
      calls.push([this === store, ...scope]);
      return [receipt];
    },
  };
  assert.deepEqual(claimStatus(store, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY), { status: "observed", facts: [receipt] });
  assert.deepEqual(calls, [[true, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY]]);

  const memory = filled(new InMemoryLedgerStore(), [receipt]);
  const wholeLog = t.mock.method(memory, "records");
  assert.deepEqual(claimStatus(memory, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY), { status: "observed", facts: [receipt] });
  assert.deepEqual(claimStatus(memory, OTHER_PROJECT, SYNTHETIC_BENEFICIARY), { status: "unknown" });
  assert.equal(wholeLog.mock.callCount(), 0);
});

test("one claim read copies the matching records and nothing else of a long log", t => {
  const { log, mine } = lookalikes();
  const store = filled(new InMemoryLedgerStore(), log);
  for (let n = 100; n < 600; n++) {
    store.append(syntheticReceipt({ id: "synthetic-row-" + n, idempotencyKey: "synthetic-key-" + n, projectId: OTHER_PROJECT }));
  }
  const copy = t.mock.method(globalThis, "structuredClone");
  const answer = claimStatus(store, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY);
  const copied = copy.mock.calls.map(call => call.arguments[0] as unknown);
  copy.mock.restore();
  assert.deepEqual(answer, { status: "observed", facts: mine });
  // Once on the way out of the store and once on the way out of claimStatus.
  assert.deepEqual(copied, [mine, mine]);
});

test("foreign records from a faulty claimFacts never reach the caller", () => {
  const { log, mine } = lookalikes();
  const foreign = log.filter(record => !mine.includes(record));
  assert.equal(foreign.length, log.length - mine.length);
  const faulty = (returned: readonly LedgerRecord[]): LedgerReadStore => ({
    records: () => { throw new Error("synthetic whole-log read"); },
    claimFacts: () => returned as readonly ClaimFact[],
  });
  const read = (returned: readonly LedgerRecord[]): ClaimStatus =>
    claimStatus(faulty(returned), SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY);
  assert.deepEqual(read(log), { status: "observed", facts: mine });
  // Nothing but foreign records is the same as no match: unknown, not an observed empty list.
  assert.deepEqual(read(foreign), { status: "unknown" });
  for (const record of foreign) assert.deepEqual(read([record]), { status: "unknown" }, record.kind + " " + record.id);
  assert.deepEqual(read([]), { status: "unknown" });
});

test("a throw from either read is unavailable, and a failed claimFacts is not retried through records()", () => {
  const receipt = syntheticReceipt();
  let wholeLogReads = 0;
  const scoped: LedgerReadStore = {
    records: () => { wholeLogReads++; return [receipt]; },
    claimFacts: () => { throw new Error("synthetic scoped failure"); },
  };
  assert.deepEqual(claimStatus(scoped, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY), UNAVAILABLE);
  assert.equal(wholeLogReads, 0);
  const whole: LedgerReadStore = { records: () => { throw new Error("synthetic whole-log failure"); } };
  assert.deepEqual(claimStatus(whole, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY), UNAVAILABLE);
});
