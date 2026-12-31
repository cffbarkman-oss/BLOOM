/** A claim is recorded once, even when its repeat has a new record id and key. All records are fabricated. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import fc from "fast-check";
import {
  canClaim, checkClaimReplay, FileLedgerStore, InMemoryLedgerStore, RecordConflictError, recordClaimReceipt,
} from "@bark/ledger";
import type { ClaimReceipt, ClaimRequest, LedgerReadStore, LedgerRecord, LedgerStore, RecordEvidence } from "@bark/ledger";
import {
  SYNTHETIC_AMOUNT, SYNTHETIC_AT, syntheticAsset, syntheticClaimRequest, syntheticEntitlement, syntheticJournal,
  syntheticPeriod, syntheticReceipt,
} from "./fixtures/records.synthetic.js";

const LATER = "2026-01-05T00:00:00.000Z";
const NO_OUTCOME: readonly RecordEvidence[] = [
  { status: "unknown" }, { status: "unavailable", reason: "synthetic provider outage" },
];

function paidBy(id: string, source = "synthetic-reader", observedAt = SYNTHETIC_AT): RecordEvidence {
  return { status: "observed", reference: { id, source, observedAt } };
}

/** A receipt of the fixture request. Each record number has an id and key of its own. */
function receipt(evidence: RecordEvidence, record = 1, overrides: Partial<ClaimReceipt> = {}): ClaimReceipt {
  return syntheticReceipt({
    id: "synthetic-receipt-" + record, idempotencyKey: record === 1 ? "synthetic-request-key" : "synthetic-key-" + record,
    amount: SYNTHETIC_AMOUNT, evidence, ...overrides,
  });
}

/** A host store that has only the two required methods. */
function plainStore(): LedgerStore {
  const inner = new InMemoryLedgerStore();
  return { append: record => inner.append(record), records: () => inner.records() };
}

function journalPath(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-claim-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "ledger.synthetic.jsonl");
}

/** Runs one check against each store kind. `restart` gives a handle that has read the journal anew. */
function onEachStore(t: TestContext, check: (store: LedgerStore, restart: () => LedgerStore) => void): void {
  const memory = new InMemoryLedgerStore();
  check(memory, () => memory);
  const plain = plainStore();
  assert.equal(plain.claimReceipts, undefined);
  check(plain, () => plain);
  const path = journalPath(t);
  check(new FileLedgerStore(path), () => new FileLedgerStore(path));
}

test("a first recorded claim is stored once with its exact receipt", t => {
  onEachStore(t, (store, restart) => {
    assert.deepEqual(checkClaimReplay(store, syntheticClaimRequest()), { status: "unrecorded" });
    const first = receipt(paidBy("synthetic-payout"));
    assert.deepEqual(recordClaimReceipt(store, first), { write: "appended", claim: "evidenced" });
    for (const read of [store, restart()]) {
      assert.deepEqual(read.records(), [first]);
      assert.deepEqual(checkClaimReplay(read, syntheticClaimRequest()), { status: "evidenced", receipt: first });
    }
    // Another claim of the same person stays open and gets its own record.
    const second = receipt(paidBy("synthetic-payout-2"), 2, { claimRequestId: "synthetic-claim-request-2" });
    assert.deepEqual(checkClaimReplay(store, syntheticClaimRequest({ id: second.claimRequestId, idempotencyKey: second.idempotencyKey })),
      { status: "unrecorded" });
    assert.deepEqual(recordClaimReceipt(store, second), { write: "appended", claim: "evidenced" });
    assert.deepEqual(restart().records(), [first, second]);
  });
});

test("replaying a claim writes nothing under any id, key, time or evidence reader", t => {
  const first = receipt(paidBy("synthetic-payout"));
  const replays = [
    first,
    receipt(paidBy("synthetic-payout"), 2),
    receipt(paidBy("synthetic-payout"), 1, { recordedAt: LATER }),
    receipt(paidBy("synthetic-payout", "synthetic-other-reader", LATER), 3, { recordedAt: LATER }),
    // A late receipt that knows less must not push out the observed payout.
    ...NO_OUTCOME.flatMap(evidence => [receipt(evidence), receipt(evidence, 4)]),
  ];
  onEachStore(t, (store, restart) => {
    recordClaimReceipt(store, first);
    for (const target of [store, restart()]) {
      for (const replay of replays) {
        assert.deepEqual(recordClaimReceipt(target, replay), { write: "duplicate", claim: "evidenced" });
        assert.deepEqual(checkClaimReplay(target, syntheticClaimRequest()), { status: "evidenced", receipt: first });
      }
    }
    assert.deepEqual(restart().records(), [first]);
  });
});

