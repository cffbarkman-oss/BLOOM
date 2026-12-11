import type { TokenPage, FlowSummary, Concentration, BelieveCoinRecord, RiskFactor } from "@bark/tokenpage";
import { evidence, mapInput, UNKNOWN_PROVENANCE, type Context, type Input } from "../evidence.js";

/** Caller must attest these source observations; a page can contain default zeros. */
export function adaptFlow(input: Input<FlowSummary>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("interpretation", "tokenpage.flow", mapInput(input, f => ({
    lateBuyerNetLamports: f.lateBuyerNetLamports, earlyBuyerNetLamports: f.earlyBuyerNetLamports,
    topClusterVolumeBps: f.topClusterVolumeBps,
  })), context);
}

export function adaptPageConcentration(input: Input<Concentration>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("interpretation", "tokenpage.concentration", mapInput(input, c => ({
    holders: c.holders, top10Bps: c.top10Bps, hhi: c.hhi,
  })), context);
}

export function adaptPageRisks(input: Input<readonly RiskFactor[]>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("risk", "tokenpage.risks", mapInput(input, risks => {
    const factors = risks.filter(r => r.id !== "creator-history" && r.id !== "developer-history")
      .map(r => ({ id: r.id, severity: r.severity, reference: r.evidence ?? null }));
    return factors.length ? factors : null;
  }), context);
}

export type PageFieldContext = { state: "unknown" | "unavailable" } | { state: "observed"; context: Context };
export interface PageObservations {
  flow?: PageFieldContext;
  concentration?: PageFieldContext;
  risks?: PageFieldContext;
}

function pageField<T>(page: Input<TokenPage>, field: PageFieldContext | undefined, select: (p: TokenPage) => T): Input<T> {
  if (page.state !== "observed") return { state: page.state };
  return field?.state === "observed" ? { state: "observed", value: select(page.value) }
    : { state: field?.state ?? "unknown" };
}
function pageContext(field: PageFieldContext | undefined): Context {
  return field?.state === "observed" ? field.context : UNKNOWN_PROVENANCE;
}

/** Only explicitly observed fields are used; generatedAt is composition time, not measurement time. */
export function adaptTokenPage(page: Input<TokenPage>, observations: PageObservations = {}) {
  return {
    flow: adaptFlow(pageField(page, observations.flow, p => p.flow), pageContext(observations.flow)),
    concentration: adaptPageConcentration(pageField(page, observations.concentration, p => p.concentration), pageContext(observations.concentration)),
    risks: adaptPageRisks(pageField(page, observations.risks, p => p.risks), pageContext(observations.risks)),
  };
}

/** Backend-reported market measurements; nulls remain unknown, not zero. */
export function adaptBelieveMarket(input: Input<BelieveCoinRecord>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("interpretation", "tokenpage.believeMarket", mapInput(input, r => r.marketSummary === null ? null : ({
    mint: r.mint,
    market: {
      marketCapUsd: r.marketSummary.marketCapUsd, volume24hUsd: r.marketSummary.volume24hUsd,
      holders: r.marketSummary.holders, liquidityUsd: r.marketSummary.liquidityUsd,
      priceUsd: r.marketSummary.priceUsd, change24hPct: r.marketSummary.change24hPct,
    },
  })), context);
}
