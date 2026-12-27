/**
 * Synthetic tests for the absence evidence (owner pick B2, rehearsal D11).
 *
 * Every read comes from an in-memory chain, so nothing here touches a network.
 * The chain is a plain list of transactions with their exact balance changes. The real readers turn it
 * into the builder's input: readAddressHistoryWindow lists it and replayReceipts reads each row.
 * A sponsor pays every fee unless a test says otherwise, so a move is what it says.
 *
 * The window runs from slot 100 to slot 260. The order starts at slot 103. The finalized bank is
 * slot 250 at height 201, one past the order's last valid height.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import ts from "typescript";
import {
  ABSENCE_MATCH_RULE, buildAbsenceEvidence,
  type AbsenceEvidence, type AbsenceEvidenceInput, type AbsenceReason, type AbsenceReasonKind, type AbsenceReceipt,
} from "../src/absence-evidence.js";
import { readAddressHistoryWindow, type AddressHistoryReader } from "../src/address-history.js";
import { encodeBase58 } from "../src/base58.js";
import { replayReceipts } from "../src/receipt-replay.js";

function address(seed: number): string {
  return encodeBase58(new Uint8Array(32).fill(seed));
}

/** A canonical 64-byte stand-in signature. */
function standIn(seed: number): string {
  return encodeBase58(new Uint8Array(64).fill(seed));
}

const PAYER = address(1);
const DESTINATION = address(2);
const SPONSOR = address(3);
const STRANGER = address(4);
const MINT = address(5);
const PAYER_TOKENS = address(6);
const DESTINATION_TOKENS = address(7);
const POOL_TOKENS = address(8);
const PROGRAM = address(9);
const ORDER_SIGNATURE = standIn(200);

const FROM_SLOT = 100;
const START_SLOT = 103;
const BANK_SLOT = 250;
const TO_SLOT = 260;
const LAST_VALID = 200n;
const FEE = 5_000;
/** Lamports of the payer and the destination before the window. */
const HELD = { [PAYER]: 1_000_000_000, [DESTINATION]: 500_000_000, [SPONSOR]: 9_000_000_000 };
/** Tokens each token account holds before each transaction. */
const TOKENS_HELD = 1_000_000;

interface TokenMove {
  account: string;
  owner?: string;
  delta: number;
}

/** One transaction. It names the payer, so it is listed, unless marked `hidden`. */
interface Move {
  slot: number;
  signature?: string;
  /** Lamports the payer and the destination gain or lose, besides any fee they pay. */
  payer?: number;
  destination?: number;
  tokens?: TokenMove[];
  /** The payer pays the network fee instead of the sponsor. */
  payerPaysFee?: boolean;
  failed?: boolean;
  /** It moves lamports, but the node does not list it. */
  hidden?: boolean;
}

interface World {
  order?: Partial<AbsenceEvidenceInput["order"]>;
  fromSlot?: number;
  toSlot?: number;
  /** The oldest slot the node still lists. */
  oldest?: number;
  /** Replaces the listing reader. */
  reader?: AddressHistoryReader;
  /** The signatures the window is read for. */
  run?: string[];
}

