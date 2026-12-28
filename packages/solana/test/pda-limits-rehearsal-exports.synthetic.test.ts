import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import fc from "fast-check";
import { isOnCurve } from "../src/ed25519.js";
// The namespace import lets each test fail alone when the root lacks an export.
import * as solana from "../src/index.js";
import * as worstCase from "../src/message-worst-case.js";
import * as dryRun from "../src/simulation-read.js";

// Seed limits of program addresses, and the rehearsal readers on the package root.
// Only the vectors in the first test are published; every other input is synthetic. Nothing reads the network.
// Runtime rule: Agave `Pubkey::create_program_address` refuses a list over MAX_SEEDS (16) before it hashes.
// `find_program_address` appends the bump to the caller's list. That leaves room for 15.

type Seed = Uint8Array | string;

const digest = (label: string): Uint8Array => new Uint8Array(createHash("sha256").update(label).digest());
const PROGRAM = new solana.PublicKey(digest("bark-seed-limit-program"));

const tooManyForCreate = (got: number) => ({ name: "Error", message: "Too many seeds: got " + got + ", the limit is 16" });
const tooManyForFind = (got: number) => ({
  name: "Error",
  message: "Too many seeds: got " + got + ", the limit is 15 because the bump is one of the 16",
});
const OVER_LONG = { name: "Error", message: "Seed is longer than 32 bytes" };
const loneSurrogateAt = (index: number) => ({
  name: "TypeError",
  message: "utf8: lone UTF-16 surrogate at index " + index + " has no UTF-8 encoding",
});

/** The runtime's hash, written out without the module under test. Buffer.from encodes text on its own path. */
function candidate(seeds: readonly Seed[], program: solana.PublicKey): Uint8Array {
  const parts = seeds.map((seed) => (typeof seed === "string" ? Buffer.from(seed, "utf8") : Buffer.from(seed)));
  const preimage = Buffer.concat([...parts, program.toBytes(), Buffer.from("ProgramDerivedAddress", "latin1")]);
  return new Uint8Array(createHash("sha256").update(preimage).digest());
}

/** The search with no limits, as the runtime would run it on a list it accepts. */
function search(seeds: readonly Seed[], program: solana.PublicKey): { address: string; bump: number } {
  for (let bump = 255; bump >= 0; bump -= 1) {
    const bytes = candidate([...seeds, Uint8Array.of(bump)], program);
    if (!isOnCurve(bytes)) return { address: solana.encodeBase58(bytes), bump };
  }
  throw new Error("no bump for these synthetic seeds");
}

const plain = (found: solana.ProgramAddress) => ({ address: found.address.toBase58(), bump: found.bump });
const numbered = (count: number): Uint8Array[] => Array.from({ length: count }, (_, i) => digest("bark-seed-limit:" + i));

test("published Solana SDK vectors derive the same addresses", () => {
  // From test_create_program_address in the Solana SDK. The third seed list is text outside ASCII.
  const loader = new solana.PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
  const vectors: Array<[Seed[], string]> = [
    [["", Uint8Array.of(1)], "BwqrghZA2htAcqq8dzP1WDAhTXYTYWj7CHxF5j7TDBAe"],
    [["\u2609", Uint8Array.of(0)], "13yWmRpaTR4r5nAktwLqMpRNr28tnVUZw26rTvPSSB19"],
    [["Talking", "Squirrels"], "2fnQrngrQT4SeLcdToJAD96phoEjNL2man2kfRLCASVk"],
  ];
  for (const [seeds, expected] of vectors) {
    assert.equal(solana.createProgramAddress(seeds, loader).toBase58(), expected);
  }
});

test("the root exports MAX_SEEDS as 16 beside MAX_SEED_LENGTH", () => {
  assert.equal(solana.MAX_SEEDS, 16);
  assert.equal(solana.MAX_SEED_LENGTH, 32);
});

test("createProgramAddress takes 16 seeds and refuses 17 or more", () => {
  const fifteen = numbered(15);
  const { address, bump } = search(fifteen, PROGRAM);
  const sixteen = [...fifteen, Uint8Array.of(bump)];
  assert.equal(sixteen.length, 16);
  assert.equal(solana.createProgramAddress(sixteen, PROGRAM).toBase58(), address);
  for (const count of [17, 18, 32, 256]) {
    assert.throws(() => solana.createProgramAddress(numbered(count), PROGRAM), tooManyForCreate(count));
  }
});

