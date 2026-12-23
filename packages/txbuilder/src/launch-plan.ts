/**
 * The launch write path, as an ordered plan.
 *
 * A launch is five instructions in a specific order, and the order is the safety property:
 *
 *   1. create the mint account
 *   2. initialize it with no freeze authority
 *   3. create the pool's token account
 *   4. mint the supply into it
 *   5. revoke the mint authority
 *
 * Revoking before minting would produce a token with no supply; minting after revoking is
 * impossible. So the plan is generated, never hand-assembled. assertPlanOrder enforces that: given
 * the params the user reviewed (required; it has no fallback), it regenerates the plan from them and
 * refuses any step, account, flag or data byte that differs, so an extra mint, a reordered step, a
 * changed authority or a substituted pool account cannot pass on matching labels or on a plan that
 * only agrees with itself.
 *
 * What this does not do: sign, serialize, or send. It also cannot include the Bark program's
 * create-launch instruction yet, because that discriminator does not exist until the program does -
 * pretending otherwise would be the one fabricated constant in an otherwise spec-derived file.
 */

import {
  ATA_PROGRAM,
  MINT_SIZE,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  createAccount,
  createAta,
  initializeMint,
  mintTo,
  pubkeyBytes,
  setAuthority,
  type Instruction,
} from "./instructions.js";

const U64_MAX = (1n << 64n) - 1n;
/** Programs the plan invokes. The system program is also the all-zero, unset key. */
const PLAN_PROGRAMS: readonly string[] = [SYSTEM_PROGRAM, TOKEN_PROGRAM, ATA_PROGRAM];

export interface LaunchPlanParams {
  payer: string;
  mint: string;
  /** Owner of the pool token account. */
  poolOwner: string;
  poolAta: string;
  totalSupply: bigint;
  decimals: number;
  /** Lamports of rent to fund the mint account. */
  mintRentLamports: bigint;
}

export interface PlanStep {
  label: "create-account" | "initialize-mint" | "create-ata" | "mint-supply" | "revoke-mint-authority";
  instruction: Instruction;
  note: string;
}

/** Refuses an amount that is not a bigint or that its u64 instruction field cannot hold. */
function requireU64(name: string, value: unknown): void {
  if (typeof value !== "bigint") {
    throw new Error(name + " must be a bigint, received " + typeof value);
  }
  if (value < 0n || value > U64_MAX) {
    throw new Error(name + " does not fit its instruction field: u64 out of range");
  }
}

/** Refuses an unusable account. The value is never echoed, because it could be a pasted secret key. */
function requireAccount(name: string, value: unknown): void {
  if (typeof value !== "string") {
    throw new Error(name + " must be a base58 public key, received " + typeof value);
  }
  if (value === "") {
    throw new Error(name + " is empty: expected a base58 public key");
  }
  try {
    pubkeyBytes(value);
  } catch {
    throw new Error(name + " is not a 32-byte base58 public key");
  }
  if (PLAN_PROGRAMS.includes(value)) {
    throw new Error(name + " is a program address, not a launch account");
  }
}

/**
 * Generates the plan, or refuses the params with an error that names the field at fault.
 *
 * Every field is checked before any instruction is encoded, because the encoders do not check the
 * accounts they only list. The mint must differ from the other three accounts. The payer may own
 * the pool, as it does in the localnet rehearsal.
 *
 * A pool token account equal to the payer or the pool owner still builds, so that assertPlanOrder
 * can name the step such a plan diverts. It refuses the plan even when every step matches the params.
 */
export function buildLaunchPlan(params: LaunchPlanParams): PlanStep[] {
  if (typeof params !== "object" || params === null) {
    throw new Error("a launch plan needs its params");
  }
  // Read once, so the values checked are the values encoded.
  const { payer, mint, poolOwner, poolAta, totalSupply, decimals, mintRentLamports } = params;

  if (typeof totalSupply === "bigint" && totalSupply <= 0n) {
    throw new Error("a launch needs a positive supply");
  }
  requireU64("totalSupply", totalSupply);
  requireU64("mintRentLamports", mintRentLamports);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 9) {
    throw new Error("decimals must be an integer within 0..9");
  }

  requireAccount("payer", payer);
  requireAccount("mint", mint);
  requireAccount("poolOwner", poolOwner);
  requireAccount("poolAta", poolAta);
  if (mint === payer) {
    throw new Error("the mint keypair must be separate from the payer");
  }
  if (mint === poolOwner || mint === poolAta) {
    throw new Error("the mint must be separate from the pool owner and the pool token account");
  }

  return [
    {
      label: "create-account",
      instruction: createAccount(payer, mint, mintRentLamports, BigInt(MINT_SIZE), "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
      note: "82 bytes, owned by the SPL Token program",
    },
    {
      label: "initialize-mint",
      instruction: initializeMint(mint, decimals, payer, null),
      note: "no freeze authority: a launch that can freeze holders is not a launch",
    },
    {
      label: "create-ata",
      instruction: createAta(payer, poolOwner, mint, poolAta),
      note: "the pool's token account",
    },
    {
      label: "mint-supply",
      instruction: mintTo(mint, poolAta, payer, totalSupply),
      note: "entire supply into the pool account, before any transfer is possible",
    },
    {
      label: "revoke-mint-authority",
      instruction: setAuthority(mint, payer, "mintTokens", null),
      note: "irreversible: after this, no one can mint, including Bark",
    },
  ];
}