test("a claim without observed evidence stays unknown through replays and restarts", t => {
  for (const evidence of NO_OUTCOME) {
    onEachStore(t, (store, restart) => {
      const first = receipt(evidence);
      assert.deepEqual(recordClaimReceipt(store, first), { write: "appended", claim: "unknown" });
      for (const target of [store, restart()]) {
        for (const other of NO_OUTCOME) {
          for (const record of [1, 2]) {
            assert.deepEqual(recordClaimReceipt(target, receipt(other, record)), { write: "duplicate", claim: "unknown" });
          }
        }
        // The answer keeps the evidence state of the first receipt, with its reason.
        assert.deepEqual(checkClaimReplay(target, syntheticClaimRequest()), { status: "unknown", receipt: first });
      }
      assert.deepEqual(restart().records(), [first]);
    });
  }
});

test("only an observed payout resolves an unknown claim, once and in a record of its own", t => {
  onEachStore(t, (store, restart) => {
    const attempt = receipt({ status: "unknown" });
    recordClaimReceipt(store, attempt);
    // The log is append-only, so the attempt itself cannot become an observed one.
    assert.throws(() => recordClaimReceipt(store, receipt(paidBy("synthetic-payout"))), RecordConflictError);
    assert.deepEqual(checkClaimReplay(store, syntheticClaimRequest()), { status: "unknown", receipt: attempt });
    const resolved = receipt(paidBy("synthetic-payout"), 2);
    assert.deepEqual(recordClaimReceipt(store, resolved), { write: "appended", claim: "evidenced" });
    const reopened = restart();
    for (const replay of [attempt, resolved, receipt({ status: "unknown" }, 3), receipt(paidBy("synthetic-payout"), 4)]) {
      assert.deepEqual(recordClaimReceipt(reopened, replay), { write: "duplicate", claim: "evidenced" });
    }
    assert.deepEqual(reopened.records(), [attempt, resolved]);
    // One receipt comes back, not both, so the amount of the claim cannot be added up twice.
    assert.deepEqual(checkClaimReplay(reopened, syntheticClaimRequest()), { status: "evidenced", receipt: resolved });
  });
});

test("a receipt that contradicts the recorded claim is refused and leaves the log unchanged", t => {
  const payout = paidBy("synthetic-payout");
  const elsewhere = { claimRequestId: "synthetic-claim-request-2" };
  const changes: readonly (readonly [string, ClaimReceipt])[] = [
    ["second payout", receipt(paidBy("synthetic-payout-2"), 2)],
    ["payout of another claim", receipt(payout, 2, elsewhere)],
    ["payout of another claim, other reader", receipt(paidBy("synthetic-payout", "synthetic-other-reader"), 2, elsewhere)],
    ["payout of another claim and person", receipt(payout, 2, { ...elsewhere, beneficiaryId: "synthetic-other-person" })],
    ["payout of another claim and project", receipt(payout, 2, { ...elsewhere, projectId: "synthetic-other-project" })],
    ["key of another claim", receipt(paidBy("synthetic-payout-2"), 2, { ...elsewhere, idempotencyKey: "synthetic-request-key" })],
    ["id of another claim", receipt(paidBy("synthetic-payout-2"), 2, { ...elsewhere, id: "synthetic-receipt-1" })],
    ["other person", receipt(payout, 2, { beneficiaryId: "synthetic-other-person" })],
    ["other project", receipt(payout, 2, { projectId: "synthetic-other-project" })],
    ["one base unit more", receipt(payout, 2, { amount: SYNTHETIC_AMOUNT + 1n })],
    ["other asset", receipt(payout, 2, { asset: { ...syntheticAsset(), decimals: 6 } })],
    ["unknown receipt with another amount", receipt({ status: "unknown" }, 2, { amount: SYNTHETIC_AMOUNT - 1n })],
  ];
  onEachStore(t, (store, restart) => {
    const first = receipt(payout);
    recordClaimReceipt(store, first);
    for (const [name, changed] of changes) {
      assert.throws(() => recordClaimReceipt(store, changed), RecordConflictError, name);
      assert.deepEqual(store.records(), [first], name);
    }
    assert.deepEqual(restart().records(), [first]);
    assert.deepEqual(checkClaimReplay(store, syntheticClaimRequest()), { status: "evidenced", receipt: first });
  });
});

