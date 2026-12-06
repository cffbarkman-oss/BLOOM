// A reference observation for the private preview. It has no project or wallet binding.
export const sellExample = {
  synthetic: true, profile: "test",
  verdict: "reverts", sellable: false, honeypot: "unattributed",
} as const;

type SellResult = {
  verdict: "reverts" | "sellable" | "unknown";
  sellable: boolean;
  honeypot: boolean | "unattributed";
};

export function SellRisk({result}: {result?: SellResult}) {
  if (result?.honeypot === "unattributed") {
    return <p><strong>High severity</strong> · the sell simulation reverted for an unattributed reason</p>;
  }
  if (result?.honeypot === true) return <p><strong>High severity</strong> · a sell of this size reverted in simulation</p>;
  if (result?.verdict === "sellable" && result.sellable === true && result.honeypot === false) {
    return <p>A sell of this size simulated successfully.</p>;
  }
  return <p>Sellability unknown.</p>;
}
