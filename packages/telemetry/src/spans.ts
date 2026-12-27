/**
 * Order timing.
 *
 * Round 10 measured five public endpoints and found that three of the six questions that decide
 * whether a product feels fast could not be answered: tap to signature, submission to confirmation,
 * and indexer lag. Those are the numbers users feel, and only Bark's own telemetry can produce
 * them.
 *
 * This module is that telemetry in its simplest honest form: named moments on one order, and the
 * differences between them. No sampling framework, no exporter, no clock reads - timestamps are
 * passed in, so a test can replay an order exactly.
 */

export type Phase = "requested" | "quoted" | "signed" | "submitted" | "confirmed" | "failed";

export interface Moment {
  phase: Phase;
  /** Unix milliseconds. */
  at: number;
  /** Optional detail: provider, venue, error code. */
  detail?: string;
}

export interface OrderTiming {
  /** Quote requested to quote received: the provider's latency. */
  quoteMs: number | null;
  /** Quote received to signature: mostly the human, so never compare it to a machine budget. */
  signMs: number | null;
  /** Signature to first submission: the wallet and the sender. */
  submitMs: number | null;
  /** Submission to confirmation: the chain. */
  confirmMs: number | null;
  /** First moment to last, whatever happened in between. */
  totalMs: number;
  /** True when the order reached confirmation. */
  settled: boolean;
}

const ORDER: Phase[] = ["requested", "quoted", "signed", "submitted", "confirmed"];

/**
 * Computes the intervals between moments.
 *
 * Moments must be in order and must not go backwards; an out-of-order trace is a bug in the
 * instrumentation, and averaging over it would hide that bug behind a plausible number.
 */
export function measureOrder(moments: readonly Moment[]): OrderTiming {
  if (moments.length === 0) {
    throw new Error("a timing needs at least one moment");
  }
  if (!phasesInOrder(moments)) {
    throw new Error("phases are out of order");
  }
  for (let i = 0; i < moments.length; i += 1) {
    const moment = moments[i]!;
    if (!Number.isFinite(moment.at)) {
      throw new Error("timestamp must be finite at " + moment.phase);
    }
    if (i > 0 && moment.at < moments[i - 1]!.at) {
      throw new Error("moments are out of order at " + moment.phase);
    }
  }

  const at = new Map<Phase, number>();
  for (const moment of moments) {
    if (!at.has(moment.phase)) at.set(moment.phase, moment.at);
  }

  const diff = (from: Phase, to: Phase): number | null => {
    const a = at.get(from);
    const b = at.get(to);
    return a === undefined || b === undefined ? null : b - a;
  };

  const first = moments[0]!.at;
  const last = moments[moments.length - 1]!.at;
  const totalMs = last - first;
  // With nondecreasing timestamps, a finite total bounds every individual interval.
  if (!Number.isFinite(totalMs)) {
    throw new Error("total interval must be finite");
  }

  return {
    quoteMs: diff("requested", "quoted"),
    signMs: diff("quoted", "signed"),
    submitMs: diff("signed", "submitted"),
    confirmMs: diff("submitted", "confirmed"),
    totalMs,
    settled: at.has("confirmed"),
  };
}

/**
 * True when the phases present are a legal prefix of the order lifecycle.
 * Consecutive nonterminal repeats represent retries (timings use the first occurrence).
 * Failure can end any nonempty unfinished prefix; neither failure nor confirmation can be followed
 * by another moment. A new attempt after a terminal phase needs its own trace.
 */
export function phasesInOrder(moments: readonly Moment[]): boolean {
  let lastIndex = -1;
  for (let i = 0; i < moments.length; i += 1) {
    const moment = moments[i]!;
    if (lastIndex === ORDER.length - 1) return false;
    if (moment.phase === "failed") return lastIndex >= 0 && i === moments.length - 1;
    const index = ORDER.indexOf(moment.phase);
    if (index < 0 || (index !== lastIndex && index !== lastIndex + 1)) return false;
    lastIndex = index;
  }
  return true;
}
