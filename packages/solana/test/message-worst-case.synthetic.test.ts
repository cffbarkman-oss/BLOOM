/**
 * Worst-case payer debit from message bytes (rehearsal section 4.2).
 * It feeds the consent check before D5-D7.
 *
 * Two kinds of input.
 *
 * RECORDED-DERIVED: the finalized devnet LaunchLab buy at slot 529704124, index 13.
 * Its transactionSha256 (a7947ada...5ee1) is the first transaction of
 * packages/frontier-solana/test/fixtures/recorded/devnet/launchlab-account-bytes.recorded.json.
 * That fixture pins the buy's data, account indexes and addresses.
 * launchlab-accounts.recorded.json pins the signer and writable flags.
 * The rest was read on 18 Dec 2026 (getTransaction, finalized, public devnet RPC).
 * A v0 message, no lookup table, six instructions.
 * - 0 and 1: unit limit 120,012, price 1,000 micro-lamports.
 * - 2: System CreateAccountWithSeed of a 165-byte account for 5,754,475 lamports.
 * - 3: Token InitializeAccount3. 4: the LaunchLab buy. 5: Token CloseAccount.
 * The chain charged a fee of 5,121 lamports. The payer's balance fell by 5,005,121.
 * The recordings never store the payer or its two token accounts.
 * So the payer here is synthetic.
 * Those two accounts are derived from it, as on chain.
 * The seed string and the blockhash are synthetic too.
 *
 * SYNTHETIC: hand-built messages for the edge and failure cases.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import fc from "fast-check";
import { decodeBase58, encodeBase58 } from "../src/base58.js";
import { COMPUTE_BUDGET_PROGRAM_ID } from "../src/compute-budget.js";
import {
  compareWithPlan, messageWorstCase,
  type DeclaredDebit, type MessageWorstCase, type MessageWorstCaseOptions, type WorstCasePart,
} from "../src/message-worst-case.js";
import { findAssociatedTokenAddress, findProgramAddress } from "../src/pda.js";
import { ASSOCIATED_TOKEN_PROGRAM, PublicKey, SPL_TOKEN_PROGRAM, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM } from "../src/public-key.js";

// ---- Byte builders (the wire format, independent of the module under test) ----

interface Ix {
  program: number;
  accounts: readonly number[];
  data: Uint8Array;
}

interface Draft {
  version?: "legacy" | 0;
  header: readonly [number, number, number];
  keys: readonly string[];
  instructions: readonly Ix[];
  lookups?: readonly { table: string; writable: readonly number[]; readonly: readonly number[] }[];
}

/** Synthetic address from the SHA-256 of a label (no address literal). */
function address(label: string): string {
  return encodeBase58(createHash("sha256").update("bark synthetic address " + label).digest());
}

const BLOCKHASH = address("recent blockhash");

function compact(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  for (;;) {
    const low = rest & 0x7f;
    rest >>>= 7;
    if (rest === 0) {
      out.push(low);
      return out;
    }
    out.push(low | 0x80);
  }
}

const u32 = (value: number): number[] => [0, 8, 16, 24].map((shift) => (value >>> shift) & 0xff);
const u64 = (value: bigint): number[] => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => Number((value >> BigInt(8 * i)) & 0xffn));
const bytes = (...chunks: ReadonlyArray<readonly number[] | Uint8Array>): Uint8Array =>
  Uint8Array.from(chunks.flatMap((chunk) => Array.from(chunk)));

function build(draft: Draft): Uint8Array {
  const out: number[] = [];
  if (draft.version === 0) out.push(0x80);
  out.push(...draft.header, ...compact(draft.keys.length));
  for (const key of draft.keys) out.push(...decodeBase58(key));
  out.push(...decodeBase58(BLOCKHASH), ...compact(draft.instructions.length));
  for (const ix of draft.instructions) {
    out.push(ix.program, ...compact(ix.accounts.length), ...ix.accounts, ...compact(ix.data.length), ...ix.data);
  }
  if (draft.version === 0) {
    const lookups = draft.lookups ?? [];
    out.push(...compact(lookups.length));
    for (const lookup of lookups) {
      out.push(...decodeBase58(lookup.table), ...compact(lookup.writable.length), ...lookup.writable);
      out.push(...compact(lookup.readonly.length), ...lookup.readonly);
    }
  }
  return Uint8Array.from(out);
}

const transferData = (lamports: bigint): Uint8Array => bytes(u32(2), u64(lamports));
const createAccountData = (lamports: bigint, space: bigint, owner: string): Uint8Array =>
  bytes(u32(0), u64(lamports), u64(space), decodeBase58(owner));
const createWithSeedData = (base: string, seed: string, lamports: bigint, space: bigint, owner: string): Uint8Array =>
  bytes(u32(3), decodeBase58(base), u64(BigInt(seed.length)), Buffer.from(seed, "utf8"), u64(lamports), u64(space),
    decodeBase58(owner));