test("a synthetic receipt never vouches for a real claim, nor a real one for a synthetic claim", () => {
  const { synthetic: _receiptMark, ...realReceipt } = receipt(paidBy("synthetic-payout"));
  const { synthetic: _requestMark, ...realRequest } = syntheticClaimRequest();
  for (const [stored, request, other] of [
    [receipt(paidBy("synthetic-payout")), realRequest, { ...realReceipt, id: "synthetic-receipt-2", idempotencyKey: "synthetic-key-2" }],
    [realReceipt, syntheticClaimRequest(), receipt(paidBy("synthetic-payout"), 2)],
  ] as const) {
    const store = new InMemoryLedgerStore();
    recordClaimReceipt(store, stored);
    assert.deepEqual(checkClaimReplay(store, request), { status: "conflict", receipts: [stored] });
    assert.throws(() => recordClaimReceipt(store, other), RecordConflictError);
    assert.deepEqual(store.records(), [stored]);
  }
});

test("the check before a payment blocks a request whose identity is used elsewhere", () => {
  const store = new InMemoryLedgerStore();
  const first = receipt(paidBy("synthetic-payout"));
  recordClaimReceipt(store, first);
  const conflict = { status: "conflict", receipts: [first] };
  // The key stayed the same while the client made a new request id.
  assert.deepEqual(checkClaimReplay(store, syntheticClaimRequest({ id: "synthetic-claim-request-2" })), conflict);
  assert.deepEqual(checkClaimReplay(store, syntheticClaimRequest({ beneficiaryId: "synthetic-other-person" })), conflict);
  assert.deepEqual(checkClaimReplay(store, syntheticClaimRequest({ projectId: "synthetic-other-project" })), conflict);
  // The request id decides when only the key is new.
  assert.deepEqual(checkClaimReplay(store, syntheticClaimRequest({ idempotencyKey: "synthetic-new-key" })),
    { status: "evidenced", receipt: first });
  // No answer opens a payment: the claim policy still denies.
  assert.equal(canClaim(syntheticClaimRequest(), { status: "unknown" }), false);
});

test("repeats already in the log count once, and contradictions in it are reported", () => {
  const first = receipt(paidBy("synthetic-payout"));
  const repeated = new InMemoryLedgerStore();
  // The raw append cannot see this replay. It is the gap that recordClaimReceipt closes.
  for (const record of [first, receipt(paidBy("synthetic-payout"), 2)]) assert.equal(repeated.append(record), "appended");
  assert.deepEqual(checkClaimReplay(repeated, syntheticClaimRequest()), { status: "evidenced", receipt: first });
  assert.deepEqual(recordClaimReceipt(repeated, receipt(paidBy("synthetic-payout"), 3)), { write: "duplicate", claim: "evidenced" });
  assert.equal(repeated.records().length, 2);

  const twicePaid = [first, receipt(paidBy("synthetic-payout-2"), 2)];
  const sharedPayout = [first, receipt(paidBy("synthetic-payout"), 2, { claimRequestId: "synthetic-claim-request-2" })];
  for (const log of [twicePaid, sharedPayout]) {
    const store = new InMemoryLedgerStore();
    for (const record of log) store.append(record);
    // The second log reaches the other claim only through the payout that both of them cite.
    assert.deepEqual(checkClaimReplay(store, syntheticClaimRequest()), { status: "conflict", receipts: log });
    for (const record of [first, receipt({ status: "unknown" }, 3)]) {
      assert.throws(() => recordClaimReceipt(store, record), RecordConflictError);
    }
    assert.deepEqual(store.records(), log);
  }
});

