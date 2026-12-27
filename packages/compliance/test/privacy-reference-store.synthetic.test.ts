import assert from "node:assert/strict";
import { test } from "node:test";
import { PrivacyTombstones, SyntheticPrivacyStore } from "../src/index.js";
import type {
  PrivacyExportField, PrivacyExportRow, PrivacyStoreId, SyntheticPrivacyHistoryEntry,
} from "../src/index.js";

// Every subject, row, fact and receipt here is fictitious.
// The store is an in-memory reference. Nothing here shows real erasure.

const ALICE = "synthetic-alice";
const BOB = "synthetic-bob";
const CAROL = "synthetic-carol";
const EVERYONE = [ALICE, BOB, CAROL];

// One store per disposition. The disposition alone decides the rules.
const PURGE = "search";
const HISTORY = "ledger";
const REVIEW = "evidence";

const NO_TOMBSTONE = { name: "Error", message: "tombstone required" };
const UNKNOWN_FACTS = { triggerAt: null, hold: "unknown" };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function field(subject: string, value: PrivacyExportField["value"], name = "id"): PrivacyExportField {
  return { name, subject, disclosure: "subject-only", value };
}

/** One row with one field for each subject. */
function row(label: string, ...subjects: string[]): PrivacyExportRow {
  return { fields: subjects.map(subject => field(subject, `${label}-of-${subject}`)) };
}

/** Rows for Alice, for both, then for Bob, plus facts for each of them. */
function filled(id: PrivacyStoreId, index = new PrivacyTombstones()): SyntheticPrivacyStore {
  const store = new SyntheticPrivacyStore(id, index);
  for (const each of [row("first", ALICE), row("shared", BOB, ALICE), row("last", BOB)]) store.append(each);
  store.setFacts(ALICE, { triggerAt: 10n, hold: false });
  store.setFacts(BOB, { triggerAt: 20n, hold: true });
  return store;
}

/** The final effect of a deletion, as the worker picks it for the store. */
function erase(store: SyntheticPrivacyStore, subject: string, receiptRef = "synthetic-receipt"): void {
  if (store.id === HISTORY) store.pseudonymize(subject, receiptRef);
  else store.purge(subject);
}

/** A detached copy of all that a reader can see. */
function visible(store: SyntheticPrivacyStore) {
  return structuredClone({
    rows: EVERYONE.map(subject => store.exportRows(subject)),
    facts: EVERYONE.map(subject => store.retentionFacts(subject)),
    history: store.retainedHistory(),
    tombstones: store.tombstoneSnapshot(),
  });
}

function changesNothing(store: SyntheticPrivacyStore, step: () => void, label?: string): void {
  const before = visible(store);
  step();
  assert.deepEqual(visible(store), before, label);
}

/** An index whose tombstones can be lifted, to see what is still stored. */
class LiftableTombstones extends PrivacyTombstones {
  #lifted = false;
  override has(subject: string): boolean {
    return !this.#lifted && super.has(subject);
  }
  /** The rows the store still holds, whether or not a tombstone hides them. */
  held(store: SyntheticPrivacyStore, subject: string): readonly PrivacyExportRow[] {
    this.#lifted = true;
    try {
      return store.exportRows(subject);
    } finally {
      this.#lifted = false;
    }
  }
}

/** Tries to overwrite all that `value` reaches. Returns how many writes worked. */
function overwrite(value: unknown): number {
  if (typeof value !== "object" || value === null) return 0;
  let written = Number(Reflect.set(value, "added", "overwritten"));
  for (const key of Object.keys(value)) {
    written += overwrite(Reflect.get(value, key)) + Number(Reflect.set(value, key, "overwritten"));
  }
  return written;
}

function subjectRefs(entry: SyntheticPrivacyHistoryEntry | undefined): readonly string[] {
  assert.ok(entry?.kind === "record");
  return entry.subjectRefs;
}

