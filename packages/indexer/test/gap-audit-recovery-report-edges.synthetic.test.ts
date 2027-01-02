/**
 * Edges of the two checkpoint reports around one bounded batch. The pre-flight audit is
 * `summarizeIndexerCheckpointHealth`. The recovery report has two parts: `inspectCheckpointState`
 * and `summarizeBatchOutcome`. Synthetic only: signatures are made-up labels such as "s-a".
 * No chain data, file, network, clock or environment is used.
 *
 * Three contracts are easy to assume wrongly.
 * - The audit has no slot-distance threshold. A gap of any size is consistent, and `overlap` says
 *   "unknown". Its two thresholds are the cursor slot and the signature bound.
 * - Delivery order never matters, so a batch out of order is not refused.
 * - A malformed transaction index means an unknown position. It is never an error.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  CheckpointError,
  CheckpointLimitError,
  MAX_SLOT_SIGNATURES,
  encodeCheckpoint,
  inspectCheckpointState,
  runBoundedCheckpointedBatch,
  summarizeBatchOutcome,
  type BoundedCheckpointedBatch,
  type CheckpointRecoveryReport,
  type CheckpointRecoveryStatus,
  type CheckpointRefusal,
  type CheckpointTransaction,
  type IndexerCheckpoint,
} from "../src/index.js";
import {
  summarizeIndexerCheckpointHealth,
  type CheckpointHealth,
  type CheckpointHealthCode,
  type CheckpointHealthInput,
} from "../src/checkpoint-gap-audit.js";

type Tx = CheckpointTransaction;
type Batch = BoundedCheckpointedBatch<Tx, void>;

const TOP = Number.MAX_SAFE_INTEGER;

/** `transactionIndex` is loose on purpose. Untyped RPC data can hold a malformed position. */
function tx(slot: number, signature: string, ...position: [transactionIndex?: unknown]): Tx {
  return (position.length === 0 ? { slot, signature } : { slot, signature, transactionIndex: position[0] }) as Tx;
}

/** A checkpoint written out by hand. `until` defaults to the last listed signature. */
function mark(slot: number, slotSignatures: readonly string[], until = slotSignatures[slotSignatures.length - 1]!): IndexerCheckpoint {
  return { version: 1, slot, signature: until, slotSignatures };
}

const SEVEN = mark(7, ["s-a", "s-b"]);

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/** Audits a frozen input twice. Both reports must agree. A write to the input would throw. */
async function audit(input: Partial<Record<keyof CheckpointHealthInput, unknown>>): Promise<CheckpointHealth> {
  const frozen = deepFreeze(input) as unknown as CheckpointHealthInput;
  const report = await summarizeIndexerCheckpointHealth(frozen);
  assert.deepEqual(await summarizeIndexerCheckpointHealth(frozen), report, "the same input gives the same report");
  assert.ok(Object.isFrozen(report), "the report is frozen");
  assert.ok(report.refusal === null || Object.isFrozen(report.refusal), "the refusal is frozen");
  return report;
}

/** A store in memory. It counts its writes. */
function memory(initial: IndexerCheckpoint | null) {
  const state = { text: initial === null ? null : encodeCheckpoint(initial), writes: 0 };
  const store = { read: () => state.text, write: (text: string) => void ((state.text = text), (state.writes += 1)) };
  return { state, store };
}

function run(initial: IndexerCheckpoint | null, transactions: readonly Tx[], maxSlotSignatures = MAX_SLOT_SIGNATURES): Promise<Batch> {
  return runBoundedCheckpointedBatch(memory(initial).store, transactions, () => {}, { maxSlotSignatures });
}

/** Every order of `items`. */
function orders<T>(items: readonly T[]): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((first, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [first, ...rest]));
}

/** Checks the error class and the exact message. No neighbouring check can stand in for it. */
function exactly(kind: new (...args: never[]) => Error, message: string) {
  return (error: unknown): true => {
    assert.ok(error instanceof kind, String(error));
    assert.equal(error.message, message);
    return true;
  };
}

