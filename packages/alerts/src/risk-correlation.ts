import type { Channel } from "./alerts.js";
import type { ConcentrationDelivery, ConcentrationOutcome } from "./concentration-alert.js";
import type { Delivery } from "./delivery.js";
import type { DevSellDelivery, DevSellOutcome, DevWalletRole } from "./dev-sell-alert.js";

/**
 * Correlates holder-concentration and dev-sell outcomes per token into one batch.
 *
 * The two alerters judge one observation or trade at a time. This module reads a window of their
 * outcomes and answers one question for each token mint: did both risks show up, one of them, neither,
 * or can we not tell? It is pure. It sends nothing, writes nothing and never mutates its input. The
 * records it returns are delivery and suppression evidence for the host to hand to channels.
 *
 * Token status, decided per mint:
 * - "elevated": both signals are active.
 * - "suppressed-unknown": not elevated, and at least one signal is unknown. Missing, unavailable or
 *   unrecognised data, or no evaluated input at all for a signal, lands here and never in "quiet".
 * - "single-signal": exactly one signal is active and the other was observed below its threshold.
 * - "quiet": both signals were observed below their thresholds on valid data, and nothing else.
 *
 * A signal is active when a risk delivery fired in the batch (an upward concentration crossing, or any
 * dev-sell), or when valid data showed it at or above its threshold but a throttle, a first-touch
 * marker or a fresh baseline withheld the delivery. A throttle decides how often a phone buzzes, not
 * how risky a token is, so a withheld signal still counts. A batch is a window: a signal counts as
 * active if any input in the window showed it so, even if a later input fell back below.
 *
 * Outcomes do not carry their mint unless they hold a delivery. Tag each outcome with the mint it was
 * observed for (`{ ...alerts.observe(observation, key), mint: observation.mint }`). An untagged
 * outcome without deliveries cannot be placed: it is listed as unattributed and, when it could hide a
 * risk or a gap, no token in the batch is reported as "quiet" or "single-signal".
 *
 * Suppression reasons are matched by their exact text, as the two alerters write them. A reason this
 * module does not recognise counts as a gap, so a change of wording upstream can only ever make the
 * batch more careful.
 */

export type TokenRiskStatus = "elevated" | "single-signal" | "suppressed-unknown" | "quiet";

export type TokenRiskSignalName = "concentration" | "dev-sell";

/** fired: a risk delivery fired; held: active but withheld; below: observed below; unknown: no valid reading. */
export type TokenRiskSignalStatus = "fired" | "held" | "below" | "unknown";

/** How one suppression was read. A gap is missing, unavailable or unrecognised data. */
export type TokenRiskReading = "gap" | "held" | "below" | "not-applicable";

/** A concentration outcome, optionally tagged with the mint of its observation. */
export type TaggedConcentrationOutcome = ConcentrationOutcome & { readonly mint?: string };

/** A dev-sell outcome, optionally tagged with the mint of its trade. */
export type TaggedDevSellOutcome = DevSellOutcome & { readonly mint?: string };

export interface TokenRiskCorrelationInput {
  /** In the order the concentration alerter returned them; the order decides which side "no crossing" means. */
  concentration: readonly TaggedConcentrationOutcome[];
  /** In the order the dev-sell alerter returned them. */
  devSell: readonly TaggedDevSellOutcome[];
}

export interface TokenRiskSuppression {
  signal: TokenRiskSignalName;
  /** The outcome's observation or trade key. */
  key: string;
  ruleId: string;
  reason: string;
  reading: TokenRiskReading;
}

export interface TokenRiskSignal {
  status: TokenRiskSignalStatus;
  /** Why the status is held or unknown, as "<ruleId>: <reason>" lines in first-seen order, each once. */
  reasons: string[];
}

export interface TokenRiskEvidence {
  state: "observed";
  /** Each upward concentration delivery of this token in the batch, sorted oldest first. */
  concentration: Array<{ ruleId: string; at: number; topN: number; shareBps: number; thresholdBps: number; source: string }>;
  /** Each dev-sell delivery of this token in the batch, oldest first. */
  devSell: Array<{ ruleId: string; at: number; wallet: string; role: DevWalletRole; soldBps: number; minSoldBps: number; windowSeconds: number }>;
  /** Unix seconds of the earliest and latest constituent delivery. */
  firstAt: number;
  lastAt: number;
}

