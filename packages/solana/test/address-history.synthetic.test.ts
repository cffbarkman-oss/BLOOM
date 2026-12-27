/**
 * Address-history window (rehearsal D9) on a recorded devnet listing and on synthetic pages.
 *
 * RECORDED_LISTING is one getSignaturesForAddress reply for TRADER.
 * TRADER is the wallet whose history receipt-replay.synthetic.test.ts recorded.
 * It was read on 18 Dec 2026 from the public devnet RPC endpoint.
 * The node ran Agave 4.5.0; the read was read-only and used no key.
 * Its config: commitment finalized, minContextSlot 534224063, limit 1000.
 * It listed 13 entries, newest first.
 * All were finalized, with err and memo null.
 * Each entry also carried blockTime and transactionIndex.
 * The oldest five are the receipt replay test's recorded history.
 * Their slots, signature prefixes and block positions match it.
 * The eight newer ones came after that test's closing read, at slot 534224063.
 * Signatures are stand-ins made at run time.
 * Each entry keeps the real one's first and last 8 characters.
 * Stand-in seeds count up from the oldest entry.
 * So seeds 1 to 5 are the receipt test's RECORDED_SIGNATURES.
 *
 * The same node refused minContextSlot 999999999999 with -32016.
 * Its error named context slot 534522084.
 * It refused commitment processed with -32602.
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import fc from "fast-check";
import {
  ADDRESS_HISTORY_MAX_PAGES, ADDRESS_HISTORY_PAGE_LIMIT, readAddressHistoryWindow,
  type AddressHistoryInput, type AddressHistoryReadConfig, type AddressHistoryReader, type AddressHistoryReason,
  type AddressHistoryWindow,
} from "../src/address-history.js";
import { encodeBase58 } from "../src/base58.js";
import { SolanaRpc, type FetchLike } from "../src/rpc.js";

/** One listed entry on the wire, as Agave 4.5.0 writes it. */
interface WireEntry {
  signature: string;
  slot: number;
  err: unknown;
  memo: string | null;
  blockTime: number | null;
  confirmationStatus?: unknown;
  transactionIndex: number;
}

interface Recorded {
  /** First and last 8 characters of the real signature. */
  short: string;
  slot: number;
  transactionIndex: number;
  blockTime: number;
}

/** Newest first, as the node listed them. */
const RECORDED_LISTING: readonly Recorded[] = [
  { short: "5whHxT21...gc36Fefq", slot: 534521748, transactionIndex: 22, blockTime: 1797621118 },
  { short: "5mnhDRMG...suGSkXEx", slot: 534521031, transactionIndex: 13, blockTime: 1797620946 },
  { short: "2wt4otP2...ssMTz7WW", slot: 534519417, transactionIndex: 12, blockTime: 1797620561 },
  { short: "9nVAWV8h...f4S1QXkT", slot: 534517754, transactionIndex: 14, blockTime: 1797620163 },
  { short: "5cksxG4j...UZMpfyQF", slot: 534515510, transactionIndex: 2, blockTime: 1797619626 },
  { short: "GXbe4tqX...zZm9wpsh", slot: 534515358, transactionIndex: 10, blockTime: 1797619590 },
  { short: "2Wfiv3qk...rqVxsfoB", slot: 534514764, transactionIndex: 33, blockTime: 1797619448 },
  { short: "3aHDWSpn...a2UJXiyz", slot: 534514708, transactionIndex: 0, blockTime: 1797619435 },
  { short: "3py7Xpi1...ToCzEYHM", slot: 534192548, transactionIndex: 18, blockTime: 1797542284 },
  { short: "3w5aLMd3...7iMybAdF", slot: 534190359, transactionIndex: 0, blockTime: 1797541760 },
  { short: "52uvXCu8...ryLVJhfC", slot: 534188796, transactionIndex: 0, blockTime: 1797541386 },
  { short: "uQWk7SAg...vpTu5Ebf", slot: 534188678, transactionIndex: 6, blockTime: 1797541358 },
  { short: "2YrGdsH3...GE4BaMND", slot: 534165725, transactionIndex: 2, blockTime: 1797535852 },
];

const TRADER = "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz";
/** The funding transaction, one slot after the receipt test's opening read. */
const FUNDING_SLOT = 534165725;
/** The receipt test's closing read, and the recorded read's minContextSlot. */
const CLOSING_SLOT = 534224063;
const SHORT_PAGE = "A short page does not prove that nothing older exists.";
const READ_FAILED = "the read failed; that is never an empty page";

/** A canonical 64-byte stand-in signature, as in the receipt test. */
function standIn(seed: number): string {
  return encodeBase58(new Uint8Array(64).fill(seed));
}

/** Distinct stand-ins for generated listings. */
function nth(count: number): string {
  const bytes = new Uint8Array(64).fill(9);
  bytes[62] = Math.floor(count / 256);
  bytes[63] = count % 256;
  return encodeBase58(bytes);
}

/** The run is the four operations after the funding transaction, in send order. */
const RUN = [2, 3, 4, 5].map(standIn);

