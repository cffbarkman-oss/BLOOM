import type { PreferredResolution, TokenResolution } from "@bark/venues";
import { describeOverrides, describePolicy } from "@bark/venues";

const NL = String.fromCharCode(10);

export interface ResolutionView {
  symbol: string;
  mode: "policy" | "exact-chain";
  resolution: PreferredResolution | TokenResolution;
  capturedAt: string;
  /** Where the registry came from: live, or a cache with its age. Printed, never assumed. */
  source?: string;
}

/**
 * A resolution a reader can audit.
 *
 * The header carries the policy and the overrides because a chain choice means nothing without the
 * rule that produced it, and the alternatives are printed because a decision that hides its
 * runner-up is indistinguishable from a guess.
 */
export function renderResolution(view: ResolutionView): string {
  const lines = [
    "token " + view.symbol.toUpperCase(),
    "",
    "  mode      " + (view.mode === "policy" ? "policy" : "exact chain"),
    ...(view.source !== undefined ? ["  assets    " + view.source] : []),
    "  " + describePolicy(),
    "  " + describeOverrides(),
    "",
  ];
  const resolution = view.resolution;
  if (resolution.status === "found") {
    lines.push(
      "  chain     " + resolution.chain,
      "  contract  " + resolution.contractAddress,
      "  coingecko " + (resolution.coingeckoId ?? "not listed"),
    );
    if ("reason" in resolution) lines.push("  reason    " + resolution.reason);
    if ("alternatives" in resolution && resolution.alternatives.length > 0) {
      lines.push("  also on   " + resolution.alternatives.join(", "));
    }
  } else if (resolution.status === "ambiguous") {
    lines.push(
      "  chain     " + resolution.chain,
      "  ambiguous " + resolution.candidates.length + " contract(s) on this chain:",
    );
    for (const candidate of resolution.candidates) lines.push("              " + candidate);
  } else {
    lines.push("  missing   " + resolution.reason);
  }
  lines.push("", "  captured  " + view.capturedAt);
  return lines.join(NL);
}

/** Exit codes are part of the contract: found 0, missing 1, ambiguous 2. */
export function exitCodeFor(resolution: { status: string }): number {
  if (resolution.status === "found") return 0;
  if (resolution.status === "ambiguous") return 2;
  return 1;
}
