import { launchPhase } from "@bark/tokenpage";
import type { Candle } from "@bark/chart";
import { denominationKey, quoteDenomination, sameDenomination, type Denomination } from "@bark/solana";

const NL = String.fromCharCode(10);

export interface CandleSummary {
  candles: number;
  quoteMint: string | null;
  quoteDecimals: number | null;
  firstClose: number | null;
  lastClose: number | null;
  high: number | null;
  low: number | null;
  /** Change from first to last close, as a fraction; null with fewer than two candles. */
  change: number | null;
}

/** A legacy CLI report represents only one named quote series; it cannot combine
 * unknown or incompatible units. Null precision is retained as unknown.
 * TODO(frontier: F16) Multi-quote report selection and coverage need a scoped view.
 */
export function chartQuote(entries: readonly { quoteMint?: string; quoteDecimals?: number | null }[]): Denomination | null {
  let quote: Denomination | null = null;
  for (const entry of entries) {
    const candidate = quoteDenomination(entry.quoteMint, entry.quoteDecimals);
    if (denominationKey(candidate) === null || /[\s\u0000-\u001f\u007f]/.test(candidate.mint)) {
      throw new Error("quote denomination unavailable for this chart");
    }
    if (quote !== null && !sameDenomination(quote, candidate)) {
      throw new Error("mixed quote denominations cannot share this chart");
    }
    quote = candidate;
  }
  return quote;
}

/**
 * What the chart is showing, in one line of numbers.
 *
 * Deliberately not a "performance" metric: a first-to-last change over whatever window the store
 * happens to hold is a description of the data, not a claim about the token.
 */
export function summariseCandles(candles: Candle[]): CandleSummary {
  if (candles.length === 0) {
    return { candles: 0, quoteMint: null, quoteDecimals: null, firstClose: null, lastClose: null, high: null, low: null, change: null };
  }
  const quote = chartQuote(candles)!;
  const first = candles[0] as Candle;
  const last = candles[candles.length - 1] as Candle;
  let high = first.high;
  let low = first.low;
  for (const candle of candles) {
    high = Math.max(high, candle.high);
    low = Math.min(low, candle.low);
  }
  return {
    candles: candles.length,
    quoteMint: quote.mint,
    quoteDecimals: quote.decimals,
    firstClose: first.close,
    lastClose: last.close,
    high,
    low,
    change: candles.length < 2 || first.close === 0 ? null : (last.close - first.close) / first.close,
  };
}

export function renderCandleSummary(summary: CandleSummary, mint: string, store: string): string {
  const lines = ["token chart " + mint, "", "  store      " + store];
  if (summary.candles === 0) {
    lines.push("  no trades   nothing to draw for this mint in this store");
    return lines.join(NL);
  }
  lines.push(
    "  candles    " + summary.candles,
    "  quote mint " + summary.quoteMint + " (precision " + (summary.quoteDecimals ?? "unknown") + ")",
    "  close      " + (summary.firstClose as number).toPrecision(6) + " -> " + (summary.lastClose as number).toPrecision(6) +
      (summary.change === null ? " (change needs two candles)" : " (" + (summary.change * 100).toFixed(1) + "% over this window)"),
    "  range      " + (summary.low as number).toPrecision(6) + " .. " + (summary.high as number).toPrecision(6),
    "",
    "  chart only: identity comes from config, not from here",
    "  the percentage describes the stored window, not the token's life",
  );
  return lines.join(NL);
}

export interface LaunchFacts {
  targetLamports: bigint;
  /** Null means no raised observation was supplied, not a zero raise. */
  raisedLamports: bigint | null;
  reservedReleasedBps?: number;
}

export interface PageFacts {
  trades: number;
  candles: number;
  quoteMint: string | null;
  quoteDecimals: number | null;
  firstAt: number | null;
  lastAt: number | null;
  spanSeconds: number | null;
  lastPrice: number | null;
  /** Derived phase, "unavailable" for missing raised evidence, null when no config was supplied. */
  phase: string | null;
  /** Supplied risk factors; null means not configured, never an empty list pretending to be clean. */
  risks: RiskFactor[] | null;
  /** Concentration from a supplied snapshot; null means not configured. */
  concentration: { top10Share: number; hhi: number } | null;
  /** Facts the page would show that this command cannot know without config. */
  missing: string[];
}