function wire(signature: string, slot: number): WireEntry {
  return { signature, slot, err: null, memo: null, blockTime: null, confirmationStatus: "finalized", transactionIndex: 0 };
}

/** The recorded reply, with stand-in signatures: seed 13 is the newest entry, seed 1 the oldest. */
function recordedEntries(): WireEntry[] {
  return RECORDED_LISTING.map((entry, at) => ({
    signature: standIn(RECORDED_LISTING.length - at), slot: entry.slot, err: null, memo: null,
    blockTime: entry.blockTime, confirmationStatus: "finalized", transactionIndex: entry.transactionIndex,
  }));
}

interface NodeOptions {
  /** Its finalized history root: a higher minContextSlot is refused, newer entries are not listed. */
  root?: number;
  /** The oldest slot it still holds; older entries are gone. */
  oldest?: number;
}

interface FakeNode {
  read: AddressHistoryReader;
  requests: Array<{ address: string; config: AddressHistoryReadConfig }>;
}

/**
 * Serves `listing` (newest first) like an Agave 4.5.0 node.
 * It serves finalized reads only.
 * A listing ends at its oldest held slot with no error.
 * `before` lists strictly older entries; an unknown `before` is refused.
 */
function nodeWith(listing: readonly WireEntry[], options: NodeOptions = {}): FakeNode {
  const root = options.root ?? Number.MAX_SAFE_INTEGER;
  const oldest = options.oldest ?? 0;
  const requests: FakeNode["requests"] = [];
  const read: AddressHistoryReader = async (address, config) => {
    requests.push({ address, config });
    if (config.commitment !== "finalized") throw new Error("this node serves finalized reads only");
    if (config.minContextSlot > root) throw new Error("RPC error -32016: minimum context slot not reached");
    const served = listing.filter((entry) => entry.slot <= root && entry.slot >= oldest);
    let start = 0;
    if (config.before !== undefined) {
      const at = served.findIndex((entry) => entry.signature === config.before);
      if (at < 0) throw new Error("the before signature was not found");
      start = at + 1;
    }
    return structuredClone(served.slice(start, start + config.limit));
  };
  return { read, requests };
}

/** Serves the given replies in order, whatever the config. */
function scripted(replies: readonly unknown[]): AddressHistoryReader {
  let next = 0;
  return async () => {
    const reply = replies[next];
    next += 1;
    if (reply instanceof Error) throw reply;
    return structuredClone(reply);
  };
}

function recordedInput(change: Partial<AddressHistoryInput> = {}): AddressHistoryInput {
  return {
    address: TRADER, fromSlot: FUNDING_SLOT + 1, toSlot: CLOSING_SLOT, signatures: RUN,
    getSignaturesForAddress: nodeWith(recordedEntries()).read, ...change,
  };
}

function unknownReason(text: string, signature: string | null = null): AddressHistoryReason {
  return { disposition: "unknown", signature, text };
}

function foreignReason(signature: string, slot: number): AddressHistoryReason {
  return { disposition: "foreign", signature, text: "foreign transaction " + signature + " at slot " + slot };
}

function missingReason(signature: string): AddressHistoryReason {
  return unknownReason("run signature " + signature + " is missing from the window", signature);
}

/** The window the recorded run gives: four operations, the funding transaction as the floor. */
const MATCHED: AddressHistoryWindow = {
  disposition: "matched", address: TRADER, fromSlot: FUNDING_SLOT + 1, toSlot: CLOSING_SLOT,
  coverage: "complete", floorSlot: FUNDING_SLOT, pages: 1,
  entries: [
    { signature: standIn(5), slot: 534192548, kind: "run" },
    { signature: standIn(4), slot: 534190359, kind: "run" },
    { signature: standIn(3), slot: 534188796, kind: "run" },
    { signature: standIn(2), slot: 534188678, kind: "run" },
  ],
  runSignatures: [
    { signature: standIn(2), status: "listed", slot: 534188678 },
    { signature: standIn(3), status: "listed", slot: 534188796 },
    { signature: standIn(4), status: "listed", slot: 534190359 },
    { signature: standIn(5), status: "listed", slot: 534192548 },
  ],
  reasons: [],
};

test("recorded listing: the run after funding is matched, the funding is the floor", async () => {
  const node = nodeWith(recordedEntries());
  const result = await readAddressHistoryWindow(recordedInput({ getSignaturesForAddress: node.read }));
  assert.deepEqual(result, MATCHED);
  assert.deepEqual(node.requests, [
    { address: TRADER, config: { commitment: "finalized", minContextSlot: CLOSING_SLOT, limit: 1000 } },
  ]);
});

test("recorded listing in pages of three: five reads, each before the last signature", async () => {
  const node = nodeWith(recordedEntries());
  const result = await readAddressHistoryWindow(recordedInput({ getSignaturesForAddress: node.read, pageLimit: 3 }));
  assert.deepEqual(result, { ...MATCHED, pages: 5 });
  // Pages hold seeds 13-11, 10-8, 7-5, 4-2 and 1. The floor is on page 5.
  assert.deepEqual(node.requests.map((request) => request.config.before),
    [undefined, standIn(11), standIn(8), standIn(5), standIn(2)]);
  assert.ok(node.requests.every((request) => request.config.limit === 3 && request.config.minContextSlot === CLOSING_SLOT));
});

