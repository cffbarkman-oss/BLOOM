/**
 * Parity of the covered-signature lookup with the linear scan it replaced.
 * Synthetic labels only. No chain data, network, environment or file is used.
 *
 * The `scan*` functions copy the earlier implementation. It called `includes` for every transaction
 * in the checkpoint slot. The source must give the same value or an equal error.
 * Only the tests that count reads fail on the linear scan.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { transactionPosition } from "@bark/stream";
import fc from "fast-check";
import {
  CheckpointError,
  advanceCheckpoint,
  decodeCheckpoint,
  encodeCheckpoint,
  pendingAfter,
  type CheckpointErrorCode,
  type CheckpointTransaction,
  type IndexerCheckpoint,
} from "../src/checkpoint.js";

const SLOT = 50;

function scanCheck(tx: CheckpointTransaction): void {
  const slot: unknown = tx?.slot;
  const signature: unknown = tx?.signature;
  if (!Number.isSafeInteger(slot) || (slot as number) < 0 || typeof signature !== "string" || !/^[\x21-\x7e]{1,128}$/u.test(signature)) {
    throw new CheckpointError("invalid-transaction", "a transaction needs a nonnegative safe-integer slot" + " and a 1-128 character signature");
  }
}

function scanIsAfter(checkpoint: IndexerCheckpoint, tx: CheckpointTransaction): boolean {
  if (tx.slot !== checkpoint.slot) return tx.slot > checkpoint.slot;
  return !checkpoint.slotSignatures.includes(tx.signature);
}

function scanPendingAfter<T extends CheckpointTransaction>(checkpoint: IndexerCheckpoint, transactions: readonly T[]): T[] {
  for (const tx of transactions) scanCheck(tx);
  return transactions.filter((tx) => scanIsAfter(checkpoint, tx));
}

function scanCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function scanLaterInSlot(a: CheckpointTransaction, b: CheckpointTransaction): boolean {
  const aPosition = transactionPosition(a);
  const bPosition = transactionPosition(b);
  if (aPosition !== bPosition) {
    if (aPosition === "unknown-position") return true;
    if (bPosition === "unknown-position") return false;
    return aPosition > bPosition;
  }
  return scanCompare(a.signature, b.signature) > 0;
}

function scanAdvance(previous: IndexerCheckpoint | null, processed: readonly CheckpointTransaction[]): IndexerCheckpoint | null {
  let latest: CheckpointTransaction | undefined;
  const slotOf = new Map<string, number>();
  for (const tx of processed) {
    scanCheck(tx);
    if (previous !== null && !scanIsAfter(previous, tx)) {
      throw new CheckpointError("not-after-checkpoint", "slot " + tx.slot + " transaction is already covered by the checkpoint");
    }
    const seenSlot = slotOf.get(tx.signature);
    if (seenSlot !== undefined && seenSlot !== tx.slot) {
      throw new CheckpointError("invalid-transaction", "one signature appears at two slots in the batch");
    }
    slotOf.set(tx.signature, tx.slot);
    if (latest === undefined || tx.slot > latest.slot || (tx.slot === latest.slot && scanLaterInSlot(tx, latest))) latest = tx;
  }
  if (latest === undefined) return previous;
  const slot = latest.slot;
  const inSlot = new Set(previous !== null && previous.slot === slot ? previous.slotSignatures : []);
  for (const tx of processed) if (tx.slot === slot) inSlot.add(tx.signature);
  return { version: 1, slot, signature: latest.signature, slotSignatures: Object.freeze([...inSlot].sort(scanCompare)) };
}

type Outcome = { readonly value: unknown } | { readonly name: string; readonly code: unknown; readonly message: string };

/** The returned value, or the visible parts of the error. */
function outcome(run: () => unknown): Outcome {
  try {
    return { value: run() };
  } catch (error) {
    assert.ok(error instanceof Error);
    return { name: error.name, code: (error as { code?: unknown }).code, message: error.message };
  }
}