/** Plays the moves on the in-memory chain and reads it with the real readers. */
async function reads(moves: readonly Move[], world: World = {}): Promise<AbsenceEvidenceInput> {
  const { fromSlot = FROM_SLOT, toSlot = TO_SLOT, oldest = 0 } = world;
  const order = {
    signature: ORDER_SIGNATURE, payer: PAYER, destination: DESTINATION, startSlot: START_SLOT,
    lastValidBlockHeight: LAST_VALID, ...world.order,
  };
  const held: Record<string, number> = { ...HELD };
  const opening = { ...held };
  const replies: Record<string, unknown> = Object.create(null);
  const listing = [{ signature: standIn(250), slot: fromSlot - 1 }];
  moves.forEach((move, at) => {
    const signature = move.signature ?? standIn(at + 1);
    const pre = { ...held };
    const feePayer = move.payerPaysFee ? PAYER : SPONSOR;
    held[feePayer]! -= FEE;
    held[PAYER]! += move.payer ?? 0;
    held[DESTINATION]! += move.destination ?? 0;
    held[SPONSOR]! -= (move.payer ?? 0) + (move.destination ?? 0);
    const tokens = move.tokens ?? [];
    const keys = [feePayer, ...[PAYER, DESTINATION, SPONSOR].filter((key) => key !== feePayer), ...tokens.map((token) => token.account), PROGRAM];
    const lamports = (from: Record<string, number>) => keys.map((key) => from[key] ?? 0);
    const amounts = (after: boolean) => tokens.map((token, index) => ({
      accountIndex: 3 + index, mint: MINT, ...(token.owner === undefined ? {} : { owner: token.owner }),
      uiTokenAmount: { amount: String(TOKENS_HELD + (after ? token.delta : 0)) },
    }));
    replies[signature] = {
      slot: move.slot, version: "legacy",
      transaction: { signatures: [signature], message: { accountKeys: keys, instructions: [{ programIdIndex: keys.length - 1 }] } },
      meta: {
        err: move.failed ? { InstructionError: [0, { Custom: 1 }] } : null, fee: FEE,
        preBalances: lamports(pre), postBalances: lamports(held), preTokenBalances: amounts(false), postTokenBalances: amounts(true),
        innerInstructions: [], logMessages: ["Program " + PROGRAM + " invoke [1]"], loadedAddresses: { writable: [], readonly: [] }, rewards: [],
      },
    };
    if (!move.hidden) listing.unshift({ signature, slot: move.slot });
  });
  const window = await readAddressHistoryWindow({
    address: PAYER, fromSlot, toSlot, signatures: world.run ?? [order.signature],
    getSignaturesForAddress: world.reader ?? (async () => listing.filter((entry) => entry.slot >= oldest)
      .map((entry) => ({ ...entry, confirmationStatus: "finalized" }))),
  });
  const ends = (account: string) => ({
    account, opening: { lamports: BigInt(opening[account]!), slot: fromSlot - 1 }, closing: { lamports: BigInt(held[account]!), slot: toSlot },
  });
  const payer = await replayReceipts({
    ...ends(PAYER), signatures: window.entries.map((entry) => entry.signature).reverse(),
    programs: [PROGRAM], barkFeeAccounts: [address(99)], getTransaction: async (signature) => replies[signature] ?? null,
  });
  return {
    synthetic: true, profile: "test", order, bank: { commitment: "finalized", slot: BANK_SLOT, blockHeight: LAST_VALID + 1n },
    status: null, window, payer, destination: ends(order.destination === PAYER ? PAYER : DESTINATION),
  };
}

const CLEAN: AbsenceEvidence = {
  synthetic: true, profile: "test", signature: ORDER_SIGNATURE, commitment: "finalized", status: null,
  blockHeight: 201n, slot: BANK_SLOT, historyFromSlot: FROM_SLOT, payer: PAYER, destination: DESTINATION,
  matchingDebit: false, matchingCredit: false,
};

function reason(kind: AbsenceReasonKind, text: string, signature: string | null = null): AbsenceReason {
  return { kind, signature, text };
}

function debited(signature: string, slot: number): AbsenceReason {
  return reason("match", "this transaction at slot " + slot + " debited the payer", signature);
}

function credited(signature: string, slot: number): AbsenceReason {
  return reason("match", "this transaction at slot " + slot + " credited the destination", signature);
}

/** No evidence, for exactly these reasons and no others. */
function assertNone(input: AbsenceEvidenceInput, expected: readonly AbsenceReason[], label?: string): void {
  assert.deepEqual(buildAbsenceEvidence(input), { matchRule: ABSENCE_MATCH_RULE, evidence: null, reasons: expected }, label);
}

function assertClean(input: AbsenceEvidenceInput, evidence: AbsenceEvidence = CLEAN, label?: string): void {
  assert.deepEqual(buildAbsenceEvidence(input), { matchRule: ABSENCE_MATCH_RULE, evidence, reasons: [] }, label);
}

/** A transfer in: it names the payer and debits nobody the rule covers. */
const DUST: Move = { slot: 120, payer: 1 };

// The contract with reconcileAbsence.

/** Every evidence field reconcileAbsence reads for a signed order. */
const RECONCILE_FIELDS = [
  "synthetic", "profile", "signature", "commitment", "status", "blockHeight", "slot", "historyFromSlot",
  "payer", "destination", "matchingDebit", "matchingCredit",
] as const;

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
// These three lines are the type-level test: a field added, dropped or made optional fails the build.
const SAME_FIELDS: Same<keyof AbsenceEvidence, (typeof RECONCILE_FIELDS)[number]> = true;
const NONE_OPTIONAL: Same<AbsenceEvidence, Required<AbsenceEvidence>> = true;
const AS_OPEN_RECORD: Readonly<Record<string, unknown>> = CLEAN;

