import type { LaunchRecord } from "@bark/market-intel";
import { evidence, mapInput, UNKNOWN_PROVENANCE, type Context, type Input } from "../evidence.js";

/** TODO(Q05): legal review of history collection/display; no wallet-to-human inference. */
export interface DeveloperHistoryScope {
  /** Omit the current token even if present in the source launch records. */
  readonly currentMint: string | null;
  /** Only launches created before this Unix second are prior projects. */
  readonly before: number;
}

export function adaptDeveloperHistory(
  input: Input<readonly LaunchRecord[]>, scope: DeveloperHistoryScope, context: Context = UNKNOWN_PROVENANCE,
) {
  if (!Number.isFinite(scope.before) || scope.before < 0) throw new RangeError("Invalid history cutoff");
  if (input.state !== "observed") return evidence("fact", "market-intel.launchRecords",
    mapInput(input, projectOutcomes), context);

  const candidates = input.value.filter(r => r.mint !== scope.currentMint);
  // Unknown creation time prevents us from choosing the three most recent.
  if (candidates.some(r => !Number.isFinite(r.createdAt) || r.createdAt < 0)) {
    return evidence("fact", "market-intel.launchRecords",
      { state: "unavailable" } as Input<ReturnType<typeof projectOutcomes>>, context);
  }
  const prior = candidates.filter(r => r.createdAt / 1000 < scope.before)
    // Match the projection history's locale-independent tie-break for opaque
    // identifiers; distinct strings need distinct positions in the ordering.
    .sort((a, b) => b.createdAt - a.createdAt || (a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0));

  // Duplicate records may disagree: the adapter cannot choose whose outcome is accurate.
  if (new Set(prior.map(r => r.mint)).size !== prior.length) {
    return evidence("fact", "market-intel.launchRecords",
      { state: "unavailable" } as Input<ReturnType<typeof projectOutcomes>>, context);
  }
  const latest = prior.slice(0, 3);
  // Coverage describes the displayed projects, not the unseen remainder of the source.
  const total = context.coverage.total;
  return evidence("fact", "market-intel.launchRecords", latest.length === 0
    ? { state: "unknown" } : { state: "observed", value: projectOutcomes(latest) }, {
    ...context, coverage: {
      examined: latest.length,
      total: total !== null && total >= prior.length ? total : null,
    },
  });
}

function projectOutcomes(records: readonly LaunchRecord[]) {
  return records.map(r => ({
    mint: r.mint,
    createdAt: r.createdAt / 1000,
    peakMarketCap: r.peakMarketCap,
    currentMarketCap: r.currentMarketCap,
    graduated: r.graduated ?? null,
    liquidityUsd: r.liquidityUsd ?? null,
  }));
}

/** TODO(Q05): legal review, authorization, provenance and retention of attribution claims. */
export interface WalletAttribution {
  readonly wallet: string;
  /** Caller-supplied opaque reference, not a discovered identity or display name. */
  readonly personReference: string;
  readonly reference: string;
}

/** Explicit claim only; association is not inherited from projects, clusters or label kinds. */
export function adaptWalletAttribution(input: Input<WalletAttribution>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("interpretation", "developer.attributionClaim", context.confidence === null
    && input.state === "observed" ? { state: "unknown" } : mapInput(input, r => ({
    wallet: r.wallet, personReference: r.personReference, reference: r.reference,
  })), context);
}