function at(signature: string, slot = SLOT, transactionIndex?: number): CheckpointTransaction {
  return { signature, slot, ...(transactionIndex === undefined ? {} : { transactionIndex }) };
}

/** A checkpoint with exactly this list, whatever is wrong with it. */
function handBuilt(slotSignatures: unknown): IndexerCheckpoint {
  return { version: 1, slot: SLOT, signature: "s-any", slotSignatures: slotSignatures as readonly string[] };
}

/** Fixed-width labels, so numeric order is code-unit order. */
function label(value: number): string {
  return "s-" + String(value).padStart(6, "0");
}

/** `count` covered labels with even numbers. Every odd label is missing and falls into a gap. */
function evens(count: number): string[] {
  return Array.from({ length: count }, (_, i) => label(2 * i + 2));
}

function assertSameAsScan(checkpoint: IndexerCheckpoint, transactions: readonly CheckpointTransaction[], name: string): void {
  const actual = outcome(() => pendingAfter({ kind: "after", checkpoint }, transactions));
  const expected = outcome(() => scanPendingAfter(checkpoint, transactions));
  assert.deepEqual(actual, expected, name + ": pendingAfter");
  if ("value" in actual && "value" in expected) {
    const kept = actual.value as CheckpointTransaction[];
    const wanted = expected.value as CheckpointTransaction[];
    assert.ok(kept.every((tx, i) => tx === wanted[i]), name + ": pendingAfter returns the input objects");
  }
  assert.deepEqual(
    outcome(() => advanceCheckpoint(checkpoint, transactions)),
    outcome(() => scanAdvance(checkpoint, transactions)),
    name + ": advanceCheckpoint",
  );
}

function refusedWith(code: CheckpointErrorCode, message: RegExp) {
  return (error: unknown) => {
    assert.ok(error instanceof CheckpointError, "not a CheckpointError: " + String(error));
    assert.equal(error.code, code, error.message);
    assert.match(error.message, message);
    return true;
  };
}

/** The list behind a proxy that counts element reads and uses of `includes`. */
function counted(list: readonly string[]) {
  const reads = { elements: 0, includes: 0 };
  const proxy = new Proxy(list, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/u.test(key)) reads.elements += 1;
      if (key === "includes") reads.includes += 1;
      return Reflect.get(target, key, receiver) as unknown;
    },
  });
  return { checkpoint: handBuilt(proxy), reads };
}

/** Most elements one binary search over `count` elements can read. */
function searchDepth(count: number): number {
  return count === 0 ? 0 : Math.floor(Math.log2(count)) + 1;
}

test("every covered and every missing signature is told apart at each small list size", () => {
  for (let count = 0; count <= 33; count += 1) {
    const covered = evens(count);
    const checkpoint = handBuilt(covered);
    // Odd labels fall before the first covered label, between each pair, and after the last one.
    const missing = Array.from({ length: count + 1 }, (_, i) => label(2 * i + 1));
    const batch = [...missing, ...covered].map((signature) => at(signature));
    const pending = pendingAfter({ kind: "after", checkpoint }, batch);
    assert.deepEqual(pending.map((tx) => tx.signature), missing, count + " covered");
    for (const signature of covered) {
      assert.throws(
        () => advanceCheckpoint(checkpoint, [at(signature)]),
        refusedWith("not-after-checkpoint", /^slot 50 transaction is already covered by the checkpoint$/u),
        count + " covered, " + signature,
      );
    }
    for (const signature of missing) {
      const next = advanceCheckpoint(checkpoint, [at(signature)]);
      assert.deepEqual(next?.slotSignatures, [...covered, signature].sort(), count + " covered, " + signature);
      assert.equal(next?.signature, signature);
    }
    assertSameAsScan(checkpoint, batch, count + " covered");
    assertSameAsScan(checkpoint, missing.map((signature) => at(signature)), count + " covered, missing only");
  }
});