export interface TokenRiskDelivery extends Delivery {
  kind: "token-risk-correlated";
  evidence: TokenRiskEvidence;
}

export interface TokenRiskAlert {
  mint: string;
  status: TokenRiskStatus;
  concentration: TokenRiskSignal;
  devSell: TokenRiskSignal;
  /** Why the status is "suppressed-unknown"; empty for every other status. */
  gaps: string[];
  /** The token's own deliveries, oldest first; at equal times concentration comes before dev-sell. */
  deliveries: Array<ConcentrationDelivery | DevSellDelivery>;
  /** One combined record when both signals delivered in the batch; withheld signals never make one. */
  correlated: TokenRiskDelivery | null;
  /** Concentration suppressions in input order, then dev-sell suppressions in input order. */
  suppressed: TokenRiskSuppression[];
}

export interface TokenRiskUnattributed {
  signal: TokenRiskSignalName;
  key: string;
  suppressed: TokenRiskSuppression[];
  /** True when one of its suppressions could hide a risk or a gap of some token in the batch. */
  blocking: boolean;
}

export interface TokenRiskAlertBatch {
  /** One record per mint, in code-unit order of the mint string. */
  tokens: TokenRiskAlert[];
  /** Untagged outcomes without deliveries, in input order (concentration first). */
  unattributed: TokenRiskUnattributed[];
  /** Duplicate outcomes skipped: the alerter evaluated them zero times. */
  duplicates: number;
  counts: Record<TokenRiskStatus, number>;
}

/** ruleId of every correlated delivery. */
export const TOKEN_RISK_CORRELATION_RULE_ID = "token-risk-correlation";

const CHANNEL_ORDER: readonly Channel[] = ["app", "telegram", "discord", "webhook"];

/** checkAlert reasons that mean the rule did not evaluate this input at all. */
const NOT_APPLICABLE = ["event is for another token", "event is from another wallet"];

const NO_EVALUATION: Record<TokenRiskSignalName, string> = {
  concentration: "no evaluated concentration observation for this mint in the batch",
  "dev-sell": "no evaluated dev-wallet trade for this mint in the batch",
};

const UNATTRIBUTED_GAP = "an outcome in the batch has no mint and could hide a risk or a gap";

type Side = "above" | "below";

interface TokenGroup {
  mint: string;
  /** Side last told for each concentration rule id, from deliveries and baselines earlier in the input. */
  told: Record<string, Side>;
  concentrationDeliveries: ConcentrationDelivery[];
  devSellDeliveries: DevSellDelivery[];
  concentration: ReadSuppression[];
  devSell: ReadSuppression[];
}

/** A suppression with the "<ruleId>: <reason>" line it contributes to its signal's reasons. */
interface ReadSuppression {
  entry: TokenRiskSuppression;
  line: string;
}

/**
 * Read one concentration suppression. `told` is the last side told for this rule, if the batch holds
 * one; "no crossing" keeps that side, and a withheld crossing (throttle, first touch) flips it.
 */
function evaluateConcentrationReason(reason: string, told: Side | undefined): { reading: TokenRiskReading; side?: Side; note?: string } {
  if (reason.startsWith("concentration unknown:") || reason.startsWith("concentration unavailable:")) return { reading: "gap" };
  if (reason === "baseline seeded above the threshold") return { reading: "held", side: "above" };
  if (reason === "baseline seeded below the threshold") return { reading: "below", side: "below" };
  if (NOT_APPLICABLE.includes(reason) || reason.startsWith("observation measures top ")
    || reason === "stale observation: older than the last accepted one") {
    return { reading: "not-applicable" };
  }
  const crossing = reason === "throttled" || reason === "already alerted on this token";
  if (reason === "no crossing" || crossing) {
    if (told === undefined) return { reading: "gap", note: " (side not established in this batch)" };
    const side: Side = crossing ? (told === "above" ? "below" : "above") : told;
    return { reading: side === "above" ? "held" : "below" };
  }
  return { reading: "gap" };
}