test("journal entries, entitlements and periods never count as a claim receipt", () => {
  const store = new InMemoryLedgerStore();
  const others = [
    syntheticJournal({ id: "synthetic-receipt-1", idempotencyKey: "synthetic-request-key", evidence: paidBy("synthetic-payout") }),
    syntheticEntitlement({ id: "synthetic-receipt-1" }), syntheticPeriod({ id: "synthetic-receipt-1" }),
  ];
  for (const record of others) store.append(record);
  assert.deepEqual(checkClaimReplay(store, syntheticClaimRequest()), { status: "unrecorded" });
  const first = receipt(paidBy("synthetic-payout"));
  assert.deepEqual(recordClaimReceipt(store, first), { write: "appended", claim: "evidenced" });
  assert.deepEqual(store.records(), [...others, first]);
  for (const record of others) {
    assert.throws(() => recordClaimReceipt(store, record as unknown as ClaimReceipt), /Expected a claim receipt/);
  }
});

test("malformed identities and receipts are refused, never answered as unrecorded", () => {
  const store = new InMemoryLedgerStore();
  for (const name of ["id", "projectId", "beneficiaryId", "idempotencyKey"] as const) {
    for (const value of [undefined, null, "", " ", 7, ["synthetic-claim-request-1"]]) {
      const request = { ...syntheticClaimRequest(), [name]: value } as unknown as ClaimRequest;
      assert.throws(() => checkClaimReplay(store, request), /Expected nonempty claim identity/, name + " " + String(value));
    }
  }
  assert.throws(() => checkClaimReplay(store, { ...syntheticClaimRequest(), synthetic: false } as unknown as ClaimRequest), /Synthetic marker/);
  for (const broken of [
    { amount: 5 }, { evidence: { status: "paid" } }, { evidence: { status: "observed" } }, { claimRequestId: "" },
  ]) {
    assert.throws(() => recordClaimReceipt(store, { ...receipt({ status: "unknown" }), ...broken } as unknown as ClaimReceipt));
  }
  assert.deepEqual(store.records(), []);
});

test("each request field is read once, so a changing getter cannot pass the check for another claim", () => {
  const store = new InMemoryLedgerStore();
  const first = receipt({ status: "unknown" });
  recordClaimReceipt(store, first);
  const reads: string[] = [];
  const values = syntheticClaimRequest();
  const request = {} as ClaimRequest;
  for (const name of ["id", "projectId", "beneficiaryId", "idempotencyKey", "synthetic"] as const) {
    Object.defineProperty(request, name, { get: () => {
      reads.push(name);
      return reads.filter(read => read === name).length === 1 ? values[name] : "synthetic-swapped";
    } });
  }
  assert.deepEqual(checkClaimReplay(store, request), { status: "unknown", receipt: first });
  assert.deepEqual(reads.sort(), ["beneficiaryId", "id", "idempotencyKey", "projectId", "synthetic"]);
});

test("a failed journal write records no claim and reads as unavailable until a restart", t => {
  const path = journalPath(t);
  const store = new FileLedgerStore(path);
  const first = receipt(paidBy("synthetic-payout"));
  // A directory in place of the journal makes the append fail for every user and platform.
  mkdirSync(path);
  assert.throws(() => recordClaimReceipt(store, first), error => !(error instanceof RecordConflictError));
  rmSync(path, { recursive: true });
  // Neither the failed claim nor any other may look unrecorded now.
  for (const request of [syntheticClaimRequest(), syntheticClaimRequest({ id: "synthetic-new", idempotencyKey: "synthetic-new" })]) {
    assert.deepEqual(checkClaimReplay(store, request), { status: "unavailable", reason: "Ledger record store unavailable" });
  }
  assert.throws(() => recordClaimReceipt(store, first), /Ledger write failed previously/);
  assert.equal(existsSync(path), false);

  const reopened = new FileLedgerStore(path);
  assert.deepEqual(recordClaimReceipt(reopened, first), { write: "appended", claim: "evidenced" });
  const bytes = readFileSync(path);
  assert.deepEqual(recordClaimReceipt(new FileLedgerStore(path), receipt(paidBy("synthetic-payout"), 2)),
    { write: "duplicate", claim: "evidenced" });
  assert.deepEqual(readFileSync(path), bytes);
});