/** The names read from `evidence` in the signed path of reconcileAbsence, from its source. */
function fieldsReconcileAbsenceReads(): string[] {
  const path = fileURLToPath(new URL("../../../execution/src/order-state.ts", import.meta.url));
  const file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const methods: ts.MethodDeclaration[] = [];
  const names: string[] = [];
  const find = (node: ts.Node): void => {
    if (ts.isMethodDeclaration(node) && node.name.getText() === "reconcileAbsence") methods.push(node);
    ts.forEachChild(node, find);
  };
  find(file);
  assert.equal(methods.length, 1, "one reconcileAbsence");
  const parameter = methods[0]!.parameters[1]!;
  assert.equal(parameter.name.getText(), "evidence");
  assert.equal(parameter.type?.getText(), "Readonly<Record<string, unknown>>", "its parameter is an open record");
  const collect = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && node.expression.getText() === "evidence") names.push(node.name.text);
    ts.forEachChild(node, collect);
  };
  collect(methods[0]!.body!);
  return names.filter((name, at) => names.indexOf(name) === at);
}

test("the evidence holds exactly the fields reconcileAbsence reads", async () => {
  // reconcileAbsence takes an open record, so its type names no field: its source does. The execution
  // package builds after this one, so a type import from it cannot compile on a clean tree.
  assert.deepEqual([SAME_FIELDS, NONE_OPTIONAL, AS_OPEN_RECORD], [true, true, CLEAN]);
  const fields = [...RECONCILE_FIELDS].sort();
  assert.deepEqual(fieldsReconcileAbsenceReads().sort(), fields);
  const { evidence } = buildAbsenceEvidence(await reads([]));
  assert.ok(evidence);
  assert.deepEqual(Object.keys(evidence).sort(), fields);
  assert.ok(Object.isFrozen(evidence));
});

// Clean absence.

test("clean absence: an empty complete window with unchanged balances gives evidence", async () => {
  const input = await reads([]);
  assert.equal(input.window.coverage, "complete");
  assert.deepEqual(input.window.entries, []);
  assertClean(input);
});

test("clean absence: transactions that only credit the payer do not block", async () => {
  const input = await reads([
    DUST,
    { slot: 120, tokens: [{ account: PAYER_TOKENS, owner: PAYER, delta: 5 }, { account: POOL_TOKENS, owner: STRANGER, delta: -5 }] },
    // The destination spends; a stranger's token account loses and gains.
    { slot: 180, destination: -7, tokens: [{ account: POOL_TOKENS, owner: STRANGER, delta: 9 }] },
    // Named, and nothing moved but the sponsor's fee. A failed one is the same.
    { slot: 255 }, { slot: TO_SLOT, failed: true },
  ]);
  assert.equal(input.window.entries.length, 5);
  assertClean(input);
});

test("every result carries the match rule as a proposal pending Q2", async () => {
  assert.equal(ABSENCE_MATCH_RULE, "proposal pending Q2: what counts as a matching transaction");
  assert.equal(buildAbsenceEvidence(await reads([])).matchRule, ABSENCE_MATCH_RULE);
  assert.equal(buildAbsenceEvidence(await reads([{ slot: 120, payer: -1 }])).matchRule, ABSENCE_MATCH_RULE);
});

// The match rule: any payer debit, any destination credit.

test("a payer debit of any size, asset or outcome counts as a match", async () => {
  const cases: Array<[string, Move]> = [
    ["one lamport", { slot: 120, payer: -1 }],
    ["first slot of the window", { slot: FROM_SLOT, payer: -1 }],
    ["last slot of the window", { slot: TO_SLOT, payer: -1 }],
    ["the fee of a failed transaction", { slot: 120, payerPaysFee: true, failed: true }],
    ["one token unit", { slot: 120, tokens: [{ account: PAYER_TOKENS, owner: PAYER, delta: -1 }] }],
    // A sale: the payer's lamports rise, and only its tokens show the debit.
    ["a sale", { slot: 120, payer: 3_000_000, tokens: [{ account: POOL_TOKENS, owner: STRANGER, delta: 40 }, { account: PAYER_TOKENS, owner: PAYER, delta: -40 }] }],
  ];
  for (const [label, move] of cases) assertNone(await reads([move]), [debited(standIn(1), move.slot)], label);
});

test("a destination credit in lamports or tokens is a match", async () => {
  const cases: Array<[string, Move, World]> = [
    ["one lamport", { slot: 120, destination: 1 }, {}],
    ["tokens it owns", { slot: 120, tokens: [{ account: DESTINATION_TOKENS, owner: DESTINATION, delta: 1 }] }, {}],
    ["the payer is the destination", DUST, { order: { destination: PAYER } }],
  ];
  for (const [label, move, world] of cases) assertNone(await reads([move], world), [credited(standIn(1), 120)], label);
  // The destination can be a token account that someone else owns, such as a stranger's pool.
  const input = await reads([{ slot: 120, tokens: [{ account: POOL_TOKENS, owner: STRANGER, delta: 1 }] }]);
  assertClean(input);
  const destination = { ...input.destination, account: POOL_TOKENS };
  assertNone({ ...input, order: { ...input.order, destination: POOL_TOKENS }, destination }, [credited(standIn(1), 120)]);
});