test("a window from the funding slot stays incomplete, since nothing older is listed", async () => {
  // The receipt replay's own run starts at the funding transaction.
  const run = [1, 2, 3, 4, 5].map(standIn);
  const result = await readAddressHistoryWindow(recordedInput({ fromSlot: FUNDING_SLOT, signatures: run }));
  assert.equal(result.disposition, "unknown");
  assert.equal(result.coverage, "incomplete");
  assert.equal(result.floorSlot, null);
  assert.equal(result.pages, 1);
  assert.deepEqual(result.reasons, [unknownReason(
    "page 1: 13 of 1000 entries and none below slot 534165725. A short page does not prove that nothing older exists.",
  )]);
  // Positive evidence stays: every run signature is still listed.
  assert.deepEqual(result.runSignatures.map((status) => status.status), ["listed", "listed", "listed", "listed", "listed"]);
  assert.deepEqual(result.entries.map((entry) => entry.signature), [5, 4, 3, 2, 1].map(standIn));
});

test("foreign: an unsent transaction in the window is named and outranks any unknown reason", async () => {
  // The run forgets its third operation (seed 4) and names one that never landed.
  const never = standIn(99);
  const result = await readAddressHistoryWindow(recordedInput({ signatures: [standIn(2), standIn(3), standIn(5), never] }));
  assert.equal(result.disposition, "foreign");
  assert.equal(result.coverage, "complete");
  assert.deepEqual(result.entries.map((entry) => entry.kind), ["run", "foreign", "run", "run"]);
  assert.deepEqual(result.reasons, [foreignReason(standIn(4), 534190359), missingReason(never)]);
  // The foreign entry alone gives the same disposition.
  const alone = await readAddressHistoryWindow(recordedInput({ signatures: [standIn(2), standIn(3), standIn(5)] }));
  assert.equal(alone.disposition, "foreign");
  assert.deepEqual(alone.reasons, [foreignReason(standIn(4), 534190359)]);
  // So does a foreign entry in an incomplete window.
  const cut = await readAddressHistoryWindow(recordedInput({
    signatures: [standIn(2), standIn(3), standIn(5)], getSignaturesForAddress: nodeWith(recordedEntries(), { oldest: 534188700 }).read,
  }));
  assert.equal(cut.disposition, "foreign");
  assert.equal(cut.coverage, "incomplete");
});

test("missing run signature: the window is complete and the signature is unknown and named", async () => {
  const never = standIn(99);
  const result = await readAddressHistoryWindow(recordedInput({ signatures: [...RUN, never] }));
  assert.equal(result.disposition, "unknown");
  assert.equal(result.coverage, "complete");
  assert.equal(result.floorSlot, FUNDING_SLOT);
  assert.deepEqual(result.entries, MATCHED.entries);
  assert.deepEqual(result.runSignatures[4], { signature: never, status: "unknown", slot: null });
  assert.deepEqual(result.reasons, [missingReason(never)]);
});

test("truncated page: a node whose history stops above the floor leaves it incomplete", async () => {
  // This node has cleaned up every slot below 534188700.
  const result = await readAddressHistoryWindow(recordedInput({
    getSignaturesForAddress: nodeWith(recordedEntries(), { oldest: 534188700 }).read,
  }));
  assert.equal(result.disposition, "unknown");
  assert.equal(result.coverage, "incomplete");
  assert.equal(result.floorSlot, null);
  assert.deepEqual(result.reasons, [
    unknownReason("page 1: 11 of 1000 entries and none below slot 534165726. " + SHORT_PAGE),
    missingReason(standIn(2)),
  ]);
  assert.deepEqual(result.entries, MATCHED.entries.slice(0, 3));
  // In pages of three, page 4 stops early.
  const paged = await readAddressHistoryWindow(recordedInput({
    getSignaturesForAddress: nodeWith(recordedEntries(), { oldest: 534188700 }).read, pageLimit: 3,
  }));
  assert.equal(paged.pages, 4);
  assert.deepEqual(paged.reasons[0], unknownReason("page 4: 2 of 3 entries and none below slot 534165726. " + SHORT_PAGE));
  // An empty first page proves nothing either.
  const empty = await readAddressHistoryWindow(recordedInput({ getSignaturesForAddress: scripted([[]]) }));
  assert.deepEqual(empty.reasons, [
    unknownReason("page 1: 0 of 1000 entries and none below slot 534165726. " + SHORT_PAGE), ...RUN.map(missingReason),
  ]);
  // A window from slot 0 has no older slot, so it is never complete.
  const genesis = await readAddressHistoryWindow(recordedInput({ fromSlot: 0 }));
  assert.equal(genesis.coverage, "incomplete");
  assert.equal(genesis.reasons[0]!.text, "page 1: 13 of 1000 entries and none below slot 0. " + SHORT_PAGE);
});

