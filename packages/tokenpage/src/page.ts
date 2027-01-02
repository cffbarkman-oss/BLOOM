/**
 * The token page view-model.
 *
 * The research map lists what a token page has to show (F18, F34, F37, F46, F19, F25): the chart,
 * the cost of a trade, the risk factors, holder concentration, the fairness metric, authenticity
 * and the launch schedule. Implemented as seven independent fetches, each surface would show a
 * slightly different token - and the differences would be the screenshots that matter.
 *
 * So there is one composition function. It is pure: every input is passed in, nothing is fetched,
 * and the output is a value a renderer can draw without deciding anything.
 */

import { assertCandles, type Candle, type Marker, markersInWindow } from "@bark/chart";
import { buildJupiterPreviewSection, JUPITER_PREVIEW_STALE_AFTER_SECONDS, type JupiterPreviewInput, type JupiterPreviewSection } from "./jupiter-zero-fee-preview.js";
import {
  buildGraduationSection, GRADUATION_STALE_AFTER_SECONDS, type GraduationProgressInput, type GraduationSection,
} from "./tokenpage-graduation-progress.js";

export interface TokenIdentity {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
}

/** The legacy page is a Solana-only report. This binds the candle series to its source token. */
export interface PageSubject {
  mint: string;
  chain: string;
}

/** Legacy identity registrations without an explicit chain were always Solana registrations. */
export type PageIdentity = TokenIdentity & { chain?: string };

export class PageIdentityMismatch extends Error {
  constructor() {
    super("identity-mismatch");
    this.name = "PageIdentityMismatch";
  }
}

/** Do not normalize case or infer a chain from an unrelated observation. */
export function assertPageSubject(subject: PageSubject, identity: Pick<PageIdentity, "mint" | "chain">, snapshot?: PageSubject): void {
  if (typeof subject !== "object" || subject === null || typeof subject.mint !== "string" || subject.mint.trim().length === 0
    || subject.chain !== "solana" || typeof identity !== "object" || identity === null || identity.mint !== subject.mint
    || (identity.chain !== undefined && identity.chain !== subject.chain)
    || (snapshot !== undefined && (typeof snapshot !== "object" || snapshot === null
      || snapshot.mint !== subject.mint || snapshot.chain !== subject.chain))) {
    throw new PageIdentityMismatch();
  }
}

export type Severity = "low" | "medium" | "high";

export interface RiskFactor {
  id: string;
  severity: Severity;
  /** One sentence a user can act on, never a score. */
  sentence: string;
  /** Optional link or reference to the evidence behind the factor. */
  evidence?: string;
}

export interface Concentration {
  holders: number;
  /** Share of supply held by the top ten wallets, in basis points. */
  top10Bps: number;
  /** Herfindahl index over holder shares, 0..1. */
  hhi: number;
}

export interface FlowSummary {
  /** Net lamports spent by buyers who entered after the first N% of the curve. */
  lateBuyerNetLamports: bigint;
  /** Net lamports received by wallets that bought in the first N% of the curve. */
  earlyBuyerNetLamports: bigint;
  /** Share of volume attributed to one cluster, in basis points. */
  topClusterVolumeBps: number;
}

export interface CostSummary {
  platformFeeBps: number;
  priorityLamports: bigint;
  rentLamports: bigint;
  /** Total lamports the user must have available, including rent. */
  totalLamports: bigint;
}

export interface LaunchState {
  targetLamports: bigint;
  raisedLamports: bigint;
  /** Share of reserved supply released so far, in basis points of the reserve. */
  reservedReleasedBps: number;
}

export type Phase = "curve" | "graduated";

export interface TokenPage {
  identity: TokenIdentity;
  phase: Phase;
  candles: Candle[];
  markers: Marker[];
  cost: CostSummary;
  risks: RiskFactor[];
  highestRisk: RiskFactor | null;
  concentration: Concentration;
  flow: FlowSummary;
  launch: LaunchState;
  authenticity: { verified: boolean; warnings: string[] };
  /** Curve progress and graduation state. Present only when the caller supplied graduation readings. */
  graduation?: GraduationSection;
  /** A read-only Jupiter preview of one swap, or the reason that there is none. Present only when the caller supplied one. */
  jupiterPreview?: JupiterPreviewSection;
  /** Unix seconds when this view was composed. */
  generatedAt: number;
}

