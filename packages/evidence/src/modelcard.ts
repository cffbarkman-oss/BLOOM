import { readFileSync } from "node:fs";

/** Evaluation context, not accuracy estimates for an individual observation. */
export interface ModelCardLabelCounts {
  readonly total: number;
  readonly rug: number;
  readonly unclear: number;
  readonly survivor: number;
}

export interface ModelCardMetric {
  readonly value: number | null;
  readonly interval: { readonly low: number; readonly high: number } | null;
}

export interface ModelCardHoldoutResult {
  readonly split: "temporal" | "stratified";
  readonly threshold: number | null;
  readonly thresholdStatus: "selected" | "disabled" | "unavailable";
  readonly metrics: {
    readonly matrix: {
      readonly truePositives: number;
      readonly falsePositives: number;
      readonly trueNegatives: number;
      readonly falseNegatives: number;
    };
    readonly precision: ModelCardMetric;
    readonly recall: ModelCardMetric;
    readonly specificity: ModelCardMetric;
    readonly balancedAccuracy: ModelCardMetric;
  } | null;
}

type HoldoutDetector = "share" | "owners" | "union";
type HoldoutSplit = ModelCardHoldoutResult["split"];

export interface ModelCardHoldoutReport {
  readonly date: string;
  readonly reference: string;
  readonly labels: ModelCardLabelCounts;
  readonly byDetector: Readonly<Record<HoldoutDetector, readonly ModelCardHoldoutResult[]>>;
}

export interface ModelCard {
  readonly detector: string;
  readonly labels: ModelCardLabelCounts;
  /** The historical exercise does not establish prospective validation. */
  readonly heldOutValidated: false;
  readonly calibrationReference: null;
  readonly holdoutReport: { readonly date: string; readonly reference: string } | null;
  /** Only exact method matches receive results; unavailable splits have null metrics. */
  readonly holdoutResults: readonly ModelCardHoldoutResult[] | null;
  readonly caveats: readonly string[];
}

// The original benchmark snapshot remains known context even without the report asset.
const LABELS = Object.freeze({ total: 282, rug: 213, unclear: 47, survivor: 22 } as const);
const CAVEATS = Object.freeze([
  "Historical rule-based labels, heavily skewed toward rug outcomes; not a representative sample.",
  "Held-out validation has not been established; exploratory checks do not establish validation.",
  "At the earlier matrix checkpoint, 63 of 235 decidable labels remained unscored and 27 early records lacked capture time.",
  "Five source cohorts; blind human audit remains outstanding.",
  "The benchmark does not establish accuracy for each method. No calibrated outcome probability.",
]);

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError("Invalid holdout record");
  return value as Record<string, unknown>;
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new TypeError("Invalid holdout count");
  return value;
}

function unit(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new TypeError("Invalid holdout proportion");
  }
  return value;
}