test("an entry at exactly fromSlot is inside the window and is never the floor", async () => {
  // fromSlot is the first operation's slot. The node holds nothing older.
  const node = nodeWith(recordedEntries(), { oldest: 534188678 });
  const result = await readAddressHistoryWindow(recordedInput({ fromSlot: 534188678, getSignaturesForAddress: node.read }));
  assert.equal(result.coverage, "incomplete");
  assert.equal(result.floorSlot, null);
  assert.deepEqual(result.entries.at(-1), { signature: standIn(2), slot: 534188678, kind: "run" });
  // With the funding transaction still held, the same window is complete.
  const held = await readAddressHistoryWindow(recordedInput({ fromSlot: 534188678 }));
  assert.deepEqual(held, { ...MATCHED, fromSlot: 534188678 });
});

test("non-finalized entry: its page goes unused and the window is incomplete", async () => {
  const marks: Array<[unknown, string]> = [["confirmed", "confirmed"], ["processed", "processed"], [null, "no status"], [undefined, "no status"]];
  for (const [mark, label] of marks) {
    const listing = recordedEntries();
    // In pages of three, page 4 holds seeds 4 to 2.
    const entry = listing.find((candidate) => candidate.signature === standIn(3))!;
    if (mark === undefined) delete entry.confirmationStatus;
    else entry.confirmationStatus = mark;
    const result = await readAddressHistoryWindow(recordedInput({ getSignaturesForAddress: nodeWith(listing).read, pageLimit: 3 }));
    assert.equal(result.disposition, "unknown", label);
    assert.equal(result.coverage, "incomplete", label);
    assert.equal(result.pages, 4, label);
    assert.deepEqual(result.entries, [{ signature: standIn(5), slot: 534192548, kind: "run" }], label);
    assert.deepEqual(result.reasons, [
      unknownReason("page 4: " + standIn(3) + " at slot 534188796 is not finalized (" + label + ")"),
      ...[2, 3, 4].map((seed) => missingReason(standIn(seed))),
    ], label);
  }
  // Above the window too: a finalized listing holds no other mark.
  const listing = recordedEntries();
  listing[0]!.confirmationStatus = "confirmed";
  const top = await readAddressHistoryWindow(recordedInput({ getSignaturesForAddress: nodeWith(listing).read }));
  assert.equal(top.coverage, "incomplete");
  assert.deepEqual(top.entries, []);
  assert.deepEqual(top.reasons[0], unknownReason("page 1: " + standIn(13) + " at slot 534521748 is not finalized (confirmed)"));
});

test("a node whose finalized history is below toSlot refuses, so the window is incomplete", async () => {
  const behind = nodeWith(recordedEntries(), { root: CLOSING_SLOT - 1 });
  const result = await readAddressHistoryWindow(recordedInput({ getSignaturesForAddress: behind.read }));
  assert.deepEqual(result, {
    ...MATCHED, disposition: "unknown", coverage: "incomplete", floorSlot: null, entries: [],
    runSignatures: RUN.map((signature) => ({ signature, status: "unknown", slot: null })),
    reasons: [unknownReason("page 1: " + READ_FAILED), ...RUN.map(missingReason)],
  });
  assert.equal(behind.requests.length, 1);
  // At its root exactly, the node serves the window.
  const atRoot = await readAddressHistoryWindow(recordedInput({
    getSignaturesForAddress: nodeWith(recordedEntries(), { root: CLOSING_SLOT }).read,
  }));
  assert.deepEqual(atRoot, MATCHED);
});

test("entries after toSlot or before fromSlot are not foreign; run signatures there are unknown", async () => {
  // The run also names the newest entry and the funding transaction.
  const result = await readAddressHistoryWindow(recordedInput({ signatures: [...RUN, standIn(13), standIn(1)] }));
  assert.equal(result.disposition, "unknown");
  assert.equal(result.coverage, "complete");
  assert.deepEqual(result.entries, MATCHED.entries);
  assert.deepEqual(result.runSignatures.slice(4), [
    { signature: standIn(13), status: "unknown", slot: 534521748 },
    { signature: standIn(1), status: "unknown", slot: FUNDING_SLOT },
  ]);
  assert.deepEqual(result.reasons, [
    unknownReason("run signature " + standIn(13) + " is listed at slot 534521748, after the window", standIn(13)),
    unknownReason("run signature " + standIn(1) + " is listed at slot 534165725, before the window", standIn(1)),
  ]);
});

