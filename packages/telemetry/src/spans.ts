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
export function measureOrder(moments: Moment[]): OrderTiming {
  if (moments.length === 0) {
    throw new Error("a timing needs at least one moment");
  }
  for (let i = 1; i < moments.length; i += 1) {
    if (moments[i]!.at < moments[i - 1]!.at) {
      throw new Error("moments are out of order at " + moments[i]!.phase);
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

  return {
    quoteMs: diff("requested", "quoted"),
    signMs: diff("quoted", "signed"),
    submitMs: diff("signed", "submitted"),
    confirmMs: diff("submitted", "confirmed"),
    totalMs: last - first,
    settled: at.has("confirmed"),
  };
}

/** True when the phases present are a legal prefix of the order lifecycle. */
export function phasesInOrder(moments: Moment[]): boolean {
  let lastIndex = -1;
  for (const moment of moments) {
    if (moment.phase === "failed") continue;
    const index = ORDER.indexOf(moment.phase);
    if (index < lastIndex) return false;
    lastIndex = index;
  }
  return true;
}