test("lists of 0, 1, 2, 1,000 and 4,000 signatures match the linear scan", () => {
  for (const count of [0, 1, 2, 1_000, 4_000]) {
    const covered = evens(count);
    const checkpoint = handBuilt(covered);
    const missing = Array.from({ length: count + 1 }, (_, i) => label(2 * i + 1));
    // Both kinds alternate, from the last label down, so the output order is the input order.
    const batch = [...missing, ...covered].sort().reverse().map((signature) => at(signature));
    const pending = pendingAfter({ kind: "after", checkpoint }, batch);
    assert.equal(pending.length, count + 1);
    assert.deepEqual(pending.map((tx) => tx.signature), [...missing].reverse());
    assertSameAsScan(checkpoint, batch, count + " covered, all labels");
    assertSameAsScan(checkpoint, missing.map((signature) => at(signature)), count + " covered, missing only");

    const middle = count >> 1;
    const picks = count === 0 ? [] : [covered[0]!, covered[middle]!, covered[count - 1]!];
    for (const signature of picks) {
      assert.deepEqual(pendingAfter({ kind: "after", checkpoint }, [at(signature)]), [], count + " covered, " + signature);
      assertSameAsScan(checkpoint, [at(signature)], count + " covered, " + signature);
    }
    for (const signature of [label(1), label(2 * middle + 1), label(2 * count + 1)]) {
      assert.equal(pendingAfter({ kind: "after", checkpoint }, [at(signature)]).length, 1, count + " covered, " + signature);
      assertSameAsScan(checkpoint, [at(signature)], count + " covered, " + signature);
    }
  }
});

test("a decoded checkpoint is searched like its source list", () => {
  const covered = evens(1_000);
  const decoded = decodeCheckpoint(encodeCheckpoint({ version: 1, slot: SLOT, signature: covered[999]!, slotSignatures: covered }));
  const batch = Array.from({ length: 2_002 }, (_, i) => at(label(i)));
  assertSameAsScan(decoded, batch, "decoded");
  const pending = pendingAfter({ kind: "after", checkpoint: decoded }, batch);
  assert.equal(pending.length, 1_002);
  const next = advanceCheckpoint(decoded, pending);
  // The list that advanceCheckpoint returns is searchable too: the whole batch is now covered.
  assert.deepEqual(pendingAfter({ kind: "after", checkpoint: next! }, batch), []);
  assert.deepEqual(decodeCheckpoint(encodeCheckpoint(next!)), next);
});

test("lookup order is code-unit order, not dictionary order", () => {
  const sorted = ["Z", "_", "a"];
  const batch = ["a", "A", "_", "z", "Z", "`", "^", "["].map((signature) => at(signature));
  const expected = ["A", "z", "`", "^", "["];
  // The second list holds the same labels in dictionary order. It is unsorted here, so it is scanned.
  for (const list of [sorted, ["_", "a", "Z"]]) {
    const checkpoint = handBuilt(list);
    assert.deepEqual(pendingAfter({ kind: "after", checkpoint }, batch).map((tx) => tx.signature), expected, list.join(" "));
    assertSameAsScan(checkpoint, batch, list.join(" "));
  }

  // Each printable character alone, with every second one covered.
  const printable = Array.from({ length: 0x7e - 0x21 + 1 }, (_, i) => String.fromCharCode(0x21 + i));
  const everySecond = handBuilt(printable.filter((_, i) => i % 2 === 1));
  assert.deepEqual(
    pendingAfter({ kind: "after", checkpoint: everySecond }, printable.map((signature) => at(signature))).map((tx) => tx.signature),
    printable.filter((_, i) => i % 2 === 0),
  );

  // A prefix sorts before its extensions.
  const prefixes = handBuilt(["s", "s-1", "s-10", "s-2"]);
  const probes = ["s-", "s-1", "s-100", "s-2", "s", "s-10", "s-20", "S"].map((signature) => at(signature));
  assert.deepEqual(pendingAfter({ kind: "after", checkpoint: prefixes }, probes).map((tx) => tx.signature), ["s-", "s-100", "s-20", "S"]);
  assertSameAsScan(prefixes, probes, "prefixes");
});