test("window edges: both end slots are inside; the next slots out are not", async () => {
  // Synthetic: two entries share slot 105, two share slot 99.
  const listing = [wire(nth(1), 106), wire(nth(2), 105), wire(nth(3), 105), wire(nth(4), 100),
    wire(nth(5), 99), wire(nth(6), 99), wire(nth(7), 98)];
  const window = (fromSlot: number, toSlot: number, signatures: string[]) => readAddressHistoryWindow({
    address: TRADER, fromSlot, toSlot, signatures, getSignaturesForAddress: nodeWith(listing).read, pageLimit: 4,
  });
  const wide = await window(100, 105, [nth(2), nth(3), nth(4)]);
  assert.equal(wide.disposition, "matched");
  assert.equal(wide.pages, 2);
  assert.equal(wide.floorSlot, 99);
  assert.deepEqual(wide.entries.map((entry) => entry.slot), [105, 105, 100]);
  const top = await window(105, 105, [nth(2), nth(3)]);
  assert.equal(top.disposition, "matched");
  assert.equal(top.pages, 1);
  assert.equal(top.floorSlot, 100);
  const bottom = await window(100, 100, [nth(4)]);
  assert.deepEqual([bottom.disposition, bottom.floorSlot, bottom.entries.length], ["matched", 99, 1]);
  // Entries in the slots next to the window are never foreign.
  const narrow = await window(101, 104, []);
  assert.deepEqual([narrow.disposition, narrow.floorSlot, narrow.entries], ["matched", 100, []]);
  const shifted = await window(100, 104, [nth(4)]);
  assert.equal(shifted.disposition, "matched");
  const late = await window(100, 104, [nth(2), nth(4)]);
  assert.deepEqual(late.reasons, [unknownReason("run signature " + nth(2) + " is listed at slot 105, after the window", nth(2))]);
});

test("malformed or inconsistent pages are never used", async () => {
  // Synthetic: two run entries inside, then the floor at slot 30.
  const [high, low, floor] = [wire(nth(1), 50), wire(nth(2), 40), wire(nth(3), 30)];
  const cases: Array<[string, unknown[], string, number]> = [
    ["null page", [null], "page 1: not a list", 0],
    ["object page", [{ 0: high }], "page 1: not a list", 0],
    ["too long", [[high, low, floor]], "page 1: more than 2 entries", 0],
    ["text entry", [[high, "entry"]], "page 1: entry 2 is not a signature, slot and status", 0],
    ["no signature", [[{ ...high, signature: undefined }]], "page 1: entry 1 is not a signature, slot and status", 0],
    ["signature not canonical", [[{ ...high, signature: "1" + nth(1) }]], "page 1: entry 1 is not a signature, slot and status", 0],
    ["signature of 63 bytes", [[{ ...high, signature: encodeBase58(new Uint8Array(63).fill(9)) }]],
      "page 1: entry 1 is not a signature, slot and status", 0],
    ["slot below 0", [[{ ...high, slot: -1 }]], "page 1: entry 1 is not a signature, slot and status", 0],
    ["slot as text", [[{ ...high, slot: "50" }]], "page 1: entry 1 is not a signature, slot and status", 0],
    ["slot not whole", [[{ ...high, slot: 49.5 }]], "page 1: entry 1 is not a signature, slot and status", 0],
    ["slot past 2^53", [[{ ...high, slot: 2 ** 53 }]], "page 1: entry 1 is not a signature, slot and status", 0],
    ["unknown status", [[{ ...high, confirmationStatus: "rooted" }]], "page 1: entry 1 is not a signature, slot and status", 0],
    ["out of order", [[low, high]], "page 1: slot 50 follows slot 40, out of order", 0],
    ["next page newer", [[high, low], [{ ...floor, slot: 45 }]], "page 2: slot 45 follows slot 40, out of order", 2],
    ["repeat in a page", [[high, high]], "page 1: " + nth(1) + " at slot 50 is listed twice", 0],
    ["cursor repeated", [[high, low], [low, floor]], "page 2: " + nth(2) + " at slot 40 is listed twice", 2],
  ];
  for (const [label, replies, text, used] of cases) {
    const result = await readAddressHistoryWindow({
      address: TRADER, fromSlot: 35, toSlot: 60, signatures: [nth(1), nth(2)], getSignaturesForAddress: scripted(replies), pageLimit: 2,
    });
    assert.equal(result.disposition, "unknown", label);
    assert.equal(result.coverage, "incomplete", label);
    assert.equal(result.floorSlot, null, label);
    assert.equal(result.pages, replies.length, label);
    assert.deepEqual(result.reasons[0], unknownReason(text), label);
    assert.equal(result.entries.length, used, label);
  }
  // The same pages, well formed, give a matched window.
  const good = await readAddressHistoryWindow({
    address: TRADER, fromSlot: 35, toSlot: 60, signatures: [nth(1), nth(2)], getSignaturesForAddress: scripted([[high, low], [floor]]), pageLimit: 2,
  });
  assert.deepEqual([good.disposition, good.pages, good.floorSlot], ["matched", 2, 30]);
});