describe("checkpoint audit: refusals", () => {
  test("faults are named in one fixed order, each with what is known so far", async () => {
    // Everything is wrong at the start. Each step repairs only the fault that the report just named.
    const input: Record<keyof CheckpointHealthInput, unknown> = {
      stored: "{",
      transactions: null,
      lastCommitted: "slot 6",
      maxSlotSignatures: 0,
    };
    await assert.rejects(summarizeIndexerCheckpointHealth(input as CheckpointHealthInput), exactly(RangeError, "maxSlotSignatures must be a positive safe integer"));

    const covered = tx(7, "s-b");
    const moved = tx(9, "s-a");
    const below = tx(6, "s-z");
    const clash = [tx(8, "s-x", 1), tx(8, "s-x", 2)];
    const crowded = ["s-d", "s-e", "s-f", "s-g"].map((signature) => tx(8, signature));
    const stored = mark(7, ["s-a", "s-b", "s-c"]);
    const over = mark(7, ["s-a", "s-b", "s-c", "s-d"]);
    type Step = [repair: Partial<typeof input>, refusal: string | null, detail: RegExp, known: Partial<CheckpointHealth>];
    const steps: Step[] = [
      [{ maxSlotSignatures: 3 }, "stored/corrupt", /^checkpoint refused: not valid JSON$/u,
        { cursor: null, lineage: "not-checked", overlap: "unknown", counts: null, slotSignatures: null, next: null }],
      [{ stored: encodeCheckpoint(over).replace('"version":1', '"version":2') }, "stored/unsupported-version", /^checkpoint version 2 is not readable here$/u,
        { cursor: null, lineage: "not-checked", overlap: "unknown", counts: null, slotSignatures: null, next: null }],
      [{ stored: encodeCheckpoint(over) }, "last-committed/corrupt", /^refusing to write checkpoint: it is not an object$/u,
        { cursor: { kind: "after", checkpoint: over }, lineage: "not-checked", overlap: "unknown", counts: null, slotSignatures: 4, next: null }],
      [{ lastCommitted: { ...SEVEN, version: 3 } }, "last-committed/unsupported-version", /^only checkpoint version 1 is written$/u,
        { lineage: "not-checked", counts: null, slotSignatures: 4 }],
      [{ lastCommitted: mark(8, ["s-c"]) }, "stored/cursor-regression",
        /^the store holds slot 7 with 4 signatures, which does not continue the last commit, slot 8 with 1 signatures$/u,
        { lineage: "behind", overlap: "unknown", counts: null, slotSignatures: 4 }],
      [{ lastCommitted: SEVEN }, "stored/slot-signatures-over-limit", /^slot 7 would list 4 processed signatures; the bound is 3$/u,
        { lineage: "ahead", overlap: "unknown", counts: null, slotSignatures: 4 }],
      [{ stored: encodeCheckpoint(stored) }, "batch/batch-missing", /^the batch is not a list of transactions$/u,
        { lineage: "ahead", overlap: "unknown", counts: null, slotSignatures: 3 }],
      [{ transactions: [covered, moved, below, ...clash, tx(-1, "s-y"), ...crowded] }, "batch/invalid-transaction",
        /^a transaction needs a nonnegative safe-integer slot /u, { overlap: "unknown", counts: null }],
      [{ transactions: [covered, moved, below, ...clash, ...crowded] }, "batch/invalid-transaction",
        /^one signature appears twice in the batch with a different slot or position$/u, { overlap: "unknown", counts: null }],
      [{ transactions: [covered, moved, below, ...crowded] }, "batch/invalid-transaction",
        /lists at slot 7 is at slot 9 in the batch$/u, { overlap: "unknown", counts: null, slotSignatures: 3 }],
      [{ transactions: [covered, below, ...crowded] }, "batch/slot-regression",
        /^1 of 6 transactions are below the cursor slot 7, with no evidence that they were processed$/u,
        { overlap: "observed", counts: { delivered: 6, repeated: 0, covered: 1, below: 1, pending: 4 }, slotSignatures: 3, next: null }],
      [{ transactions: [covered, ...crowded] }, "next/slot-signatures-over-limit",
        /^slot 8 would list 4 processed signatures; the bound is 3$/u,
        { overlap: "observed", counts: { delivered: 5, repeated: 0, covered: 1, below: 0, pending: 4 }, slotSignatures: 4, next: null }],
      [{ transactions: [covered, ...crowded.slice(0, 3)] }, null, /^$/u,
        { lineage: "ahead", overlap: "observed", counts: { delivered: 4, repeated: 0, covered: 1, below: 0, pending: 3 }, slotSignatures: 3, next: mark(8, ["s-d", "s-e", "s-f"]) }],
    ];
    const reached = new Set<string>();
    for (const [repair, refusal, detail, known] of steps) {
      const report = await audit(structuredClone(Object.assign(input, repair)));
      const named = report.refusal === null ? null : report.refusal.source + "/" + report.refusal.code;
      assert.equal(named, refusal, report.refusal?.detail);
      assert.equal(report.status, refusal === null ? "consistent" : "refused");
      assert.match(report.refusal?.detail ?? "", detail);
      assert.equal(report.maxSlotSignatures, 3);
      for (const [field, value] of Object.entries(known)) assert.deepEqual(report[field as keyof CheckpointHealth], value, refusal + ": " + field);
      if (report.refusal !== null) reached.add(report.refusal.code);
    }
    // The type makes this list complete. The cursor filter runs first, so the last code cannot occur.
    const codes: Record<CheckpointHealthCode, boolean> = {
      corrupt: true,
      "unsupported-version": true,
      "invalid-transaction": true,
      "slot-signatures-over-limit": true,
      "cursor-regression": true,
      "slot-regression": true,
      "batch-missing": true,
      "not-after-checkpoint": false,
    };
    assert.deepEqual([...reached].sort(), Object.keys(codes).filter((code) => codes[code as CheckpointHealthCode]).sort());
  });

  test("a missing checkpoint is a known zero, not an unknown", async () => {
    const start = { cursor: { kind: "start" }, overlap: "no-cursor", counts: null, slotSignatures: 0, maxSlotSignatures: MAX_SLOT_SIGNATURES, next: null };
    const noBatch = { source: "batch", code: "batch-missing", detail: "the batch is not a list of transactions" };
    for (const [lastCommitted, lineage] of [[undefined, "not-checked"], [null, "unchanged"]] as const) {
      assert.deepEqual(await audit({ stored: null, transactions: undefined, lastCommitted }), { status: "refused", refusal: noBatch, lineage, ...start });
    }
    // The host knows of a commit, so an empty store has lost it. That is no fresh start.
    assert.deepEqual(await audit({ stored: null, transactions: [tx(8, "s-c")], lastCommitted: SEVEN }), {
      status: "refused",
      refusal: {
        source: "stored",
        code: "cursor-regression",
        detail: "the store holds no checkpoint, which does not continue the last commit, slot 7 with 2 signatures",
      },
      lineage: "behind",
      ...start,
    });
  });

  test("a host object that throws is a bug to surface, not a refusal", async () => {
    const fault = new Error("injected host fault");
    const throwing = (field: string) => Object.defineProperty({ ...SEVEN }, field, { enumerable: true, get: () => { throw fault; } });
    const stored = encodeCheckpoint(SEVEN);
    const inputs = [
      { stored, transactions: [], lastCommitted: throwing("slot") },
      { stored, transactions: [tx(8, "s-c"), throwing("signature")] },
    ];
    for (const input of inputs) await assert.rejects(summarizeIndexerCheckpointHealth(input), (error: unknown) => error === fault);
  });
});