test("store: only registered ids are accepted, never the request queue", () => {
  for (const id of ["", "Search", "search ", "unregistered", "toString", "__proto__", [PURGE], undefined,
    "privacy-requests"]) {
    assert.throws(() => new SyntheticPrivacyStore(id as PrivacyStoreId),
      { name: "TypeError", message: "invalid synthetic privacy store" }, String(id));
  }
  const store = new SyntheticPrivacyStore(PURGE);
  assert.deepEqual([store.id, store.synthetic], [PURGE, true]);
  assert.deepEqual(visible(store), {
    rows: [[], [], []], facts: [UNKNOWN_FACTS, UNKNOWN_FACTS, UNKNOWN_FACTS], history: [], tombstones: [],
  });
});

test("export: each subject gets exactly the rows naming it, in order", () => {
  const store = new SyntheticPrivacyStore(PURGE);
  const [first, shared, other] = [row("first", ALICE), row("shared", BOB, ALICE), row("other", BOB)];
  const exact: PrivacyExportRow = { fields: [
    field(ALICE, 2n ** 64n + 1n, "amount"), field(ALICE, null, "unset"), field(ALICE, false, "flag"),
    { ...field(ALICE, "synthetic-memo", "memo"), disclosure: "withhold" },
  ] };
  for (const each of [first, shared, other, exact]) store.append(each);
  // A shared row comes back whole and every field still names its subject.
  // The worker drops foreign and withheld fields, the store does not.
  assert.deepEqual(store.exportRows(ALICE), [first, shared, exact]);
  assert.deepEqual(store.exportRows(BOB), [shared, other]);
  for (const near of ["", "synthetic-alic", "synthetic-alice2", "Synthetic-alice", `${ALICE} `, CAROL]) {
    assert.deepEqual(store.exportRows(near), [], near);
  }
});

test("stored values: no later edit by writer or reader gets in", () => {
  assert.notEqual(overwrite([{ value: 1 }]), 0);
  for (const id of [PURGE, HISTORY] as const) {
    const store = filled(id);
    const written = { ...field(CAROL, "kept") };
    const given = { fields: [written] };
    const facts = { triggerAt: 30n, hold: true };
    store.append(given);
    store.setFacts(CAROL, facts);
    changesNothing(store, () => {
      Object.assign(written, { subject: ALICE, value: "changed" });
      given.fields.push({ ...field(BOB, "late") });
      facts.hold = false;
    });

    const readerIsLockedOut = () => changesNothing(store, () => {
      for (const answer of [store.exportRows(ALICE), store.retentionFacts(ALICE),
        store.retainedHistory(), store.tombstoneSnapshot()]) assert.equal(overwrite(answer), 0);
    });
    readerIsLockedOut();
    // Erasing Bob rebuilds the rows that are left.
    store.tombstone(BOB);
    erase(store, BOB);
    assert.deepEqual(store.exportRows(ALICE), [row("first", ALICE), row("shared", ALICE)]);
    readerIsLockedOut();

    // Both answers are new objects. A write may work but must not stay.
    changesNothing(store, () => {
      overwrite(store.exportRows(BOB));
      overwrite(store.retentionFacts("synthetic-stranger"));
    });
    assert.deepEqual(store.retentionFacts("synthetic-stranger"), UNKNOWN_FACTS);
  }
});

test("facts: a subject without facts is unknown, never released", () => {
  const store = new SyntheticPrivacyStore(PURGE);
  store.setFacts(ALICE, { triggerAt: 10n, hold: false });
  for (const subject of [BOB, "", "toString", "__proto__"]) {
    assert.deepEqual(store.retentionFacts(subject), UNKNOWN_FACTS, subject);
  }
  for (const facts of [{ triggerAt: 2n ** 70n, hold: true }, { triggerAt: null, hold: "unknown" }] as const) {
    store.setFacts(ALICE, facts);
    assert.deepEqual(store.retentionFacts(ALICE), facts);
  }
});