test("a trade is both a debit and a credit, in the same transaction", async () => {
  assertNone(await reads([{ slot: 120, payer: -90, destination: 90 }]), [debited(standIn(1), 120), credited(standIn(1), 120)]);
});

test("a refund never hides a debit, nor a withdrawal a credit", async () => {
  const input = await reads([
    { slot: 120, payer: -500 }, { slot: 121, payer: 500 }, { slot: 122, destination: 40 }, { slot: 123, destination: -40 },
  ]);
  // Both ends of the window look untouched.
  assert.equal(input.payer.closing.lamports, input.payer.opening.lamports);
  assert.equal(input.destination.closing.lamports, input.destination.opening.lamports);
  assertNone(input, [debited(standIn(1), 120), credited(standIn(3), 122)]);
});

test("the order's own transaction in the window is a match that chain status decides", async () => {
  const own = "the payer's history lists the order's own transaction; its chain status decides the outcome";
  const landed = await reads([{ slot: 120, signature: ORDER_SIGNATURE, payer: -90, destination: 90 }]);
  assertNone(landed, [reason("match", own, ORDER_SIGNATURE), debited(ORDER_SIGNATURE, 120), credited(ORDER_SIGNATURE, 120)]);
  // Even when it moved nothing the rule counts.
  assertNone(await reads([{ slot: 120, signature: ORDER_SIGNATURE, failed: true }]), [reason("match", own, ORDER_SIGNATURE)]);
  // Or when the window was not read for it: the entry itself names it.
  assertNone(await reads([{ slot: 120, signature: ORDER_SIGNATURE, failed: true }], { run: [] }),
    [reason("unknown", "the window was not read with the order's signature"), reason("match", own, ORDER_SIGNATURE)]);
  // Or when it is listed below the window, as the floor.
  assertNone(await reads([], { order: { signature: standIn(250) } }), [reason("match", own, standIn(250))]);
});

test("a chain status for the signature is a match; no lookup is unknown", async () => {
  const input = await reads([]);
  const decides = reason("match", "the order's signature has a chain status, which decides the outcome", ORDER_SIGNATURE);
  for (const status of [{ slot: 120, err: null, confirmationStatus: "finalized" }, { slot: 120, err: null, confirmationStatus: "processed" }, {}, false, 0, ""]) {
    assertNone({ ...input, status }, [decides], JSON.stringify(status));
  }
  assertNone({ ...input, status: undefined }, [reason("unknown", "the order's signature was never looked up, so nothing says it was not found")]);
});

// Proof A.

test("a block height not yet past the last valid one gives no evidence", async () => {
  const input = await reads([]);
  for (const blockHeight of [0n, LAST_VALID - 1n, LAST_VALID]) {
    assertNone({ ...input, bank: { ...input.bank, blockHeight } },
      [reason("pending", "block height " + blockHeight + " is not past 200, so the transaction can still land")]);
  }
  assertClean({ ...input, bank: { ...input.bank, blockHeight: 249n } }, { ...CLEAN, blockHeight: 249n });
  // A height equal to the slot is possible (no slot was skipped); one past it is not.
  assertClean({ ...input, bank: { ...input.bank, blockHeight: 250n } }, { ...CLEAN, blockHeight: 250n });
  assertNone({ ...input, bank: { ...input.bank, blockHeight: 251n } },
    [reason("unknown", "block height 251 is past slot 250, so they are not one bank")]);
});

test("heights beyond 2^53 are compared exactly", async () => {
  const last = 2n ** 53n;
  const input = await reads([], { order: { lastValidBlockHeight: last } });
  const at = (blockHeight: bigint) => buildAbsenceEvidence({ ...input, bank: { ...input.bank, blockHeight } }).reasons.map((entry) => entry.kind);
  // As doubles, both heights round to the same number.
  assert.deepEqual(at(last), ["unknown", "pending"]);
  assert.deepEqual(at(last + 1n), ["unknown"]);
});

test("a height read below finalized commitment gives no evidence", async () => {
  const input = await reads([]);
  for (const commitment of ["confirmed", "processed"] as const) {
    assertNone({ ...input, bank: { ...input.bank, commitment } }, [reason("unknown", "the block height was not read at finalized commitment")]);
  }
});

// Coverage of the window.

test("a window that starts later than the order's start slot gives no evidence", async () => {
  assertClean(await reads([], { fromSlot: START_SLOT }), { ...CLEAN, historyFromSlot: START_SLOT });
  assertNone(await reads([], { fromSlot: START_SLOT + 1 }), [reason("unknown", "the window starts at slot 104, later than the order's start slot 103")]);
});