describe("checkpoint audit: slots and positions", () => {
  test("the cursor slot is the only slot threshold, whatever the distance", async () => {
    type Verdict = "below" | "pending" | "covered";
    const cases: [cursorSlot: number, delivered: Tx, verdict: Verdict][] = [
      [7, tx(0, "s-x"), "below"],
      [7, tx(6, "s-x"), "below"],
      [7, tx(7, "s-x"), "pending"],
      [7, tx(7, "s-a"), "covered"],
      [7, tx(8, "s-x"), "pending"],
      [7, tx(9, "s-x"), "pending"],
      [7, tx(TOP, "s-x"), "pending"],
      // Slot 0 is the lowest slot. The last safe integer is the highest.
      [0, tx(0, "s-x"), "pending"],
      [0, tx(1, "s-x"), "pending"],
      [TOP, tx(TOP, "s-x"), "pending"],
      [TOP, tx(TOP - 1, "s-x"), "below"],
    ];
    for (const [cursorSlot, delivered, verdict] of cases) {
      const cursor = mark(cursorSlot, ["s-a", "s-b"]);
      const where = "slot " + delivered.slot + " after " + cursorSlot;
      const report = await audit({ stored: encodeCheckpoint(cursor), transactions: [delivered] });
      assert.equal(report.refusal?.code ?? null, verdict === "below" ? "slot-regression" : null, where);
      assert.deepEqual(report.counts, { delivered: 1, repeated: 0, covered: 0, below: 0, pending: 0, [verdict]: 1 }, where);
      // A gap is never refused. It shows only as a seam that nobody observed.
      assert.equal(report.overlap, verdict === "covered" ? "observed" : "unknown", where);
      const batch = await run(cursor, [delivered]);
      assert.equal(batch.skipped, verdict === "pending" ? 0 : 1, where);
      if (verdict !== "below") assert.deepEqual(report.next, batch.checkpoint, where);
    }
  });

  test("every delivery order gives the same report", async () => {
    // s-c and s-g claim one position. The audit accepts that, and the greater signature is `until`.
    const batch = [tx(9, "s-f", 0), tx(9, "s-c", 3), tx(9, "s-g", 3), tx(8, "s-z", 99), tx(7, "s-a"), tx(9, "s-f", 0)];
    const stored = encodeCheckpoint(SEVEN);
    const expected = {
      status: "consistent",
      refusal: null,
      cursor: { kind: "after", checkpoint: SEVEN },
      lineage: "not-checked",
      overlap: "observed",
      counts: { delivered: 6, repeated: 1, covered: 1, below: 0, pending: 4 },
      slotSignatures: 3,
      maxSlotSignatures: MAX_SLOT_SIGNATURES,
      next: mark(9, ["s-c", "s-f", "s-g"]),
    };
    const all = orders(batch);
    assert.equal(all.length, 720);
    for (const transactions of all) assert.deepEqual(await summarizeIndexerCheckpointHealth({ stored, transactions }), expected);
  });

  test("a malformed position is unknown: it repeats an absent one and sorts last", async () => {
    const stored = encodeCheckpoint(SEVEN);
    for (const position of [undefined, null, -1, 1.5, Number.NaN, Infinity, TOP + 1, "3", 3n]) {
      const where = "position " + String(position);
      const report = await audit({ stored, transactions: [tx(8, "s-c", position), tx(8, "s-d", TOP), tx(8, "s-c")] });
      assert.equal(report.status, "consistent", where);
      assert.deepEqual(report.counts, { delivered: 3, repeated: 1, covered: 0, below: 0, pending: 2 }, where);
      assert.deepEqual(report.next, mark(8, ["s-c", "s-d"], "s-c"), where);
    }
    // Position 0 is evidence, so a copy without it disagrees.
    const clash = await audit({ stored, transactions: [tx(8, "s-c", 0), tx(8, "s-c")] });
    assert.deepEqual([clash.refusal?.code, clash.counts], ["invalid-transaction", null]);
    // The clash is found first, even for a signature that the cursor covers or has passed.
    for (const slot of [6, 7]) {
      const old = await audit({ stored, transactions: [tx(slot, "s-a", 1), tx(slot, "s-a", 2)] });
      assert.match(old.refusal?.detail ?? "", /^one signature appears twice /u, "slot " + slot);
    }
  });
});

