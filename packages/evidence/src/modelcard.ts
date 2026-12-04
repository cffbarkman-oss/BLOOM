/** Evaluation context, not accuracy estimates for an individual observation. */
export interface ModelCard {
  readonly detector: string;
  readonly labels: { readonly total: 282; readonly rug: 213; readonly unclear: 47; readonly survivor: 22 };
  readonly heldOutValidated: false;
  readonly calibrationReference: null;
  readonly caveats: readonly string[];
}

const LABELS = Object.freeze({ total: 282, rug: 213, unclear: 47, survivor: 22 } as const);
const CAVEATS = Object.freeze([
  "Historical rule-based labels, heavily skewed toward rug outcomes; not a representative sample.",
  "Held-out validation has not been established; exploratory checks do not establish validation.",
  "Of 235 decidable labels, 63 remain unscored; 27 early records have no usable time.",
  "Five source cohorts; blind human audit remains outstanding.",
  "The benchmark does not establish accuracy for each method. No calibrated outcome probability.",
]);

const METHODS = {
  "market-intel.assessRisk": "Weighted contributions across available inputs; not a calibrated outcome estimate.",
  "market-intel.buildHolderSnapshot": "A capped source and unresolved owners can limit the distribution.",
  "market-intel.fullHolders": "Scan omissions and decode failures can limit coverage.",
  "market-intel.analyseConcentration": "Depends on the source balance set, exclusions and supply denominator.",
  "market-intel.detectBundles": "Entry timing and funding are heuristic association signals.",
  "market-intel.WalletClusterer": "Transitive funding or co-signing does not establish a common person.",
  "market-intel.deriveTokenMetrics": "Indexed trades only; attribution depends on event payloads.",
  "market-intel.findLookalikes": "Text similarity does not establish common ownership or intent.",
  "market-intel.aggregateSentiment": "Lexicon and author-count heuristic, sensitive to sampling and language.",
  "market-intel.beliefSplit": "Participation counts, not a forecast.",
  "market-intel.findOriginPrograms": "History walk may stop before the earliest transaction.",
  "market-intel.launchRecords": "Reported past project outcomes only, limited to three.",
  "market-intel.buildDevProfile": "Aggregate history heuristics are not displayed by this package.",
  "market-intel.isCollapsed": "Rule over peak and current market cap; not an identity conclusion.",
  "market-intel.scorePost": "Lexicon hits are not a validated estimate of sentiment or outcomes.",
  "labels.record": "Source assertion; reported confidence is not an outcome probability.",
  "labels.resolve": "Selection by source confidence and recency; conflicts remain claims.",
  "labels.labelsFromLaunches": "Role claims depend on the supplied launch records.",
  "labels.labelsFromTrades": "Behavioral rules depend on the supplied trade records.",
  "eval.historicalLabel": "Historical classification, not a conclusion about present conditions.",
  "eval.labellingProgress": "Dataset counts, not detector performance.",
  "tokenpage.flow": "Flow summary depends on the supplied window and attribution.",
  "tokenpage.concentration": "Page summary, not an independent holder scan.",
  "tokenpage.risks": "Individual supplied concerns, not an overall rating.",
  "tokenpage.believeMarket": "Backend-reported values, capture-time context required.",
  "projection.developerHistory": "Explicit projected launch records for one address; coverage is not a complete history census.",
  "projection.launch": "Explicit synthetic launch observation, not a person attribution.",
  "projection.graduation": "Observed project stage only, not proof of reconciled settlement.",
  "lifecycle.recordedAbandonment": "Supplied lifecycle status, not an inference from inactivity.",
  "projection.lastActivity": "Last indexed activity, not proof of no later activity.",
  "projection.holderDistribution": "Account rows and exact mint-supply fractions; capped snapshots cannot establish a full distribution.",
  "projection.holderExclusion": "Caller-supplied account classification, not an inferred owner or identity.",
  "projection.holders.totalSupply": "Supplied mint denominator at the snapshot scope.",
  "projection.venueFacts": "Projected venue identity and swap-state observations are not proof of execution, liquidity protection or exit eligibility.",
  "developer.attributionClaim": "Caller assertion only; legal and attribution review outstanding (Q05).",
} as const;

export type Detector = keyof typeof METHODS;
export const MODEL_CARDS: Readonly<Record<Detector, ModelCard>> = Object.freeze(
  Object.fromEntries(Object.entries(METHODS).map(([detector, limitation]) => [detector, Object.freeze({
    detector, labels: LABELS, heldOutValidated: false as const, calibrationReference: null,
    caveats: Object.freeze([...CAVEATS, limitation]),
  })])) as Record<Detector, ModelCard>,
);

export function modelCardFor(method: string): ModelCard | null {
  return Object.hasOwn(MODEL_CARDS, method) ? MODEL_CARDS[method as Detector] : null;
}