test("a reader that throws or rejects leaves the window incomplete without its text", async () => {
  const providerText = "provider detail that must not be copied";
  const readers: AddressHistoryReader[] = [
    () => { throw new Error(providerText); },
    async () => { throw new TypeError(providerText); },
    () => Promise.reject(providerText),
  ];
  for (const reader of readers) {
    const result = await readAddressHistoryWindow(recordedInput({ getSignaturesForAddress: reader }));
    assert.deepEqual(result.reasons[0], unknownReason("page 1: " + READ_FAILED));
    assert.equal(result.coverage, "incomplete");
    assert.ok(!JSON.stringify(result).includes(providerText));
  }
  // A rejection on page 2 keeps what page 1 listed.
  const listing = [wire(nth(1), 50), wire(nth(2), 40)];
  const result = await readAddressHistoryWindow({
    address: TRADER, fromSlot: 35, toSlot: 60, signatures: [nth(1), nth(2)],
    getSignaturesForAddress: scripted([listing, new Error(providerText)]), pageLimit: 2,
  });
  assert.deepEqual(result.reasons, [unknownReason("page 2: " + READ_FAILED)]);
  assert.deepEqual(result.runSignatures.map((status) => status.status), ["listed", "listed"]);
  assert.equal(result.disposition, "unknown");
});

test("the page cap stops reading and leaves the window incomplete", async () => {
  const capped = nodeWith(recordedEntries());
  const result = await readAddressHistoryWindow(recordedInput({ getSignaturesForAddress: capped.read, pageLimit: 3, maxPages: 4 }));
  assert.equal(capped.requests.length, 4);
  assert.equal(result.pages, 4);
  assert.equal(result.coverage, "incomplete");
  // Page 4 lists every run signature. The floor would be on page 5.
  assert.deepEqual(result.runSignatures, MATCHED.runSignatures);
  assert.equal(result.disposition, "unknown");
  assert.deepEqual(result.reasons, [unknownReason("page cap of 4 reached with none below slot 534165726")]);
  // With a cap of 3, the last three run signatures are not reached either.
  const three = await readAddressHistoryWindow(recordedInput({ pageLimit: 3, maxPages: 3 }));
  assert.deepEqual(three.reasons, [
    unknownReason("page cap of 3 reached with none below slot 534165726"), ...[2, 3, 4].map((seed) => missingReason(standIn(seed))),
  ]);
  // A cap of 5 reaches the floor on page 5.
  assert.deepEqual(await readAddressHistoryWindow(recordedInput({ pageLimit: 3, maxPages: 5 })), { ...MATCHED, pages: 5 });
  // The default cap is 10 pages: one entry per page cannot reach the floor.
  const single = nodeWith(recordedEntries());
  const defaults = await readAddressHistoryWindow(recordedInput({ getSignaturesForAddress: single.read, pageLimit: 1 }));
  assert.equal(ADDRESS_HISTORY_MAX_PAGES, 10);
  assert.equal(single.requests.length, ADDRESS_HISTORY_MAX_PAGES);
  assert.equal(defaults.reasons[0]!.text, "page cap of 10 reached with none below slot 534165726");
  assert.deepEqual(await readAddressHistoryWindow(recordedInput({ pageLimit: 1, maxPages: 13 })), { ...MATCHED, pages: 13 });
});

test("reads go one at a time, each with a fresh frozen finalized config", async () => {
  const node = nodeWith(recordedEntries());
  const configs: AddressHistoryReadConfig[] = [];
  let active = 0;
  let most = 0;
  const result = await readAddressHistoryWindow(recordedInput({
    pageLimit: 4,
    getSignaturesForAddress: async (address, config) => {
      active += 1;
      most = Math.max(most, active);
      configs.push(config);
      await Promise.resolve();
      const reply = await node.read(address, config);
      active -= 1;
      return reply;
    },
  }));
  assert.deepEqual(result, { ...MATCHED, pages: 4 });
  assert.equal(most, 1);
  assert.ok(configs.every((config) => Object.isFrozen(config)));
  assert.equal(new Set(configs).size, configs.length);
  assert.deepEqual(Object.keys(configs[0]!), ["commitment", "minContextSlot", "limit"]);
  assert.deepEqual(configs.slice(1).map((config) => Object.keys(config)), [1, 2, 3].map(() => ["commitment", "minContextSlot", "limit", "before"]));
  assert.deepEqual(configs.map((config) => config.before), [undefined, standIn(10), standIn(6), standIn(2)]);
  assert.ok(configs.every((config) => config.commitment === "finalized" && config.minContextSlot === CLOSING_SLOT && config.limit === 4));
  assert.ok(node.requests.every((request) => request.address === TRADER));
});

test("input lists are copied at entry, so the reader cannot change the run", async () => {
  const signatures = [...RUN];
  const node = nodeWith(recordedEntries());
  const result = await readAddressHistoryWindow(recordedInput({
    signatures,
    getSignaturesForAddress: async (address, config) => {
      signatures.length = 1;
      signatures.push(standIn(13));
      return node.read(address, config);
    },
  }));
  assert.deepEqual(result, MATCHED);
});

