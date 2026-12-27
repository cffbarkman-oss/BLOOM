import { assessRisk, type RiskFactor, type RiskInput, type RiskLevel } from "./risk.js";

/**
 * Ordered, catalogue-ready explanations of a risk score.
 *
 * assessRisk returns factors with English detail strings. A surface that is
 * translated, or that must show exactly why a token scored as it did, needs
 * the same reasoning as message ids plus typed parameters instead. This module
 * re-runs assessRisk (so it accepts and rejects exactly the same evidence) and
 * explains every one of its six components:
 *
 * - observed components carry the severity, weight and score points that
 *   assessRisk used, the input values they were computed from, and a message
 *   id whose parameters reproduce the factor's detail text;
 * - components with no supplied evidence are "unknown", and components whose
 *   source ran but could not supply the measurement are "unavailable" (also a
 *   bundle report that examined no buy, and a creator history with no launch
 *   whose outcome was observed). Neither adds score points, and neither is
 *   ever explained as a low risk;
 * - an assessment with no observed component has no score and an unknown level
 *   (assessRisk reports 0 / low for it, which is not evidence of safety).
 *
 * Order: observed components by score points, largest first; then unavailable;
 * then unknown. Ties keep the component order of RISK_COMPONENTS.
 *
 * Message ids follow the @bark/i18n id format. Templates are not part of this
 * module: a renderer adds them to the catalogues with the parameter names
 * listed in RISK_EXPLANATION_KEYS.
 */

/** Every component assessRisk can score, in its own order. */
export const RISK_COMPONENTS = [
  "holder-concentration",
  "bundled-entry",
  "creator-history",
  "liquidity",
  "holder-base",
  "age",
] as const;

export type RiskComponent = (typeof RISK_COMPONENTS)[number];

/** observed: scored from supplied evidence; unknown: none supplied; unavailable: the source could not supply it. */
export type RiskEvidenceStatus = "observed" | "unknown" | "unavailable";