const limitData = (units: number): Uint8Array => bytes([2], u32(units));
const priceData = (microLamports: bigint): Uint8Array => bytes([3], u64(microLamports));

function createWithSeed(base: string, seed: string, owner: string): string {
  const hash = createHash("sha256").update(decodeBase58(base)).update(seed).update(decodeBase58(owner)).digest();
  return encodeBase58(hash);
}

function sum(parts: readonly WorstCasePart[]): bigint {
  return parts.reduce((total, part) => total + part.lamports, 0n);
}

function known(result: MessageWorstCase): Extract<MessageWorstCase, { status: "known" }> {
  assert.equal(result.status, "known", JSON.stringify(result, (_, value) => typeof value === "bigint" ? String(value) : value));
  return result as Extract<MessageWorstCase, { status: "known" }>;
}

function unknown(result: MessageWorstCase): Extract<MessageWorstCase, { status: "unknown" }> {
  assert.equal(result.status, "unknown");
  assert.equal("lamports" in result, false, "unknown carries no lamports, so it can never read as 0");
  return result as Extract<MessageWorstCase, { status: "unknown" }>;
}

const codes = (result: MessageWorstCase): string[] => unknown(result).reasons.map((reason) => reason.code + "@" + (reason.index ?? "-"));

// ---- The recorded-derived LaunchLab buy ----

interface ByteCapture {
  transactionSha256: string;
  transactionSlot: string;
  transactionIndex: number;
  action: string;
  instruction: { outerIndex: number; dataBase64: string; accountIndices: number[] };
  instructionAccounts: { position: number; address: string }[];
  amountIn: string;
}

const accountBytes = JSON.parse(readFileSync(
  new URL("../../../frontier-solana/test/fixtures/recorded/devnet/launchlab-account-bytes.recorded.json", import.meta.url),
  "utf8",
)) as { recorded: boolean; synthetic: boolean; cluster: string; programId: string; transactions: ByteCapture[] };
const accountFlags = JSON.parse(readFileSync(
  new URL("../../../frontier-solana/test/fixtures/recorded/devnet/launchlab-accounts.recorded.json", import.meta.url),
  "utf8",
)) as { transactions: { transactionSha256: string; accounts: { signer: boolean; writable: boolean }[] }[] };

const TRANSACTION = "sha256:a7947ada6163b6f6fabc21254ef7c541800d722f80364d8a64b6dbb529345ee1";
const BUY = accountBytes.transactions.find((row) => row.transactionSha256 === TRANSACTION)!;
const LAUNCHLAB = accountBytes.programId;
const AMOUNT_IN = BigInt(BUY.amountIn);

/** Recorded values the fixtures do not hold (read 18 Dec 2026). */
const CHAIN = {
  computeUnitLimit: 120_012,
  computeUnitPrice: 1_000n,
  seedAccountLamports: 5_754_475n,
  seedAccountSpace: 165n,
  fee: 5_121n,
  payerDebit: 5_005_121n,
};

const recordedAt = (position: number): string => {
  const row = BUY.instructionAccounts.find((entry) => entry.position === position);
  assert.ok(row !== undefined, "the fixture has no address at position " + position);
  return row.address;
};

const BUYER = address("LaunchLab buyer");
const WSOL_SEED = "synthetic seed for the wsol acct";
const BASE_MINT = recordedAt(9);

/** The recorded message, key for key, with the payer-derived accounts rebuilt from BUYER. */
function recordedBuy(): Uint8Array {
  const token = SPL_TOKEN_PROGRAM.toBase58();
  const keys = [
    BUYER,
    createWithSeed(BUYER, WSOL_SEED, token),
    recordedAt(4), // pool state
    findAssociatedTokenAddress(new PublicKey(BUYER), new PublicKey(BASE_MINT)).address.toBase58(),
    recordedAt(7), // base vault
    recordedAt(8), // quote vault
    recordedAt(16), // platform fee vault
    recordedAt(17), // creator fee vault
    COMPUTE_BUDGET_PROGRAM_ID,
    SYSTEM_PROGRAM.toBase58(),
    token,
    recordedAt(10), // wrapped SOL mint
    LAUNCHLAB,
    recordedAt(1), // authority
    recordedAt(2), // global config
    recordedAt(3), // platform config
    BASE_MINT,
    findProgramAddress(["__event_authority"], new PublicKey(LAUNCHLAB)).address.toBase58(),
  ];
  return build({
    version: 0,
    header: [1, 0, 10],
    keys,
    instructions: [
      { program: 8, accounts: [], data: limitData(CHAIN.computeUnitLimit) },
      { program: 8, accounts: [], data: priceData(CHAIN.computeUnitPrice) },
      {
        program: 9,
        accounts: [0, 1],
        data: createWithSeedData(BUYER, WSOL_SEED, CHAIN.seedAccountLamports, CHAIN.seedAccountSpace, token),
      },
      { program: 10, accounts: [1, 11], data: bytes([18], decodeBase58(BUYER)) },
      { program: 12, accounts: BUY.instruction.accountIndices, data: Buffer.from(BUY.instruction.dataBase64, "base64") },
      { program: 10, accounts: [1, 0, 0], data: bytes([9]) },
    ],
    lookups: [],
  });
}

