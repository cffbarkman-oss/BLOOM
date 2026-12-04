import { array, bool, choices, decimal, int, literal, nil, nonnegative, nullable, num, obj,
  pagination, positiveDecimal, query, ref, str, union, unknown, type WireRoute, type WireSchema } from "./wire-schema.js";

// These are observations, not authoritative prices, settlements or entitlement calculations.
const state = choices("observed", "unknown", "unavailable");
const commitment = choices("confirmed", "finalized");
const group = choices("new", "near-graduation", "graduated", "unknown");
const network = choices("simulation", "devnet", "localnet");
const marketSort = choices("recency", "volume", "holders", "graduationProgress");
const stamp = nullable(num);
const count = nullable(nonnegative);
const coverage = ref("ResearchCoverage");
const fraction = ref("ExactFraction");
const subject = ref("ResearchSubject");
const age = ref("MarketObservationAge");
const address = obj({ chain: str, address: str });
const auditReference = obj({ id: str, source: str, observedAt: str });
const delistReason = choices("owner-request", "listing-policy", "source-unavailable", "administrative");
const listingReason = choices("bark-origin-observed", "external-origin-observed", "origin-not-established", "configured-policy");
const listingStatus = choices("listed", "pending", "refused", "delisted");
const admission = obj({ state: choices("admitted", "pending", "refused"),
  reason: listingReason, evidenceReferences: array(auditReference) });
const publicAudit = { action: choices("admission", "delist"), at: str, reason: choices(
  "bark-origin-observed", "external-origin-observed", "origin-not-established", "configured-policy",
  "owner-request", "listing-policy", "source-unavailable", "administrative"), status: listingStatus };
const publicListing = obj({ status: listingStatus, admission, originState: state, delistReason: nullable(delistReason),
  history: array(obj(publicAudit)) });
const listingRecord = obj({ id: str, status: listingStatus, admission, originState: state,
  delistReason: nullable(delistReason), audit: obj({ ...publicAudit, actorId: str }), synthetic: literal(true) }, ["synthetic"]);

// Numeric Unix-second observation metadata here differs from launchpad ISO-text observations.
// Current providers produce only observations; absent evidence never carries a value.
export function researchEvidence(value: WireSchema): WireSchema {
  const metadata = {
    kind: choices("fact", "interpretation", "risk"), source: nullable(str), observedAt: stamp,
    method: str, coverage, modelCard: nullable(ref("ResearchModelCard")),
    // Intel's recursive freshness decorator adds this; market observations may omit it.
    freshness: ref("ResearchFreshness"),
  };
  return union(
    obj({ ...metadata, state: choices("unknown", "unavailable"), value: nil, confidence: nil }, ["freshness"]),
    obj({ ...metadata, state: literal("observed"), value, confidence: nullable(ref("ResearchConfidence")) }, ["freshness"]),
  );
}
const e = researchEvidence;
const maybeEvidence = ref("ResearchEvidence");
const labels = obj({ total: nonnegative, rug: nonnegative, unclear: nonnegative, survivor: nonnegative });
const modelMetric = obj({ value: nullable(num), interval: nullable(obj({ low: num, high: num })) });
const metrics = obj({
  matrix: obj({ truePositives: nonnegative, falsePositives: nonnegative, trueNegatives: nonnegative, falseNegatives: nonnegative }),
  precision: modelMetric, recall: modelMetric, specificity: modelMetric, balancedAccuracy: modelMetric,
});
const holdout = obj({ split: choices("temporal", "stratified"), threshold: nullable(num),
  thresholdStatus: choices("selected", "disabled", "unavailable"), metrics: nullable(metrics) });
const researchGrade = obj({
  dataQuality: obj({ observed: nonnegative, unknown: nonnegative, unavailable: nonnegative }),
  method: array(obj({ index: nonnegative, method: str, source: nullable(str) })),
  coverage: array(obj({ index: nonnegative, counts: coverage, extent: choices("complete", "partial", "unknown") })),
  freshness: array(obj({ index: nonnegative, observedAt: stamp, ageSeconds: stamp })),
});