/**
 * The rule for a token's phase from its launch amounts alone: graduated once the raise meets the target.
 * A page that also has graduation readings follows those instead (`TokenPageInput.graduation`).
 *
 * Exported because a second copy of this comparison in the CLI would eventually disagree with this
 * one, and a product that shows two phases for one token has no phase at all.
 */
export function launchPhase(launch: { raisedLamports: bigint; targetLamports: bigint }): Phase {
  if (typeof launch !== "object" || launch === null || typeof launch.targetLamports !== "bigint" || launch.targetLamports <= 0n) {
    throw new RangeError("targetLamports must be a positive bigint");
  }
  if (typeof launch.raisedLamports !== "bigint" || launch.raisedLamports < 0n) {
    throw new RangeError("raisedLamports must be a nonnegative bigint");
  }
  return launch.raisedLamports >= launch.targetLamports ? "graduated" : "curve";
}

export interface TokenPageInput {
  identity: PageIdentity;
  /** Affirmative scope of the candles supplied by the caller, including an empty series. */
  tradeSubject: PageSubject;
  candles: Candle[];
  markers: Marker[];
  cost: CostSummary;
  risks: RiskFactor[];
  concentration: Concentration;
  flow: FlowSummary;
  launch: LaunchState;
  authenticity: { verified: boolean; warnings: string[] };
  /**
   * The host's curve reading and graduation evidence for this mint. With them the page's `phase` is
   * "graduated" only for a verified graduation, whatever the amounts in `launch` say. "curve" then means
   * that no graduation is verified, and the section's own state says what is known.
   */
  graduation?: GraduationProgressInput;
  /** The host's last Jupiter Router `/build` preview for this mint, without its transaction. */
  jupiterPreview?: JupiterPreviewInput;
  now: number;
  /**
   * Optional display window for markers, both ends included. The default runs from the first candle's
   * start to the last second of the newest candle, whose length is taken as the smallest gap between
   * consecutive starts. One candle shows no gap, so only markers at its start are kept. With no
   * candles every marker is kept.
   */
  window?: { from: number; to: number };
}

/** The marker window a page uses when its caller names none. Expects candles `assertCandles` accepted. */
function defaultMarkerWindow(candles: readonly Candle[]): { from: number; to: number } {
  const first = candles[0];
  const last = candles[candles.length - 1];
  if (first === undefined || last === undefined) {
    // No candle bounds the display, so no marker is outside it. markersInWindow refuses infinite
    // bounds; the widest finite ones keep its validation and its sorting.
    return { from: -Number.MAX_VALUE, to: Number.MAX_VALUE };
  }
  // One candle alone does not show its interval, and guessing one could place a later event inside
  // it. So the window stays at that candle's start.
  if (candles.length === 1) return { from: first.time, to: last.time };
  // Buckets without trades have no candle, so a gap can span several intervals. The smallest gap is
  // the closest estimate of the interval that the starts alone can show.
  let gap = Number.POSITIVE_INFINITY;
  let previous = first.time;
  for (let position = 1; position < candles.length; position += 1) {
    const time = candles[position]!.time;
    gap = Math.min(gap, time - previous);
    previous = time;
  }
  // Starts are whole Unix seconds. The floor of 0 keeps the window from ending before the last start
  // if a caller passes fractional ones, which assertCandles allows.
  return { from: first.time, to: last.time + Math.max(gap - 1, 0) };
}

const ORDER: Record<Severity, number> = { high: 3, medium: 2, low: 1 };

/**
 * Every risk factor carries a rating. A result without one (a sell that ran in simulation with
 * proceeds unchecked, or a check that gave no answer) is not a risk factor: it is refused here, not
 * sorted, dropped or coerced into a severity, because either coercion would invent safety or alarm.
 */