/** Why a hand-built checkpoint is refused, in check order. */
const MALFORMED: [value: unknown, why: string][] = [
  [undefined, "not a checkpoint object"],
  ["s-a", "not a checkpoint object"],
  [7, "not a checkpoint object"],
  [() => SEVEN, "not a checkpoint object"],
  [[SEVEN], "not a checkpoint object"],
  [{}, "version is not 1"],
  [{ ...SEVEN, version: "1" }, "version is not 1"],
  [{ ...SEVEN, version: 0, slot: -1 }, "version is not 1"],
  [{ ...SEVEN, slot: -1, signature: "" }, "slot is not a nonnegative safe integer"],
  [{ ...SEVEN, slot: TOP + 1 }, "slot is not a nonnegative safe integer"],
  [{ ...SEVEN, slot: 7n }, "slot is not a nonnegative safe integer"],
  [{ ...SEVEN, signature: 5, slotSignatures: [] }, "signature is not a nonempty string"],
  [mark(7, ["", "s-a"], ""), "signature is not a nonempty string"],
  [{ ...SEVEN, slotSignatures: "s-b" }, "slotSignatures is not a nonempty array"],
  [{ ...SEVEN, slotSignatures: { 0: "s-b", length: 1 } }, "slotSignatures is not a nonempty array"],
  [{ ...SEVEN, slotSignatures: [] }, "slotSignatures is not a nonempty array"],
  [{ ...SEVEN, slotSignatures: Object.assign(new Array(3), { 0: "s-a", 2: "s-b" }) }, "slotSignatures has a hole at index 1"],
  [{ ...SEVEN, slotSignatures: [5] }, "slotSignatures is not sorted, unique text"],
  [{ ...SEVEN, slotSignatures: ["s-b", "s-b"] }, "slotSignatures is not sorted, unique text"],
  [{ ...SEVEN, slotSignatures: ["s-b", "s-a"] }, "slotSignatures is not sorted, unique text"],
  [mark(7, ["s-a", "s-c"], "s-b"), "slotSignatures does not contain signature"],
];

