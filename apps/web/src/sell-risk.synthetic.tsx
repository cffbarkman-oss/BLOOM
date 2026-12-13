import type { VerdictDetail } from "@bark/simulate";

// A reference observation for the private preview. It has no project or wallet binding.
export const sellExample = {
  synthetic: true, profile: "test",
  verdict: "reverts", sellable: false, honeypot: "unattributed",
  reasons: ["sell simulation reverted for an unattributed reason with custom code 42"],
} as const;

// The classifier's own result type, read-only here.
type SellResult = Omit<VerdictDetail, "reasons"> & {readonly reasons: readonly string[]};

// The sentences are honeypotFactor's (@bark/simulate). They cannot be imported at run time:
// that package pulls node:crypto into the browser bundle through @bark/solana. The screen
// tests compare every rendered sentence with honeypotFactor's output.
export function SellRisk({result}: {result?: SellResult}) {
  if (result?.honeypot === "unattributed") {
    return <p><strong>High severity</strong> · the sell simulation reverted for an unattributed reason</p>;
  }
  if (result?.honeypot === true) return <p><strong>High severity</strong> · a sell of this size reverted in simulation</p>;
  // No result means no simulation ran. That is not the same as a simulation that failed.
  if (!result) return <p><strong>Sellability unknown</strong> · the sell path was not simulated</p>;
  if (result.verdict === "sellable" && result.sellable === true && result.honeypot === false) {
    return <p><strong>Low severity</strong> · a sell of this size simulated successfully; proceeds were not checked</p>;
  }
  if (result.verdict === "unknown" && result.sellable === false && result.honeypot === false) {
    return <p><strong>Sellability unknown</strong> · {"the sell path could not be simulated: " + result.reasons.join("; ")}</p>;
  }
  return <p><strong>Sellability unknown</strong> · the simulation result is inconsistent and was not used</p>;
}
