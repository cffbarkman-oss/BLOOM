import {
  classifySimulation,
  honeypotFactor,
  type SellSimulationContext,
  type SimulationResponse,
  type VerdictDetail,
} from "./honeypot.js";

/**
 * Honeypot assessment summary: one pure call that reads a sell simulation and, when the caller has
 * them, the sell's quoted and observed proceeds, and names one of five classes.
 *
 * | Class | When | Severity |
 * | --- | --- | --- |
 * | revert | classifySimulation says the sell reverted (attributed or not) | high |
 * | zero-output | the sell ran and paid 0 against a positive quote | high |
 * | high-tax | the sell ran and paid at least `highTaxBps` of the quote less than quoted | high |
 * | clean | the sell ran and paid within `highTaxBps` of the quote | null |
 * | indeterminate | no usable run, or the proceeds evidence is unusable | null |
 *
 * The summary only adds evidence on top of the classifier. It never lowers what honeypotFactor
 * says: a revert is high whatever the proceeds say, and a result the classifier could not read
 * stays indeterminate even when the caller reports 0 proceeds (nothing ran, so nothing was paid).
 *
 * Proceeds are compared only for a run bound to the sell by a context, so the programs that ran
 * are the sell's own. Both amounts must be bigint atomic units of the quote asset. No number holds
 * every u64 amount exactly, so numbers are refused. So are missing, negative and non-finite values.
 * Every refusal is indeterminate, never clean.
 *
 * Clean is one observation, at one size and one slot. It carries no severity and is no safety
 * verdict, since missing protection never reads as safety. Quote and simulation must read the same
 * pool state. A stale quote makes a price move look like a shortfall.
 */

export type HoneypotAssessmentClass = "clean" | "high-tax" | "zero-output" | "revert" | "indeterminate";

export interface HoneypotAssessmentInput {
  /** The `result` of a simulateTransaction reply, as classifySimulation takes it. */
  response: SimulationResponse;
  /** The sell's mint owner and top-level programs; without it no proceeds are compared. */
  context?: SellSimulationContext;
  /** What the quote says this sell pays, in atomic units of the quote asset. */
  quotedProceeds?: bigint;
  /** What the simulated sell paid, in the same atomic units (balance after minus before). */
  observedProceeds?: bigint;
  /** Whole basis points, 1 to 10000; DEFAULT_HIGH_TAX_BPS when absent. */
  highTaxBps?: number;
}

/** The compared proceeds. `shortfall` is 0 when the sell paid at least the quote. */
export interface HoneypotProceeds {
  quoted: bigint;
  observed: bigint;
  shortfall: bigint;
  /** The shortfall in basis points of the quote, rounded down: a whole number from 0 to 10000. */
  shortfallBps: number;
}

export type HoneypotFactor = ReturnType<typeof honeypotFactor>;

export interface HoneypotAssessment {
  assessment: HoneypotAssessmentClass;
  /** "high" for revert, zero-output and high-tax. Null (no rating) for clean and indeterminate. */
  severity: "high" | null;
  /** The one line a page shows. */
  sentence: string;
  /** The facts behind the class, in order. */
  reasons: string[];
  /** The high-tax line this summary used. */
  highTaxBps: number;
  /** Set only when the proceeds were compared: clean, high-tax and zero-output. */
  proceeds: HoneypotProceeds | null;
  /** classifySimulation's result, unchanged. */
  detail: VerdictDetail;
  /** honeypotFactor's result for that detail, unchanged. */
  factor: HoneypotFactor;
}

/** Default line, 10%. A sell paid a tenth or more under its quote is then high-tax. */
export const DEFAULT_HIGH_TAX_BPS = 1_000;

const FULL_BPS = 10_000n;

/** The reason an amount cannot be compared, or null for a nonnegative bigint. */
function amountProblem(value: unknown): string | null {
  if (value === undefined || value === null) return "missing";
  if (typeof value === "bigint") return value < 0n ? "negative" : null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "not finite";
    return value < 0 ? "negative" : "a number, not a bigint of atomic units";
  }
  return "not a bigint of atomic units";
}

function highTaxLine(value: unknown): number {
  if (value === undefined) return DEFAULT_HIGH_TAX_BPS;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > 10_000) {
    throw new RangeError("highTaxBps must be a whole number of basis points from 1 to 10000");
  }
  return value;
}

function ranFact(slot: number | null): string {
  return "the sell ran in simulation at " + (slot === null ? "an unknown slot" : "slot " + slot);
}

export function summarizeHoneypotAssessment(input: HoneypotAssessmentInput): HoneypotAssessment {
  // The input is not trusted, so each field is read once, as given.
  const source: Partial<HoneypotAssessmentInput> = input ?? {};
  const highTaxBps = highTaxLine(source.highTaxBps);
  const context = source.context;
  const quotedValue: unknown = source.quotedProceeds;
  const observedValue: unknown = source.observedProceeds;
  const detail = classifySimulation(source.response as SimulationResponse, context);
  const factor = honeypotFactor(detail);
  const unrated = (reasons: string[]): HoneypotAssessment =>
    ({ assessment: "indeterminate", severity: null, sentence: factor.sentence, reasons, highTaxBps, proceeds: null, detail, factor });

  // Any revert is high (N9). Proceeds cannot lower it, so they are not read.
  if (factor.severity === "high") {
    return { assessment: "revert", severity: "high", sentence: factor.sentence, reasons: [...detail.reasons], highTaxBps, proceeds: null, detail, factor };
  }
  // No usable run: whatever the caller says the sell paid, nothing was observed to pay it.
  if (detail.verdict !== "ran-proceeds-unchecked") return unrated([...detail.reasons]);

  const problems: string[] = [];
  if (context == null) problems.push("no sell context ties the run to the sell's programs");
  const quotedProblem = amountProblem(quotedValue);
  if (quotedProblem !== null) problems.push("quoted proceeds are " + quotedProblem);
  else if (quotedValue === 0n) problems.push("quoted proceeds are zero, so there is nothing to compare");
  const observedProblem = amountProblem(observedValue);
  if (observedProblem !== null) problems.push("observed proceeds are " + observedProblem);
  if (problems.length > 0) return unrated([...detail.reasons, ...problems]);

  const quoted = quotedValue as bigint;
  const observed = observedValue as bigint;
  const shortfall = observed < quoted ? quoted - observed : 0n;
  // Rounded down. For a whole line T, floor(x) >= T exactly when x >= T. So the class
  // below follows the exact ratio. The value fits 0 to 10000, since shortfall <= quoted.
  const shortfallBps = Number((shortfall * FULL_BPS) / quoted);
  const assessment: HoneypotAssessmentClass = observed === 0n ? "zero-output" : shortfallBps >= highTaxBps ? "high-tax" : "clean";
  const sentence = "the simulated sell paid " + observed + " of the " + quoted + " atomic units quoted, " + shortfallBps + " bps short";
  return {
    assessment,
    severity: assessment === "clean" ? null : "high",
    sentence,
    reasons: [ranFact(detail.slot), sentence],
    highTaxBps,
    proceeds: { quoted, observed, shortfall, shortfallBps },
    detail,
    factor,
  };
}