function assertRatedRisks(risks: readonly RiskFactor[]): void {
  for (const risk of risks) {
    const severity: unknown = typeof risk === "object" && risk !== null ? risk.severity : undefined;
    if (typeof severity !== "string" || !Object.hasOwn(ORDER, severity)) {
      throw new Error("a risk factor needs a severity of low, medium or high; a result without a rating is not a risk factor");
    }
  }
}

export function composeTokenPage(input: TokenPageInput): TokenPage {
  assertPageSubject(input.tradeSubject, input.identity);
  assertCandles(input.candles);
  assertRatedRisks(input.risks);

  if (input.cost.priorityLamports < 0n || input.cost.rentLamports < 0n) {
    throw new Error("cost components cannot be negative");
  }
  const costSum = input.cost.priorityLamports + input.cost.rentLamports;
  if (input.cost.totalLamports < costSum) {
    throw new Error("total cost cannot be below the sum of its known components");
  }
  if (!Number.isInteger(input.cost.platformFeeBps) || input.cost.platformFeeBps < 0 || input.cost.platformFeeBps > 10_000) {
    throw new Error("platform fee must be an integer within 0..10000 bps");
  }

  // A caller's window is used as given; a bound it leaves out falls back to a candle's start.
  const { from, to } = input.window == null ? defaultMarkerWindow(input.candles) : {
    from: input.window.from ?? input.candles[0]?.time ?? 0,
    to: input.window.to ?? input.candles[input.candles.length - 1]?.time ?? 0,
  };

  const sortedRisks = [...input.risks].sort((a, b) => ORDER[b.severity] - ORDER[a.severity]);
  const byAmounts = launchPhase(input.launch);
  const now = input.now;
  const readings = input.graduation ?? null;
  const at = { mint: input.tradeSubject.mint, atMs: Number.isFinite(now) ? now * 1000 : null };
  const graduation = readings === null ? null : buildGraduationSection(readings, { ...at, staleAfterSeconds: GRADUATION_STALE_AFTER_SECONDS });
  const swap = input.jupiterPreview ?? null;
  const jupiterPreview = swap === null ? null : buildJupiterPreviewSection(swap, {
    ...at, staleAfterSeconds: JUPITER_PREVIEW_STALE_AFTER_SECONDS, tokenDecimals: input.identity.decimals,
  });
  const phase: Phase = graduation === null ? byAmounts : graduation.state === "graduated" ? "graduated" : "curve";
  if (!Number.isInteger(input.launch.reservedReleasedBps) || input.launch.reservedReleasedBps < 0 || input.launch.reservedReleasedBps > 10_000) {
    throw new RangeError("reservedReleasedBps must be an integer within 0..10000 bps");
  }

  return {
    // The legacy response identity is still the original Solana-only wire shape.
    identity: {
      mint: input.identity.mint,
      symbol: input.identity.symbol,
      name: input.identity.name,
      decimals: input.identity.decimals,
    },
    phase,
    candles: input.candles,
    markers: markersInWindow(input.markers, from, to),
    cost: input.cost,
    risks: sortedRisks,
    highestRisk: sortedRisks[0] ?? null,
    concentration: input.concentration,
    flow: input.flow,
    launch: input.launch,
    authenticity: input.authenticity,
    ...(graduation === null ? {} : { graduation }),
    ...(jupiterPreview === null ? {} : { jupiterPreview }),
    generatedAt: now,
  };
}

/**
 * A one-line fairness verdict derived from the flow summary.
 *
 * Deliberately not a score: it states who the trading is coming from and whether the people who
 * arrived late are under water, which is the empirical definition the launchpad paper used (F46).
 */
export function fairnessVerdict(page: TokenPage): string {
  const late = page.flow.lateBuyerNetLamports;
  if (late < 0n) {
    return "late buyers are net down " + (-late).toString() + " lamports";
  }
  if (late === 0n) {
    return "no late-buyer flow recorded yet";
  }
  return "late buyers are net up " + late.toString() + " lamports";
}