describe("recovery report: every status and refusal", () => {
  test("each documented status and refusal code has one exact report", () => {
    const none = { canResume: false, slot: null, signature: null, signatureCount: null, maxSlotSignatures: 3, headroom: null, atCapacity: null };
    const three = { slot: 7, signature: "s-c", signatureCount: 3, headroom: 0, atCapacity: true };
    const refused = (code: string, message: string) => "The next batch is refused (" + code + ") and does not fall back to slot 0: " + message;
    const overBound = "slot 7 would list 3 processed signatures; the bound is 2";
    type Case = [loaded: IndexerCheckpoint | null | Error, bound: number, report: Omit<CheckpointRecoveryReport, "status">];
    const loadFailure = (error: Error, code: string | null): Case => [error, 3, {
      ...none,
      refusal: { source: "load", code, message: error.message },
      detail: "The checkpoint could not be loaded, so its state is unknown and nothing resumes: " + error.message,
    }];
    const codecRefusal = (code: "corrupt" | "unsupported-version"): Case => [new CheckpointError(code, "synthetic"), 3, {
      ...none, refusal: { source: "checkpoint", code, message: "synthetic" }, detail: refused(code, "synthetic"),
    }];
    const full = mark(7, ["s-a", "s-b", "s-c"]);
    // Both keys come from the types, so a new status or code does not compile until it has a case.
    const refusals: Record<Exclude<CheckpointRefusal, { source: "load" }>["code"], Case> = {
      corrupt: codecRefusal("corrupt"),
      "unsupported-version": codecRefusal("unsupported-version"),
      "file-over-limit": [new CheckpointLimitError("file-over-limit", 774, 775, "synthetic"), 3, {
        ...none, refusal: { source: "limit", code: "file-over-limit", limit: 774, actual: 775, message: "synthetic" }, detail: refused("file-over-limit", "synthetic"),
      }],
      "slot-signatures-over-limit": [full, 2, {
        ...three, canResume: false, maxSlotSignatures: 2,
        refusal: { source: "limit", code: "slot-signatures-over-limit", limit: 2, actual: 3, message: overBound },
        detail: refused("slot-signatures-over-limit", overBound),
      }],
    };
    const cases: Record<CheckpointRecoveryStatus, Case[]> = {
      fresh: [[null, 3, {
        ...none, canResume: true, signatureCount: 0, headroom: 3, atCapacity: false, refusal: null,
        detail: "No checkpoint was ever written, so the next batch starts from the configured start.",
      }]],
      resumable: [[full, 4, {
        ...three, canResume: true, maxSlotSignatures: 4, headroom: 1, atCapacity: false, refusal: null,
        detail: "Resume after slot 7: 3 of 4 slot signatures listed, 1 more fit.",
      }]],
      "at-capacity": [[full, 3, {
        ...three, canResume: true, maxSlotSignatures: 3, refusal: null,
        detail: "Resume after slot 7: its list is full at 3 signatures, " + "so the next batch must reach a later slot.",
      }]],
      refused: Object.values(refusals),
      unavailable: [
        loadFailure(Object.assign(new Error("denied"), { code: "EACCES" }), "EACCES"),
        loadFailure(Object.assign(new Error("numbered"), { code: 13 }), null),
        loadFailure(new TypeError(""), null),
      ],
    };
    for (const [status, list] of Object.entries(cases)) {
      for (const [loaded, maxSlotSignatures, expected] of list) {
        const report = inspectCheckpointState(deepFreeze(loaded), { maxSlotSignatures });
        assert.deepEqual(report, { status, ...expected });
        assert.ok(Object.isFrozen(report) && (report.refusal === null || Object.isFrozen(report.refusal)), report.detail);
      }
    }
    for (const [code, [loaded, maxSlotSignatures]] of Object.entries(refusals)) {
      assert.equal(inspectCheckpointState(loaded, { maxSlotSignatures }).refusal?.code, code);
    }
    // A batch's input causes these two codes. They say nothing about the stored checkpoint.
    for (const code of ["invalid-transaction", "not-after-checkpoint"] as const) {
      const message = "a " + code + " refusal comes from a batch's input, not from loading a checkpoint";
      assert.throws(() => inspectCheckpointState(new CheckpointError(code, "synthetic")), exactly(TypeError, message));
    }
  });

  test("a malformed checkpoint gives its exact reason wherever it appears", async () => {
    const idle = await run(SEVEN, []);
    const change = (more: object) => () => summarizeBatchOutcome({ ...idle, ...more } as Batch);
    const prefix = "not a consistent bounded batch result: ";
    for (const [value, why] of MALFORMED) {
      assert.throws(() => inspectCheckpointState(value as IndexerCheckpoint), exactly(TypeError, "not a loaded checkpoint: " + why));
      assert.throws(change({ cursor: { kind: "after", checkpoint: value } }), exactly(RangeError, prefix + "cursor checkpoint: " + why));
      assert.throws(change({ checkpoint: value }), exactly(RangeError, prefix + "checkpoint: " + why));
    }
    // Null means "none written" as a result, but a cursor that resumes after nothing is malformed.
    const nowhere = { cursor: { kind: "after", checkpoint: null } };
    assert.throws(change(nowhere), exactly(RangeError, prefix + "cursor checkpoint: not a checkpoint object"));
  });
});