test("a scoped read replaces the whole-log read, and its foreign or live receipts do no harm", () => {
  const live = receipt(paidBy("synthetic-payout"));
  const foreign = receipt(paidBy("synthetic-payout-9"), 9, { claimRequestId: "synthetic-claim-request-9" });
  let returned: readonly ClaimReceipt[] = [foreign, live];
  const store: LedgerReadStore = {
    records: () => { throw new Error("synthetic whole-log read"); },
    claimReceipts: () => returned,
  };
  const answer = checkClaimReplay(store, syntheticClaimRequest());
  if (answer.status !== "evidenced") assert.fail("expected an evidenced claim, got " + answer.status);
  Reflect.set(answer.receipt, "amount", 0n);
  assert.deepEqual(live, receipt(paidBy("synthetic-payout")));
  returned = [foreign];
  assert.deepEqual(checkClaimReplay(store, syntheticClaimRequest()), { status: "unrecorded" });
  // The whole log does not cover up a failed scoped read.
  const failing: LedgerReadStore = { records: () => [], claimReceipts: () => { throw new Error("synthetic failure"); } };
  assert.equal(checkClaimReplay(failing, syntheticClaimRequest()).status, "unavailable");
});

test("no order of claims, replays and contradictions records a claim or a payout twice", t => {
  const path = journalPath(t);
  let journals = 0;
  const seen = { appended: 0, duplicate: 0, refused: 0, resolved: 0 };
  const step = fc.record({
    claim: fc.integer({ min: 1, max: 3 }), record: fc.integer({ min: 1, max: 12 }),
    // 0 stands for no outcome. The claims share these payouts, so they often collide.
    payout: fc.constantFrom(0, 0, 1, 2, 3), amount: fc.constantFrom(5n, 5n, 5n, 6n), restart: fc.boolean(),
  });
  fc.assert(fc.property(fc.array(step, { maxLength: 30, size: "max" }), steps => {
    const file = path + "." + journals++;
    const memory = new InMemoryLedgerStore();
    const plain = plainStore();
    let journal = new FileLedgerStore(file);
    const receipts = steps.map(({ claim, record, payout, amount }) => receipt(
      payout === 0 ? { status: "unknown" } : paidBy("synthetic-payout-" + payout), record,
      { claimRequestId: "synthetic-claim-request-" + claim, idempotencyKey: "synthetic-key-" + record, amount }));
    const run = (store: LedgerStore, next: ClaimReceipt): unknown => {
      try {
        return recordClaimReceipt(store, next);
      } catch (error) {
        assert.ok(error instanceof RecordConflictError);
        return "refused";
      }
    };
    receipts.forEach((next, n) => {
      const before: readonly LedgerRecord[] = memory.records();
      const result = run(memory, next);
      assert.deepEqual(run(plain, next), result);
      if (steps[n]!.restart) journal = new FileLedgerStore(file);
      assert.deepEqual(run(journal, next), result);
      const wrote = result !== "refused" && (result as { write: string }).write === "appended";
      assert.deepEqual(memory.records(), wrote ? [...before, next] : before);
      if (result === "refused") seen.refused++;
      else if (wrote) seen.appended++;
      else seen.duplicate++;
    });
    const stored = memory.records() as readonly ClaimReceipt[];
    assert.deepEqual(new FileLedgerStore(file).records(), stored);
    const payouts = stored.flatMap(row => row.evidence.status === "observed" ? [row.evidence.reference.id] : []);
    assert.equal(new Set(payouts).size, payouts.length, "a payout was recorded twice");
    for (const claim of [1, 2, 3]) {
      const own = stored.filter(row => row.claimRequestId === "synthetic-claim-request-" + claim);
      const observed = own.filter(row => row.evidence.status === "observed");
      assert.ok(observed.length <= 1 && own.length - observed.length <= 1, "a claim was recorded twice");
      if (own.length === 2) seen.resolved++;
      // An unknown receipt comes first or not at all, and the answer follows the stored evidence.
      assert.equal(own.findIndex(row => row.evidence.status === "unknown") > 0, false);
      assert.deepEqual(checkClaimReplay(memory, syntheticClaimRequest({ id: "synthetic-claim-request-" + claim, idempotencyKey: "synthetic-unused" })),
        own.length === 0 ? { status: "unrecorded" }
          : observed.length === 1 ? { status: "evidenced", receipt: observed[0] } : { status: "unknown", receipt: own[0] });
    }
    // The whole history again, after a restart, changes nothing.
    const reopened = new FileLedgerStore(file);
    for (const next of stored) assert.equal((run(reopened, next) as { write: string }).write, "duplicate");
    assert.deepEqual(reopened.records(), stored);
  }), { numRuns: 150, seed: 20261231 });
  // The property proves nothing unless the seed reached each kind.
  for (const [name, count] of Object.entries(seen)) assert.ok(count > 50, name + " " + count);
});