const RECORDED_RENT = CHAIN.seedAccountLamports - AMOUNT_IN;
const VENUE_BOUND: DeclaredDebit = {
  index: 4,
  programId: LAUNCHLAB,
  lamports: 2n * RECORDED_RENT,
  basis: "test assumption: two 165-byte fee vaults at the recorded rent",
};
const DEVNET: MessageWorstCaseOptions = { lamportsPerSignature: 5_000n };

test("the rebuilt buy matches both recorded fixtures", () => {
  assert.deepEqual([accountBytes.recorded, accountBytes.synthetic, accountBytes.cluster], [true, false, "devnet"]);
  assert.deepEqual([BUY.transactionSlot, BUY.transactionIndex, BUY.action, BUY.instruction.outerIndex],
    ["529704124", 13, "buy_exact_in", 4]);
  const message = recordedBuy();
  // Version byte, three header bytes, then the key count (18).
  assert.deepEqual(Array.from(message.subarray(0, 5)), [0x80, 1, 0, 10, 18]);
  const keys: string[] = [];
  for (let at = 5; at < 5 + 18 * 32; at += 32) keys.push(encodeBase58(message.subarray(at, at + 32)));
  for (const { position, address: recorded } of BUY.instructionAccounts) {
    assert.equal(keys[BUY.instruction.accountIndices[position]!], recorded, "position " + position);
  }
  const flags = accountFlags.transactions.find((row) => row.transactionSha256 === TRANSACTION)!;
  assert.deepEqual(
    flags.accounts.map(({ signer, writable }) => [signer, writable]),
    keys.map((_, at) => [at < 1, at < 8]),
  );
});

test("recorded LaunchLab buy: a known total, every part listed", () => {
  const result = known(messageWorstCase(recordedBuy(), { ...DEVNET, declaredDebits: [VENUE_BOUND] }));
  const token = SPL_TOKEN_PROGRAM.toBase58();
  assert.equal(result.payer, BUYER);
  assert.deepEqual(result.parts, [
    {
      kind: "signature-fee", category: "networkFee", lamports: 5_000n,
      requiredSignatures: 1, precompileSignatures: 0, lamportsPerSignature: 5_000n,
    },
    { kind: "priority-fee", category: "priorityFee", lamports: 121n, computeUnitLimit: 120_012, computeUnitPrice: 1_000n },
    {
      kind: "create-account", category: "rent", index: 2, lamports: 5_754_475n,
      address: createWithSeed(BUYER, WSOL_SEED, token), space: 165n, owner: token, withSeed: true,
    },
    {
      kind: "declared", category: "declared", index: 4, lamports: 1_508_950n,
      programId: LAUNCHLAB, basis: VENUE_BOUND.basis,
    },
  ]);
  assert.deepEqual(result.totals, { networkFee: 5_000n, priorityFee: 121n, amount: 0n, rent: 5_754_475n, declared: 1_508_950n });
  assert.equal(result.lamports, 7_268_546n);
  assert.equal(result.lamports, sum(result.parts));
  assert.deepEqual(compareWithPlan(result, 7_268_546n), { verdict: "within", lamports: 7_268_546n, plan: 7_268_546n, headroom: 0n });
  assert.equal(compareWithPlan(result, 7_268_545n).verdict, "refuse");
});

test("recorded buy: the parts reproduce the chain's fee and debit", () => {
  const result = known(messageWorstCase(recordedBuy(), { ...DEVNET, declaredDebits: [VENUE_BOUND] }));
  // The network charged the signature and priority fees, nothing else.
  assert.equal(result.totals.networkFee + result.totals.priorityFee, CHAIN.fee);
  // CloseAccount refunded what the buy left in the seed account.
  // The bound never nets that refund.
  const refund = CHAIN.seedAccountLamports - AMOUNT_IN;
  assert.equal(result.lamports - result.totals.declared - refund, CHAIN.payerDebit);
  assert.ok(CHAIN.payerDebit <= result.lamports);
});

test("recorded buy without a venue bound is unknown, never 0", () => {
  const result = messageWorstCase(recordedBuy(), DEVNET);
  assert.deepEqual(unknown(result).reasons, [{
    code: "unreadable-debit",
    index: 4,
    message: "instruction 4 calls " + LAUNCHLAB + " and lists the payer; its debit cannot be read",
  }]);
  assert.equal(result.payer, BUYER);
  assert.deepEqual(compareWithPlan(result, 10n ** 30n), {
    verdict: "refuse", code: "unknown", reason: "the worst-case debit is unknown, so no plan covers it",
  });
});