const observedCount = e(num);
const observedString = e(str);
// These are legacy scalar base-unit fields: their identity comes from the enclosing
// token subject / quote mints, not an invented mint or decimals value.
const rawUnits: WireSchema = { ...decimal, description: "Exact integer base units; asset identity is supplied by the enclosing response or request. Decimals are not reported by this wire field." };
const observedUnits = e(rawUnits);
const listing = e(ref("PublicMarketListing"));
const rankingInputs = obj({ recency: observedCount, volume: observedCount, holders: observedCount, graduationProgress: observedCount });
const searchDocument = { id: str, name: observedString, symbol: observedString, address: e(address), rankingInputs };
const rankingAges = obj({ recency: age, volume: age, holders: age, graduationProgress: age });
const searchAges = { name: age, symbol: age, address: age, stage: age, rankingInputs: rankingAges };
const streamCoverage = obj({
  chain: str, commitment, window: obj({ from: nonnegative, to: nonnegative }), coverage: literal("partial"),
  gaps: array(obj({ from: nonnegative, to: nonnegative, status: literal("unknown"), coverage: literal("unknown"),
    source: nil, observedAt: nil, evidence: nil, commitment })), missingSlots: nonnegative,
});
const marketProjection = { listing, commitment, stage: observedString, group, streamCoverage: e(streamCoverage), projectionAge: age };
const chart = obj({
  interval: choices("1m", "5m", "15m", "1h", "4h", "1d"),
  candles: array(obj({ time: num, open: num, high: num, low: num, close: num,
    volumeBase: rawUnits, volumeQuote: rawUnits, trades: nonnegative, quoteMint: str, quoteDecimals: nullable(nonnegative) }, ["quoteMint", "quoteDecimals"])),
  markers: array(obj({ time: num, kind: choices("launch", "graduation", "fee-change", "reserve-release"),
    label: str, amount: rawUnits }, ["amount"])),
});
const history = e(array(e(obj({ id: str, blockTime: num, baseSize: rawUnits, quoteSize: rawUnits,
  price: observedCount, side: e(choices("buy", "sell")), pool: observedString }))));
const holderAccount = { address: str, owner: nullable(str), amount: rawUnits };
const holderSnapshot = obj({ snapshotReference: str, population: literal("token-accounts"), truncated: literal(true),
  accounts: array(obj(holderAccount)), observedSupply: rawUnits });
const quoteRequest = obj({ inputMint: str, outputMint: str, amount: positiveDecimal, network });
const routeStep = obj({ ammKey: str, label: str, inputMint: str, outputMint: str,
  inAmount: rawUnits, outAmount: rawUnits, percent: num, updateContextSlot: stamp });
const preview = obj({ kind: literal("route-quote-preview"), request: quoteRequest, state, coverage,
  quote: obj({ inAmount: observedUnits, outAmount: observedUnits, otherAmountThreshold: observedUnits,
    slippageBps: observedCount, priceImpactPct: observedCount, swapUsdValue: observedCount, contextSlot: observedCount,
    timeTaken: observedCount, routePlan: e(array(routeStep)) }),
  fees: obj({ feeBps: observedCount, feeMint: observedString, signatureFeeLamports: observedUnits,
    prioritizationFeeLamports: observedUnits, rentFeeLamports: observedUnits }),
  expiry: obj({ expiresAt: observedCount, lastValidBlockHeight: observedUnits }),
});
const exclusion = choices("curve", "pool", "burn", "team-vesting", "known-program-account");
const distribution = obj({
  snapshotReference: str, population: literal("token-accounts"), truncated: bool,
  accounts: array(obj({ ...holderAccount, share: nullable(fraction), exclusion: e(exclusion) })),
  observedSupply: rawUnits, totalSupply: observedUnits, observedShare: nullable(fraction),
  exclusions: array(obj({ classification: exclusion, examined: nonnegative, amount: rawUnits, share: nullable(fraction) })),
  remainingObservedAmount: rawUnits, remainingObservedShare: nullable(fraction),
});
const launchHistory = obj({ projectId: str, mint: str, createdAt: num,
  launch: e(obj({ creatorAddress: str, createdAt: num })), graduated: e(bool),
  abandoned: e(bool), lastObservedActivity: observedCount });
const intel = { synthetic: literal(true), chain: str, commitment, asOf: num,
  page: obj({ displayed: nonnegative, nextCursor: nullable(str) }) };