test("findProgramAddress takes 15 seeds and refuses 16 or more", () => {
  for (const count of [0, 1, 14, 15]) {
    const seeds = numbered(count);
    const found = solana.findProgramAddress(seeds, PROGRAM);
    assert.deepEqual(plain(found), search(seeds, PROGRAM), count + " seeds");
    // What the search returns is always a list that the explicit derivation accepts.
    assert.equal(solana.createProgramAddress([...seeds, Uint8Array.of(found.bump)], PROGRAM).toBase58(), found.address.toBase58());
  }
  for (const count of [16, 17, 32, 256]) {
    assert.throws(() => solana.findProgramAddress(numbered(count), PROGRAM), tooManyForFind(count));
  }
});

test("the count limit is on seeds, not on bytes", () => {
  // The hash joins seeds without a separator. Only the count tells these lists apart.
  const letters = "bark-seed-count!!";
  assert.equal(letters.length, 17);
  const joined = search([letters], PROGRAM);
  assert.deepEqual(plain(solana.findProgramAddress([letters], PROGRAM)), joined);
  assert.deepEqual(search([...letters], PROGRAM), joined);
  assert.throws(() => solana.findProgramAddress([...letters], PROGRAM), tooManyForFind(17));
  // Empty seeds add no bytes and still count, and so do the holes of a sparse list.
  assert.deepEqual(plain(solana.findProgramAddress(new Array<Seed>(15).fill(""), PROGRAM)), search([], PROGRAM));
  assert.throws(() => solana.findProgramAddress(new Array<Seed>(16).fill(""), PROGRAM), tooManyForFind(16));
  assert.throws(() => solana.createProgramAddress(new Array<Seed>(17).fill(new Uint8Array(0)), PROGRAM), tooManyForCreate(17));
  assert.throws(() => solana.findProgramAddress(new Array<Seed>(16), PROGRAM), tooManyForFind(16));
});

test("too many seeds are refused before anything is hashed", () => {
  let reads = 0;
  const counted = { toBytes: () => { reads += 1; return PROGRAM.toBytes(); } } as unknown as solana.PublicKey;
  assert.throws(() => solana.findProgramAddress(numbered(16), counted), tooManyForFind(16));
  assert.throws(() => solana.createProgramAddress(numbered(17), counted), tooManyForCreate(17));
  assert.equal(reads, 0);
  // The counter does see a derivation that goes ahead.
  const found = solana.findProgramAddress(numbered(15), counted);
  assert.equal(reads, 256 - found.bump);
  // A broken program id still gives the count error, never PdaNotFoundError.
  assert.throws(() => solana.findProgramAddress(numbered(16), null as unknown as solana.PublicKey), tooManyForFind(16));
});

test("both derivations refuse a lone surrogate in a text seed", () => {
  const broken: Array<[string, number]> = [
    ["\ud800", 0], ["\udbff", 0], ["\udc00", 0], ["\udfff", 0],
    ["pool\ud83d", 4], ["\ude00pool", 0],
    ["\ude00\ud83d", 0], // a pair in the wrong order
    ["\u{1f600}\ud83d", 2], // a valid pair, then half of one
    ["a".repeat(29) + "\ud800", 29], // 32 bytes once replaced, within the length limit
  ];
  for (const [seed, index] of broken) {
    const expected = loneSurrogateAt(index);
    assert.throws(() => solana.findProgramAddress([seed], PROGRAM), expected);
    assert.throws(() => solana.findProgramAddress(["pool", seed, digest("mint")], PROGRAM), expected);
    assert.throws(() => solana.createProgramAddress([seed, Uint8Array.of(255)], PROGRAM), expected);
  }
});

test("U+FFFD and valid surrogate pairs keep their addresses", () => {
  const replacement = plain(solana.findProgramAddress(["\ufffd"], PROGRAM));
  assert.deepEqual(replacement, search([Uint8Array.of(0xef, 0xbf, 0xbd)], PROGRAM));
  // A lone surrogate used to land on this very address.
  assert.deepEqual(search(["\ud800"], PROGRAM), replacement);
  for (const seed of ["\u{1f600}", "\u{10000}", "\u{10ffff}", "\u{1f600}".repeat(8), "\ud7ff\ue000"]) {
    assert.deepEqual(plain(solana.findProgramAddress([seed], PROGRAM)), search([seed], PROGRAM));
  }
});

test("an over-long seed keeps its error when the list breaks another limit too", () => {
  const lists: Seed[][] = [
    [new Uint8Array(33)],
    ["a".repeat(33)],
    ["\ud800".repeat(11)], // 33 bytes once replaced
    ["\ud800" + "a".repeat(40)],
    [...numbered(20), new Uint8Array(33)],
    [...numbered(20), "a".repeat(33)],
  ];
  for (const seeds of lists) {
    assert.throws(() => solana.findProgramAddress(seeds, PROGRAM), OVER_LONG);
    assert.throws(() => solana.createProgramAddress(seeds, PROGRAM), OVER_LONG);
  }
});

