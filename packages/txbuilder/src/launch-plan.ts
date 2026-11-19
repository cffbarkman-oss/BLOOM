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
 * impossible. So the plan is generated, never hand-assembled, and the ordering is asserted.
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

/** Throws unless the revoke is last and minting happens before it. */
export function assertPlanOrder(plan: PlanStep[]): void {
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
}