test("tombstone: it hides its subject at once and repeats change nothing", () => {
  for (const id of [PURGE, HISTORY] as const) {
    const store = filled(id);
    const [history, facts, none] = [store.retainedHistory(), store.retentionFacts(BOB), store.tombstoneSnapshot()];
    store.tombstone(BOB);
    const one = store.tombstoneSnapshot();
    assert.deepEqual(store.exportRows(BOB), []);
    // A retried deletion reads the facts again, so a tombstone must keep them.
    assert.deepEqual(store.retentionFacts(BOB), facts);
    assert.deepEqual(store.retainedHistory(), history);
    changesNothing(store, () => store.tombstone(BOB));
    store.tombstone(ALICE);
    assert.deepEqual([none, one, store.tombstoneSnapshot()], [[], [BOB], [ALICE, BOB]]);
  }
});

test("purge: it needs a tombstone, then removes the rows for good", () => {
  const index = new LiftableTombstones();
  const store = filled(PURGE, index);
  store.tombstone(BOB);
  changesNothing(store, () => assert.throws(() => store.purge(ALICE), NO_TOMBSTONE));
  store.tombstone(ALICE);
  // So far both are hidden, but nothing has been removed.
  assert.deepEqual(index.held(store, ALICE), [row("first", ALICE), row("shared", BOB, ALICE)]);

  store.purge(ALICE);
  for (const attempt of ["first", "repeated"]) {
    assert.deepEqual(index.held(store, ALICE), [], attempt);
    assert.deepEqual(index.held(store, BOB), [row("shared", BOB), row("last", BOB)], attempt);
    assert.deepEqual(store.tombstoneSnapshot(), [ALICE, BOB], attempt);
    assert.deepEqual(store.retainedHistory(), [], attempt);
    changesNothing(store, () => store.purge(ALICE));
  }
});

test("pseudonymize: the rows go and one receipt names the opaque reference", () => {
  const index = new LiftableTombstones();
  const store = filled(HISTORY, index);
  const records = store.retainedHistory();
  const [aliceRef] = subjectRefs(records[0]);
  store.tombstone(BOB);
  // A refused call must not use up the reference either.
  changesNothing(store, () => assert.throws(() => store.pseudonymize(ALICE, "synthetic-early"), NO_TOMBSTONE));
  store.tombstone(ALICE);
  store.pseudonymize(ALICE, "synthetic-receipt");
  assert.deepEqual(store.retainedHistory(), [...records, {
    kind: "retained", receiptRef: "synthetic-receipt", subjectRef: aliceRef, reason: "history-required",
  }]);
  assert.deepEqual(index.held(store, ALICE), []);
  assert.deepEqual(index.held(store, BOB), [row("shared", BOB), row("last", BOB)]);
  // The link to the reference is gone, so a repeat has nothing to record.
  for (const receiptRef of ["synthetic-receipt", "synthetic-second"]) {
    changesNothing(store, () => store.pseudonymize(ALICE, receiptRef), receiptRef);
  }
  // A subject that was never stored here gets no receipt.
  store.tombstone(CAROL);
  changesNothing(store, () => store.pseudonymize(CAROL, "synthetic-receipt"));
});