/** Names the first field in which a step differs from the regenerated one, or returns null. */
function stepDifference(got: PlanStep, want: PlanStep): string | null {
  if (got.label !== want.label) return "expected " + want.label;
  if (got.note !== want.note) return "note";
  const ix = got.instruction as Instruction | null | undefined;
  if (ix == null) return "no instruction";
  if (ix.programId !== want.instruction.programId) return "program";
  if (!Array.isArray(ix.keys) || ix.keys.length !== want.instruction.keys.length) return "account count";
  for (const [k, meta] of want.instruction.keys.entries()) {
    const found = ix.keys[k];
    if (found?.pubkey !== meta.pubkey || found.isSigner !== meta.isSigner || found.isWritable !== meta.isWritable) {
      return "account " + k;
    }
  }
  if (!(ix.data instanceof Uint8Array) || ix.data.length !== want.instruction.data.length) return "data length";
  for (const [b, byte] of want.instruction.data.entries()) {
    if (ix.data[b] !== byte) return "data byte " + b;
  }
  return null;
}

/**
 * Throws unless the plan is exactly what buildLaunchPlan generates from the reviewed params.
 *
 * The params are required: missing, `undefined` or `null` throws before the plan is read. There is
 * no fallback that reads them back out of the plan, because a plan compared with itself passes
 * whatever payer, mint, pool owner, pool account, supply, decimals or rent it carries.
 *
 * The plan is regenerated from the params first. The label checks then name any step that is
 * missing, duplicated, unknown or out of place. They are not the guard, because labels are caller
 * data. Each step is then compared by label, note, program, every account meta and every data byte.
 */
export function assertPlanOrder(plan: PlanStep[], params: LaunchPlanParams): void {
  if (params === undefined || params === null) {
    throw new Error("assertPlanOrder needs the reviewed launch params; a plan checked against itself binds nothing");
  }
  let expected: PlanStep[];
  try {
    expected = buildLaunchPlan(params);
  } catch (error) {
    throw new Error("the plan cannot be regenerated: " + (error instanceof Error ? error.message : String(error)));
  }

  if (!Array.isArray(plan)) {
    throw new Error("the plan must be an array of steps");
  }
  const wanted = expected.map((step) => step.label);
  // entries() also visits the holes of a sparse array, which map and filter skip.
  for (const [index, step] of plan.entries()) {
    if (typeof step !== "object" || step === null) {
      throw new Error("step " + index + " is not a plan step");
    }
    if (!wanted.includes(step.label)) {
      const label = typeof step.label === "string" ? step.label.slice(0, 40) : typeof step.label;
      throw new Error("step " + index + " (" + label + ") is not in the regenerated plan");
    }
  }

  const labels = plan.map((step) => step.label);
  const faults: string[] = [];
  for (const label of wanted) {
    const count = labels.filter((found) => found === label).length;
    if (count === 0) faults.push("missing " + label);
    if (count > 1) faults.push("duplicated " + label);
  }
  if (faults.length > 0) {
    throw new Error("the plan has " + plan.length + " steps; a regenerated plan has " + expected.length
      + ", each once: " + faults.join(", "));
  }

  // Each label now appears exactly once, so only the order can still be wrong.
  const revokeAt = labels.indexOf("revoke-mint-authority");
  if (revokeAt < labels.indexOf("mint-supply")) {
    throw new Error("the mint authority cannot be revoked before the supply is minted");
  }
  if (revokeAt !== labels.length - 1) {
    throw new Error("revocation must be the final step, or the plan is not actually irreversible");
  }

  for (const [index, want] of expected.entries()) {
    const got = plan[index]!;
    const difference = stepDifference(got, want);
    if (difference !== null) {
      throw new Error("step " + index + " (" + got.label + ") differs from the regenerated plan: " + difference);
    }
  }

  // Last, so a substituted pool account is reported as the step it changed. An associated token
  // account has no private key, so it cannot be the signing payer, and it is never its own owner.
  // Compared from the regenerated create-ata step, so that params are never read twice.
  const [payer, poolAta, poolOwner] = expected[2]!.instruction.keys.map((meta) => meta.pubkey);
  if (poolAta === payer || poolAta === poolOwner) {
    throw new Error("the pool token account must be separate from the payer and the pool owner");
  }
}
