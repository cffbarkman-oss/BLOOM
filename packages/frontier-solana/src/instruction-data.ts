import { types } from "node:util";
import { requireAssumption } from "@bark/frontier-gates/decisions";

import { checkPlannerOptions, type PlannerOptions } from "./conduct.js";

// IDL file hashes and MIT notice are recorded in docs/frontier/DEPENDENCIES.md.
// Internal data-only decoder. Mint identities, decimals, account privileges,
// fees paid, and actual receipts cannot be determined from these arguments.
export const launchLab = "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6";
export const cpmm = "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb";

const layouts = [
  { program: launchLab, discriminator: "faea0d7bd59c13ec", action: "buy_exact_in" },
  { program: launchLab, discriminator: "9527de9bd37c981a", action: "sell_exact_in" },
  { program: cpmm, discriminator: "8fbe5adac41e33de", action: "swap_base_input" },
] as const;

export function decodeRaydiumArguments(program: string, data: Uint8Array, options?: PlannerOptions) {
  checkPlannerOptions(options);
  requireAssumption("ASSUME-Q01-CANDIDATE-PATHS");
  const tag = Buffer.from(data.subarray(0, 8)).toString("hex");
  const layout = layouts.find(candidate => candidate.program === program && candidate.discriminator === tag);
  if (!layout || data.byteLength !== (layout.program === launchLab ? 32 : 24)) {
    return { status: "unsupported" } as const;
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const fields = {
    status: "decoded" as const,
    qualification: "unqualified" as const,
    amountIn: view.getBigUint64(8, true),
    minimumAmountOut: view.getBigUint64(16, true),
  };
  if (layout.action === "swap_base_input") return { ...fields, action: layout.action };
  return { ...fields, action: layout.action, shareFeeRate: view.getBigUint64(24, true) };
}

const launchLabAccounts = [
  { role: "payer", signer: true, writable: true },
  { role: "authority", signer: false, writable: false },
  { role: "global_config", signer: false, writable: false },
  { role: "platform_config", signer: false, writable: false },
  { role: "pool_state", signer: false, writable: true },
  { role: "user_base_token", signer: false, writable: true },
  { role: "user_quote_token", signer: false, writable: true },
  { role: "base_vault", signer: false, writable: true },
  { role: "quote_vault", signer: false, writable: true },
  { role: "base_token_mint", signer: false, writable: false },
  { role: "quote_token_mint", signer: false, writable: false },
  { role: "base_token_program", signer: false, writable: false },
  { role: "quote_token_program", signer: false, writable: false },
  { role: "event_authority", signer: false, writable: false },
  { role: "program", signer: false, writable: false },
] as const;

const cpmmAccounts = [
  { role: "payer", signer: true, writable: false },
  { role: "authority", signer: false, writable: false },
  { role: "amm_config", signer: false, writable: false },
  { role: "pool_state", signer: false, writable: true },
  { role: "input_token_account", signer: false, writable: true },
  { role: "output_token_account", signer: false, writable: true },
  { role: "input_vault", signer: false, writable: true },
  { role: "output_vault", signer: false, writable: true },
  { role: "input_token_program", signer: false, writable: false },
  { role: "output_token_program", signer: false, writable: false },
  { role: "input_token_mint", signer: false, writable: false },
  { role: "output_token_mint", signer: false, writable: false },
  { role: "observation_state", signer: false, writable: true },
] as const;

type LaunchAction = "buy_exact_in" | "sell_exact_in";
type Action = LaunchAction | "swap_base_input";
type FixedRole = typeof launchLabAccounts[number] | typeof cpmmAccounts[number];
type AccountIndices<T extends FixedRole> = Readonly<Record<T["role"], number>>;
type SwapArgs = { readonly amountIn: bigint; readonly minimumAmountOut: bigint };
type TradeArgs = SwapArgs & { readonly shareFeeRate: bigint };

function validIndex(value: number) {
  return Number.isInteger(value) && value >= 0 && value <= 255;
}

export function decodeRaydiumInstruction(program: string, data: Uint8Array, accountIndices: readonly number[]) {
  const args = decodeRaydiumArguments(program, data);
  if (args.status === "unsupported") return args;
  const roles = args.action === "swap_base_input" ? cpmmAccounts : launchLabAccounts;
  if (accountIndices.length < roles.length || !Array.from(accountIndices).every(validIndex)) {
    return { status: "unsupported" } as const;
  }
  return { ...args, fixedAccounts: roles.map((role, position) => ({ ...role, position, accountIndex: accountIndices[position] })),
    remainingAccounts: accountIndices.slice(roles.length).map((accountIndex, index) => ({ position: roles.length + index, accountIndex })) };
}

// A description of message indices and expected IDL privileges only. It has
// neither instruction bytes nor resolved account metas for a message compiler.
export interface UnqualifiedPartialPlan {
  readonly state: "unqualified-partial";
  readonly action: Action;
  readonly args: SwapArgs | TradeArgs;
  readonly fixedAccounts: readonly { readonly role: FixedRole["role"]; readonly signer: boolean; readonly writable: boolean; readonly position: number; readonly accountIndex: number }[];
  readonly missing: readonly ("incomplete-account-list" | "g7-binding")[];
}

function fixedPlan<K extends FixedRole["role"]>(action: Action, roles: readonly { role: K; signer: boolean; writable: boolean }[], indices: Readonly<Record<K, number>>,
  args: SwapArgs | TradeArgs): UnqualifiedPartialPlan {
  requireAssumption("ASSUME-Q01-CANDIDATE-PATHS");
  for (const value of Object.values(args)) {
    if (typeof value !== "bigint" || value < 0n || value > 0xffffffffffffffffn) throw RangeError("Expected u64 argument");
  }
  const fixedAccounts = roles.map((role, position) => {
    const accountIndex = indices[role.role];
    if (!validIndex(accountIndex)) throw RangeError("Expected fixed account index for " + role.role);
    return { ...role, position, accountIndex };
  });
  return { state: "unqualified-partial", action, args, fixedAccounts,
    missing: action === "swap_base_input" ? ["g7-binding"] : ["incomplete-account-list", "g7-binding"] };
}

export function planLaunchLabTrade(action: LaunchAction, indices: AccountIndices<typeof launchLabAccounts[number]>,
  { amountIn, minimumAmountOut, shareFeeRate }: TradeArgs) {
  if (action !== "buy_exact_in" && action !== "sell_exact_in") throw Error("Unsupported LaunchLab action");
  return fixedPlan(action, launchLabAccounts, indices, { amountIn, minimumAmountOut, shareFeeRate });
}

export function planCpmmBaseInputSwap(indices: AccountIndices<typeof cpmmAccounts[number]>, { amountIn, minimumAmountOut }: SwapArgs) {
  return fixedPlan("swap_base_input", cpmmAccounts, indices, { amountIn, minimumAmountOut });
}

const swaps = new Map([
  ["faea0d7bd59c13ec", "buy_exact_in"], ["9527de9bd37c981a", "sell_exact_in"],
  ["18d3742869039938", "buy_exact_out"], ["5fc8472208090ba6", "sell_exact_out"],
]);

export function inspectLaunchSwap(program: string, data: Uint8Array, indices: readonly number[]) {
  requireAssumption("ASSUME-Q01-CANDIDATE-PATHS");
  if (program !== launchLab || !types.isUint8Array(data) || data.length !== 32) return { status: "unsupported" } as const;
  // Copy the view without consulting valueOf. Check its real length too.
  const bytes = Buffer.copyBytesFrom(data);
  if (bytes.length !== 32) return { status: "unsupported" } as const;
  const action = swaps.get(bytes.subarray(0, 8).toString("hex"));
  if (!action) return { status: "unsupported" } as const;
  const shareFeeRate = bytes.readBigUInt64LE(24);
  const roles = [
    ...launchLabAccounts.map(account => account.role), ...(shareFeeRate ? ["share_fee_receiver"] : []),
    "system_program", "platform_fee_vault", "creator_fee_vault",
  ];
  if (indices.length !== roles.length || !Array.from(indices).every(i => Number.isInteger(i) && i >= 0 && i <= 255)) {
    return { status: "unsupported" } as const;
  }
  const amount = bytes.readBigUInt64LE(8), limit = bytes.readBigUInt64LE(16);
  const amounts = action.endsWith("_in") ? { amountIn: amount, minimumAmountOut: limit } : { amountOut: amount, maximumAmountIn: limit };
  return { status: "documented", verification: "unverified", action, amounts, shareFeeRate,
    accounts: roles.map((role, position) => ({ role, position, accountIndex: indices[position] })) } as const;
}
