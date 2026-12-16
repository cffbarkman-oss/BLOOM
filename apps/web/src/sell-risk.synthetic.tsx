import type { VerdictDetail } from "@bark/simulate";

// A reference observation for the private preview. It has no project or wallet binding.
export const sellExample = {
  synthetic: true, profile: "test",
  verdict: "reverts", sellable: false, honeypot: "unattributed",
  reasons: ["sell simulation reverted for an unattributed reason with custom code 42"],
} as const;

// The classifier's own result type, read-only here, one member per state.
type ReadOnlyReasons<D> = D extends unknown ? Omit<D, "reasons"> & {readonly reasons: readonly string[]} : never;
type SellResult = ReadOnlyReasons<VerdictDetail>;

// The sentences are honeypotFactor's (@bark/simulate). They cannot be imported at run time:
// that package pulls node:crypto into the browser bundle through @bark/solana. The screen
// tests compare every rendered sentence with honeypotFactor's output.
function ranSentence(slot: unknown): string {
  const known = typeof slot === "number" && Number.isSafeInteger(slot) && slot >= 0;
  return "the sell ran in simulation at " + (known ? "slot " + slot : "an unknown slot") + "; proceeds not checked";
}

export function SellRisk({result}: {result?: SellResult}) {
  // No result means no simulation ran. That is not the same as a simulation that failed.
  if (!result) return <p><strong>Sellability unknown</strong> · the sell path was not simulated</p>;
  // As honeypotFactor: any sign of a revert is high, and the attributed sentence needs both fields.
  const verdict: unknown = result.verdict;
  const honeypot: unknown = result.honeypot;
  if (verdict === "reverts" || honeypot === true || honeypot === "unattributed") {
    return verdict === "reverts" && honeypot === true
      ? <p><strong>High severity</strong> · a sell of this size reverted in simulation</p>
      : <p><strong>High severity</strong> · the sell simulation reverted for an unattributed reason</p>;
  }
  if (result.sellable === false && result.honeypot === null) {
    // Q28 A: a sell that ran has no rating until proceeds are checked. It states the fact only.
    if (result.verdict === "ran-proceeds-unchecked") return <p><strong>Sellability unknown</strong> · {ranSentence(result.slot)}</p>;
    if (result.verdict === "unknown") {
      const reasons: unknown = result.reasons;
      return <p><strong>Sellability unknown</strong> · {"the sell path could not be simulated: "
        + (Array.isArray(reasons) ? reasons.join("; ") : "no reason given")}</p>;
    }
  }
  return <p><strong>Sellability unknown</strong> · the simulation result is inconsistent and was not used</p>;
}
