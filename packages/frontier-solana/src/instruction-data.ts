import { requireAssumption } from "@bark/frontier-gates/decisions";

import { checkPlannerOptions, type PlannerOptions } from "./conduct.js";

// IDL file hashes and MIT notice are recorded in docs/frontier/DEPENDENCIES.md.
// Internal data-only decoder. Mint identities, decimals, account privileges,
// fees paid, and actual receipts cannot be determined from these arguments.
const launchLab = "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6";
const cpmm = "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb";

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