test("a window that ends before the finalized bank gives no evidence", async () => {
  assertClean(await reads([], { toSlot: BANK_SLOT }));
  assertNone(await reads([], { toSlot: BANK_SLOT - 1 }), [reason("unknown", "the window ends at slot 249, short of the bank at slot 250")]);
});

test("a bank before the order's start slot gives no evidence", async () => {
  const input = await reads([], { order: { startSlot: BANK_SLOT } });
  assertClean(input);
  assertNone({ ...input, bank: { ...input.bank, slot: BANK_SLOT - 1 } },
    [reason("unknown", "the bank at slot 249 is older than the order's start slot 250")]);
});

test("incomplete history gives no evidence, whatever cut it short", async () => {
  const incomplete = reason("unknown", "the payer's history is incomplete, so finding nothing there proves nothing");
  const cases: Array<[string, World]> = [
    ["the node no longer holds the floor", { oldest: FROM_SLOT }],
    ["an empty page", { reader: async () => [] }],
    ["a failed read", { reader: async () => { throw new Error("connection reset"); } }],
    ["a malformed page", { reader: async () => null }],
    ["a page that is not finalized", { reader: async () => [{ signature: standIn(250), slot: 99, confirmationStatus: "confirmed" }] }],
  ];
  for (const [label, world] of cases) assertNone(await reads([], world), [incomplete], label);
  // A debit seen in an incomplete window is still named.
  assertNone(await reads([{ slot: 120, payer: -1 }], { oldest: FROM_SLOT }), [incomplete, debited(standIn(1), 120)]);
});

test("a window read for another address or without the order's signature gives no evidence", async () => {
  const input = await reads([]);
  assertNone({ ...input, window: { ...input.window, address: STRANGER } }, [reason("unknown", "the window lists another address, not the payer")]);
  const unbound = reason("unknown", "the window was not read with the order's signature");
  assertNone(await reads([], { run: [] }), [unbound]);
  assertNone(await reads([], { run: [standIn(77)] }), [unbound]);
});

// The balances around the window.

test("balances of another account, or not from the window's ends, give no evidence", async () => {
  const input = await reads([]);
  for (const name of ["payer", "destination"] as const) {
    const change = (patch: object): AbsenceEvidenceInput => ({ ...input, [name]: { ...input[name], ...patch } });
    const { opening, closing } = input[name];
    assertNone(change({ account: STRANGER }), [reason("unknown", "the " + name + " balances are another account's")]);
    for (const slot of [FROM_SLOT - 2, FROM_SLOT]) {
      assertNone(change({ opening: { ...opening, slot } }),
        [reason("unknown", "the " + name + "'s opening read is at slot " + slot + ", not just before slot 100")]);
    }
    for (const slot of [TO_SLOT - 1, TO_SLOT + 1]) {
      assertNone(change({ closing: { ...closing, slot } }),
        [reason("unknown", "the " + name + "'s closing read is at slot " + slot + ", not the window's last slot 260")]);
    }
  }
});

test("a transaction the node left out shows as a gap in the payer's balance", async () => {
  const lost = (amount: number, where: string) => reason("match", "the payer lost " + amount + " lamports " + where + " in no listed transaction");
  const gained = (amount: number, where: string) => reason("unknown", "the payer gained " + amount + " lamports " + where + " in no listed transaction");
  // With an otherwise empty window, only the closing read shows it.
  assertNone(await reads([{ slot: 120, payer: -90, hidden: true }]), [lost(90, "before the closing read")]);
  assertNone(await reads([{ slot: 120, payer: 90, hidden: true }]), [gained(90, "before the closing read")]);
  // The fee alone is enough.
  assertNone(await reads([{ slot: 120, payerPaysFee: true, hidden: true }]), [lost(FEE, "before the closing read")]);
  // Two hidden ones that cancel out between the ends are caught at the listed one between them.
  const masked = await reads([{ slot: 110, payer: -90, hidden: true }, DUST, { slot: 130, payer: 90, hidden: true }]);
  assert.equal(masked.payer.closing.lamports - masked.payer.opening.lamports, 1n);
  assertNone(masked, [lost(90, "ahead of slot 120"), gained(90, "before the closing read")]);
});

test("a destination change that no listed transaction made gives no evidence", async () => {
  assertNone(await reads([{ slot: 120, destination: 8, hidden: true }]),
    [reason("match", "the destination gained 8 lamports in no listed transaction")]);
  assertNone(await reads([{ slot: 120, destination: -8, hidden: true }]),
    [reason("unknown", "the destination lost 8 lamports in no listed transaction")]);
  // A listed withdrawal does not make room for a hidden credit.
  assertNone(await reads([{ slot: 120, destination: -8 }, { slot: 121, destination: 8, hidden: true }]),
    [reason("match", "the destination gained 8 lamports in no listed transaction")]);
});

