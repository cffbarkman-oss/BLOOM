import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import {
  MINT_SIZE,
  TOKEN_PROGRAM,
  createAccount,
  createAta,
  initializeMint,
  mintTo,
  pubkeyBytes,
  setAuthority,
  u64,
} from "../src/instructions.js";
import { assertPlanOrder, buildLaunchPlan, type PlanStep } from "../src/launch-plan.js";

const PAYER = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ATA = "So11111111111111111111111111111111111111112";

test("u64 encodes little-endian and refuses overflow", () => {
  assert.deepEqual(Array.from(u64(1n)), [1, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(Array.from(u64(258n)), [2, 1, 0, 0, 0, 0, 0, 0]);
  assert.throws(() => u64(-1n), /out of range/);
  assert.throws(() => u64(2n ** 64n), /out of range/);
});

test("public keys decode to 32 bytes and bad input is refused", () => {
  assert.equal(pubkeyBytes(PAYER).length, 32);
  assert.throws(() => pubkeyBytes("0OIl"), /invalid base58/);
});

test("createAccount encodes lamports, space and owner", () => {
  const ix = createAccount(PAYER, MINT, 1_000_000n, 82n, TOKEN_PROGRAM);
  assert.equal(ix.data[0], 0);
  assert.equal(ix.data.length, 4 + 8 + 8 + 32);
  assert.equal(ix.keys.length, 2);
  assert.equal(ix.keys[1]?.isSigner, true);
});

test("initializeMint encodes decimals and an absent freeze authority", () => {
  const ix = initializeMint(MINT, 6, PAYER, null);
  assert.equal(ix.data[0], 0);
  assert.equal(ix.data[1], 6);
  assert.equal(ix.data.length, 1 + 1 + 32 + 1);
  assert.equal(ix.data[34], 0);
  assert.throws(() => initializeMint(MINT, 10, PAYER, null), /0\.\.9/);
});

test("initializeMint with a freeze authority is longer by 32 bytes", () => {
  const withFreeze = initializeMint(MINT, 6, PAYER, PAYER);
  assert.equal(withFreeze.data[34], 1);
  assert.equal(withFreeze.data.length, 1 + 1 + 32 + 1 + 32);
});

test("revoking an authority encodes a null authority", () => {
  const ix = setAuthority(MINT, PAYER, "mintTokens", null);
  assert.equal(ix.data[0], 6);
  assert.equal(ix.data[1], 0);
  assert.equal(ix.data[2], 0);
  assert.equal(ix.data.length, 3);
  assert.equal(ix.keys[1]?.isSigner, true);
  // CLAUDE-execution-014: an unknown type used to encode as byte 0 (MintTokens) and revoke minting.
  for (const bogus of ["bogus", "", "toString", "constructor", 0, null, undefined]) {
    assert.throws(() => setAuthority(MINT, PAYER, bogus as never, null), /unknown authority type/);
  }
  assert.equal(setAuthority(MINT, PAYER, "closeAccount", PAYER).data[1], 3);
});

test("mintTo encodes the amount", () => {
  const ix = mintTo(MINT, ATA, PAYER, 1_000_000n);
  assert.equal(ix.data[0], 7);
  assert.equal(ix.data.length, 9);
  assert.equal(ix.keys.length, 3);
});

test("createAta lists the six accounts the program expects", () => {
  const ix = createAta(PAYER, PAYER, MINT, ATA);
  assert.equal(ix.keys.length, 6);
  assert.equal(ix.data.length, 0);
  assert.equal(ix.keys[5]?.pubkey, TOKEN_PROGRAM);
});

test("the launch plan is five steps in the safe order", () => {
  const params = { payer: PAYER, mint: MINT, poolOwner: PAYER, poolAta: ATA, totalSupply: 1_000_000_000n, decimals: 6, mintRentLamports: 1_461_600n };
  const plan = buildLaunchPlan(params);
  assert.equal(plan.length, 5);
  assert.equal(plan[0]?.label, "create-account");
  assert.equal(plan[4]?.label, "revoke-mint-authority");
  assert.equal(MINT_SIZE, 82);
  assert.doesNotThrow(() => assertPlanOrder(plan, params));
  // CLAUDE-execution-014: the plan must match the reviewed params, not just carry the right labels.
  assert.throws(() => assertPlanOrder(plan, { ...params, totalSupply: 1n }), /step 3 \(mint-supply\) differs/);
  assert.throws(() => assertPlanOrder(plan, { ...params, poolAta: PAYER }), /differs from the regenerated plan/);
  assert.throws(() => assertPlanOrder(plan, { ...params, decimals: 12 }), /cannot be regenerated/);
});

test("the plan refuses impossible parameters", () => {
  const base = { payer: PAYER, mint: MINT, poolOwner: PAYER, poolAta: ATA, totalSupply: 1n, decimals: 6, mintRentLamports: 1n };
  assert.throws(() => buildLaunchPlan({ ...base, totalSupply: 0n }), /positive supply/);
  assert.throws(() => buildLaunchPlan({ ...base, decimals: 12 }), /decimals/);
  assert.throws(() => buildLaunchPlan({ ...base, mint: PAYER }), /separate from the payer/);
});

test("a plan that revokes before minting is rejected", () => {
  const params = { payer: PAYER, mint: MINT, poolOwner: PAYER, poolAta: ATA, totalSupply: 1_000n, decimals: 6, mintRentLamports: 1n };
  const plan = buildLaunchPlan(params);
  const swapped: PlanStep[] = [plan[0]!, plan[1]!, plan[4]!, plan[3]!, plan[2]!];
  assert.throws(() => assertPlanOrder(swapped, params), /before the supply|final step/);

  // CLAUDE-execution-014: matching labels alone no longer pass. Each tampered plan keeps the
  // mint-before-revoke-last label order that the old label-only check accepted.
  const extraMint: PlanStep = { ...plan[3]!, instruction: mintTo(MINT, PAYER, PAYER, 1_000n) };
  const initBeforeCreate: PlanStep[] = [plan[1]!, plan[0]!, plan[2]!, plan[3]!, plan[4]!];
  const withFreeze: PlanStep = { ...plan[1]!, instruction: initializeMint(MINT, 6, PAYER, PAYER) };
  const otherRevoke: PlanStep = { ...plan[4]!, instruction: setAuthority(MINT, PAYER, "mintTokens", ATA) };
  const wrongSigner: PlanStep = {
    ...plan[3]!,
    instruction: { ...plan[3]!.instruction, keys: plan[3]!.instruction.keys.map((meta) => ({ ...meta, isSigner: false })) },
  };
  const relabelled: PlanStep = { ...plan[2]!, note: "anything" };
  for (const tampered of [
    [plan[0]!, plan[1]!, plan[2]!, plan[3]!, extraMint, plan[4]!],
    initBeforeCreate,
    [plan[0]!, withFreeze, plan[2]!, plan[3]!, plan[4]!],
    [plan[0]!, plan[1]!, plan[2]!, plan[3]!, otherRevoke],
    [plan[0]!, plan[1]!, plan[2]!, wrongSigner, plan[4]!],
    [plan[0]!, plan[1]!, relabelled, plan[3]!, plan[4]!],
    [plan[0]!, plan[1]!, plan[3]!, plan[4]!],
  ]) {
    assert.throws(() => assertPlanOrder(tampered, params), /regenerated plan|cannot be regenerated/);
  }
  assert.doesNotThrow(() => assertPlanOrder(plan, params));
});

test("AUD-104 refuses noncanonical public key widths", () => {
  for (const address of ["", "2".repeat(32), "1".repeat(33)]) assert.throws(() => pubkeyBytes(address));
  assert.deepEqual(pubkeyBytes("1".repeat(32)), new Uint8Array(32));
});

// prot-02b (rev-fable-pm-71-prot-02 H1 and round-0 nit 1). Wrapped in describe so the generated
// top-level test counts stay as they are.
describe("prot-02b: a plan is bound to the reviewed params", () => {
  const params = { payer: PAYER, mint: MINT, poolOwner: PAYER, poolAta: ATA, totalSupply: 1_000_000_000n, decimals: 6, mintRentLamports: 1_461_600n };
  const STRANGER = encodeBase58(new Uint8Array(32).fill(8));
  const STRANGER_ATA = encodeBase58(new Uint8Array(32).fill(9));

  test("missing, undefined or null params throw before the plan is read", () => {
    const plan = buildLaunchPlan(params);
    const check = assertPlanOrder as (plan: unknown, params?: unknown) => void;
    assert.throws(() => check(plan), /needs the reviewed launch params/);
    assert.throws(() => check(plan, undefined), /needs the reviewed launch params/);
    assert.throws(() => check(plan, null), /needs the reviewed launch params/);
    // The params refusal comes first, even for a plan that would fail every other check.
    assert.throws(() => check([], null), /needs the reviewed launch params/);
    assert.doesNotThrow(() => assertPlanOrder(plan, params));
  });

  test("a consistent plan with a substituted pool account is refused against the reviewed params", () => {
    // The stranger's plan is internally consistent: it passes against the params it was built from,
    // so a check of a plan against itself would accept it with the whole supply going to STRANGER.
    for (const substitute of [{ poolOwner: STRANGER, poolAta: STRANGER_ATA }, { poolAta: STRANGER_ATA }, { poolOwner: STRANGER }]) {
      const theirs = { ...params, ...substitute };
      const substituted = buildLaunchPlan(theirs);
      assert.doesNotThrow(() => assertPlanOrder(substituted, theirs));
      assert.throws(() => assertPlanOrder(substituted, params), /step 2 \(create-ata\) differs from the regenerated plan/);
      assert.throws(() => (assertPlanOrder as (plan: unknown) => void)(substituted), /needs the reviewed launch params/);
    }
  });

  test("a step with an extra account is refused", () => {
    const plan = buildLaunchPlan(params);
    const extra = { pubkey: STRANGER, isSigner: false, isWritable: true };
    plan.forEach((step, index) => {
      const widened: PlanStep = { ...step, instruction: { ...step.instruction, keys: [...step.instruction.keys, extra] } };
      const tampered = plan.map((original, at) => (at === index ? widened : original));
      assert.throws(
        () => assertPlanOrder(tampered, params),
        new RegExp("step " + index + " \\(" + step.label + "\\) differs from the regenerated plan"),
      );
    });
  });
});