test("the slot decides first: a covered label in another slot is not looked up", () => {
  const checkpoint = handBuilt(["s-a", "s-b", "s-c"]);
  const batch = [
    at("s-b", SLOT + 1), at("s-b", SLOT - 1), at("s-b"), at("s-new", SLOT - 1), at("s-new"),
    at("s-a", Number.MAX_SAFE_INTEGER), at("s-a", 0), at("s-new"),
  ];
  const pending = pendingAfter({ kind: "after", checkpoint }, batch);
  assert.equal(pending.length, 4);
  for (const [i, from] of [0, 4, 5, 7].entries()) assert.equal(pending[i], batch[from], "pending " + i);
  assertSameAsScan(checkpoint, batch, "mixed slots");
  assertSameAsScan(checkpoint, [at("s-b", SLOT + 1), at("s-d", SLOT + 1, 3)], "newer slot");
  assertSameAsScan(checkpoint, [at("s-z", SLOT - 1)], "older slot");
  assertSameAsScan(checkpoint, [at("s-z", SLOT, 9), at("s-d", SLOT, 2), at("s-e")], "own slot with positions");
  assert.equal(advanceCheckpoint(checkpoint, []), checkpoint);
});

test("unsorted, duplicated and sparse hand-built lists behave as they did with the linear scan", () => {
  const gap = (length: number, values: Record<number, string>): string[] => {
    const out: string[] = [];
    out.length = length;
    for (const [i, value] of Object.entries(values)) out[Number(i)] = value;
    return out;
  };
  const late = evens(1_000);
  [late[998], late[999]] = [late[999]!, late[998]!];
  const lists: Array<[string, unknown]> = [
    ["reversed", ["s-d", "s-c", "s-b", "s-a"]],
    ["rotated", ["s-c", "s-d", "s-a", "s-b"]],
    ["last pair swapped", ["s-a", "s-b", "s-d", "s-c"]],
    ["1,000 labels, last pair swapped", late],
    ["duplicated at the start", ["s-a", "s-a", "s-b", "s-d"]],
    ["duplicated at the end", ["s-a", "s-b", "s-d", "s-d"]],
    ["all the same", ["s-b", "s-b", "s-b"]],
    ["hole at the start", gap(3, { 1: "s-b", 2: "s-d" })],
    ["hole in the middle", gap(3, { 0: "s-a", 2: "s-d" })],
    ["hole at the end", gap(3, { 0: "s-a", 1: "s-b" })],
    ["only holes", gap(5, {})],
    ["a number inside", ["s-a", 7, "s-d"]],
    ["undefined inside", ["s-a", undefined, "s-d"]],
    ["null at the end", ["s-a", "s-d", null]],
    ["a nested list", [["s-a"], "s-b"]],
    ["ascending text instead of a list", "abcd"],
  ];
  const probes = ["s-a", "s-b", "s-c", "s-d", "s-e", "s-", "ab", "a", "z", "undefined", "7", label(1_998), label(2_000), label(1_999)];
  for (const [name, list] of lists) {
    const checkpoint = handBuilt(list);
    assertSameAsScan(checkpoint, probes.map((signature) => at(signature)), name);
    for (const signature of probes) assertSameAsScan(checkpoint, [at(signature)], name + ", " + signature);
  }

  // Explicit answers, so the copy above is not the only witness. A lost "s-c" would never come back.
  const inOrder = ["s-a", "s-b", "s-c", "s-d"].map((signature) => at(signature));
  const left = (list: unknown) => pendingAfter({ kind: "after", checkpoint: handBuilt(list) }, inOrder).map((tx) => tx.signature);
  assert.deepEqual(left(["s-d", "s-b", "s-a"]), ["s-c"]);
  assert.deepEqual(left(["s-a", "s-a", "s-b", "s-d"]), ["s-c"]);
  assert.deepEqual(left(gap(3, { 0: "s-a", 2: "s-d" })), ["s-b", "s-c"]);
});