test("random seed lists are derived exactly when every limit holds", () => {
  const wellFormed = (text: string): boolean => (text as unknown as { isWellFormed(): boolean }).isWellFormed();
  const unit = fc.oneof(
    { weight: 12, arbitrary: fc.constantFrom("a", "\u00e9", "\u20ac", "\u{1f600}") },
    { weight: 1, arbitrary: fc.constantFrom("\ud83d", "\ude00") },
  );
  const seed = fc.oneof(
    { weight: 6, arbitrary: fc.uint8Array({ maxLength: 32 }) },
    { weight: 3, arbitrary: fc.uint8Array({ minLength: 31, maxLength: 34 }) },
    { weight: 4, arbitrary: fc.array(unit, { maxLength: 9 }).map((units) => units.join("")) },
  );
  const lists = fc.oneof(fc.array(seed, { maxLength: 6 }), fc.array(fc.uint8Array({ maxLength: 32 }), { minLength: 12, maxLength: 20 }));
  const tally = { derived: 0, tooMany: 0, overLong: 0, surrogate: 0 };
  fc.assert(fc.property(lists, (seeds) => {
    const run = () => solana.findProgramAddress(seeds, PROGRAM);
    // The first seed at fault decides the error. The count is checked last.
    const fault = seeds.find((item) => Buffer.byteLength(item) > 32 || (typeof item === "string" && !wellFormed(item)));
    if (fault !== undefined && Buffer.byteLength(fault) > 32) {
      tally.overLong += 1;
      assert.throws(run, OVER_LONG);
    } else if (fault !== undefined) {
      tally.surrogate += 1;
      assert.throws(run, { name: "TypeError", message: /^utf8: lone UTF-16 surrogate at index \d+ has no UTF-8 encoding$/ });
    } else if (seeds.length > 15) {
      tally.tooMany += 1;
      assert.throws(run, tooManyForFind(seeds.length));
    } else {
      tally.derived += 1;
      assert.deepEqual(plain(run()), search(seeds, PROGRAM));
    }
  }), { seed: 3717, numRuns: 400 });
  for (const [outcome, count] of Object.entries(tally)) assert.ok(count >= 20, outcome + " was drawn " + count + " times");
});

// ---- The rehearsal readers on the package root ----

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

/** Checked by tsc. A missing type or a different one under its name fails the build. */
const SAME_TYPES: [
  Same<solana.ComputeUnitCheck, dryRun.ComputeUnitCheck>,
  Same<solana.DryRunDisposition, dryRun.DryRunDisposition>,
  Same<solana.DryRunOutcome, dryRun.DryRunOutcome>,
  Same<solana.DryRunReason, dryRun.DryRunReason>,
  Same<solana.SimulatedAccount, dryRun.SimulatedAccount>,
  Same<solana.SimulatedPayerDelta, dryRun.SimulatedPayerDelta>,
  Same<solana.SimulationDryRun, dryRun.SimulationDryRun>,
  Same<solana.SimulationError, dryRun.SimulationError>,
  Same<solana.SimulationReadConfig, dryRun.SimulationReadConfig>,
  Same<solana.SimulationReadInput, dryRun.SimulationReadInput>,
  Same<solana.AssociatedTokenAccountRent, worstCase.AssociatedTokenAccountRent>,
  Same<solana.DeclaredDebit, worstCase.DeclaredDebit>,
  Same<solana.MessageWorstCase, worstCase.MessageWorstCase>,
  Same<solana.MessageWorstCaseOptions, worstCase.MessageWorstCaseOptions>,
  Same<solana.PlanComparison, worstCase.PlanComparison>,
  Same<solana.PlanRefusal, worstCase.PlanRefusal>,
  Same<solana.WorstCaseCategory, worstCase.WorstCaseCategory>,
  Same<solana.WorstCasePart, worstCase.WorstCasePart>,
  Same<solana.WorstCaseReason, worstCase.WorstCaseReason>,
  Same<solana.WorstCaseReasonCode, worstCase.WorstCaseReasonCode>,
  Same<solana.WorstCaseTotals, worstCase.WorstCaseTotals>,
] = [
  true, true, true, true, true, true, true, true, true, true,
  true, true, true, true, true, true, true, true, true, true, true,
];

test("the root exports the dry-run and worst-case readers themselves", () => {
  assert.equal(solana.simulationReadConfig, dryRun.simulationReadConfig);
  assert.equal(solana.readSimulationDryRun, dryRun.readSimulationDryRun);
  assert.equal(solana.SIMULATED_NOT_PROOF, "simulated, not proof");
  assert.equal(solana.messageWorstCase, worstCase.messageWorstCase);
  assert.equal(solana.compareWithPlan, worstCase.compareWithPlan);
  assert.equal(typeof solana.messageWorstCase, "function");
  assert.equal(typeof solana.readSimulationDryRun, "function");
  assert.equal(SAME_TYPES.length, 21);
});