function metric(value: unknown, expected: number | null): ModelCardMetric {
  const entry = record(value);
  if (expected === null) {
    if (entry.value !== null || entry.interval !== null) throw new TypeError("Undefined holdout metric must be null");
    return Object.freeze({ value: null, interval: null });
  }
  const point = unit(entry.value);
  const bounds = record(entry.interval);
  const low = unit(bounds.low);
  const high = unit(bounds.high);
  if (low >= high || low > point || point > high || Math.abs(point - expected) > 1e-9) {
    throw new TypeError("Inconsistent holdout interval or estimate");
  }
  return Object.freeze({ value: point, interval: Object.freeze({ low, high }) });
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function resultFor(value: unknown, split: HoldoutSplit, labels: ModelCardLabelCounts,
  scored: ModelCardLabelCounts | null): ModelCardHoldoutResult {
  const result = record(value);
  const thresholdStatus = result.thresholdStatus;
  if (thresholdStatus !== "selected" && thresholdStatus !== "disabled" && thresholdStatus !== "unavailable") {
    throw new TypeError("Invalid holdout threshold status");
  }
  const threshold = thresholdStatus === "selected" ? unit(result.threshold) : null;
  if (threshold === null && result.threshold !== null) throw new TypeError("Inconsistent holdout threshold");
  if (result.metrics === null) {
    if (thresholdStatus !== "unavailable") throw new TypeError("Training decision requires metrics");
    return Object.freeze({ split, threshold, thresholdStatus, metrics: null });
  }
  if (thresholdStatus === "unavailable") throw new TypeError("Metrics require a training decision");
  const metrics = record(result.metrics);
  const matrix = record(metrics.matrix);
  const tp = count(matrix.truePositives);
  const fp = count(matrix.falsePositives);
  const tn = count(matrix.trueNegatives);
  const fn = count(matrix.falseNegatives);
  if (tp + fn > labels.rug || tn + fp > labels.survivor || (thresholdStatus === "disabled" && tp + fp > 0)) {
    throw new TypeError("Inconsistent holdout confusion matrix");
  }
  if (scored !== null && (tp + fn !== scored.rug || tn + fp !== scored.survivor)) {
    throw new TypeError("Inconsistent scored test coverage");
  }
  const recall = ratio(tp, tp + fn);
  const specificity = ratio(tn, tn + fp);
  return Object.freeze({
    split, threshold, thresholdStatus,
    metrics: Object.freeze({
      matrix: Object.freeze({ truePositives: tp, falsePositives: fp, trueNegatives: tn, falseNegatives: fn }),
      precision: metric(metrics.precision, ratio(tp, tp + fp)),
      recall: metric(metrics.recall, recall),
      specificity: metric(metrics.specificity, specificity),
      balancedAccuracy: metric(metrics.balancedAccuracy, recall === null || specificity === null
        ? null : (recall + specificity) / 2),
    }),
  });
}

/** Only validated aggregate fields are copied out. A missing interval invalidates the report,
 * rather than allowing a point estimate to escape without its uncertainty. */
export function parseModelCardHoldoutReport(value: unknown): ModelCardHoldoutReport | null {
  try {
    const report = record(value);
    const date = report.reportDate;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)
        || new Date(date + "T00:00:00Z").toISOString().slice(0, 10) !== date) return null;
    const raw = record(report.labels);
    const labels = Object.freeze({
      total: count(raw.total), rug: count(raw.rug), unclear: count(raw.unclear), survivor: count(raw.survivor),
    });
    if (labels.rug + labels.unclear + labels.survivor !== labels.total) return null;
    const splits = record(report.splits);
    const byDetector: Record<HoldoutDetector, ModelCardHoldoutResult[]> = { share: [], owners: [], union: [] };
    for (const split of ["temporal", "stratified"] as const) {
      const partition = record(splits[split]);
      // Reduced aggregate inputs need not include coverage. When declared,
      // the scored binary test population must match every measured matrix.
      let scored: ModelCardLabelCounts | null = null;
      if (Object.hasOwn(partition, "test")) {
        const coverage = record(record(partition.test).scored);
        scored = { total: count(coverage.total), rug: count(coverage.rug),
          unclear: count(coverage.unclear), survivor: count(coverage.survivor) };
        if (scored.unclear !== 0 || scored.total !== scored.rug + scored.survivor
            || scored.rug > labels.rug || scored.survivor > labels.survivor) return null;
      }
      const rows = partition.detectors;
      if (!Array.isArray(rows)) return null;
      const seen = new Set<HoldoutDetector>();
      for (const row of rows) {
        const id = record(row).id;
        if (id !== "share" && id !== "owners" && id !== "union") return null;
        if (seen.has(id)) return null;
        seen.add(id);
        byDetector[id].push(resultFor(row, split, labels, scored));
      }
      // Absence of a method's row is unavailability, not a zero metric.
      for (const id of ["share", "owners", "union"] as const) {
        if (!seen.has(id)) byDetector[id].push(Object.freeze({
          split, threshold: null, thresholdStatus: "unavailable", metrics: null,
        }));
      }
    }
    return Object.freeze({
      date, reference: "docs/eval/holdout-" + date + ".md", labels,
      byDetector: Object.freeze({
        share: Object.freeze(byDetector.share),
        owners: Object.freeze(byDetector.owners),
        union: Object.freeze(byDetector.union),
      }),
    });
  } catch {
    return null;
  }
}

/** Module-relative so evidence clients need not run from the workspace's root.
 * A packaged module without the repository report does not invent results. */
export function readModelCardHoldoutReport(
  path: URL = new URL("../../../../docs/eval/holdout-latest.json", import.meta.url),
): ModelCardHoldoutReport | null {
  try {
    return parseModelCardHoldoutReport(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
}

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
  "eval.holderShare": "Historical top-ten-owner concentration signal; the exercise does not evaluate the full holder analysis.",
  "eval.holderOwnerCount": "Historical low-owner-count signal from the cached holder scan.",
  "eval.holderUnion": "Historical union of holder rules; not the composite market-intel risk assessment.",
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
const HOLDOUT_METHODS: Partial<Record<Detector, HoldoutDetector>> = {
  "eval.holderShare": "share",
  "eval.holderOwnerCount": "owners",
  "eval.holderUnion": "union",
};

const REPORT = readModelCardHoldoutReport();
const REPORT_REFERENCE = REPORT === null ? null : Object.freeze({ date: REPORT.date, reference: REPORT.reference });
const HOLDOUT_CAVEATS = Object.freeze([
  "Not a production accuracy claim: the stratified exercise is retrospective, not launch-time prediction.",
  "The cached holder signals lack per-observation timing; prior exploratory checks used the full labelled set.",
  "Nominal 95% Wilson intervals (Bonferroni simultaneous component bounds for balanced accuracy); selection and coverage bias remain.",
]);

export const MODEL_CARDS: Readonly<Record<Detector, ModelCard>> = Object.freeze(
  Object.fromEntries(Object.entries(METHODS).map(([detector, limitation]) => {
    const id = HOLDOUT_METHODS[detector as Detector];
    const holdoutResults = REPORT !== null && id !== undefined ? REPORT.byDetector[id] : null;
    return [detector, Object.freeze({
      // TODO(frontier: F15) Q09: require prospective timing, independent validation and calibration before enabling any forecast.
      detector, labels: REPORT?.labels ?? LABELS, heldOutValidated: false as const, calibrationReference: null,
      holdoutReport: REPORT_REFERENCE,
      holdoutResults,
      caveats: Object.freeze([
        ...CAVEATS, limitation,
        ...(REPORT === null ? ["Latest holdout report unavailable; label counts are the earlier benchmark snapshot."]
          : [...HOLDOUT_CAVEATS, "Only " + REPORT.labels.survivor + " survivor labels; uncertainty is substantial. No calibrated probability."]),
        ...(id === undefined ? ["No method-specific held-out result is established by this report."] : []),
      ]),
    })];
  })) as Record<Detector, ModelCard>,
);

export function modelCardFor(method: string): ModelCard | null {
  return Object.hasOwn(MODEL_CARDS, method) ? MODEL_CARDS[method as Detector] : null;
}