test("every cut or extended recorded message is malformed", () => {
  const message = recordedBuy();
  for (let length = 0; length < message.length; length += 1) {
    const result = unknown(messageWorstCase(message.subarray(0, length), DEVNET));
    assert.deepEqual([result.payer, result.reasons.map((reason) => reason.code)], [null, ["malformed-message"]], "length " + length);
  }
  const longer = bytes(message, [0]);
  assert.deepEqual(unknown(messageWorstCase(longer, DEVNET)).reasons,
    [{ code: "malformed-message", message: "1 byte(s) follow the message" }]);
});

test("hostile byte edits never throw and never leave a bare total", () => {
  const base = recordedBuy();
  const edit = fc.tuple(fc.nat({ max: base.length - 1 }), fc.nat({ max: 255 }));
  let knownRuns = 0;
  fc.assert(fc.property(fc.array(edit, { minLength: 1, maxLength: 6 }), (edits) => {
    const message = Uint8Array.from(base);
    for (const [at, value] of edits) message[at] = value;
    const result = messageWorstCase(message, { ...DEVNET, declaredDebits: [VENUE_BOUND] });
    if (result.status === "unknown") return result.reasons.length > 0 && !("lamports" in result);
    knownRuns += 1;
    return result.lamports === sum(result.parts) && result.parts[0]!.kind === "signature-fee"
      && result.lamports >= result.parts[0]!.lamports;
  }), { seed: 1813, numRuns: 500 });
  // Edits to data bytes keep many messages readable. So both branches run.
  assert.ok(knownRuns > 0);
});

// ---- Synthetic messages ----

const PAYER = address("payer");
const MINT = address("existing mint");
const PAYER_ATA = findAssociatedTokenAddress(new PublicKey(PAYER), new PublicKey(MINT)).address.toBase58();
const VENUE = address("venue program");

/** Key positions shared by every synthetic message. Positions 0 to 3 are writable. */
const KEYS = [
  PAYER, // 0
  address("second signer"), // 1: a new account, signer when the header says 2
  address("recipient"), // 2
  PAYER_ATA, // 3
  COMPUTE_BUDGET_PROGRAM_ID, // 4
  SYSTEM_PROGRAM.toBase58(), // 5
  SPL_TOKEN_PROGRAM.toBase58(), // 6
  ASSOCIATED_TOKEN_PROGRAM.toBase58(), // 7
  MINT, // 8
  VENUE, // 9
  TOKEN_2022_PROGRAM.toBase58(), // 10
  "Stake11111111111111111111111111111111111111", // 11
  "Ed25519SigVerify111111111111111111111111111", // 12
  "KeccakSecp256k11111111111111111111111111111", // 13
];
const [P, SIGNER, RECIPIENT, ATA, CB, SYSTEM, TOKEN, ATA_PROGRAM, MINT_AT, VENUE_AT, TOKEN_2022, STAKE, ED25519, SECP256K1] =
  KEYS.map((_, at) => at) as [number, number, number, number, number, number, number, number, number, number, number,
    number, number, number];

function synthetic(instructions: readonly Ix[], signers: 1 | 2 = 1): Uint8Array {
  return build({ header: [signers, 0, 10], keys: KEYS, instructions });
}

const ATA_RENT = { mint: MINT, tokenProgram: SPL_TOKEN_PROGRAM.toBase58(), lamports: 2_039_280n };
const ataCreate = (data: number[], funding = P): Ix =>
  ({ program: ATA_PROGRAM, accounts: [funding, ATA, P, MINT_AT, SYSTEM, TOKEN], data: Uint8Array.from(data) });