// The receipts behind the window's entries.

test("a listed transaction with balances not all read gives no evidence", async () => {
  const input = await reads([DUST, { slot: 130 }, { ...DUST, slot: 140 }]);
  const unread = reason("unknown", "the balances of this transaction were not all read", standIn(2));
  const withRow = (patch: Partial<AbsenceReceipt>): AbsenceEvidenceInput => ({
    ...input, payer: { ...input.payer, rows: input.payer.rows.map((row, at) => at === 1 ? { ...row, ...patch } : row) },
  });
  assertClean(withRow({}));
  for (const patch of [{ balance: null }, { lamportDeltas: null }, { tokenDeltas: null }, { finality: null }] as const) {
    assertNone(withRow(patch), [unread], JSON.stringify(patch));
  }
  assertNone(withRow({ slot: null, finality: null, balance: null, lamportDeltas: null, tokenDeltas: null }), [unread]);
  // What was read still counts, and the chain resumes after the unread one.
  assertNone(withRow({ balance: null, lamportDeltas: [{ account: DESTINATION, delta: 3n }] }), [
    unread, credited(standIn(2), 130), reason("unknown", "the destination lost 3 lamports in no listed transaction"),
  ]);
  // An unread withdrawal is not also reported as an unlisted loss.
  const spent = await reads([{ slot: 120, destination: -5 }]);
  const rows = spent.payer.rows.map((row) => ({ ...row, lamportDeltas: null }));
  assertNone({ ...spent, payer: { ...spent.payer, rows } }, [{ ...unread, signature: standIn(1) }]);
  const last = { ...input.payer.closing, lamports: input.payer.closing.lamports - 1n };
  const short = withRow({ balance: null });
  assertNone({ ...short, payer: { ...short.payer, closing: last } },
    [unread, reason("match", "the payer lost 1 lamports before the closing read in no listed transaction")]);
});

test("a transaction the node cannot return is unknown, never harmless", async () => {
  const input = await reads([DUST]);
  const payer = await replayReceipts({
    account: PAYER, opening: input.payer.opening, closing: input.payer.closing, signatures: [standIn(1)],
    programs: [PROGRAM], barkFeeAccounts: [address(99)], getTransaction: async () => null,
  });
  assertNone({ ...input, payer }, [reason("unknown", "the balances of this transaction were not all read", standIn(1))]);
});

test("rows must be the window's transactions, one each, oldest first", async () => {
  const input = await reads([DUST, { ...DUST, slot: 130 }]);
  const [first, second] = input.payer.rows as [AbsenceReceipt, AbsenceReceipt];
  const withRows = (...rows: AbsenceReceipt[]): AbsenceEvidenceInput => ({ ...input, payer: { ...input.payer, rows } });
  assertClean(withRows(first, second));
  assertNone(withRows(), [reason("unknown", "0 payer rows for 2 listed transactions")]);
  assertNone(withRows(first), [reason("unknown", "1 payer rows for 2 listed transactions")]);
  assertNone(withRows(first, second, second), [reason("unknown", "3 payer rows for 2 listed transactions")]);
  const other = (at: number) => reason("unknown", "payer row " + at + " is another transaction's; rows go oldest first", standIn(at));
  assertNone(withRows(second, first), [other(1)]);
  assertNone(withRows(first, first), [other(2)]);
  assertNone(withRows(first, { ...second, slot: 131 }),
    [reason("unknown", "the window and its payer row give this transaction different slots", standIn(2))]);
});

test("a token change with no reported owner gives no evidence", async () => {
  for (const delta of [-1, 1]) {
    assertNone(await reads([{ slot: 120, tokens: [{ account: POOL_TOKENS, delta }] }]),
      [reason("unknown", "a token balance changed and its owner was not reported", standIn(1))]);
  }
});

// The labels.

test("real or devnet reads are never labelled as synthetic test evidence", async () => {
  const input = await reads([]);
  const fenced = reason("fenced", "the reads are not synthetic test-profile reads; the N1 fence admits no others");
  for (const label of [{ synthetic: false }, { profile: "devnet" }, { synthetic: false, profile: "devnet" }, { profile: "" }]) {
    assertNone({ ...input, ...label }, [fenced], JSON.stringify(label));
  }
  // A devnet drill still learns what else is missing.
  assertNone({ ...input, synthetic: false, profile: "devnet", status: undefined },
    [fenced, reason("unknown", "the order's signature was never looked up, so nothing says it was not found")]);
});