test("malformed input throws before any read", async () => {
  let reads = 0;
  const counting: AddressHistoryReader = async (address, config) => {
    reads += 1;
    return nodeWith(recordedEntries()).read(address, config);
  };
  const good = recordedInput({ getSignaturesForAddress: counting });
  const cases: Array<[string, Record<string, unknown>, typeof TypeError | typeof RangeError]> = [
    ["address not base58", { address: "wallet" }, TypeError],
    ["address not canonical", { address: "1" + TRADER }, TypeError],
    ["fromSlot below 0", { fromSlot: -1 }, TypeError],
    ["fromSlot not whole", { fromSlot: 1.5 }, TypeError],
    ["toSlot as text", { toSlot: "534224063" }, TypeError],
    ["toSlot past 2^53", { toSlot: 2 ** 53 }, TypeError],
    ["fromSlot after toSlot", { fromSlot: CLOSING_SLOT + 1 }, RangeError],
    ["signatures not a list", { signatures: standIn(2) }, TypeError],
    ["signature not base58", { signatures: ["abc"] }, TypeError],
    ["signature of 63 bytes", { signatures: [encodeBase58(new Uint8Array(63).fill(1))] }, TypeError],
    ["signature twice", { signatures: [standIn(2), standIn(2)] }, RangeError],
    ["reader not a function", { getSignaturesForAddress: "reader" }, TypeError],
    ["pageLimit 0", { pageLimit: 0 }, RangeError],
    ["pageLimit 1001", { pageLimit: 1001 }, RangeError],
    ["pageLimit not whole", { pageLimit: 2.5 }, TypeError],
    ["pageLimit as text", { pageLimit: "3" }, TypeError],
    ["maxPages 0", { maxPages: 0 }, RangeError],
    ["maxPages not whole", { maxPages: Number.NaN }, TypeError],
  ];
  for (const [label, change, kind] of cases) {
    await assert.rejects(readAddressHistoryWindow({ ...good, ...change } as AddressHistoryInput), kind, label);
  }
  await assert.rejects(readAddressHistoryWindow(null as unknown as AddressHistoryInput), TypeError);
  assert.equal(reads, 0);
  // The largest page is the RPC's 1000, and the default.
  assert.equal(ADDRESS_HISTORY_PAGE_LIMIT, 1000);
  assert.deepEqual(await readAddressHistoryWindow({ ...good, pageLimit: 1000 }), MATCHED);
  assert.equal(reads, 1);
});

test("an empty run is matched only by an empty window", async () => {
  const empty = await readAddressHistoryWindow(recordedInput({ fromSlot: 534192549, signatures: [] }));
  assert.deepEqual(empty, {
    ...MATCHED, fromSlot: 534192549, floorSlot: 534192548, entries: [], runSignatures: [],
  });
  const busy = await readAddressHistoryWindow(recordedInput({ signatures: [] }));
  assert.equal(busy.disposition, "foreign");
  assert.deepEqual(busy.reasons, MATCHED.entries.map((entry) => foreignReason(entry.signature, entry.slot)));
});