function evaluateDevSellReason(reason: string): TokenRiskReading {
  if (reason.startsWith("dev sell unknown:")) return "gap";
  if (reason === "below the sell threshold" || reason === "not a sell") return "below";
  if (reason === "throttled" || reason === "already alerted on this token") return "held";
  if (NOT_APPLICABLE.includes(reason) || reason === "trade is not from a listed dev wallet") return "not-applicable";
  return "gap";
}

function checkText(value: unknown, what: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) throw new TypeError(what + " must be a nonempty string");
}

/** Shape checks shared by both outcome kinds; returns the mint the outcome belongs to, if it names one. */
function checkOutcome(outcome: TaggedConcentrationOutcome | TaggedDevSellOutcome, signal: TokenRiskSignalName): string | undefined {
  if (typeof outcome !== "object" || outcome === null) throw new TypeError(signal + " outcome must be an object");
  checkText(outcome.key, signal + " outcome key");
  if (typeof outcome.duplicate !== "boolean" || !Array.isArray(outcome.deliveries) || !Array.isArray(outcome.suppressed)) {
    throw new TypeError(signal + " outcome must carry duplicate, deliveries and suppressed");
  }
  if (outcome.duplicate && (outcome.deliveries.length > 0 || outcome.suppressed.length > 0)) {
    throw new TypeError("a duplicate " + signal + " outcome cannot carry deliveries or suppressions");
  }
  let mint: string | undefined;
  if (outcome.mint !== undefined) {
    checkText(outcome.mint, signal + " outcome mint");
    mint = outcome.mint;
  }
  const kind = signal === "concentration" ? "holder-concentration" : "dev-sell";
  for (const delivery of outcome.deliveries) {
    if (typeof delivery !== "object" || delivery === null || delivery.kind !== kind) {
      throw new TypeError(signal + " outcome holds a delivery that is not " + kind);
    }
    checkText(delivery.mint, signal + " delivery mint");
    checkText(delivery.ruleId, signal + " delivery rule id");
    if (!Number.isFinite(delivery.at) || delivery.at < 0 || delivery.at > 8_640_000_000_000) {
      throw new RangeError(signal + " delivery time must be finite Unix seconds");
    }
    if (!Array.isArray(delivery.channels) || delivery.channels.some(channel => !CHANNEL_ORDER.includes(channel))) {
      throw new TypeError(signal + " delivery channels must be known channels");
    }
    if (typeof delivery.evidence !== "object" || delivery.evidence === null) throw new TypeError(signal + " delivery needs evidence");
    if (delivery.kind === "holder-concentration" && delivery.evidence.direction !== "above" && delivery.evidence.direction !== "below") {
      throw new TypeError("concentration delivery direction must be above or below");
    }
    if (mint !== undefined && delivery.mint !== mint) throw new TypeError(signal + " outcome mint disagrees with its deliveries");
    mint = delivery.mint;
  }
  for (const entry of outcome.suppressed) {
    if (typeof entry !== "object" || entry === null) throw new TypeError(signal + " suppression must be an object");
    checkText(entry.ruleId, signal + " suppression rule id");
    checkText(entry.reason, signal + " suppression reason");
  }
  return mint;
}

function compareMints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function percent(bps: number): string {
  return String(Math.floor(bps / 100)) + "." + String(bps % 100).padStart(2, "0") + "%";
}

function pushOnce(lines: string[], line: string): void {
  if (!lines.includes(line)) lines.push(line);
}

/**
 * Fired beats held beats unknown beats below: a risk seen once in the window stays seen, and a gap is
 * never read as below. `fired` counts risk deliveries; `fell` counts deliveries reporting a valid
 * reading below the threshold, such as a downward concentration crossing.
 */
function summarizeSignal(signal: TokenRiskSignalName, fired: number, fell: number, suppressed: readonly ReadSuppression[]): TokenRiskSignal {
  const lines = (reading: TokenRiskReading): string[] => {
    const out: string[] = [];
    for (const { entry, line } of suppressed) if (entry.reading === reading) pushOnce(out, line);
    return out;
  };
  if (fired > 0) return { status: "fired", reasons: [] };
  const held = lines("held");
  if (held.length > 0) return { status: "held", reasons: held };
  const gaps = lines("gap");
  if (gaps.length > 0) return { status: "unknown", reasons: gaps };
  if (fell > 0 || suppressed.some(({ entry }) => entry.reading === "below")) return { status: "below", reasons: [] };
  return { status: "unknown", reasons: [NO_EVALUATION[signal]] };
}