test("a missing list throws only when a transaction needs it", () => {
  for (const list of [undefined, null, {}]) {
    const checkpoint = handBuilt(list);
    assertSameAsScan(checkpoint, [at("s-a", SLOT + 1), at("s-b", SLOT + 2)], "newer slots, " + String(list));
    // Only the class is compared. The engine writes the text, which quotes source code.
    for (const run of [scanPendingAfter, scanAdvance]) assert.throws(() => run(checkpoint, [at("s-a")]), TypeError);
    assert.throws(() => pendingAfter({ kind: "after", checkpoint }, [at("s-a")]), TypeError);
    assert.throws(() => advanceCheckpoint(checkpoint, [at("s-a")]), TypeError);
  }
});

test("error order: bad input before covered input, transaction by transaction", () => {
  const checkpoint = handBuilt(["s-a", "s-b"]);
  const cursor = { kind: "after", checkpoint } as const;
  const bad = { slot: SLOT, signature: "" };
  const invalid = refusedWith("invalid-transaction", /^a transaction needs a nonnegative safe-integer slot /u);
  const covered = refusedWith("not-after-checkpoint", /^slot 50 transaction is already covered by the checkpoint$/u);
  // The filter validates the whole batch first. Advancing stops at the first refused transaction.
  assert.throws(() => pendingAfter(cursor, [at("s-a"), bad]), invalid);
  assert.throws(() => advanceCheckpoint(checkpoint, [at("s-a"), bad]), covered);
  assert.throws(() => advanceCheckpoint(checkpoint, [bad, at("s-a")]), invalid);
  assert.throws(() => advanceCheckpoint(checkpoint, [at("s-n"), at("s-old", 3), bad]), refusedWith("not-after-checkpoint", /^slot 3 /u));
  // A covered transaction that also repeats a label from another slot reports "covered".
  assert.throws(() => advanceCheckpoint(checkpoint, [at("s-a", SLOT + 1), at("s-a")]), covered);
  assert.throws(
    () => advanceCheckpoint(checkpoint, [at("s-n", SLOT + 1), at("s-n")]),
    refusedWith("invalid-transaction", /^one signature appears at two slots in the batch$/u),
  );
  for (const batch of [[at("s-a"), bad], [bad, at("s-a")], [at("s-n"), at("s-old", 3), bad], [at("s-a", SLOT + 1), at("s-a")]]) {
    assertSameAsScan(checkpoint, batch, JSON.stringify(batch));
  }
});

test("a sorted list is checked once per call and then searched, never scanned", () => {
  for (const count of [1, 2, 1_000, 4_000]) {
    const covered = evens(count);
    const missing = Array.from({ length: count + 1 }, (_, i) => label(2 * i + 1));
    const allowed = count + (2 * count + 1) * searchDepth(count);
    const filter = counted(covered);
    const pending = pendingAfter({ kind: "after", checkpoint: filter.checkpoint }, [...covered, ...missing].map((signature) => at(signature)));
    assert.equal(pending.length, count + 1);
    assert.ok(filter.reads.elements >= count, count + " covered: every element is checked");
    assert.ok(filter.reads.elements <= allowed, count + " covered: " + filter.reads.elements + " reads, at most " + allowed);
    assert.equal(filter.reads.includes, 0, count + " covered: no linear scan");

    // A newer slot keeps the earlier list out of the result, so only the lookup reads it.
    const advance = counted(covered);
    const next = advanceCheckpoint(advance.checkpoint, [...missing.map((signature) => at(signature)), at("s-next", SLOT + 1)]);
    assert.deepEqual(next, { version: 1, slot: SLOT + 1, signature: "s-next", slotSignatures: ["s-next"] });
    assert.ok(advance.reads.elements >= count);
    assert.ok(advance.reads.elements <= count + (count + 1) * searchDepth(count), count + " covered: " + advance.reads.elements + " reads");
    assert.equal(advance.reads.includes, 0);
  }
});

