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
 * impossible. So the plan is generated, never hand-assembled. assertPlanOrder enforces that: it
 * regenerates the plan and refuses any step, account, flag or data byte that differs, so an extra
 * mint, a reordered step or a changed authority cannot pass on matching labels alone.
 *
 * What this does not do: sign, serialize, or send. It also cannot include the Bark program's
 * create-launch instruction yet, because that discriminator does not exist until the program does -
 * pretending otherwise would be the one fabricated constant in an otherwise spec-derived file.
 */

import {
  MINT_SIZE,
  createAccount,
  createAta,
  initializeMint,
  mintTo,
  setAuthority,
  type Instruction,
} from "./instructions.js";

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

export function buildLaunchPlan(params: LaunchPlanParams): PlanStep[] {
  if (params.totalSupply <= 0n) {
    throw new Error("a launch needs a positive supply");
  }
  if (params.decimals > 9) {
    throw new Error("decimals above 9 are not supported by this builder");
  }
  if (params.payer === params.mint) {
    throw new Error("the mint keypair must be separate from the payer");
  }

  return [
    {
      label: "create-account",
      instruction: createAccount(params.payer, params.mint, params.mintRentLamports, BigInt(MINT_SIZE), "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
      note: "82 bytes, owned by the SPL Token program",
    },
    {
      label: "initialize-mint",
      instruction: initializeMint(params.mint, params.decimals, params.payer, null),
      note: "no freeze authority: a launch that can freeze holders is not a launch",
    },
    {
      label: "create-ata",
      instruction: createAta(params.payer, params.poolOwner, params.mint, params.poolAta),
      note: "the pool's token account",
    },
    {
      label: "mint-supply",
      instruction: mintTo(params.mint, params.poolAta, params.payer, params.totalSupply),
      note: "entire supply into the pool account, before any transfer is possible",
    },
    {
      label: "revoke-mint-authority",
      instruction: setAuthority(params.mint, params.payer, "mintTokens", null),
      note: "irreversible: after this, no one can mint, including Bark",
    },
  ];
}

/**
 * Throws unless the plan is exactly what buildLaunchPlan generates.
 *
 * The label checks below give the specific ordering errors. They are not the guard on their own:
 * labels are caller data. The plan is then regenerated and compared step by step - label, note,
 * program, every account meta and every data byte - and any difference is refused.
 *
 * Pass the params the user reviewed to bind the plan to them. Without params, they are read back
 * from the plan's own create-account, initialize-mint, create-ata and mint-supply steps, which
 * still proves the plan has the generated shape but not that it carries the reviewed values.
 */
export function assertPlanOrder(plan: PlanStep[], params?: LaunchPlanParams): void {
  const labels = plan.map((step) => step.label);
  const mintAt = labels.indexOf("mint-supply");
  const revokeAt = labels.indexOf("revoke-mint-authority");
  if (mintAt < 0 || revokeAt < 0) {
    throw new Error("a plan needs both a mint and a revoke");
  }
  if (revokeAt < mintAt) {
    throw new Error("the mint authority cannot be revoked before the supply is minted");
  }
  if (revokeAt !== labels.length - 1) {
    throw new Error("revocation must be the final step, or the plan is not actually irreversible");
  }

  let expected: PlanStep[];
  try {
    expected = buildLaunchPlan(params ?? paramsFromPlan(plan));
  } catch (error) {
    throw new Error("the plan cannot be regenerated: " + (error instanceof Error ? error.message : String(error)));
  }
  if (plan.length !== expected.length) {
    throw new Error("the plan has " + plan.length + " steps; a regenerated plan has " + expected.length);
  }
  expected.forEach((want, index) => {
    const got = plan[index]!;
    const ix = got.instruction as Instruction | undefined;
    const same = got.label === want.label
      && got.note === want.note
      && ix != null && Array.isArray(ix.keys)
      && ix.programId === want.instruction.programId
      && ix.keys.length === want.instruction.keys.length
      && want.instruction.keys.every((meta, k) =>
        ix.keys[k]?.pubkey === meta.pubkey && ix.keys[k]?.isSigner === meta.isSigner && ix.keys[k]?.isWritable === meta.isWritable)
      && ix.data instanceof Uint8Array
      && ix.data.length === want.instruction.data.length
      && want.instruction.data.every((byte, b) => ix.data[b] === byte);
    if (!same) {
      throw new Error("step " + index + " (" + String(got.label) + ") differs from the regenerated plan");
    }
  });
}

/** Reads the launch params back out of a plan's own steps; anything missing or short throws. */
function paramsFromPlan(plan: PlanStep[]): LaunchPlanParams {
  const step = (label: PlanStep["label"]): Instruction => {
    const found = plan.find((candidate) => candidate.label === label);
    if (!found) throw new Error("the plan has no " + label + " step");
    return found.instruction;
  };
  const u64At = (data: Uint8Array, offset: number): bigint =>
    new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset, true);
  const create = step("create-account");
  const ata = step("create-ata");
  return {
    payer: create.keys[0]!.pubkey,
    mint: create.keys[1]!.pubkey,
    poolOwner: ata.keys[2]!.pubkey,
    poolAta: ata.keys[1]!.pubkey,
    totalSupply: u64At(step("mint-supply").data, 1),
    decimals: step("initialize-mint").data[1]!,
    mintRentLamports: u64At(create.data, 4),
  };
}