/**
 * What a token page is, from a store alone.
 *
 * A page has identity, a phase, risks, concentration and a chart. From stored trades this can know
 * exactly two of those: how much activity there is, and over what window. The rest is listed as
 * missing rather than defaulted - "phase: unknown" printed is honest, "phase: curve" printed because
 * most tokens are on the curve is a fabrication with a friendly face.
 */
export function summarisePage(
  trades: Array<{ timestamp: number; price: number; quoteMint?: string; quoteDecimals?: number | null }>,
  candles: Array<{ time: number }>,
  launch: LaunchFacts | null = null,
  risks: RiskFactor[] | null = null,
  holders: HolderConfig | null = null,
): PageFacts {
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  let lastPrice: number | null = null;
  const quote = chartQuote(trades);
  // Match the time-bucket chart: a tied timestamp retains supplied replay order.
  for (const { timestamp, price } of trades) {
    if (!Number.isFinite(timestamp)) continue;
    firstAt = firstAt === null ? timestamp : Math.min(firstAt, timestamp);
    if (lastAt === null || timestamp >= lastAt) {
      lastAt = timestamp;
      lastPrice = price;
    }
  }
  const phase = launch === null ? null : launch.raisedLamports === null ? "unavailable" : launchPhase({
    targetLamports: launch.targetLamports,
    raisedLamports: launch.raisedLamports,
  });
  const missing = ["identity", "authenticity"];
  if (phase === null || phase === "unavailable") missing.unshift("launch phase");
  if (risks === null) missing.splice(missing.indexOf("identity") + 1, 0, "risk factors");
  if (holders === null) missing.push("holder concentration");
  return {
    trades: trades.length,
    candles: candles.length,
    quoteMint: quote?.mint ?? null,
    quoteDecimals: quote?.decimals ?? null,
    firstAt,
    lastAt,
    spanSeconds: firstAt === null || lastAt === null ? null : lastAt - firstAt,
    lastPrice,
    phase,
    risks,
    concentration: holders === null ? null : (() => {
      const report = concentrationOf(holders);
      return { top10Share: report.topShares["10"] ?? 0, hhi: report.hhi };
    })(),
    missing,
  };
}

export function renderPageFacts(facts: PageFacts, mint: string, store: string): string {
  const NL = String.fromCharCode(10);
  const lines = ["token " + mint, "", "  store      " + store];
  if (facts.trades === 0) {
    lines.push("  activity   no trades for this mint in this store");
  } else {
    const span = facts.spanSeconds === null ? "unknown" : facts.spanSeconds + "s between first and last trade";
    lines.push(
      "  trades     " + facts.trades,
      "  window     " + span,
      "  quote mint " + facts.quoteMint + " (precision " + (facts.quoteDecimals ?? "unknown") + ")",
      "  last price " + (facts.lastPrice === null ? "unknown" : facts.lastPrice.toPrecision(6)),
    );
  }
  if (facts.phase === "unavailable") {
    lines.push("  phase      unavailable (raisedLamports not supplied)");
  } else if (facts.phase !== null) {
    lines.push("  phase      " + facts.phase + " (from the supplied launch config)");
  }
  if (facts.risks !== null && facts.risks.length > 0) {
    lines.push(renderRisks(facts.risks));
  }
  if (facts.concentration !== null) {
    lines.push("  holders    top 10 hold " + (facts.concentration.top10Share * 100).toFixed(1) + "% of supply, HHI " + facts.concentration.hhi.toFixed(3) + " (from the supplied file)");
  }
  lines.push("", "  not shown  " + facts.missing.join(", ") + " (need config, not inferred)");
  return lines.join(NL);
}


import type { RiskFactor, Severity } from "@bark/tokenpage";

export interface RiskParse {
  risks: RiskFactor[];
  problems: string[];
}

const SEVERITIES: Severity[] = ["low", "medium", "high"];

/**
 * Read risk factors from a supplied file.
 *
 * Risks are fetched from a key-gated provider in production, so the page can only show them when
 * someone supplies them. This parser refuses anything it cannot print honestly: an unknown severity,
 * a sentence that is really a score, a duplicate id. A risk list is a claim about a token, and a
 * malformed claim is worse than an absent one.
 */