test("legacy message: fees, transfer, account and token account rent", () => {
  const message = synthetic([
    { program: CB, accounts: [], data: limitData(200_000) },
    { program: CB, accounts: [], data: priceData(1_234_567n) },
    { program: SYSTEM, accounts: [P, SIGNER], data: createAccountData(1_461_600n, 82n, KEYS[TOKEN]!) },
    { program: SYSTEM, accounts: [P, RECIPIENT], data: transferData(250_000_000n) },
    ataCreate([1]),
  ], 2);
  const result = known(messageWorstCase(message, { ...DEVNET, associatedTokenAccountRent: [ATA_RENT] }));
  assert.deepEqual(result.parts, [
    {
      kind: "signature-fee", category: "networkFee", lamports: 10_000n,
      requiredSignatures: 2, precompileSignatures: 0, lamportsPerSignature: 5_000n,
    },
    // ceil(200,000 x 1,234,567 / 1,000,000) = ceil(246,913.4)
    { kind: "priority-fee", category: "priorityFee", lamports: 246_914n, computeUnitLimit: 200_000, computeUnitPrice: 1_234_567n },
    {
      kind: "create-account", category: "rent", index: 2, lamports: 1_461_600n,
      address: KEYS[SIGNER], space: 82n, owner: KEYS[TOKEN], withSeed: false,
    },
    { kind: "transfer", category: "amount", index: 3, lamports: 250_000_000n, to: KEYS[RECIPIENT] },
    {
      kind: "associated-token-account", category: "rent", index: 4, lamports: 2_039_280n,
      address: PAYER_ATA, mint: MINT, tokenProgram: KEYS[TOKEN], idempotent: true,
    },
  ]);
  assert.deepEqual(result.totals, { networkFee: 10_000n, priorityFee: 246_914n, amount: 250_000_000n, rent: 3_500_880n, declared: 0n });
  assert.equal(result.lamports, 253_757_794n);
});

test("no compute unit price means a priority fee of 0", () => {
  const limitOnly = known(messageWorstCase(synthetic([{ program: CB, accounts: [], data: limitData(300_000) }]), DEVNET));
  assert.deepEqual(limitOnly.parts[1],
    { kind: "priority-fee", category: "priorityFee", lamports: 0n, computeUnitLimit: 300_000, computeUnitPrice: 0n });
  // With no Compute Budget instruction, the default limit applies.
  // That is 3,000 units for one builtin; the fee stays 0.
  const none = known(messageWorstCase(synthetic([{ program: SYSTEM, accounts: [P, RECIPIENT], data: transferData(7n) }]), DEVNET));
  assert.deepEqual(none.parts[1],
    { kind: "priority-fee", category: "priorityFee", lamports: 0n, computeUnitLimit: 3_000, computeUnitPrice: 0n });
  assert.equal(none.lamports, 5_007n);
  const price0 = known(messageWorstCase(synthetic([{ program: CB, accounts: [], data: priceData(0n) }]), DEVNET));
  assert.equal(price0.totals.priorityFee, 0n);
});

test("duplicate compute budget instructions are refused", () => {
  for (const second of [priceData(5n), priceData(6n)]) {
    const result = messageWorstCase(synthetic([
      { program: CB, accounts: [], data: priceData(5n) },
      { program: SYSTEM, accounts: [P, RECIPIENT], data: transferData(1n) },
      { program: CB, accounts: [], data: second },
    ]), DEVNET);
    assert.deepEqual(unknown(result).reasons, [{
      code: "compute-budget-refused",
      index: 2,
      refusal: "duplicate-instruction",
      message: "setComputeUnitPrice appears at instructions 0 and 2",
    }]);
    assert.equal(compareWithPlan(result, 10n ** 12n).verdict, "refuse");
  }
});

test("an unreadable compute budget or default limit is unknown", () => {
  const unknownTag = messageWorstCase(synthetic([{ program: CB, accounts: [], data: bytes([9, 0]) }]), DEVNET);
  assert.deepEqual(codes(unknownTag), ["compute-budget-unknown@0"]);
  const truncated = messageWorstCase(synthetic([{ program: CB, accounts: [], data: bytes([3, 1, 0, 0, 0]) }]), DEVNET);
  assert.deepEqual(unknown(truncated).reasons.map((reason) => [reason.code, reason.refusal]),
    [["compute-budget-refused", "invalid-instruction-data"]]);
  // A price, no limit and a stake instruction. The default limit is then unknown.
  const stake = messageWorstCase(synthetic([
    { program: CB, accounts: [], data: priceData(10n) },
    { program: STAKE, accounts: [RECIPIENT], data: bytes([0]) },
  ]), DEVNET);
  assert.deepEqual(codes(stake), ["priority-fee-unknown@-"]);
});

test("an address lookup table makes the result unknown", () => {
  const transfer = { program: SYSTEM, accounts: [P, RECIPIENT], data: transferData(1n) };
  for (const lookup of [
    { table: address("lookup table"), writable: [0], readonly: [] },
    { table: address("lookup table"), writable: [], readonly: [] },
  ]) {
    const message = build({ version: 0, header: [1, 0, 10], keys: KEYS, instructions: [transfer], lookups: [lookup] });
    const result = unknown(messageWorstCase(message, DEVNET));
    assert.equal(result.payer, PAYER);
    assert.deepEqual(result.reasons.map((reason) => reason.code), ["lookup-table"]);
  }
  // With an empty lookup list it is a plain v0 message.
  const plain = build({ version: 0, header: [1, 0, 10], keys: KEYS, instructions: [transfer], lookups: [] });
  assert.equal(known(messageWorstCase(plain, DEVNET)).lamports, 5_001n);
});