/** Message id -> parameter names. The closed set of ids this module emits. */
export const RISK_EXPLANATION_KEYS = {
  "market-intel.risk.summary.complete": ["score", "observed", "total"],
  "market-intel.risk.summary.partial": ["score", "observed", "total"],
  "market-intel.risk.summary.no-evidence": ["total"],
  "market-intel.risk.level.low": [],
  "market-intel.risk.level.medium": [],
  "market-intel.risk.level.high": [],
  "market-intel.risk.level.critical": [],
  "market-intel.risk.level.unknown": [],
  "market-intel.risk.holder-concentration.observed": ["top10Percent", "holders"],
  "market-intel.risk.holder-concentration.observed-accounts": ["top10Percent", "accounts"],
  "market-intel.risk.holder-concentration.no-holders": [],
  "market-intel.risk.holder-concentration.unavailable": [],
  "market-intel.risk.holder-concentration.unknown": [],
  "market-intel.risk.bundled-entry.observed": ["wallets", "bundledPercent"],
  "market-intel.risk.bundled-entry.none-detected": [],
  "market-intel.risk.bundled-entry.unavailable": [],
  "market-intel.risk.bundled-entry.unknown": [],
  "market-intel.risk.creator-history.observed": ["collapsed", "launches"],
  "market-intel.risk.creator-history.observed-partial": ["collapsed", "judged", "unobserved"],
  "market-intel.risk.creator-history.unavailable": [],
  "market-intel.risk.creator-history.unknown": [],
  "market-intel.risk.liquidity.observed": ["usd"],
  "market-intel.risk.liquidity.unavailable": [],
  "market-intel.risk.liquidity.unknown": [],
  "market-intel.risk.holder-base.observed": ["holders"],
  "market-intel.risk.holder-base.observed-accounts": ["accounts"],
  "market-intel.risk.holder-base.unavailable": [],
  "market-intel.risk.holder-base.unknown": [],
  "market-intel.risk.age.observed": ["minutes"],
  "market-intel.risk.age.unavailable": [],
  "market-intel.risk.age.unknown": [],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type RiskExplanationKey = keyof typeof RISK_EXPLANATION_KEYS;

/** Same value types as @bark/i18n message parameters, without depending on it. */
export type RiskMessageParams = Readonly<Record<string, string | number>>;

export interface RiskMessage {
  key: RiskExplanationKey;
  params: RiskMessageParams;
}

/** An input value as read; null means the field was absent. Amounts stay bigint base units. */
export type RiskEvidenceValue = number | bigint | string | null;

export interface RiskComponentExplanation extends RiskMessage {
  component: RiskComponent;
  state: RiskEvidenceStatus;
  /**
   * Input values the component was scored from (or looked for), keyed by
   * RiskInput path. Holder identity and supply coverage qualify the reading.
   */
  evidence: Readonly<Record<string, RiskEvidenceValue>>;
  /** assessRisk's weight; null when the component was not scored. */
  weight: number | null;
  /** assessRisk's severity in [0, 1]; null when the component was not scored. */
  severity: number | null;
  /** Score points this component added before rounding; null when not scored. */
  points: number | null;
}

export interface RiskExplanation {
  /** assessRisk's score, or null when no component was observed. */
  score: number | null;
  level: RiskLevel | "unknown";
  levelKey: RiskExplanationKey;
  summary: RiskMessage;
  coverage: { observed: number; unavailable: number; unknown: number; total: number };
  components: RiskComponentExplanation[];
}

export interface RiskExplainOptions {
  /**
   * Components whose source ran but failed or refused. A component listed here
   * must not also be supplied in the input.
   */
  unavailable?: readonly RiskComponent[];
}

/** The same one-decimal percentage assessRisk prints in its detail text. */
function percentParam(share: number): number {
  return Number((share * 100).toFixed(1));
}

function isComponent(value: unknown): value is RiskComponent {
  return typeof value === "string" && (RISK_COMPONENTS as readonly string[]).includes(value);
}

function notScored(
  component: RiskComponent,
  state: "unknown" | "unavailable",
  evidence: Readonly<Record<string, RiskEvidenceValue>>,
): RiskComponentExplanation {
  return {
    component,
    state,
    key: ("market-intel.risk." + component + "." + state) as RiskExplanationKey,
    params: {},
    evidence,
    weight: null,
    severity: null,
    points: null,
  };
}

function scored(
  component: RiskComponent,
  factor: RiskFactor,
  totalWeight: number,
  message: RiskMessage,
  evidence: Readonly<Record<string, RiskEvidenceValue>>,
): RiskComponentExplanation {
  return {
    component,
    state: "observed",
    key: message.key,
    params: message.params,
    evidence,
    weight: factor.weight,
    severity: factor.severity,
    points: ((factor.severity * factor.weight) / totalWeight) * 100,
  };
}

const ORDER: Readonly<Record<RiskEvidenceStatus, number>> = { observed: 0, unavailable: 1, unknown: 2 };

/**
 * Explains assessRisk(input) component by component.
 *
 * Throws whatever assessRisk throws for invalid evidence, and additionally
 * rejects a creator history whose collapsed count exceeds its judged launches
 * (launches - outcomeUnknown) or disagrees with its collapse rate, an unknown
 * component in options.unavailable, a component that is both supplied and marked
 * unavailable, and any factor this module cannot explain.
 */
export function explainRisk(input: RiskInput, options: RiskExplainOptions = {}): RiskExplanation {
  const assessment = assessRisk(input);
  for (const factor of assessment.factors) {
    if (!isComponent(factor.id)) throw new Error("risk factor without an explanation: " + factor.id);
  }
  // The message shows the collapsed and judged launch counts, and the severity is collapseRate,
  // so the three must agree. assessRisk has already checked that outcomeUnknown does not exceed launches.
  if (input.dev !== undefined) {
    const { collapsed, launches, outcomeUnknown, collapseRate } = input.dev;
    const judged = launches - outcomeUnknown;
    if (collapsed > judged) throw new RangeError("dev.collapsed must not exceed dev.launches - dev.outcomeUnknown");
    if (collapseRate !== (judged === 0 ? 0 : collapsed / judged)) {
      throw new RangeError("dev.collapseRate must equal dev.collapsed / (dev.launches - dev.outcomeUnknown)");
    }
  }
  const unavailable = options.unavailable ?? [];
  if (!Array.isArray(unavailable)) throw new TypeError("options.unavailable must be an array of risk components");
  for (const component of unavailable) {
    if (!isComponent(component)) throw new RangeError("unknown risk component in options.unavailable: " + String(component));
  }

  let totalWeight = 0;
  for (const factor of assessment.factors) totalWeight += factor.weight;
  const factorOf = (component: RiskComponent): RiskFactor | undefined =>
    assessment.factors.find((factor) => factor.id === component);

  const explained: RiskComponentExplanation[] = [];
  for (const component of RISK_COMPONENTS) {
    const factor = factorOf(component);
    if (factor !== undefined && unavailable.includes(component)) {
      throw new RangeError(component + " is supplied and also marked unavailable");
    }
    explained.push(explainComponent(component, factor, totalWeight, input, unavailable.includes(component)));
  }
  explained.sort((a, b) => ORDER[a.state] - ORDER[b.state] || (b.points ?? 0) - (a.points ?? 0));

  const observed = explained.filter((entry) => entry.state === "observed").length;
  const missingSource = explained.filter((entry) => entry.state === "unavailable").length;
  const total = RISK_COMPONENTS.length;
  const coverage = { observed, unavailable: missingSource, unknown: total - observed - missingSource, total };
  if (observed === 0) {
    return {
      score: null,
      level: "unknown",
      levelKey: "market-intel.risk.level.unknown",
      summary: { key: "market-intel.risk.summary.no-evidence", params: { total } },
      coverage,
      components: explained,
    };
  }
  return {
    score: assessment.score,
    level: assessment.level,
    levelKey: ("market-intel.risk.level." + assessment.level) as RiskExplanationKey,
    summary: {
      key: observed === total ? "market-intel.risk.summary.complete" : "market-intel.risk.summary.partial",
      params: { score: assessment.score, observed, total },
    },
    coverage,
    components: explained,
  };
}

function explainComponent(
  component: RiskComponent,
  factor: RiskFactor | undefined,
  totalWeight: number,
  input: RiskInput,
  markedUnavailable: boolean,
): RiskComponentExplanation {
  const missing = markedUnavailable ? "unavailable" : "unknown";
  switch (component) {
    case "holder-concentration": {
      const report = input.concentration;
      if (report === undefined) return notScored(component, missing, { concentration: null });
      const evidence = {
        "concentration.topShares[10]": report.topShares["10"] ?? null,
        "concentration.holderCount": report.holderCount,
        "concentration.identity": report.identity,
        "concentration.observedSupply": report.observedSupply,
        "concentration.totalSupply": report.totalSupply,
      };
      // A report without a top-10 share was not scored: its source could not supply the measure.
      if (factor === undefined) return notScored(component, "unavailable", evidence);
      const top10 = report.topShares["10"] as number;
      const top10Percent = percentParam(top10);
      // assessRisk scores an empty report as 0% concentration; say that nothing was held instead.
      const message: RiskMessage = report.holderCount === 0 && top10 === 0
        ? { key: "market-intel.risk.holder-concentration.no-holders", params: {} }
        : report.identity === "owner"
          ? { key: "market-intel.risk.holder-concentration.observed", params: { top10Percent, holders: report.holderCount } }
          : { key: "market-intel.risk.holder-concentration.observed-accounts", params: { top10Percent, accounts: report.holderCount } };
      return scored(component, factor, totalWeight, message, evidence);
    }
    case "bundled-entry": {
      const report = input.bundles;
      if (report === undefined) return notScored(component, missing, { bundles: null });
      const evidence = {
        "bundles.bundledTokenShare": report.bundledTokenShare,
        "bundles.bundledWallets": report.bundledWallets,
        "bundles.buysExamined": report.buysExamined ?? null,
        "bundles.withoutFunder": report.withoutFunder ?? null,
      };
      // A report that examined no buy was not scored, because it measured nothing.
      if (factor === undefined) return notScored(component, "unavailable", evidence);
      // No bundle found in the supplied buys is not proof that none happened.
      const message: RiskMessage = report.bundledWallets === 0 && report.bundledTokenShare === 0
        ? { key: "market-intel.risk.bundled-entry.none-detected", params: {} }
        : {
          key: "market-intel.risk.bundled-entry.observed",
          params: { wallets: report.bundledWallets, bundledPercent: percentParam(report.bundledTokenShare) },
        };
      return scored(component, factor, totalWeight, message, evidence);
    }
    case "creator-history": {
      const profile = input.dev;
      if (profile === undefined) return notScored(component, missing, { dev: null });
      const evidence = {
        "dev.collapseRate": profile.collapseRate,
        "dev.collapsed": profile.collapsed,
        "dev.launches": profile.launches,
        "dev.outcomeUnknown": profile.outcomeUnknown,
      };
      // A history with no launch whose outcome was observed was not scored, as it measured nothing.
      if (factor === undefined) return notScored(component, "unavailable", evidence);
      const judged = profile.launches - profile.outcomeUnknown;
      const message: RiskMessage = profile.outcomeUnknown === 0
        ? { key: "market-intel.risk.creator-history.observed", params: { collapsed: profile.collapsed, launches: profile.launches } }
        : {
          key: "market-intel.risk.creator-history.observed-partial",
          params: { collapsed: profile.collapsed, judged, unobserved: profile.outcomeUnknown },
        };
      return scored(component, factor, totalWeight, message, evidence);
    }
    case "liquidity": {
      if (input.liquidityUsd === undefined || factor === undefined) return notScored(component, missing, { liquidityUsd: null });
      return scored(component, factor, totalWeight,
        { key: "market-intel.risk.liquidity.observed", params: { usd: Math.round(input.liquidityUsd) } },
        { liquidityUsd: input.liquidityUsd });
    }
    case "holder-base": {
      if (factor === undefined) {
        return notScored(component, missing, { holderCount: null, "concentration.holderCount": null });
      }
      if (input.holderCount !== undefined) {
        return scored(component, factor, totalWeight,
          { key: "market-intel.risk.holder-base.observed", params: { holders: input.holderCount } },
          { holderCount: input.holderCount });
      }
      // assessRisk fell back to the concentration report: its count is per account unless owner-keyed.
      const report = input.concentration!;
      const evidence = { "concentration.holderCount": report.holderCount, "concentration.identity": report.identity };
      return scored(component, factor, totalWeight, report.identity === "owner"
        ? { key: "market-intel.risk.holder-base.observed", params: { holders: report.holderCount } }
        : { key: "market-intel.risk.holder-base.observed-accounts", params: { accounts: report.holderCount } },
      evidence);
    }
    case "age": {
      if (input.ageMinutes === undefined || factor === undefined) return notScored(component, missing, { ageMinutes: null });
      return scored(component, factor, totalWeight,
        { key: "market-intel.risk.age.observed", params: { minutes: Math.round(input.ageMinutes) } },
        { ageMinutes: input.ageMinutes });
    }
  }
}