describe("batch outcome: empty, partial and malformed", () => {
  test("an empty batch counts what it left out and stays put", async () => {
    const idle = { processed: 0, sameSlot: 0, advancedSlot: 0, written: false };
    const cases: [IndexerCheckpoint | null, Tx[], object][] = [
      [null, [], { received: 0, deduplicated: 0, skipped: 0, fromSlot: null, toSlot: null }],
      [SEVEN, [], { received: 0, deduplicated: 0, skipped: 0, fromSlot: 7, toSlot: 7 }],
      [SEVEN, [tx(7, "s-b"), tx(6, "s-z"), tx(7, "s-b"), tx(0, "s-y")], { received: 4, deduplicated: 1, skipped: 3, fromSlot: 7, toSlot: 7 }],
      [mark(0, ["s-a"]), [tx(0, "s-a")], { received: 1, deduplicated: 0, skipped: 1, fromSlot: 0, toSlot: 0 }],
    ];
    for (const [cursor, transactions, counts] of cases) {
      const summary = summarizeBatchOutcome(deepFreeze(await run(cursor, transactions)), { maxSlotSignatures: 2 });
      assert.deepEqual(summary, { ...idle, ...counts, next: inspectCheckpointState(cursor, { maxSlotSignatures: 2 }) });
    }
  });

  test("an empty batch that moved any one checkpoint field is refused", async () => {
    const prefix = "not a consistent bounded batch result: an empty batch ";
    const resumed = await run(SEVEN, []);
    const fresh = await run(null, []);
    const moved: [Batch, IndexerCheckpoint | null][] = [
      [resumed, { ...SEVEN, slot: 8 }],
      [resumed, { ...SEVEN, signature: "s-a" }],
      [resumed, mark(7, ["s-a", "s-b", "s-c"], "s-b")],
      [resumed, mark(7, ["s-b"])],
      [resumed, mark(7, ["s-aa", "s-b"])],
      [resumed, null],
      [fresh, SEVEN],
    ];
    for (const [batch, checkpoint] of moved) {
      assert.throws(() => summarizeBatchOutcome({ ...batch, checkpoint }), exactly(RangeError, prefix + "moved the checkpoint"), JSON.stringify(checkpoint));
      assert.throws(() => summarizeBatchOutcome({ ...batch, written: true }), exactly(RangeError, prefix + "wrote a checkpoint"));
    }
    // Equality is by value: the same position in another object did not move.
    assert.equal(summarizeBatchOutcome({ ...resumed, checkpoint: structuredClone(SEVEN) }).toSlot, 7);
  });

  test("a batch that fails half way moves nothing, and its retry counts in full", async () => {
    const transactions = [tx(7, "s-a"), tx(6, "s-z"), tx(8, "s-d", 2), tx(7, "s-c"), tx(8, "s-d", 2), tx(8, "s-e", 1)];
    const bounds = { maxSlotSignatures: 3 };
    const { state, store } = memory(SEVEN);
    const before = state.text;
    const handled: string[] = [];
    const failHalfWay = (pending: Tx[]) => {
      handled.push(pending[0]!.signature);
      throw new Error("sink failed after one transaction");
    };
    await assert.rejects(runBoundedCheckpointedBatch(store, transactions, failHalfWay, bounds), /^Error: sink failed/u);
    const lost = { read: store.read, write: () => Promise.reject(new Error("disk full")) };
    await assert.rejects(runBoundedCheckpointedBatch(lost, transactions, (pending) => void handled.push(pending[0]!.signature), bounds), /^Error: disk full/u);
    assert.deepEqual([handled, state.text === before, state.writes], [["s-d", "s-d"], true, 0]);

    const retry = await runBoundedCheckpointedBatch(store, transactions, () => {}, bounds);
    assert.deepEqual(summarizeBatchOutcome(retry, bounds), {
      received: 6,
      processed: 3,
      deduplicated: 1,
      skipped: 2,
      sameSlot: 1,
      advancedSlot: 2,
      fromSlot: 7,
      toSlot: 8,
      written: true,
      next: inspectCheckpointState(mark(8, ["s-d", "s-e"], "s-d"), bounds),
    });
    assert.equal(state.writes, 1);
  });

  test("the cursor resumes after a malformed position, not a known one", async () => {
    const prefix = "not a consistent bounded batch result: ";
    for (const position of [undefined, null, -1, 1.5, Number.NaN, TOP + 1, "3"]) {
      const pair = [tx(9, "s-c", position), tx(9, "s-d", TOP)];
      for (const transactions of [pair, [...pair].reverse()]) {
        const batch = await run(SEVEN, transactions);
        assert.equal(summarizeBatchOutcome(batch).next.signature, "s-c", String(position));
        const wrong = { ...batch, checkpoint: mark(9, ["s-c", "s-d"], "s-d") };
        assert.throws(() => summarizeBatchOutcome(wrong), exactly(RangeError, prefix + "the checkpoint resumes after " + wrong.checkpoint.signature + ", not after the latest processed signature s-c"));
      }
    }
    // Of two known positions the higher one wins. Position 0 is known.
    const known = await run(SEVEN, [tx(9, "s-d", 0), tx(9, "s-c", 1)]);
    assert.equal(summarizeBatchOutcome(known).next.signature, "s-c");
  });

  test("a malformed result is refused before anything is counted", async () => {
    const prefix = "not a consistent bounded batch result: ";
    for (const batch of [null, undefined, "batch", 7, () => {}]) {
      assert.throws(() => summarizeBatchOutcome(batch as unknown as Batch), exactly(RangeError, prefix + "not an object"));
      // The bound of the next run is checked before the result is read.
      const bounds = { maxSlotSignatures: 0 };
      assert.throws(() => summarizeBatchOutcome(batch as unknown as Batch, bounds), exactly(RangeError, "maxSlotSignatures must be a positive safe integer"));
    }
    const good = await run(SEVEN, [tx(8, "s-c")]);
    const rows: unknown[] = [undefined, null, "s-c", {}, tx(-1, "s-c"), tx(8.5, "s-c"), tx(TOP + 1, "s-c"), { slot: "8", signature: "s-c" }, tx(8, ""), { slot: 8, signature: 5 }];
    for (const row of rows) {
      const batch = { ...good, pending: [row] } as Batch;
      assert.throws(() => summarizeBatchOutcome(batch), exactly(RangeError, prefix + "a processed transaction has no valid slot and signature"));
    }
    const sameSlot = await run(SEVEN, [tx(7, "s-c")]);
    const dropped = { ...sameSlot, checkpoint: mark(7, ["s-b", "s-c"]) };
    assert.throws(() => summarizeBatchOutcome(dropped), exactly(RangeError, prefix + "the checkpoint dropped a signature the cursor listed"));
  });
});