test("an unknown program's CPI create from the payer is unknown", () => {
  const venueCreate = { program: VENUE_AT, accounts: [P, SIGNER, SYSTEM], data: bytes([1, 2, 3]) };
  const result = messageWorstCase(synthetic([venueCreate], 2), DEVNET);
  assert.deepEqual(codes(result), ["unreadable-debit@0"]);
  assert.equal(compareWithPlan(result, 10n ** 30n).verdict, "refuse");
  // Every unreadable instruction is listed, not just the first.
  const twice = messageWorstCase(synthetic([venueCreate, { program: CB, accounts: [], data: limitData(1) }, venueCreate], 2), DEVNET);
  assert.deepEqual(codes(twice), ["unreadable-debit@0", "unreadable-debit@2"]);
});

test("an instruction that does not list the payer adds nothing", () => {
  const result = known(messageWorstCase(synthetic([
    { program: VENUE_AT, accounts: [RECIPIENT, SIGNER, SYSTEM], data: bytes([7]) },
    { program: TOKEN_2022, accounts: [ATA, RECIPIENT], data: bytes([12]) },
    { program: SYSTEM, accounts: [SIGNER, RECIPIENT], data: transferData(10n ** 9n) },
  ], 2), DEVNET));
  assert.deepEqual(result.parts.map((part) => part.kind), ["signature-fee", "priority-fee"]);
  assert.equal(result.lamports, 10_000n);
});

test("System instructions: only payer debits count, the rest is unknown", () => {
  const one = (ix: Ix, signers: 1 | 2 = 2): MessageWorstCase => messageWorstCase(synthetic([ix], signers), DEVNET);
  // To the payer, or the payer only as base: no debit.
  assert.equal(known(one({ program: SYSTEM, accounts: [SIGNER, P], data: transferData(9n) })).lamports, 10_000n);
  const seeded = createWithSeedData(PAYER, "x", 3n, 0n, KEYS[SYSTEM]!);
  assert.equal(known(one({ program: SYSTEM, accounts: [SIGNER, RECIPIENT, P], data: seeded })).lamports, 10_000n);
  // Trailing bytes after the fields are ignored, as in the runtime.
  const trailing = known(one({ program: SYSTEM, accounts: [P, RECIPIENT], data: bytes(transferData(9n), [1, 2]) }));
  assert.equal(trailing.totals.amount, 9n);
  // The largest u64 transfer stays exact.
  const most = known(one({ program: SYSTEM, accounts: [P, RECIPIENT], data: transferData(0xffff_ffff_ffff_ffffn) }));
  assert.equal(most.lamports, 0xffff_ffff_ffff_ffffn + 10_000n);
  for (const [label, ix] of [
    ["payer as the new account", { program: SYSTEM, accounts: [SIGNER, P], data: createAccountData(1n, 0n, KEYS[VENUE_AT]!) }],
    ["assign the payer", { program: SYSTEM, accounts: [P, RECIPIENT], data: bytes(u32(1), decodeBase58(VENUE), u64(0n), u64(0n)) }],
    ["withdraw from a nonce payer", { program: SYSTEM, accounts: [P, RECIPIENT], data: bytes(u32(5), u64(7n), new Uint8Array(40)) }],
    ["an unread tag", { program: SYSTEM, accounts: [P, RECIPIENT], data: bytes(u32(11), u64(1n)) }],
    ["a short tag", { program: SYSTEM, accounts: [P, RECIPIENT], data: bytes([2, 0]) }],
    ["truncated lamports", { program: SYSTEM, accounts: [P, RECIPIENT], data: bytes(u32(2), [1, 0, 0]) }],
    ["one account only", { program: SYSTEM, accounts: [P], data: transferData(1n) }],
    ["a seed past the data", { program: SYSTEM, accounts: [P, RECIPIENT], data: bytes(u32(3), decodeBase58(PAYER), u64(900n)) }],
  ] as const) {
    assert.deepEqual(codes(one(ix)), ["unreadable-debit@0"], label);
  }
  // Each tag not read here is refused by the tag alone.
  // The data is long enough to read as CreateAccount.
  for (const tag of [1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 2 ** 32 - 1]) {
    const ix = { program: SYSTEM, accounts: [P, RECIPIENT], data: bytes(u32(tag), u64(7n), new Uint8Array(40)) };
    assert.deepEqual(codes(one(ix)), ["unreadable-debit@0"], "tag " + tag);
  }
});