// Input.

test("input of the wrong shape throws; it is never read as nothing found", async () => {
  const input = await reads([{ slot: 120, payer: 1, tokens: [{ account: POOL_TOKENS, owner: STRANGER, delta: 1 }] }]);
  assertClean(input);
  const row = input.payer.rows[0]!;
  const withRow = (patch: object) => ({ payer: { ...input.payer, rows: [{ ...row, ...patch }] } });
  const cases: Array<[string, unknown]> = [
    ["the input must be an object", null], ["the input must be an object", [input]],
    ["order must be", { order: null }], ["bank must be", { bank: undefined }], ["window must be", { window: "complete" }],
    ["payer must be", { payer: null }], ["destination must be an object", { destination: [] }],
    ["order.signature", { order: { ...input.order, signature: 7 } }],
    ["order.startSlot", { order: { ...input.order, startSlot: -1 } }], ["order.startSlot", { order: { ...input.order, startSlot: 1.5 } }],
    ["order.startSlot", { order: { ...input.order, startSlot: "103" } }],
    ["order.lastValidBlockHeight", { order: { ...input.order, lastValidBlockHeight: 200 } }],
    ["order.lastValidBlockHeight", { order: { ...input.order, lastValidBlockHeight: -1n } }],
    ["bank.slot", { bank: { ...input.bank, slot: Number.NaN } }], ["bank.blockHeight", { bank: { ...input.bank, blockHeight: 201 } }],
    ["window.address", { window: { ...input.window, address: null } }], ["window.fromSlot", { window: { ...input.window, fromSlot: null } }],
    ["window.toSlot", { window: { ...input.window, toSlot: undefined } }], ["window.entries", { window: { ...input.window, entries: {} } }],
    ["window entry must be", { window: { ...input.window, entries: new Array(1) } }],
    ["window entry slot", { window: { ...input.window, entries: [{ signature: standIn(1), slot: null }] } }],
    ["window entry signature", { window: { ...input.window, entries: [{ slot: 120 }] } }],
    ["window.runSignatures", { window: { ...input.window, runSignatures: null } }],
    ["window run slot", { window: { ...input.window, runSignatures: [{ signature: ORDER_SIGNATURE }] } }],
    ["window run signature", { window: { ...input.window, runSignatures: [{ slot: null }] } }],
    ["payer.account", { payer: { ...input.payer, account: undefined } }],
    ["payer.opening.lamports", { payer: { ...input.payer, opening: { lamports: 1, slot: 99 } } }],
    ["payer.closing must be", { payer: { ...input.payer, closing: null } }], ["payer.rows", { payer: { ...input.payer, rows: undefined } }],
    ["destination.closing.slot", { destination: { ...input.destination, closing: { lamports: 0n, slot: "260" } } }],
    ["destination.opening.lamports", { destination: { ...input.destination, opening: { lamports: -1n, slot: 99 } } }],
    ["payer row must be", { payer: { ...input.payer, rows: new Array(1) } }], ["payer row.signature", withRow({ signature: null })],
    ["payer row.slot", withRow({ slot: undefined })], ["payer row.balance must be", withRow({ balance: undefined })],
    ["payer row.balance.pre", withRow({ balance: { pre: 1, post: 1n } })], ["payer row.balance.post", withRow({ balance: { pre: 1n, post: undefined } })],
    ["payer row.lamportDeltas must be", withRow({ lamportDeltas: undefined })],
    ["payer row.lamportDeltas account", withRow({ lamportDeltas: [{ delta: 1n }] })],
    ["payer row.tokenDeltas must be", withRow({ tokenDeltas: {} })],
    // A NaN would pass both sign tests, as neither a debit nor a credit.
    ["payer row.tokenDeltas delta", withRow({ tokenDeltas: [{ account: PAYER_TOKENS, mint: MINT, owner: PAYER, delta: Number.NaN }] })],
    ["payer row.tokenDeltas owner", withRow({ tokenDeltas: [{ account: PAYER_TOKENS, mint: MINT, delta: -1n }] })],
  ];
  for (const [named, change] of cases) {
    const broken = named.startsWith("the input") ? change : { ...input, ...(change as object) };
    assert.throws(() => buildAbsenceEvidence(broken as AbsenceEvidenceInput),
      (error: unknown) => error instanceof TypeError && error.message.startsWith("absence evidence: " + named), named);
  }
});