export function parseRiskConfig(payload: unknown): RiskParse {
  const problems: string[] = [];
  if (!Array.isArray(payload)) {
    return { risks: [], problems: ["risks: expected an array"] };
  }
  const risks: RiskFactor[] = [];
  const seen = new Set<string>();
  payload.forEach((entry, index) => {
    if (typeof entry !== "object" || entry === null) {
      problems.push("risk " + (index + 1) + ": not an object");
      return;
    }
    const record = entry as Record<string, unknown>;
    const id = record["id"];
    const severity = record["severity"];
    const sentence = record["sentence"];
    if (typeof id !== "string" || id.trim().length < 2) {
      problems.push("risk " + (index + 1) + ": id is missing or too short");
      return;
    }
    if (typeof severity !== "string" || !SEVERITIES.includes(severity as Severity)) {
      problems.push("risk " + id + ": severity must be low, medium or high");
      return;
    }
    if (typeof sentence !== "string" || sentence.trim().length < 10) {
      problems.push("risk " + id + ": sentence must be a sentence a user can act on");
      return;
    }
    if (seen.has(id)) {
      problems.push("risk " + id + ": duplicate id");
      return;
    }
    seen.add(id);
    const evidence = typeof record["evidence"] === "string" ? record["evidence"] : undefined;
    risks.push({ id, severity: severity as Severity, sentence, ...(evidence !== undefined ? { evidence } : {}) });
  });
  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  risks.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id));
  return { risks, problems };
}

export function renderRisks(risks: RiskFactor[]): string {
  const lines = ["  risks      " + risks.length + " supplied by file (not fetched):"];
  for (const risk of risks) lines.push("             [" + risk.severity + "] " + risk.id + ": " + risk.sentence);
  return lines.join(String.fromCharCode(10));
}


import { analyseConcentration, parseHolderAmount, assertHolderConservation, type ConcentrationReport, type HolderBalance } from "@bark/market-intel";

export interface HolderConfig {
  supply: bigint;
  holders: HolderBalance[];
}

export interface HolderParse {
  config: HolderConfig | null;
  problems: string[];
}

export function parseSnapshotAmount(value: unknown): bigint {
  return parseHolderAmount(value);
}

/**
 * Read a holder snapshot from a supplied file.
 *
 * Concentration is arithmetic over amounts and supply, so it needs both and invents neither. The
 * parser refuses a missing supply, a non-numeric amount, a duplicate owner, and balances whose
 * combined total exceeds the supplied supply.
 */
export function parseHolderConfig(payload: unknown): HolderParse {
  if (typeof payload !== "object" || payload === null) {
    return { config: null, problems: ["holders: expected an object with supply and holders"] };
  }
  const record = payload as Record<string, unknown>;
  const problems: string[] = [];
  let supply: bigint;
  try {
    supply = parseSnapshotAmount(record["supply"]);
  } catch {
    return { config: null, problems: ["holders: supply must be an integer string or a safe integer"] };
  }
  if (supply <= 0n) problems.push("holders: supply must be positive");
  if (!Array.isArray(record["holders"])) {
    return { config: null, problems: [...problems, "holders: holders must be an array"] };
  }
  const seen = new Set<string>();
  const holders: HolderBalance[] = [];
  for (const entry of record["holders"] as unknown[]) {
    if (typeof entry !== "object" || entry === null) {
      problems.push("holder entry: not an object");
      continue;
    }
    const item = entry as Record<string, unknown>;
    const owner = item["owner"] ?? item["address"];
    if (typeof owner !== "string" || owner.length < 32) {
      problems.push("holder entry: owner is missing or too short");
      continue;
    }
    if (seen.has(owner)) {
      problems.push("holder " + owner.slice(0, 8) + ": duplicate owner");
      continue;
    }
    let amount: bigint;
    try {
      amount = parseSnapshotAmount(item["amount"]);
    } catch {
      problems.push("holder " + owner.slice(0, 8) + ": amount must be an integer string or a safe integer");
      continue;
    }
    if (amount <= 0n) {
      problems.push("holder " + owner.slice(0, 8) + ": amount must be positive");
      continue;
    }
    seen.add(owner);
    holders.push({ owner, amount });
  }
  if (holders.length === 0) problems.push("holders: no usable holder entries");
  try {
    assertHolderConservation(holders.map(holder => holder.amount), supply);
  } catch {
    problems.push("holders: holder balances exceed total supply");
  }
  return { config: problems.length === 0 ? { supply, holders } : null, problems };
}

export function concentrationOf(config: HolderConfig): ConcentrationReport {
  return analyseConcentration(config.holders, config.supply, { topCuts: [10] });
}

export function renderConcentration(report: ConcentrationReport): string {
  const top10 = report.topShares["10"] ?? 0;
  return "  holders    top 10 hold " + (top10 * 100).toFixed(1) + "% of supply, HHI " + report.hhi.toFixed(3) + " (from the supplied file)";
}