test("property: random listings, windows, runs and nodes match a direct count", async () => {
  const arbitrary = fc.record({
    slots: fc.array(fc.integer({ min: 0, max: 60 }), { maxLength: 30 }),
    fromSlot: fc.integer({ min: 0, max: 60 }),
    span: fc.integer({ min: 0, max: 20 }),
    // A pick of 0 flips an entry. Window entries then leave the run, and outside ones join it.
    picks: fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 30, maxLength: 30 }),
    unlisted: fc.constantFrom(0, 0, 0, 1, 2),
    reversed: fc.boolean(),
    pageLimit: fc.integer({ min: 1, max: 6 }),
    maxPages: fc.integer({ min: 1, max: 12 }),
    // The node's root is toSlot plus this; below 0 it refuses the read.
    rootGap: fc.option(fc.integer({ min: -3, max: 30 }), { nil: undefined }),
    oldest: fc.option(fc.integer({ min: 0, max: 60 }), { nil: undefined, freq: 2 }),
  });
  // Each outcome is counted, so the property cannot pass on a thin sample.
  const tally = { matched: 0, foreign: 0, missing: 0, multiPage: 0, short: 0, cap: 0, refused: 0 };
  await fc.assert(fc.asyncProperty(arbitrary, async (drawn) => {
    const listing = [...drawn.slots].sort((a, b) => b - a).map((slot, at) => wire(nth(at + 1), slot));
    const toSlot = drawn.fromSlot + drawn.span;
    const signatures = [
      ...listing.filter((entry, at) => (entry.slot >= drawn.fromSlot && entry.slot <= toSlot) !== (drawn.picks[at] === 0))
        .map((entry) => entry.signature),
      ...Array.from({ length: drawn.unlisted }, (_, at) => nth(500 + at)),
    ];
    if (drawn.reversed) signatures.reverse();
    const root = drawn.rootGap === undefined ? undefined : toSlot + drawn.rootGap;
    const result = await readAddressHistoryWindow({
      address: TRADER, fromSlot: drawn.fromSlot, toSlot, signatures, pageLimit: drawn.pageLimit, maxPages: drawn.maxPages,
      getSignaturesForAddress: nodeWith(listing, { root, oldest: drawn.oldest }).read,
    });

    // Direct count: which entries the node serves, and how many pages it takes.
    const refused = root !== undefined && root < toSlot;
    const served = refused ? [] : listing.filter((entry) =>
      (root === undefined || entry.slot <= root) && (drawn.oldest === undefined || entry.slot >= drawn.oldest));
    const floorAt = served.findIndex((entry) => entry.slot < drawn.fromSlot);
    const needed = floorAt >= 0 ? Math.floor(floorAt / drawn.pageLimit) + 1 : Math.floor(served.length / drawn.pageLimit) + 1;
    const pages = refused ? 1 : Math.min(needed, drawn.maxPages);
    const seen = served.slice(0, pages * drawn.pageLimit);
    const complete = !refused && floorAt >= 0 && needed <= drawn.maxPages;
    const inside = seen.filter((entry) => entry.slot >= drawn.fromSlot && entry.slot <= toSlot)
      .map((entry) => ({ signature: entry.signature, slot: entry.slot, kind: signatures.includes(entry.signature) ? "run" : "foreign" }));
    const statuses = signatures.map((signature) => {
      const slot = seen.find((entry) => entry.signature === signature)?.slot ?? null;
      const listed = slot !== null && slot >= drawn.fromSlot && slot <= toSlot;
      return { signature, status: listed ? "listed" : "unknown", slot };
    });
    const foreign = inside.some((entry) => entry.kind === "foreign");
    const unknown = !complete || statuses.some((status) => status.status === "unknown");
    assert.deepEqual(result.entries, inside);
    assert.deepEqual(result.runSignatures, statuses);
    assert.equal(result.pages, pages);
    assert.equal(result.coverage, complete ? "complete" : "incomplete");
    assert.equal(result.floorSlot, complete ? served[floorAt]!.slot : null);
    assert.equal(result.disposition, foreign ? "foreign" : unknown ? "unknown" : "matched");
    assert.deepEqual(result.reasons.map((reason) => [reason.disposition, reason.signature]), [
      ...(complete ? [] : [["unknown", null]]),
      ...inside.filter((entry) => entry.kind === "foreign").map((entry) => ["foreign", entry.signature]),
      ...statuses.filter((status) => status.status === "unknown").map((status) => ["unknown", status.signature]),
    ]);
    if (refused) tally.refused += 1;
    else if (needed > drawn.maxPages) tally.cap += 1;
    else if (!complete) tally.short += 1;
    else if (pages > 1) tally.multiPage += 1;
    if (result.disposition === "matched") tally.matched += 1;
    if (result.disposition === "foreign") tally.foreign += 1;
    if (complete && !foreign && unknown) tally.missing += 1;
  }), { seed: 1918, numRuns: 400 });
  for (const [outcome, count] of Object.entries(tally)) assert.ok(count >= 10, outcome + " came up " + count + " times");
});

test("through SolanaRpc.call, every page sends its config unchanged", async () => {
  const bodies: Array<{ method: string; params: unknown[] }> = [];
  const serve = (node: FakeNode): FetchLike => async (_endpoint, init) => {
    const request = JSON.parse(String(init?.body)) as { id: number; method: string; params: [string, AddressHistoryReadConfig] };
    bodies.push({ method: request.method, params: request.params });
    try {
      const result = await node.read(request.params[0], request.params[1]);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));
    } catch {
      const error = { code: -32016, message: "Minimum context slot has not been reached" };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, error }));
    }
  };
  const through = (node: FakeNode): AddressHistoryReader => {
    const rpc = new SolanaRpc({ endpoint: "devnet-fixture", fetch: serve(node), maxRetries: 0 });
    return (address, config) => rpc.call("getSignaturesForAddress", [address, config]);
  };
  const result = await readAddressHistoryWindow(recordedInput({ getSignaturesForAddress: through(nodeWith(recordedEntries())), pageLimit: 3 }));
  assert.deepEqual(result, { ...MATCHED, pages: 5 });
  assert.deepEqual(bodies.map((body) => body.method), Array.from({ length: 5 }, () => "getSignaturesForAddress"));
  assert.deepEqual(bodies[0]!.params, [TRADER, { commitment: "finalized", minContextSlot: CLOSING_SLOT, limit: 3 }]);
  assert.deepEqual(bodies[1]!.params, [TRADER, { commitment: "finalized", minContextSlot: CLOSING_SLOT, limit: 3, before: standIn(11) }]);
  // A node behind toSlot answers -32016; the client throws, so the window is incomplete.
  const behind = await readAddressHistoryWindow(recordedInput({
    getSignaturesForAddress: through(nodeWith(recordedEntries(), { root: CLOSING_SLOT - 1 })),
  }));
  assert.equal(behind.coverage, "incomplete");
  assert.deepEqual(behind.reasons[0], unknownReason("page 1: " + READ_FAILED));
});

test("the module has no send path, no network call and no URL literal", async () => {
  const source = await readFile(new URL("../../src/address-history.ts", import.meta.url), "utf8");
  for (const pattern of [/\bsend[A-Z]\w*\(/u, /requestAirdrop/u, /\bfetch\(/u, /WebSocket/u, /https?:\/\//u, /process\.env/u, /from "node:/u, /"\.\/rpc\.js"/u]) {
    assert.doesNotMatch(source, pattern);
  }
});
