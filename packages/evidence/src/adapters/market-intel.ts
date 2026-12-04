import type {
  RiskAssessment, HolderSnapshot, FullHolderSet, ConcentrationReport, BundleReport,
  WalletCluster, TokenMetrics, LookalikeMatch, SentimentSummary, BeliefSplit, OriginResult,
} from "@bark/market-intel";
import { evidence, mapInput, UNKNOWN_PROVENANCE, type Context, type Input } from "../evidence.js";

const contextOr = (context: Context, examined: number, partial: boolean): Context => ({
  ...context,
  coverage: {
    examined,
    total: context.coverage.total !== null &&
      (partial ? context.coverage.total > examined : context.coverage.total >= examined)
      ? context.coverage.total : null,
  },
});

/** A list of measured contributions, not the upstream overall score or level. */
export function adaptTokenRisk(input: Input<RiskAssessment>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("risk", "market-intel.assessRisk", mapInput(input, report => {
    // The aggregate creator-history rating is not a project outcome. Do not expose it.
    const allowed = ["holder-concentration", "bundled-entry", "liquidity", "holder-base", "age"];
    const factors = report.factors.filter(f => allowed.includes(f.id))
      .map(f => ({ id: f.id, severity: f.severity, weight: f.weight }));
    return factors.length ? factors : null;
  }), context);
}

export function adaptHolderSnapshot(input: Input<HolderSnapshot>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("fact", "market-intel.buildHolderSnapshot", mapInput(input, report => ({
    balances: report.balances.map(({ owner, amount, identity }) => ({ owner, amount, identity: identity ?? "owner" })),
    identity: report.identity,
    observedSupply: report.observedSupply,
    totalSupply: report.totalSupply,
    truncated: report.truncated,
    coveredAccounts: report.coveredAccounts,
  })), input.state === "observed"
    ? contextOr(context, input.value.coveredAccounts, input.value.truncated) : context);
}

export function adaptFullHolders(input: Input<FullHolderSet>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("fact", "market-intel.fullHolders", mapInput(input, report => ({
    holders: report.holders.map(({ owner, amount }) => ({ owner, amount })),
    identity: report.identity,
    observedSupply: report.observedSupply,
    totalSupply: report.totalSupply,
    accountsScanned: report.accountsScanned,
    skipped: report.skipped,
  })), input.state === "observed"
    ? contextOr(context, input.value.accountsScanned, input.value.skipped > 0) : context);
}

/** The report does not prove supply completeness; pass the originating snapshot when available. */
export function adaptConcentration(
  input: Input<ConcentrationReport>, context: Context = UNKNOWN_PROVENANCE,
  snapshot?: Pick<HolderSnapshot, "truncated" | "coveredAccounts">,
) {
  return evidence("interpretation", "market-intel.analyseConcentration", mapInput(input, report => ({
    holderCount: report.holderCount,
    identity: report.identity,
    snapshotSupply: report.snapshotSupply,
    observedSupply: report.observedSupply,
    denominatorSupply: report.totalSupply,
    top: report.top.map(({ owner, identity, amount, share }) => ({ owner, identity, amount, share })),
    topShares: report.topShares,
    hhi: report.hhi,
    effectiveHolders: report.effectiveHolders,
    gini: report.gini,
    whaleThreshold: report.whaleThreshold,
    whaleCount: report.whaleCount,
    truncated: snapshot?.truncated ?? null,
  })), snapshot ? contextOr(context, snapshot.coveredAccounts, snapshot.truncated) : context);
}

export function adaptBundles(input: Input<BundleReport>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("interpretation", "market-intel.detectBundles", mapInput(input, report => ({
    bundles: report.bundles.map(b => ({
      wallets: b.wallets, firstSlot: b.firstSlot, lastSlot: b.lastSlot,
      tokens: b.tokens, sol: b.sol, heuristicConfidence: b.confidence, reasons: b.reasons,
    })),
    bundledWallets: report.bundledWallets,
    bundledTokenShare: report.bundledTokenShare,
    largestBundle: report.largestBundle,
  })), context);
}

export function adaptFundingClusters(input: Input<readonly WalletCluster[]>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("interpretation", "market-intel.WalletClusterer", mapInput(input, clusters => clusters.map(c => ({
    id: c.id, wallets: c.wallets, funders: c.funders, fundingSourceCount: c.fundingSourceCount,
    // totalLamports defaults absent edge amounts to zero upstream; not an observation here.
  }))), context);
}

/** Indexed-trade activity only; not a balance census or cross-currency price/volume evidence. */
export function adaptTradeMetrics(input: Input<TokenMetrics>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("interpretation", "market-intel.deriveTokenMetrics", mapInput(input, m => ({
    mint: m.mint, trades: m.trades, buys: m.buys, sells: m.sells,
    reportedAttributed: m.attributed, reportedUnattributed: m.unattributed, uniqueTraders: m.uniqueTraders,
    amountIncomplete: m.amountIncomplete, firstTradeAt: m.firstTradeAt, lastTradeAt: m.lastTradeAt, orderUnknown: m.orderUnknown,
  })), context);
}

export function adaptLookalikes(input: Input<readonly LookalikeMatch[]>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("interpretation", "market-intel.findLookalikes", mapInput(input, matches => matches.map(m => ({
    candidateMint: m.candidate.mint, similarityScore: m.score, reasons: m.reasons,
  }))), context);
}

export function adaptSentiment(input: Input<SentimentSummary>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("interpretation", "market-intel.aggregateSentiment", mapInput(input, report =>
    report.authors === 0 ? null : {
      score: report.score, posts: report.posts, authors: report.authors,
      bullish: report.bullish, bearish: report.bearish,
    }), input.state === "observed" && input.value.authors > 0
      ? { ...context, confidence: { basis: "source-reported", score: input.value.confidence } } : context);
}

export function adaptBeliefSplit(input: Input<BeliefSplit>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("fact", "market-intel.beliefSplit", mapInput(input, r => ({
    believers: r.believers, doubters: r.doubters, total: r.total, beliefPct: r.beliefPct,
  })), context);
}

export function adaptOrigin(input: Input<OriginResult>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("fact", "market-intel.findOriginPrograms", mapInput(input, r => ({
    address: r.address, signaturesWalked: r.signaturesWalked, pages: r.pages,
    reachedEnd: r.reachedEnd, earliestSignature: r.earliestSignature,
    // Empty can be the result of a missing transaction, not proof of no programs.
    programs: r.programs.length ? r.programs : null,
  })), input.state === "observed"
    ? contextOr(context, input.value.signaturesWalked, !input.value.reachedEnd) : context);
}
