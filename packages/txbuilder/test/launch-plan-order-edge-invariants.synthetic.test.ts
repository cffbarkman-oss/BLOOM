import assert from "node:assert/strict";
import { test } from "node:test";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "../src/instructions.js";
import { assertPlanOrder, buildLaunchPlan, type LaunchPlanParams, type PlanStep } from "../src/launch-plan.js";

// Synthetic accounts with 31 leading zero bytes.
const zeros31 = "1".repeat(31);
const U64_MAX = (1n << 64n) - 1n;
const reviewed = Object.freeze<LaunchPlanParams>({
  payer: zeros31 + "2",
  mint: zeros31 + "3",
  poolOwner: zeros31 + "4",
  poolAta: zeros31 + "5",
  totalSupply: U64_MAX - 1n,
  mintRentLamports: (1n << 53n) + 1n,
  decimals: 9,
});

function rejectsField(field: keyof LaunchPlanParams, value: unknown, reason: string): void {
  assert.throws(() => buildLaunchPlan({ ...reviewed, [field]: value }), {
    name: "Error",
    message: field + " " + reason,
  });
}

test("launch requires params and primitive bigint amounts", () => {
  const build = buildLaunchPlan as (params?: unknown) => PlanStep[];
  assert.throws(() => build(), /a launch plan needs its params/);
  assert.throws(() => build(null), /a launch plan needs its params/);
  for (const field of ["totalSupply", "mintRentLamports"] as const) {
    for (const value of [undefined, null, 1, "1", Object(1n)]) {
      rejectsField(field, value, "must be a bigint, received " + typeof value);
    }
  }
});

test("supply must be positive and both amounts must fit u64", () => {
  for (const totalSupply of [-1n, 0n]) {
    assert.throws(() => buildLaunchPlan({ ...reviewed, totalSupply }), /a launch needs a positive supply/);
  }
  const range = "does not fit its instruction field: u64 out of range";
  rejectsField("mintRentLamports", -1n, range);
  for (const field of ["totalSupply", "mintRentLamports"] as const) {
    rejectsField(field, U64_MAX + 1n, range);
  }
});

test("the five reviewed steps preserve both u64 fields exactly", () => {
  for (const [totalSupply, mintRentLamports] of [
    [1n, 0n],
    [reviewed.totalSupply, reviewed.mintRentLamports],
    [U64_MAX, U64_MAX],
  ]) {
    const params = { ...reviewed, totalSupply, mintRentLamports };
    const plan = buildLaunchPlan(params);
    assert.deepEqual(plan.map(step => step.label), [
      "create-account", "initialize-mint", "create-ata", "mint-supply", "revoke-mint-authority",
    ]);
    // CreateAccount has a four-byte tag. MintTo has a one-byte tag.
    assert.equal(Buffer.from(plan[0].instruction.data).readBigUInt64LE(4), mintRentLamports);
    assert.equal(Buffer.from(plan[3].instruction.data).readBigUInt64LE(1), totalSupply);
    assertPlanOrder(plan, params);
  }
});

test("every account requires a primitive base58 key decoding to 32 bytes", () => {
  // Base58 5Q encodes 255 and 5R encodes 256. Each leading 1 contributes one zero byte.
  const zeros30 = "1".repeat(30);
  for (const field of ["payer", "mint", "poolOwner", "poolAta"] as const) {
    for (const key of [zeros30 + "5R", zeros31 + "5Q"]) {
      const params = { ...reviewed, [field]: key };
      assertPlanOrder(buildLaunchPlan(params), params);
    }
    for (const value of [undefined, null, 1, new Uint8Array(32), Object(reviewed[field])]) {
      rejectsField(field, value, "must be a base58 public key, received " + typeof value);
    }
    rejectsField(field, "", "is empty: expected a base58 public key");
    for (const key of [zeros30 + "5Q", zeros31 + "5R", zeros31 + "0"]) {
      rejectsField(field, key, "is not a 32-byte base58 public key");
    }
    for (const program of [SYSTEM_PROGRAM, TOKEN_PROGRAM, ATA_PROGRAM]) {
      rejectsField(field, program, "is a program address, not a launch account");
    }
  }
});

test("review rejects reordering, extra minting and missing revocation", () => {
  const [create, init, ata, mint, revoke] = buildLaunchPlan(reviewed);
  const check = (...steps: PlanStep[]) => assertPlanOrder(steps, reviewed);
  assert.throws(() => check(init, create, ata, mint, revoke), /step 0 .*expected create-account/);
  assert.throws(() => check(create, init, ata, revoke, mint), /cannot be revoked before the supply/);
  assert.throws(() => check(create, init, ata, mint, mint, revoke), /duplicated mint-supply/);
  assert.throws(() => check(create, init, ata, mint), /missing revoke-mint-authority/);
});

test("editing inputs by one unit invalidates review without changing prior steps", () => {
  for (const [field, mismatch] of [
    ["mintRentLamports", /step 0 \(create-account\).*data byte 4/],
    ["totalSupply", /step 3 \(mint-supply\).*data byte 1/],
  ] as const) {
    const params = { ...reviewed };
    const original = buildLaunchPlan(params);
    assert.deepEqual(params, reviewed);
    const snapshot = structuredClone(original);
    params[field] += 1n;
    const revised = buildLaunchPlan(params);
    assert.deepEqual(original, snapshot);
    assertPlanOrder(revised, params);
    assert.throws(() => assertPlanOrder(revised, reviewed), mismatch);
    assert.throws(() => assertPlanOrder(original, params), mismatch);
    assert.deepEqual(buildLaunchPlan(reviewed), snapshot);
  }
});

test("mutating a returned plan cannot corrupt sibling or future builds", () => {
  const edited = buildLaunchPlan(reviewed);
  const snapshot = structuredClone(edited);
  const sibling = buildLaunchPlan(reviewed);
  assert.deepEqual(sibling, snapshot);

  edited[4].instruction.keys[1].isSigner = false;
  assert.throws(() => assertPlanOrder(edited, reviewed), /step 4 \(revoke-mint-authority\).*account 1/);
  assert.deepEqual(sibling, snapshot);
  edited[4].instruction.keys[1].isSigner = true;

  edited[3].instruction.data[1] ^= 1;
  assert.throws(() => assertPlanOrder(edited, reviewed), /step 3 \(mint-supply\).*data byte 1/);
  edited[2].instruction.keys.pop();
  edited[1].note = "edited";
  edited.reverse();

  assert.deepEqual(sibling, snapshot);
  assert.deepEqual(buildLaunchPlan(reviewed), snapshot);
  assertPlanOrder(sibling, reviewed);
});