test("an order address that is not canonical throws, since it would match no credit", async () => {
  const input = await reads([]);
  for (const name of ["payer", "destination"] as const) {
    for (const value of ["", "destination", DESTINATION.slice(1), "1" + DESTINATION, DESTINATION + "1".repeat(20), encodeBase58(new Uint8Array(33).fill(2)), null]) {
      const order = { ...input.order, [name]: value } as AbsenceEvidenceInput["order"];
      assert.throws(() => buildAbsenceEvidence({ ...input, order }), { name: "TypeError", message: "absence evidence: order." + name + " must be a base58 address" });
    }
  }
});

test("the input is not changed, and a getter cannot answer twice", async () => {
  const input = await reads([DUST]);
  const before = structuredClone(input);
  assertClean(input);
  assert.deepEqual(input, before);
  // The first answer is the one that is judged: a status found, then none.
  let asked = 0;
  const shifting = { ...input, get status() { asked += 1; return asked === 1 ? { slot: 120 } : null; } };
  assert.equal(buildAbsenceEvidence(shifting).evidence, null);
  assert.equal(asked, 1);
});

// Against an independent rule, on generated histories.

test("on generated histories, evidence means: nothing hidden, no debit, no credit", async () => {
  const amount = fc.constantFrom(-3, -1, 0, 1, 4);
  const move = fc.record({
    gap: fc.integer({ min: 0, max: 3 }), payer: amount, destination: fc.constantFrom(-2, 0, 0, 2), payerPaysFee: fc.boolean(),
    payerTokens: amount, destinationTokens: fc.constantFrom(-1, 0, 0, 1), strangerTokens: amount,
  });
  const seen = { clean: 0, hidden: 0, match: 0 };
  await fc.assert(fc.asyncProperty(fc.array(move, { maxLength: 5 }), fc.option(fc.nat({ max: 4 }), { freq: 3 }), fc.boolean(), async (drawn, hide, calm) => {
    let slot = FROM_SLOT;
    const moves = drawn.map((entry, at): Move => {
      slot += entry.gap;
      // Half the histories are made harmless, so clean ones are common.
      const keep = (value: number, harmful: number) => calm && Math.sign(value) === harmful ? 0 : value;
      const tokens = [
        { account: PAYER_TOKENS, owner: PAYER, delta: keep(entry.payerTokens, -1) },
        { account: DESTINATION_TOKENS, owner: DESTINATION, delta: keep(entry.destinationTokens, 1) },
        { account: POOL_TOKENS, owner: STRANGER, delta: entry.strangerTokens },
      ];
      return { slot, payer: keep(entry.payer, -1), destination: keep(entry.destination, 1), payerPaysFee: !calm && entry.payerPaysFee, tokens, hidden: at === hide };
    });
    const debits = moves.some((entry) => entry.payer! < 0 || entry.payerPaysFee || entry.tokens![0]!.delta < 0);
    const credits = moves.some((entry) => entry.destination! > 0 || entry.tokens![1]!.delta > 0);
    // A hidden transaction shows through the lamports it moved. One that moved none is a
    // documented limit, so its history is skipped.
    const missing = moves.some((entry) => entry.hidden && (entry.payer !== 0 || entry.payerPaysFee || entry.destination !== 0));
    if (!missing && moves.some((entry) => entry.hidden)) return;
    const { evidence, reasons } = buildAbsenceEvidence(await reads(moves));
    assert.equal(evidence !== null, !debits && !credits && !missing);
    assert.equal(reasons.length === 0, evidence !== null);
    if (evidence) assert.deepEqual(evidence, CLEAN);
    if (!missing) assert.equal(reasons.some((entry) => entry.kind === "match"), debits || credits);
    seen[missing ? "hidden" : evidence ? "clean" : "match"] += 1;
  }), { seed: 20261227, numRuns: 400 });
  assert.ok(seen.clean > 50 && seen.hidden > 30 && seen.match > 50, "every kind of history is common: " + JSON.stringify(seen));
});

// What the module cannot do.

test("the module only reads its input: no execution call, send, network or environment", () => {
  const source = readFileSync(new URL("../../src/absence-evidence.ts", import.meta.url), "utf8");
  const file = ts.createSourceFile("absence-evidence.ts", source, ts.ScriptTarget.Latest, true);
  const imports = file.statements.filter(ts.isImportDeclaration).map((entry) => (entry.moduleSpecifier as ts.StringLiteral).text);
  assert.deepEqual(imports, ["./address-history.js", "./public-key.js", "./read-transport-error.js", "./receipt-replay.js"]);
  for (const pattern of [/\bimport\(/u, /\brequire\(/u, /reconcileAbsence\(/u, /\bsend[A-Z]\w*\(/u, /requestAirdrop/u, /\bfetch\(/u, /WebSocket/u, /https?:\/\//u, /process\./u, /\basync\b/u]) {
    assert.doesNotMatch(source, pattern);
  }
});