export const marketIntelSchemas: Record<string, WireSchema> = {
  ResearchCoverage: obj({ examined: count, total: count }),
  ResearchConfidence: union(obj({ basis: literal("source-reported"), score: { ...num, minimum: 0, maximum: 1 } }),
    obj({ basis: literal("heuristic"), level: choices("low", "medium", "high") })),
  ResearchFreshness: obj({ ageSeconds: stamp, limitSeconds: stamp, state: choices("unknown", "fresh", "stale") }),
  ResearchModelCard: obj({ detector: str, labels, heldOutValidated: literal(false), calibrationReference: nil,
    holdoutReport: nullable(obj({ date: str, reference: str })), holdoutResults: nullable(array(holdout)), caveats: array(str) }),
  // The bundle's individual methods supply heterogeneous, model-dependent values; the
  // common observation envelope is stable and never maps missing into a numeric zero.
  ResearchEvidence: e(unknown),
  ResearchSubject: union(obj({ kind: literal("token"), mint: str }), obj({ kind: literal("developer"), wallet: str })),
  ResearchBundle: obj({ subject, asOf: num, entries: array(maybeEvidence), grade: researchGrade }),
  ExactFraction: obj({ numerator: decimal, denominator: decimal }),
  MarketObservationAge: obj({ observedAt: stamp, asOf: stamp, ageSeconds: stamp, freshness: choices("unknown", "fresh", "stale"), limitSeconds: stamp }),
  PublicMarketListing: publicListing,
  MarketSearch: obj({ query: str, sort: marketSort,
    ordering: array(choices("exact-address", "selected-data-desc", "prefix", "approximate-prefix", "project-id-asc")),
    rankingInputs: array(marketSort), total: nonnegative,
    results: array(obj({ ...searchDocument, match: choices("exact-address", "prefix", "approximate-prefix", "browse"),
      ...marketProjection, fieldAges: obj(searchAges) })), state, coverage }),
  MarketProject: obj({ ...searchDocument, ...marketProjection, priceUsd: observedCount, liquidityUsd: observedCount,
    chart: e(chart), history, fieldAges: obj({ ...searchAges, priceUsd: age, liquidityUsd: age, chart: age, history: age }) }),
  MarketHolders: obj({ projectId: str, snapshot: e(holderSnapshot), totalSupply: observedUnits,
    supplyCoverage: e(fraction), holderCount: observedCount, listing, projectionAge: age,
    fieldAges: obj({ snapshot: age, totalSupply: age, supplyCoverage: age, holderCount: age }) }),
  MarketEvidence: obj({ projectId: str, state, coverage, bundle: nullable(ref("ResearchBundle")), listing, projectionAge: age }),
  MarketQuote: obj({ projectId: str, listing, state, coverage, preview: nullable(preview) }),
  MarketListingResult: obj({ record: listingRecord, history: array(listingRecord), state: literal("observed"), coverage }),
  IntelTokenEvidence: obj({ ...intel, bundle: ref("ResearchBundle") }),
  IntelDeveloperHistory: obj({ ...intel, subject: obj({ kind: literal("developer"), wallet: str }), history: e(array(launchHistory)) }),
  IntelTokenHolders: obj({ ...intel, subject: obj({ kind: literal("token"), mint: str }), holders: e(distribution) }),
};

const listingQuery = { sort: query(marketSort), limit: query({ ...int, minimum: 1, maximum: 200 }) };
const identifier = { ...str, minLength: 1, maxLength: 128 };
export const marketIntelWire: Record<string, WireRoute> = {
  "/market/discovery": { query: listingQuery, response: ref("MarketSearch") },
  "/market/search": { query: { ...listingQuery, q: query({ ...str, maxLength: 128 }) }, response: ref("MarketSearch") },
  "/market/projects/:projectId": { response: ref("MarketProject") },
  "/market/projects/:projectId/holders": { response: ref("MarketHolders") },
  "/market/projects/:projectId/evidence": { response: ref("MarketEvidence") },
  "/market/projects/:projectId/quote": { query: {
    inputMint: query(identifier, true), outputMint: query(identifier, true),
    amount: query({ ...positiveDecimal, maxLength: 128 }, true), network: query(network),
  }, response: ref("MarketQuote") },
  "/market/projects/:projectId/admission": { body: obj({}), bodyOptional: true, response: ref("MarketListingResult") },
  "/market/projects/:projectId/delist": { body: obj({ reason: delistReason }), response: ref("MarketListingResult") },
  "/intel/tokens/:mint/evidence": { query: pagination, response: ref("IntelTokenEvidence") },
  "/intel/creators/:address/history": { query: pagination, response: ref("IntelDeveloperHistory") },
  "/intel/tokens/:mint/holders": { query: pagination, response: ref("IntelTokenHolders") },
};
