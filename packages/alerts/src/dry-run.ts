import type { AlertChannel, Delivery, DeliveryResult } from "./delivery.js";
import type { EngineOutcome } from "./engine.js";

/**
 * A channel that records instead of sending.
 *
 * Introducing a system that can page a person by letting it page someone is not a plan. This channel
 * counts what a real one would have sent, so a rules file can be judged against a recorded event
 * stream before anything is wired to a phone.
 */
export interface CountingChannel extends AlertChannel {
  readonly deliveries: Delivery[];
}

export function countingChannel(): CountingChannel {
  const deliveries: Delivery[] = [];
  return {
    channel: "app",
    deliveries,
    async send(delivery: Delivery): Promise<DeliveryResult> {
      deliveries.push(delivery);
      return { channel: "app", ok: true, error: null };
    },
  };
}

export interface RuleSummary {
  ruleId: string;
  fired: number;
  /** Suppression reasons in first-seen order, with counts. */
  suppressed: Array<{ reason: string; count: number }>;
}

export interface DryRunSummary {
  events: number;
  duplicates: number;
  /** Deliveries a real channel would have received. */
  wouldDeliver: number;
  failures: number;
  perRule: RuleSummary[];
}

/**
 * Summarise a batch as if it had run for real.
 *
 * The point is the shape of the answer: per rule, how often it fired and why it did not. A rule that
 * never fires and never suppresses anything has not seen an event, which is a different problem
 * from being too strict. Include configured rules even when there are no outcomes.
 */
export function summarizeDryRun(outcomes: EngineOutcome[], configuredRuleIds: readonly string[] = []): DryRunSummary {
  const perRule = new Map<string, RuleSummary>();
  let events = 0;
  let duplicates = 0;
  let wouldDeliver = 0;
  let failures = 0;

  const ensure = (ruleId: string): RuleSummary => {
    const existing = perRule.get(ruleId);
    if (existing !== undefined) return existing;
    const created: RuleSummary = { ruleId, fired: 0, suppressed: [] };
    perRule.set(ruleId, created);
    return created;
  };

  for (const ruleId of configuredRuleIds) ensure(ruleId);

  for (const outcome of outcomes) {
    if (outcome.duplicate) {
      duplicates += 1;
      continue;
    }
    events += 1;
    wouldDeliver += outcome.sent;
    failures += outcome.failed;
    for (const ruleId of outcome.fired) ensure(ruleId).fired += 1;
    for (const entry of outcome.suppressed) {
      const summary = ensure(entry.ruleId);
      const existing = summary.suppressed.find((item) => item.reason === entry.reason);
      if (existing === undefined) summary.suppressed.push({ reason: entry.reason, count: 1 });
      else existing.count += 1;
    }
  }

  return { events, duplicates, wouldDeliver, failures, perRule: [...perRule.values()].sort((a, b) => b.fired - a.fired) };
}

export function renderDryRun(summary: DryRunSummary, rulesPath: string, storePath: string): string {
  const NL = String.fromCharCode(10);
  const lines = [
    "alert dry run - no delivery was attempted",
    "",
    "  rules  " + summary.perRule.length + " from " + rulesPath,
    "  events " + summary.events + " from " + storePath + (summary.duplicates > 0 ? " (" + summary.duplicates + " duplicate key(s) ignored)" : ""),
    "  would  " + summary.wouldDeliver + " notification(s)" + (summary.failures > 0 ? ", " + summary.failures + " failure(s)" : ""),
    "",
  ];
  for (const rule of summary.perRule) {
    const reasons = rule.suppressed.map((entry) => entry.count + "x " + entry.reason).join(", ");
    lines.push("  " + rule.ruleId.padEnd(22) + " fired " + String(rule.fired).padStart(3) + "   " + (reasons.length > 0 ? "suppressed: " + reasons : "never suppressed"));
  }
  // "watched something nobody traded" is not the same as "too strict": the first never had a
  // chance, and its only suppression reason is that every event was about something else.
  const unwatched = summary.perRule.filter(
    (rule) =>
      rule.fired === 0 &&
      (rule.suppressed.length === 0 ||
        rule.suppressed.every((entry) => entry.reason === "event is for another token" || entry.reason === "event is from another wallet")),
  );
  if (unwatched.length > 0) {
    lines.push("", "  no event mentions what these rules watch - they were never given a chance:");
    for (const rule of unwatched) lines.push("    " + rule.ruleId);
  }
  return lines.join(NL);
}