const PAYER = digest("bark-rehearsal-payer");
const RECIPIENT = digest("bark-rehearsal-recipient");
const SYSTEM = solana.SYSTEM_PROGRAM.toBase58();
const LAMPORTS = 7n;
const FEE = 5_000n;

/** System Transfer: a u32 tag of 2, then the lamports as a u64. */
function transferData(): Uint8Array {
  const data = Buffer.alloc(12);
  data.writeUInt32LE(2, 0);
  data.writeBigUInt64LE(LAMPORTS, 4);
  return new Uint8Array(data);
}

/** A hand-built legacy message with one signer and one transfer. */
function transferMessage(): Uint8Array {
  const data = transferData();
  return Uint8Array.from([
    1, 0, 1,
    3, ...PAYER, ...RECIPIENT, ...solana.SYSTEM_PROGRAM.toBytes(),
    ...new Uint8Array(32).fill(9),
    1, 2, 2, 0, 1, data.length, ...data,
  ]);
}

test("a rehearsal step runs from the root: worst case, plan check, dry run", () => {
  const payer = solana.encodeBase58(PAYER);
  const recipient = solana.encodeBase58(RECIPIENT);

  const bound = solana.messageWorstCase(transferMessage(), { lamportsPerSignature: FEE });
  assert.ok(bound.status === "known");
  assert.equal(bound.payer, payer);
  assert.equal(bound.lamports, FEE + LAMPORTS);
  assert.deepEqual(bound.totals, { networkFee: FEE, priorityFee: 0n, amount: LAMPORTS, rent: 0n, declared: 0n });

  // The plan boundary, one lamport apart.
  assert.deepEqual(solana.compareWithPlan(bound, 5_007n), { verdict: "within", lamports: 5_007n, plan: 5_007n, headroom: 0n });
  const above = solana.compareWithPlan(bound, 5_006n);
  assert.ok(above.verdict === "refuse");
  assert.equal(above.code, "above-plan");

  const config = solana.simulationReadConfig([payer, recipient]);
  assert.equal(config.sigVerify, false);
  assert.deepEqual(config.accounts, { encoding: "base64", addresses: [payer, recipient] });

  const account = (lamports: number) => ({ lamports, owner: SYSTEM, executable: false, data: ["", "base64"] });
  const reply = {
    context: { slot: 41 },
    value: {
      err: null,
      logs: ["Program " + SYSTEM + " invoke [1]", "Program " + SYSTEM + " success"],
      unitsConsumed: 150,
      innerInstructions: [],
      accounts: [account(94_993), account(7)],
      preBalances: [100_000, 0, 1],
      postBalances: [94_993, 7, 1],
      fee: 5_000,
    },
  };
  const input: solana.SimulationReadInput = {
    reply,
    payer,
    instructions: [{ programId: SYSTEM, data: transferData() }],
    programs: [SYSTEM],
    accounts: config.accounts.addresses,
  };
  const record = solana.readSimulationDryRun(input);
  assert.deepEqual(record.reasons, []);
  assert.equal(record.disposition, "succeeded");
  assert.equal(record.evidence, solana.SIMULATED_NOT_PROOF);
  assert.equal(record.payer.label, solana.SIMULATED_NOT_PROOF);
  assert.deepEqual(record.programs, [SYSTEM]);
  // The simulated debit is exactly the bound here: a fee and a transfer, with nothing left open.
  assert.equal(record.payer.deltaLamports, -bound.lamports);
});

test("missing evidence stays a refusal through the root", () => {
  const payer = solana.encodeBase58(PAYER);
  const cut = solana.messageWorstCase(transferMessage().subarray(0, -1), { lamportsPerSignature: FEE });
  assert.ok(cut.status === "unknown");
  assert.equal(cut.payer, null);
  assert.deepEqual(cut.reasons.map((reason) => reason.code), ["malformed-message"]);
  // No plan is large enough for an unknown debit.
  const verdict = solana.compareWithPlan(cut, 2n ** 64n);
  assert.ok(verdict.verdict === "refuse");
  assert.equal(verdict.code, "unknown");

  const record = solana.readSimulationDryRun({
    reply: null,
    payer,
    instructions: [{ programId: SYSTEM, data: transferData() }],
    programs: [SYSTEM],
    accounts: [],
  });
  assert.equal(record.disposition, "stop");
  assert.equal(record.outcome, "unknown");
  assert.equal(record.programs, null);
  assert.equal(record.payer.deltaLamports, null);
});