function isoAt(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

/** The strongest delivery of a list by a share, earliest first on ties. */
function selectStrongest<T>(list: readonly T[], share: (item: T) => number): T {
  let best = list[0] as T; // Called with a nonempty list.
  for (const item of list) if (share(item) > share(best)) best = item;
  return best;
}

function buildCorrelatedDelivery(mint: string, upward: readonly ConcentrationDelivery[], sells: readonly DevSellDelivery[]): TokenRiskDelivery {
  const times = [...upward.map(delivery => delivery.at), ...sells.map(delivery => delivery.at)];
  const firstAt = Math.min(...times);
  const lastAt = Math.max(...times);
  const constituents: readonly Delivery[] = [...upward, ...sells];
  const top = selectStrongest(upward, delivery => delivery.evidence.shareBps);
  const sell = selectStrongest(sells, delivery => delivery.evidence.soldBps);
  const evidence: TokenRiskEvidence = {
    state: "observed",
    concentration: upward.map(delivery => ({
      ruleId: delivery.ruleId,
      at: delivery.at,
      topN: delivery.evidence.topN,
      shareBps: delivery.evidence.shareBps,
      thresholdBps: delivery.evidence.thresholdBps,
      source: delivery.evidence.source,
    })),
    devSell: sells.map(delivery => ({
      ruleId: delivery.ruleId,
      at: delivery.at,
      wallet: delivery.evidence.wallet,
      role: delivery.evidence.role,
      soldBps: delivery.evidence.soldBps,
      minSoldBps: delivery.evidence.minSoldBps,
      windowSeconds: delivery.evidence.windowSeconds,
    })),
    firstAt,
    lastAt,
  };
  const message = mint + " correlated risk: top " + String(top.evidence.topN) + " holders crossed above "
    + percent(top.evidence.thresholdBps) + " (now " + percent(top.evidence.shareBps) + ") and a " + sell.evidence.role
    + " wallet sold " + percent(sell.evidence.soldBps) + " of its tokens within " + String(sell.evidence.windowSeconds)
    + " s; " + String(upward.length) + " concentration and " + String(sells.length) + " dev-sell deliveries seen between "
    + isoAt(firstAt) + " and " + isoAt(lastAt) + ". Two observations together, not proof of coordination or intent.";
  return {
    kind: "token-risk-correlated",
    ruleId: TOKEN_RISK_CORRELATION_RULE_ID,
    mint,
    channels: CHANNEL_ORDER.filter(channel => constituents.some(delivery => delivery.channels.includes(channel))),
    message,
    at: lastAt,
    evidence,
  };
}

/**
 * Pairs concentration and dev-sell outcomes into one deterministic batch, grouped by token mint.
 *
 * Throws on malformed input before building anything: a non-array list, an outcome without its
 * fields, a delivery of the wrong kind or with a bad time or channel, or a mint tag that disagrees
 * with the outcome's own deliveries.
 */
export function correlateTokenRiskOutcomes(input: TokenRiskCorrelationInput): TokenRiskAlertBatch {
  // `as unknown` stops Array.isArray from widening these readonly lists into any[] arrays.
  if (typeof input !== "object" || input === null || !Array.isArray(input.concentration as unknown) || !Array.isArray(input.devSell as unknown)) {
    throw new TypeError("token risk input must hold concentration and devSell outcome lists");
  }
  const concentrationMints = input.concentration.map(outcome => checkOutcome(outcome, "concentration"));
  const devSellMints = input.devSell.map(outcome => checkOutcome(outcome, "dev-sell"));

  const groups: Record<string, TokenGroup> = Object.create(null);
  const unattributed: TokenRiskUnattributed[] = [];
  let duplicates = 0;
  const groupFor = (mint: string): TokenGroup => groups[mint] ??= {
    mint, told: Object.create(null), concentrationDeliveries: [], devSellDeliveries: [], concentration: [], devSell: [],
  };

  input.concentration.forEach((outcome, i) => {
    if (outcome.duplicate) { duplicates += 1; return; }
    const mint = concentrationMints[i];
    const group = mint === undefined ? undefined : groupFor(mint);
    for (const delivery of outcome.deliveries) {
      group!.concentrationDeliveries.push(delivery); // A delivery always names the mint.
      group!.told[delivery.ruleId] = delivery.evidence.direction;
    }
    const read: ReadSuppression[] = outcome.suppressed.map(({ ruleId, reason }) => {
      const verdict = evaluateConcentrationReason(reason, group?.told[ruleId]);
      if (verdict.side !== undefined && group !== undefined) group.told[ruleId] = verdict.side;
      return {
        entry: { signal: "concentration", key: outcome.key, ruleId, reason, reading: verdict.reading },
        line: ruleId + ": " + reason + (verdict.note ?? ""),
      };
    });
    if (group !== undefined) group.concentration.push(...read);
    else unattributed.push({ signal: "concentration", key: outcome.key, suppressed: read.map(({ entry }) => entry), blocking: false });
  });

  input.devSell.forEach((outcome, i) => {
    if (outcome.duplicate) { duplicates += 1; return; }
    const mint = devSellMints[i];
    const group = mint === undefined ? undefined : groupFor(mint);
    if (group !== undefined) group.devSellDeliveries.push(...outcome.deliveries);
    const read: ReadSuppression[] = outcome.suppressed.map(({ ruleId, reason }) => ({
      entry: { signal: "dev-sell", key: outcome.key, ruleId, reason, reading: evaluateDevSellReason(reason) },
      line: ruleId + ": " + reason,
    }));
    if (group !== undefined) group.devSell.push(...read);
    else unattributed.push({ signal: "dev-sell", key: outcome.key, suppressed: read.map(({ entry }) => entry), blocking: false });
  });

  for (const entry of unattributed) {
    entry.blocking = entry.suppressed.some(item => item.reading === "gap" || item.reading === "held");
  }
  const blocked = unattributed.some(entry => entry.blocking);

  const counts: Record<TokenRiskStatus, number> = { elevated: 0, "single-signal": 0, "suppressed-unknown": 0, quiet: 0 };
  const tokens = Object.keys(groups).sort(compareMints).map((mint): TokenRiskAlert => {
    const group = groups[mint]!;
    const upward = group.concentrationDeliveries.filter(delivery => delivery.evidence.direction === "above");
    const fell = group.concentrationDeliveries.length - upward.length;
    const concentration = summarizeSignal("concentration", upward.length, fell, group.concentration);
    const devSell = summarizeSignal("dev-sell", group.devSellDeliveries.length, 0, group.devSell);

    const active = (signal: TokenRiskSignal): boolean => signal.status === "fired" || signal.status === "held";
    let status: TokenRiskStatus;
    const gaps: string[] = [];
    if (active(concentration) && active(devSell)) status = "elevated";
    else if (concentration.status === "unknown" || devSell.status === "unknown") status = "suppressed-unknown";
    else if (active(concentration) || active(devSell)) status = "single-signal";
    else status = "quiet";
    if (status !== "elevated" && blocked) status = "suppressed-unknown";
    if (status === "suppressed-unknown") {
      if (concentration.status === "unknown") for (const line of concentration.reasons) pushOnce(gaps, "concentration " + line);
      if (devSell.status === "unknown") for (const line of devSell.reasons) pushOnce(gaps, "dev-sell " + line);
      if (blocked) gaps.push(UNATTRIBUTED_GAP);
    }
    counts[status] += 1;

    const deliveries: Array<ConcentrationDelivery | DevSellDelivery> = [...group.concentrationDeliveries, ...group.devSellDeliveries];
    const order = (delivery: ConcentrationDelivery | DevSellDelivery): number => delivery.kind === "holder-concentration" ? 0 : 1;
    deliveries.sort((a, b) => a.at - b.at || order(a) - order(b)); // Stable: input order breaks the rest of the ties.
    const sells = group.devSellDeliveries.slice().sort((a, b) => a.at - b.at);
    const rising = upward.slice().sort((a, b) => a.at - b.at);
    return {
      mint,
      status,
      concentration,
      devSell,
      gaps,
      deliveries,
      correlated: rising.length > 0 && sells.length > 0 ? buildCorrelatedDelivery(mint, rising, sells) : null,
      suppressed: [...group.concentration, ...group.devSell].map(({ entry }) => entry),
    };
  });

  return { tokens, unattributed, duplicates, counts };
}