test("audit, batch and report agree on every small batch", async () => {
  // The expected values come from set arithmetic on the input, never from the package.
  const pool = [tx(6, "s-z"), tx(7, "s-a"), tx(7, "s-c"), tx(8, "s-d", 1), tx(8, "s-e", 0)];
  const batches: Tx[][] = [[], ...pool.map((a) => [a]), ...pool.flatMap((a) => pool.map((b) => [a, b])), ...pool.flatMap((a) => pool.flatMap((b) => pool.map((c) => [a, b, c])))];
  assert.equal(batches.length, 156);
  const until = ["s-d", "s-e", "s-c"]; // The later one first: s-d has position 1, s-e position 0.
  const seen = { consistent: 0, "slot-regression": 0, "stored over": 0, "next over": 0 };
  for (const cursor of [null, mark(7, ["s-a"]), SEVEN, mark(7, ["s-a", "s-b", "s-q"])]) {
    for (const maxSlotSignatures of [1, 2]) {
      const bounds = { maxSlotSignatures };
      const state = inspectCheckpointState(cursor, bounds);
      for (const transactions of batches) {
        const where = JSON.stringify({ cursor, maxSlotSignatures, transactions });
        const report = await summarizeIndexerCheckpointHealth({ stored: cursor === null ? null : encodeCheckpoint(cursor), transactions, ...bounds });
        const { store, state: kept } = memory(cursor);
        const before = kept.text;
        const outcome = await runBoundedCheckpointedBatch(store, transactions, () => {}, bounds).catch((error: unknown) => error);

        if (state.status === "refused") {
          // Both reports refuse the stored checkpoint, in the words of the batch itself.
          assert.ok(outcome instanceof CheckpointLimitError, where);
          assert.deepEqual(report.refusal, { source: "stored", code: outcome.code, detail: outcome.message }, where);
          assert.equal(state.refusal?.message, outcome.message, where);
          assert.equal(report.slotSignatures, state.signatureCount, where);
          seen["stored over"] += 1;
          continue;
        }

        const once = pool.filter((item) => transactions.includes(item));
        const listed = cursor?.slotSignatures ?? [];
        const below = cursor === null ? 0 : once.filter((item) => item.slot < cursor.slot).length;
        const covered = once.filter((item) => listed.includes(item.signature)).length;
        const pending = once.filter((item) => (cursor === null || item.slot >= cursor.slot) && !listed.includes(item.signature));
        const counts = { delivered: transactions.length, repeated: transactions.length - once.length, covered, below, pending: pending.length };
        assert.deepEqual(report.counts, counts, where);

        const toSlot = pending.length === 0 ? cursor?.slot ?? null : Math.max(...pending.map((item) => item.slot));
        const inSlot = pending.filter((item) => item.slot === toSlot).map((item) => item.signature);
        const held = [...(cursor?.slot === toSlot ? listed : []), ...inSlot].sort();
        if (outcome instanceof CheckpointLimitError) {
          assert.ok(held.length > maxSlotSignatures, where);
          assert.equal(kept.text, before, where);
          assert.equal(report.refusal?.source, below > 0 ? "batch" : "next", where);
          if (below === 0) assert.equal(report.refusal?.detail, outcome.message, where);
          seen["next over"] += 1;
          continue;
        }
        const resumesAfter = until.find((signature) => inSlot.includes(signature)) ?? inSlot[0] ?? cursor?.signature;
        const next = toSlot === null ? null : mark(toSlot, held, resumesAfter);
        const summary = summarizeBatchOutcome(outcome as Batch, bounds);
        assert.deepEqual(summary, {
          received: counts.delivered,
          processed: counts.pending,
          deduplicated: counts.repeated,
          // The batch drops a transaction below the cursor in silence. Only the audit refuses it.
          skipped: covered + below,
          sameSlot: pending.filter((item) => item.slot === cursor?.slot).length,
          advancedSlot: pending.filter((item) => item.slot !== cursor?.slot).length,
          fromSlot: cursor?.slot ?? null,
          toSlot,
          written: pending.length > 0,
          next: inspectCheckpointState(next, bounds),
        }, where);
        if (below > 0) {
          assert.deepEqual([report.refusal?.code, report.next], ["slot-regression", null], where);
          seen["slot-regression"] += 1;
          continue;
        }
        assert.equal(report.status, "consistent", where);
        assert.deepEqual(report.next, next, where);
        assert.equal(report.slotSignatures, summary.next.signatureCount, where);
        seen.consistent += 1;
      }
    }
  }
  for (const [kind, count] of Object.entries(seen)) assert.ok(count > 100, kind + " was reached " + count + " times");
});