test("token account rent comes from the caller, keyed by mint", () => {
  const rent = { ...DEVNET, associatedTokenAccountRent: [ATA_RENT] };
  for (const data of [[], [0], [1]]) {
    const result = known(messageWorstCase(synthetic([ataCreate(data)]), rent));
    assert.deepEqual(result.parts[2], {
      kind: "associated-token-account", category: "rent", index: 0, lamports: 2_039_280n,
      address: PAYER_ATA, mint: MINT, tokenProgram: KEYS[TOKEN], idempotent: data[0] === 1,
    });
  }
  assert.deepEqual(codes(messageWorstCase(synthetic([ataCreate([1])]), DEVNET)), ["rent-not-supplied@0"]);
  const otherProgram = { ...DEVNET, associatedTokenAccountRent: [{ ...ATA_RENT, tokenProgram: KEYS[TOKEN_2022]! }] };
  assert.deepEqual(codes(messageWorstCase(synthetic([ataCreate([1])]), otherProgram)), ["rent-not-supplied@0"]);
  // Another account funds it. The payer is only the wallet here, so it pays nothing.
  assert.equal(known(messageWorstCase(synthetic([ataCreate([1], SIGNER)], 2), DEVNET)).lamports, 10_000n);
  for (const ix of [ataCreate([2]), ataCreate([1, 0]), { ...ataCreate([1]), accounts: [P, ATA, P, MINT_AT, SYSTEM] }]) {
    assert.deepEqual(codes(messageWorstCase(synthetic([ix]), rent)), ["unreadable-debit@0"]);
  }
});

test("SPL Token never debits the payer; Token-2022 is not read", () => {
  const close = { program: TOKEN, accounts: [ATA, P, P], data: bytes([9]) };
  assert.equal(known(messageWorstCase(synthetic([close]), DEVNET)).lamports, 5_000n);
  const transfer2022 = { program: TOKEN_2022, accounts: [ATA, MINT_AT, RECIPIENT, P], data: bytes([12], u64(1n), [6]) };
  assert.deepEqual(codes(messageWorstCase(synthetic([transfer2022]), DEVNET)), ["unreadable-debit@0"]);
});

test("signature-verify precompiles add their signatures to the fee", () => {
  const result = known(messageWorstCase(synthetic([
    { program: ED25519, accounts: [], data: bytes([2, 0]) },
    { program: SECP256K1, accounts: [], data: bytes([1]) },
    { program: ED25519, accounts: [], data: bytes([]) },
  ]), DEVNET));
  assert.deepEqual(result.parts[0], {
    kind: "signature-fee", category: "networkFee", lamports: 20_000n,
    requiredSignatures: 1, precompileSignatures: 3, lamportsPerSignature: 5_000n,
  });
});

test("declared debits must match the message exactly", () => {
  const venue = { program: VENUE_AT, accounts: [P, RECIPIENT], data: bytes([1]) };
  const bound = { index: 1, programId: VENUE, lamports: 77n, basis: "test bound" };
  const message = synthetic([{ program: SYSTEM, accounts: [P, RECIPIENT], data: transferData(3n) }, venue]);
  const result = known(messageWorstCase(message, { ...DEVNET, declaredDebits: [bound] }));
  assert.deepEqual(result.parts.at(-1), { kind: "declared", category: "declared", index: 1, lamports: 77n, programId: VENUE, basis: "test bound" });
  assert.equal(result.lamports, 5_000n + 3n + 77n);
  const run = (declaredDebits: DeclaredDebit[], ixs: readonly Ix[] = [venue]): string[] =>
    codes(messageWorstCase(synthetic(ixs), { ...DEVNET, declaredDebits }));
  assert.deepEqual(run([{ ...bound, index: 0, programId: KEYS[TOKEN]! }]), ["declared-debit-mismatch@0", "unreadable-debit@0"]);
  assert.deepEqual(run([{ ...bound, index: 5 }]), ["unreadable-debit@0", "declared-debit-mismatch@5"]);
  assert.deepEqual(run([{ ...bound, index: 0, programId: KEYS[SYSTEM]! }],
    [{ program: SYSTEM, accounts: [P, RECIPIENT], data: transferData(3n) }]), ["declared-debit-mismatch@0"]);
  assert.deepEqual(run([{ ...bound, index: 0 }], [{ ...venue, accounts: [RECIPIENT] }]), ["declared-debit-mismatch@0"]);
});

test("malformed options throw before any message is read", () => {
  const message = synthetic([]);
  const call = (options: unknown, bytesIn: unknown = message) => () =>
    messageWorstCase(bytesIn as Uint8Array, options as MessageWorstCaseOptions);
  assert.throws(call(DEVNET, Array.from(message)), TypeError);
  assert.throws(call(null), TypeError);
  assert.throws(call({ lamportsPerSignature: 5_000 }), TypeError);
  assert.throws(call({ lamportsPerSignature: -1n }), RangeError);
  assert.throws(call({ lamportsPerSignature: 1n << 64n }), RangeError);
  assert.throws(call({ ...DEVNET, associatedTokenAccountRent: [{ ...ATA_RENT, mint: "not-an-address" }] }), TypeError);
  assert.throws(call({ ...DEVNET, associatedTokenAccountRent: [ATA_RENT, { ...ATA_RENT, lamports: 1n }] }), RangeError);
  const bound = { index: 0, programId: VENUE, lamports: 1n, basis: "test bound" };
  assert.throws(call({ ...DEVNET, declaredDebits: [{ ...bound, index: -1 }] }), RangeError);
  assert.throws(call({ ...DEVNET, declaredDebits: [{ ...bound, index: 0.5 }] }), RangeError);
  assert.throws(call({ ...DEVNET, declaredDebits: [{ ...bound, basis: "  " }] }), TypeError);
  assert.throws(call({ ...DEVNET, declaredDebits: [{ ...bound, lamports: 1 }] }), TypeError);
  assert.throws(call({ ...DEVNET, declaredDebits: [bound, { ...bound, lamports: 2n }] }), RangeError);
});

