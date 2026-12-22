import { createEvidenceBundle, evidence, type Context } from "@bark/evidence";
import type { CanonicalTokenId, EvidenceReference } from "@bark/project";
import { holderFact, observed, type FixtureEvent } from "@bark/projection";
import type { AdmissionSubject, RankingInputs, RouteQuoteRequest, SearchDocument, VenueQuoteObservation } from "../../src/index.js";

export const synthetic = {
  "synthetic": true,
  projectId: "alpha-project",
  actor: "synthetic-admin",
  reviewAt: "2026-01-01T00:00:00.000Z",
  secondReviewAt: "2026-01-02T00:00:00.000Z",
  delistedAt: "2026-01-03T00:00:00.000Z",
  asOf: 1_800_000_000,
  ref: { id: "synthetic-launch-ref", source: "synthetic-origin-feed", observedAt: "2026-01-01T00:00:00.000Z" } satisfies EvidenceReference,
  context: {
    source: "synthetic-market-feed", observedAt: 1_799_999_900,
    coverage: { examined: 3, total: 10 }, confidence: null,
  } satisfies Context,
  request: { inputMint: "SyntheticInput", outputMint: "SyntheticOutput", amount: 9_007_199_254_740_993n,
    network: "simulation" } satisfies RouteQuoteRequest,
} as const;

export const tools = { evidence, createEvidenceBundle };
export const fact = <T>(value: T) => evidence("fact", "synthetic.fact", { state: "observed", value }, synthetic.context);
export const missing = <T>(state: "unknown" | "unavailable" = "unknown") =>
  evidence<T>("fact", "synthetic.fact", { state });
/** Graduation progress whose evidence method names its basis. Only the
 * default basis, `quote-raised`, ranks when sorting by graduation progress. */
export const progress = (value: number, method = "quote-raised") =>
  evidence("fact", method, { state: "observed", value }, synthetic.context);
export const subject = (origin: AdmissionSubject["origin"]): AdmissionSubject => ({
  projectId: synthetic.projectId, origin,
});

const rank = (recency: number, volume: number, holders: number, graduationProgress: number): RankingInputs => ({
  recency: fact(recency), volume: fact(volume), holders: fact(holders), graduationProgress: progress(graduationProgress),
});
const doc = (id: string, name: string, symbol: string, address: string, rankingInputs: RankingInputs): SearchDocument => ({
  id, name: fact(name), symbol: fact(symbol), address: fact<CanonicalTokenId>({ chain: "simulation", address }),
  rankingInputs,
});

export function searchDocuments(): SearchDocument[] {
  return [
    doc("alpha-project", "Alpha Orchard", "ALP", "MintAlpha", rank(40, 1, 30, 10)),
    doc("bravo-project", "MintAlpha Garden", "MAG", "MintBravo", rank(30, 40, 10, 20)),
    doc("charlie-project", "Charlie Valley", "CHV", "MintCharlie", rank(20, 30, 40, 50)),
    doc("delta-project", "Delta Meadow", "DLM", "MintDelta", rank(0, 0, 0, 0)),
    doc("end-project", "End Ridge", "END", "MintEnd", {
      recency: missing(), volume: missing("unavailable"), holders: missing(), graduationProgress: missing("unavailable"),
    }),
  ];
}

export const holderEvent: FixtureEvent = {
  "synthetic": true, id: "synthetic-holder-signature:0", signature: "synthetic-holder-signature", slot: 1, index: 0,
  blockTime: synthetic.context.observedAt, kind: "liquidity", source: "bark",
  projectId: synthetic.projectId, chain: "simulation", mint: "MintAlpha",
  programId: "SyntheticProgram", commitment: "confirmed",
  observedAt: new Date(synthetic.context.observedAt * 1000).toISOString(),
  payload: {
    type: "holders", snapshotReference: "synthetic-snapshot",
    accounts: [
      { address: "SyntheticAccountA", amount: "9007199254740993", owner: "SyntheticOwnerA" },
      { address: "SyntheticAccountB", amount: "7" },
    ],
    totalSupply: "9007199254741010",
  },
};

export function holderObservation() {
  if (holderEvent.payload.type !== "holders") throw new Error("Invalid synthetic fixture");
  return observed(holderEvent, holderFact(holderEvent, holderEvent.payload), "truncated");
}

export function quoteObservation(): VenueQuoteObservation {
  // Extraneous provider fields test that only the named read-only observations
  // reach responses. The opaque values are inert, not transaction/key material.
  const step = {
    ammKey: "SyntheticPool", label: "SyntheticVenue", inputMint: synthetic.request.inputMint,
    outputMint: synthetic.request.outputMint, inAmount: synthetic.request.amount, outAmount: 876_543_210n,
    percent: 100, updateContextSlot: null,
    safe: true, verified: true, trusted: true, creator: 11n, restrictedSupport: 12n,
  };
  const fees = {
    feeBps: 0, feeMint: synthetic.request.inputMint,
    signatureFeeLamports: 17n, prioritizationFeeLamports: 9_007_199_254_740_995n,
    creator: 11n, restrictedSupport: 12n, creatorBps: 4, restrictedSupportBps: 5,
  };
  const quote = {
    inAmount: synthetic.request.amount, outAmount: 876_543_210n,
    slippageBps: 37, swapUsdValue: null, priceImpactPct: -0.01,
    routePlan: [step], transaction: "omitted-inert-field",
  };
  return {
    state: "observed", context: synthetic.context,
    value: {
      request: { ...synthetic.request }, quote, fees,
      // Source values intentionally do not imply validity at the observation clock.
      expiry: { expiresAt: synthetic.context.observedAt - 1, lastValidBlockHeight: 9_007_199_254_740_999n },
    },
  };
}