test("history: records and receipts stay in order and are never rewritten", () => {
  const store = new SyntheticPrivacyStore(HISTORY);
  const readings = [store.retainedHistory()];
  for (const step of [
    () => store.append(row("first", ALICE)),
    () => store.append({ fields: [field(BOB, 1, "a"), field(BOB, 2, "b"), field(ALICE, 3, "c")] }),
    () => store.tombstone(BOB),
    () => store.pseudonymize(BOB, "synthetic-receipt-bob"),
    () => store.append(row("later", CAROL, ALICE)),
    () => store.tombstone(ALICE),
    () => store.pseudonymize(ALICE, "synthetic-receipt-alice"),
  ]) {
    step();
    readings.push(store.retainedHistory());
  }
  const history = store.retainedHistory();
  const [alice] = subjectRefs(history[0]);
  const [bob] = subjectRefs(history[1]);
  const [carol] = subjectRefs(history[3]);
  const listed = history.map(entry =>
    entry.kind === "record" ? entry.subjectRefs : [entry.receiptRef, entry.subjectRef]);
  assert.deepEqual(listed, [
    [alice], [bob, alice], ["synthetic-receipt-bob", bob], [carol, alice], ["synthetic-receipt-alice", alice],
  ]);
  // Each earlier reading is a detached start of the final history.
  assert.deepEqual(readings.map(reading => reading.length), [0, 1, 2, 2, 3, 4, 4, 5]);
  for (const reading of readings) assert.deepEqual(history.slice(0, reading.length), reading);

  // References are random, distinct and never shared between two stores.
  const other = new SyntheticPrivacyStore("paper");
  other.append(row("first", ALICE));
  const refs = [alice, bob, carol, ...subjectRefs(other.retainedHistory()[0]),
    ...[...history, ...other.retainedHistory()].flatMap(entry => entry.kind === "record" ? [entry.recordRef] : [])];
  assert.equal(new Set(refs).size, 4 + 4);
  for (const ref of refs) assert.match(ref ?? "", UUID);
});

test("late rows: a tombstoned subject gets nothing back", () => {
  for (const id of [PURGE, HISTORY] as const) {
    for (const erased of [false, true]) {
      const index = new LiftableTombstones();
      const store = filled(id, index);
      const [bobRef] = id === HISTORY ? subjectRefs(store.retainedHistory()[1]) : [];
      store.tombstone(ALICE);
      if (erased) erase(store, ALICE);
      const held = index.held(store, ALICE);
      changesNothing(store, () => {
        store.append(row("late", ALICE));
        store.append({ fields: [] });
      });
      assert.deepEqual(index.held(store, ALICE), held);

      // Only Bob's part of a mixed row is stored and recorded.
      const before = store.retainedHistory();
      store.append(row("mixed", ALICE, BOB));
      assert.deepEqual(index.held(store, ALICE), held);
      assert.deepEqual(store.exportRows(BOB).at(-1), row("mixed", BOB));
      const added = store.retainedHistory().slice(before.length);
      assert.deepEqual(added.map(subjectRefs), id === HISTORY ? [[bobRef]] : []);
    }
  }
  // A restored store that starts tombstoned never learns the subject.
  const restored = new SyntheticPrivacyStore(HISTORY, new PrivacyTombstones([ALICE]));
  restored.append(row("replayed", ALICE));
  restored.pseudonymize(ALICE, "synthetic-receipt");
  assert.deepEqual(restored.retainedHistory(), []);
});

test("refusals: an effect the store does not allow changes nothing", () => {
  const refused: [PrivacyStoreId, "tombstone" | "purge" | "pseudonymize", string][] = [
    [REVIEW, "tombstone", "store requires review"], [REVIEW, "purge", "store cannot be purged"],
    [REVIEW, "pseudonymize", "store cannot retain history"], [HISTORY, "purge", "store cannot be purged"],
    [PURGE, "pseudonymize", "store cannot retain history"],
  ];
  for (const [id, effect, message] of refused) {
    const index = new LiftableTombstones();
    const store = filled(id, index);
    // Alice has no tombstone, Bob has one and the last subject is invalid.
    index.append(BOB);
    for (const subject of [ALICE, BOB, "not valid"]) {
      changesNothing(store, () => assert.throws(() => store[effect](subject, "synthetic-receipt"), { message }), effect);
    }
    for (const subject of [ALICE, BOB]) assert.equal(index.held(store, subject).length, 2, subject);
  }
  // A store under review keeps its rows and writes no history.
  const review = filled(REVIEW);
  assert.deepEqual(review.exportRows(ALICE), [row("first", ALICE), row("shared", BOB, ALICE)]);
  assert.deepEqual(review.retainedHistory(), []);
});