test("malformed messages are unknown, with no payer", () => {
  const transfer = { program: SYSTEM, accounts: [P, RECIPIENT], data: transferData(1n) };
  const good = synthetic([transfer]);
  // A valid v0 body: only the version byte makes it unreadable.
  const version1 = build({ version: 0, header: [1, 0, 10], keys: KEYS, instructions: [transfer], lookups: [] });
  version1[0] = 0x81;
  const cases: [string, Uint8Array][] = [
    ["empty", new Uint8Array(0)],
    ["version 1", version1],
    ["no writable signer", build({ header: [1, 1, 10], keys: KEYS, instructions: [transfer] })],
    ["no signer at all", build({ header: [0, 0, 10], keys: KEYS, instructions: [transfer] })],
    ["header past the keys", build({ header: [5, 0, 10], keys: KEYS, instructions: [transfer] })],
    ["payer as program", build({ header: [1, 0, 10], keys: KEYS, instructions: [{ ...transfer, program: 0 }] })],
    ["program past the keys", build({ header: [1, 0, 10], keys: KEYS, instructions: [{ ...transfer, program: 14 }] })],
    ["account past the keys", build({ header: [1, 0, 10], keys: KEYS, instructions: [{ ...transfer, accounts: [0, 14] }] })],
    // A second copy of the payer key would hide a debit at position 14.
    ["payer listed twice", build({ header: [1, 0, 10], keys: [...KEYS, PAYER], instructions: [{ ...transfer, accounts: [14, 2] }] })],
  ];
  // Header, then the key count 14 as 0x8e 0x00. The zero byte is redundant.
  const redundant = Uint8Array.from(good);
  cases.push(["redundant compact byte", bytes(redundant.subarray(0, 3), [0x8e, 0x00], redundant.subarray(4))]);
  cases.push(["three-byte compact runs on", bytes(good.subarray(0, 3), [0x80, 0x80, 0x80], good.subarray(4))]);
  cases.push(["compact above u16", bytes(good.subarray(0, 3), [0xff, 0xff, 0x7f], good.subarray(4))]);
  for (const [label, message] of cases) {
    const result = unknown(messageWorstCase(message, DEVNET));
    assert.deepEqual([result.payer, result.reasons.map((reason) => reason.code)], [null, ["malformed-message"]], label);
  }
});

test("compareWithPlan refuses above the plan and anything not known", () => {
  const result = known(messageWorstCase(synthetic([{ program: SYSTEM, accounts: [P, RECIPIENT], data: transferData(995n) }]), DEVNET));
  assert.equal(result.lamports, 5_995n);
  assert.deepEqual(compareWithPlan(result, 6_000n), { verdict: "within", lamports: 5_995n, plan: 6_000n, headroom: 5n });
  assert.deepEqual(compareWithPlan(result, 5_995n), { verdict: "within", lamports: 5_995n, plan: 5_995n, headroom: 0n });
  assert.deepEqual(compareWithPlan(result, 5_994n), {
    verdict: "refuse", code: "above-plan", reason: "the worst-case debit of 5995 lamports is above the plan's 5994",
  });
  const refusal = (value: unknown, plan: unknown): string => {
    const verdict = compareWithPlan(value as MessageWorstCase, plan as bigint);
    return verdict.verdict === "refuse" ? verdict.code : "within";
  };
  assert.equal(refusal(result, -1n), "plan-invalid");
  assert.equal(refusal(result, 6_000), "plan-invalid");
  assert.equal(refusal(null, 6_000n), "unknown");
  assert.equal(refusal({ status: "unknown", payer: PAYER, reasons: [] }, 6_000n), "unknown");
  // A total edited after the fact no longer matches its parts.
  assert.equal(refusal({ ...result, lamports: 0n }, 6_000n), "malformed-result");
  assert.equal(refusal({ ...result, parts: [...result.parts, { lamports: -5n }] }, 6_000n), "malformed-result");
  assert.equal(refusal({ ...result, parts: "none" }, 6_000n), "malformed-result");
});