test("a list that is not strictly ascending text is always scanned", () => {
  const lists: Array<[string, string[]]> = [
    ["unsorted", ["s-b", "s-a", "s-c"]],
    ["unsorted at the end", ["s-a", "s-c", "s-b"]],
    ["duplicated", ["s-a", "s-b", "s-b"]],
    ["sparse", Object.assign([] as string[], { 0: "s-a", 2: "s-c" })],
    ["not text", ["s-a", 7, "s-c"] as unknown as string[]],
  ];
  for (const [name, list] of lists) {
    const { checkpoint, reads } = counted(list);
    pendingAfter({ kind: "after", checkpoint }, [at("s-a"), at("s-x"), at("s-c")]);
    assert.equal(reads.includes, 3, name);
  }
});

test("a call with no transaction in the checkpoint slot never reads the list", () => {
  let reads = 0;
  const checkpoint = {
    version: 1 as const, slot: SLOT, signature: "s-a",
    get slotSignatures(): readonly string[] { reads += 1; return ["s-a"]; },
  };
  const newer = Array.from({ length: 100 }, (_, i) => at(label(i), SLOT + 1 + i));
  assert.equal(pendingAfter({ kind: "after", checkpoint }, newer).length, 100);
  assert.deepEqual(pendingAfter({ kind: "after", checkpoint }, [at("s-old", SLOT - 1)]), []);
  assert.deepEqual(pendingAfter({ kind: "after", checkpoint }, []), []);
  assert.equal(advanceCheckpoint(checkpoint, newer)?.slot, SLOT + 100);
  assert.equal(advanceCheckpoint(checkpoint, []), checkpoint);
  assert.throws(() => advanceCheckpoint(checkpoint, [at("s-old", SLOT - 1)]), refusedWith("not-after-checkpoint", /covered/u));
  assert.equal(reads, 0);
  // The counter works: one transaction in the slot needs the list.
  assert.deepEqual(pendingAfter({ kind: "after", checkpoint }, [at("s-a")]), []);
  assert.equal(reads, 1);
});

test("random lists and batches agree with the linear scan", () => {
  // Few characters and short labels, so hits, repeats and shared prefixes are common.
  const signature = fc.string({ unit: fc.constantFrom("Z", "_", "a", "0", "~", "!"), minLength: 1, maxLength: 3 });
  const list = fc.array(fc.oneof({ weight: 12, arbitrary: signature }, { weight: 1, arbitrary: fc.constant(undefined) }), { maxLength: 24 });
  const order = fc.constantFrom("as drawn", "sorted", "sorted and unique", "sparse");
  const batch = fc.array(
    fc.record({ signature, slot: fc.constantFrom(SLOT, SLOT, SLOT, SLOT + 1, SLOT - 1), transactionIndex: fc.nat({ max: 5 }) }),
    { maxLength: 24 },
  );
  let searched = 0;
  let scanned = 0;
  fc.assert(fc.property(list, order, batch, (drawn, shape, transactions) => {
    let built: Array<string | undefined> = drawn;
    if (shape === "sorted" || shape === "sorted and unique") {
      const texts = drawn.filter((value) => value !== undefined).sort();
      built = shape === "sorted" ? texts : texts.filter((value, i) => value !== texts[i - 1]);
    } else if (shape === "sparse") {
      built = [];
      built.length = drawn.length;
      for (const [i, value] of drawn.entries()) if (value !== undefined) built[i] = value;
    }
    const checkpoint = handBuilt(built);
    assertSameAsScan(checkpoint, transactions, shape);
    // One transaction at a time, so an early refusal cannot hide a later difference.
    for (const tx of transactions) assertSameAsScan(checkpoint, [tx], shape + ", one transaction");
    const probe = counted(built as string[]);
    pendingAfter({ kind: "after", checkpoint: probe.checkpoint }, [at("a")]);
    if (probe.reads.includes === 0) searched += 1;
    else scanned += 1;
  }), { numRuns: 400, seed: 2005 });
  // Both paths ran often, so the property covers the search and the scan.
  assert.ok(searched >= 50, "searched " + searched);
  assert.ok(scanned >= 50, "scanned " + scanned);
});