test("invalid subjects: no tombstone is written, so nothing can be erased", () => {
  const invalid: unknown[] = ["", "synthetic alice", `${ALICE}\n`, "synthetic-\u00e9", "s".repeat(257),
    undefined, null, 7, [ALICE], new String(ALICE)];
  for (const id of [PURGE, HISTORY] as const) {
    const store = filled(id);
    for (const subject of invalid as string[]) {
      changesNothing(store, () => {
        assert.throws(() => store.tombstone(subject), { name: "TypeError", message: "invalid privacy subject" });
        assert.throws(() => erase(store, subject), NO_TOMBSTONE);
      });
      assert.deepEqual(store.exportRows(subject), []);
      assert.deepEqual(store.retentionFacts(subject), UNKNOWN_FACTS);
    }
  }
});

test("tombstone index: private to each store unless one is passed in", () => {
  const [alone, neighbour] = [filled(PURGE), filled(PURGE)];
  changesNothing(neighbour, () => alone.tombstone(ALICE));

  const index = new LiftableTombstones();
  const [search, alerts] = [filled(PURGE, index), filled("alerts", index)];
  search.tombstone(ALICE);
  assert.deepEqual(alerts.exportRows(ALICE), []);
  assert.deepEqual(alerts.tombstoneSnapshot(), [ALICE]);
  // The tombstone is shared but the rows are not.
  alerts.purge(ALICE);
  assert.deepEqual(index.held(alerts, ALICE), []);
  assert.equal(index.held(search, ALICE).length, 2);
});

test("isolation: steps on one subject never show up for another", () => {
  const steps = ["append", "setFacts", "tombstone", "erase"] as const;
  const moves = [ALICE, BOB].flatMap(subject => steps.map(step => ({ subject, step })));
  // Every order of one to four moves. Each order checks its own last move.
  let longest = moves.map(move => [move]);
  const orders = [...longest];
  while (longest[0]!.length < 4) {
    longest = longest.flatMap(order => moves.map(move => [...order, move]));
    orders.push(...longest);
  }
  assert.equal(orders.length, 8 + 8 ** 2 + 8 ** 3 + 8 ** 4);
  for (const id of [PURGE, HISTORY] as const) {
    for (const order of orders) {
      const store = filled(id);
      const [aliceRef, bobRef] = store.retainedHistory().map(entry => subjectRefs(entry)[0]);
      const tombstoned = new Set<string>();
      const rows = new Map([[ALICE, 2], [BOB, 2]]);
      const make = ({ subject, step }: typeof moves[number]) => {
        if (step === "append") {
          store.append(row("more", subject));
          rows.set(subject, rows.get(subject)! + 1);
        } else if (step === "setFacts") {
          store.setFacts(subject, { triggerAt: 99n, hold: "unknown" });
        } else if (step === "tombstone") {
          store.tombstone(subject);
          tombstoned.add(subject);
        } else if (tombstoned.has(subject)) {
          erase(store, subject);
        } else {
          assert.throws(() => erase(store, subject), NO_TOMBSTONE);
        }
      };
      /** One subject's own fields, facts, tombstone and history entries. */
      const own = (subject: string) => {
        const ref = subject === ALICE ? aliceRef : bobRef;
        return {
          fields: store.exportRows(subject).flatMap(each => each.fields).filter(each => each.subject === subject),
          facts: store.retentionFacts(subject),
          tombstoned: store.tombstoneSnapshot().includes(subject),
          history: store.retainedHistory().filter(entry => ref !== undefined &&
            (entry.kind === "record" ? entry.subjectRefs.includes(ref) : entry.subjectRef === ref)),
        };
      };
      const last = order.at(-1)!;
      order.slice(0, -1).forEach(make);
      const other = last.subject === ALICE ? BOB : ALICE;
      const before = own(other);
      make(last);
      const label = `${id}: ${order.map(({ subject, step }) => `${step} ${subject}`).join(", ")}`;
      assert.deepEqual(own(other), before, label);
      // A tombstone is final, so the subject's rows never come back.
      for (const subject of [ALICE, BOB]) {
        assert.equal(store.exportRows(subject).length, tombstoned.has(subject) ? 0 : rows.get(subject), label);
      }
    }
  }
});
