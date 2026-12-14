import type { Channel } from "./alerts.js";
import type { Delivery } from "./delivery.js";
import { BoundedSeenSet, type SeenStats } from "./seen-set.js";

/**
 * A periodic digest: many deliveries for one recipient, batched into one record per period.
 *
 * Per-event delivery answers "tell me now"; a digest answers "tell me once, later". Two quiet
 * failures follow the batching. A retried delivery counted twice inflates the digest, and a busy
 * rule that fired forty times becomes forty lines. So an exact replay is dropped and counted (the
 * engine's bounded seen-set again), and repeats of one rule on one subject fold into one line with
 * a count and first and last times.
 *
 * A replay is recognised by the caller's replay key when one is given (the engine's event key, say),
 * scoped to the recipient, rule and subject. Without a key, the delivery's content stands in for it:
 * recipient, rule, subject, time and message. A `Delivery` carries no event id, and the engine's
 * message names only the rule, the subject prefix, the second and the quote, so two distinct events
 * with identical content in the same second are then treated as one. Pass the event key to keep them
 * apart.
 *
 * Nothing here sends anything. A flush returns digest records; the host renders and delivers them
 * through its own channels. An unaccepted input is refused with a reason and counted, never dropped
 * silently, and the bound on buffered lines reports how much it left out.
 */

/** Fixed channel order, so a digest's channel list never depends on input order. */
const CHANNEL_ORDER: readonly Channel[] = ["app", "telegram", "discord", "webhook"];

function knownChannel(value: unknown): value is Channel {
  return value === "app" || value === "telegram" || value === "discord" || value === "webhook";
}

export const DEFAULT_DIGEST_LINES_PER_RECIPIENT = 1_000;
export const DEFAULT_DIGEST_REPLAY_CAPACITY = 100_000;

export interface DigestOptions {
  /** Period length in seconds. Periods are [origin + k*period, origin + (k+1)*period). */
  periodSeconds: number;
  /** Alignment of period boundaries in unix seconds, default 0. */
  originSeconds?: number;
  /** Minimum seconds between two digests to one recipient, the same rule as an alert rule's throttle. */
  throttleSeconds?: number;
  /** Maximum distinct buffered lines per recipient. Further new lines are counted as omitted. */
  maxLinesPerRecipient?: number;
  /** Remembered exact-replay keys. Oldest expire; an expired replay counts again. */
  replayCapacity?: number;
}

/** One folded line: every accepted delivery of one rule on one subject in the digest window. */
export interface DigestLine {
  ruleId: string;
  /** The delivery's subject: a mint, or a pair for spread alerts. */
  mint: string;
  /** Message of the earliest occurrence (ties: the smaller message by code unit). */
  message: string;
  /** Union of requested channels, in fixed channel order. */
  channels: Channel[];
  /**
   * Occurrences folded into this line. Replays are not counted: by replay key when the caller gave
   * one, otherwise by content, so unkeyed deliveries with identical content in one second count once.
   */
  count: number;
  firstAt: number;
  lastAt: number;
}

export interface Digest {
  recipient: string;
  /** Start of the earliest period included, inclusive, unix seconds. */
  fromAt: number;
  /** End of the latest period included, exclusive, unix seconds. */
  toAt: number;
  /** The flush time that produced this record. */
  at: number;
  /** Union of every line's channels, in fixed channel order. */
  channels: Channel[];
  /** Ordered by first occurrence, then rule id, then subject. */
  lines: DigestLine[];
  /** Sum of line counts. */
  total: number;
  /** Occurrences left out because the recipient's line bound was reached. Not in `total`. */
  omitted: number;
  /** Occurrences whose period had already been covered by an earlier digest to this recipient. */
  late: number;
}

export interface DigestHold {
  recipient: string;
  reason: "throttled";
  /** First flush time at which this recipient's digest is no longer throttled. */
  nextAt: number;
  /** Buffered occurrences waiting, omitted ones included. */
  waiting: number;
}

export interface DigestFlush {
  /** Ordered by recipient (code unit order). */
  digests: Digest[];
  /** Recipients with closed periods that were held by the throttle, ordered by recipient. */
  held: DigestHold[];
}

export interface DigestVerdict {
  accepted: boolean;
  reason: string;
}

export interface DigestStats {
  accepted: number;
  replays: number;
  rejected: number;
  /** Occurrences still buffered (open periods or throttled), omitted ones included. */
  buffered: number;
  replayKeys: SeenStats;
}

export interface DigestBatcher {
  /**
   * Buffer one delivery for one recipient. Refusals are counted, never thrown.
   *
   * `replayKey`, when given, identifies the underlying event (for example the engine's event key) and
   * replaces the content-based replay check: the same key for the same recipient, rule and subject is
   * a replay; different keys are distinct occurrences even when their content is identical.
   */
  add(recipient: string, delivery: Delivery, replayKey?: string): DigestVerdict;
  /** Emit a digest per recipient for every period that has closed by `now`, unless throttled. */
  flush(now: number): DigestFlush;
  stats(): DigestStats;
}

interface Fold {
  ruleId: string;
  mint: string;
  message: string;
  channels: Record<string, true>;
  count: number;
  firstAt: number;
  lastAt: number;
}

interface Period {
  start: number;
  lines: Record<string, Fold>;
  omitted: number;
  late: number;
}

interface Recipient {
  periods: Record<string, Period>;
  lineCount: number;
  lastSentAt?: number;
  coveredUntil?: number;
}

function wholeSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Length-prefixed concatenation: no separator inside a part can collide with another split. */
function keyOf(parts: readonly string[]): string {
  let out = "";
  for (const part of parts) out += String(part.length) + ":" + part;
  return out;
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function orderedChannels(set: Record<string, true>): Channel[] {
  return CHANNEL_ORDER.filter(channel => set[channel] === true);
}

function deliveryProblem(recipient: unknown, delivery: unknown, replayKey: unknown): string | null {
  if (typeof recipient !== "string" || recipient.trim().length === 0) return "recipient must be a nonempty string";
  if (typeof delivery !== "object" || delivery === null) return "delivery must be an object";
  const { ruleId, mint, message, at, channels } = delivery as Partial<Record<keyof Delivery, unknown>>;
  if (typeof ruleId !== "string" || ruleId.trim().length === 0) return "rule id must be a nonempty string";
  if (typeof mint !== "string" || mint.length === 0) return "subject must be a nonempty string";
  if (typeof message !== "string") return "message must be a string";
  if (!wholeSeconds(at)) return "time must be whole nonnegative unix seconds";
  if (!Array.isArray(channels)) return "channels must be a list";
  if (channels.length === 0) return "no delivery channel configured";
  if (!channels.every(knownChannel)) return "unknown channel";
  if (replayKey !== undefined && (typeof replayKey !== "string" || replayKey.length === 0)) return "replay key must be a nonempty string when given";
  return null;
}

/**
 * Create a digest batcher.
 *
 * Output is independent of the order deliveries were added in: line order, the kept message and
 * channel order are all derived from values, never from arrival.
 */
export function createDigestBatcher(options: DigestOptions): DigestBatcher {
  const period = options.periodSeconds;
  const origin = options.originSeconds ?? 0;
  const throttle = options.throttleSeconds;
  const maxLines = options.maxLinesPerRecipient ?? DEFAULT_DIGEST_LINES_PER_RECIPIENT;
  if (!Number.isSafeInteger(period) || period < 1) throw new Error("digest period must be a positive integer number of seconds");
  if (!wholeSeconds(origin)) throw new Error("digest origin must be whole nonnegative unix seconds");
  if (throttle !== undefined && !wholeSeconds(throttle)) throw new Error("digest throttle must be a nonnegative integer number of seconds");
  if (!Number.isSafeInteger(maxLines) || maxLines < 1) throw new Error("digest line bound must be a positive integer");
  const replays = new BoundedSeenSet(options.replayCapacity ?? DEFAULT_DIGEST_REPLAY_CAPACITY);

  const recipients: Record<string, Recipient> = Object.create(null) as Record<string, Recipient>;
  let accepted = 0;
  let replayed = 0;
  let rejected = 0;

  const periodStart = (at: number): number => origin + Math.floor((at - origin) / period) * period;

  return {
    add(recipient, delivery, replayKey) {
      const problem = deliveryProblem(recipient, delivery, replayKey);
      if (problem !== null) {
        rejected += 1;
        return { accepted: false, reason: problem };
      }
      // The second part tags the key's kind, so a caller key can never collide with a content key.
      const seenKey = replayKey !== undefined
        ? keyOf([recipient, "event", delivery.ruleId, delivery.mint, replayKey])
        : keyOf([recipient, "content", delivery.ruleId, delivery.mint, String(delivery.at), delivery.message]);
      if (replays.has(seenKey)) {
        replayed += 1;
        return { accepted: false, reason: "duplicate delivery" };
      }
      replays.add(seenKey);
      accepted += 1;

      const owner = recipients[recipient] ??= { periods: Object.create(null) as Record<string, Period>, lineCount: 0 };
      const start = periodStart(delivery.at);
      const bucket = owner.periods[String(start)] ??= { start, lines: Object.create(null) as Record<string, Fold>, omitted: 0, late: 0 };
      if (owner.coveredUntil !== undefined && start + period <= owner.coveredUntil) bucket.late += 1;
      const lineKey = keyOf([delivery.ruleId, delivery.mint]);
      const line = bucket.lines[lineKey];
      if (line === undefined) {
        if (owner.lineCount >= maxLines) {
          bucket.omitted += 1;
          return { accepted: true, reason: "line bound reached; counted as omitted" };
        }
        owner.lineCount += 1;
        const channels: Record<string, true> = Object.create(null) as Record<string, true>;
        for (const channel of delivery.channels) channels[channel] = true;
        bucket.lines[lineKey] = {
          ruleId: delivery.ruleId, mint: delivery.mint, message: delivery.message, channels,
          count: 1, firstAt: delivery.at, lastAt: delivery.at,
        };
        return { accepted: true, reason: "buffered" };
      }
      line.count += 1;
      for (const channel of delivery.channels) line.channels[channel] = true;
      if (delivery.at < line.firstAt || (delivery.at === line.firstAt && byCodeUnit(delivery.message, line.message) < 0)) {
        line.message = delivery.message;
      }
      if (delivery.at < line.firstAt) line.firstAt = delivery.at;
      if (delivery.at > line.lastAt) line.lastAt = delivery.at;
      return { accepted: true, reason: "folded into an existing line" };
    },

    flush(now) {
      if (!wholeSeconds(now)) throw new Error("flush time must be whole nonnegative unix seconds");
      const digests: Digest[] = [];
      const held: DigestHold[] = [];
      for (const recipient of Object.keys(recipients).sort(byCodeUnit)) {
        const owner = recipients[recipient]!; // Key read from the same record.
        const closed = Object.values(owner.periods).filter(bucket => bucket.start + period <= now).sort((a, b) => a.start - b.start);
        if (closed.length === 0) continue;
        if (throttle !== undefined && owner.lastSentAt !== undefined && now - owner.lastSentAt < throttle) {
          let waiting = 0;
          for (const bucket of closed) {
            waiting += bucket.omitted;
            for (const line of Object.values(bucket.lines)) waiting += line.count;
          }
          held.push({ recipient, reason: "throttled", nextAt: owner.lastSentAt + throttle, waiting });
          continue;
        }

        const merged: Record<string, Fold> = Object.create(null) as Record<string, Fold>;
        let omitted = 0;
        let late = 0;
        for (const bucket of closed) {
          omitted += bucket.omitted;
          late += bucket.late;
          for (const [key, line] of Object.entries(bucket.lines)) {
            owner.lineCount -= 1;
            const into = merged[key];
            if (into === undefined) {
              merged[key] = { ...line, channels: { ...line.channels } };
              continue;
            }
            into.count += line.count;
            for (const channel of Object.keys(line.channels)) into.channels[channel] = true;
            if (line.firstAt < into.firstAt || (line.firstAt === into.firstAt && byCodeUnit(line.message, into.message) < 0)) {
              into.message = line.message;
            }
            if (line.firstAt < into.firstAt) into.firstAt = line.firstAt;
            if (line.lastAt > into.lastAt) into.lastAt = line.lastAt;
          }
          delete owner.periods[String(bucket.start)];
        }

        const all: Record<string, true> = Object.create(null) as Record<string, true>;
        const lines: DigestLine[] = Object.values(merged).map(line => {
          for (const channel of Object.keys(line.channels)) all[channel] = true;
          return {
            ruleId: line.ruleId, mint: line.mint, message: line.message, channels: orderedChannels(line.channels),
            count: line.count, firstAt: line.firstAt, lastAt: line.lastAt,
          };
        }).sort((a, b) => a.firstAt - b.firstAt || byCodeUnit(a.ruleId, b.ruleId) || byCodeUnit(a.mint, b.mint));
        const toAt = closed[closed.length - 1]!.start + period; // closed is nonempty.
        digests.push({
          recipient,
          fromAt: closed[0]!.start,
          toAt,
          at: now,
          channels: orderedChannels(all),
          lines,
          total: lines.reduce((sum, line) => sum + line.count, 0),
          omitted,
          late,
        });
        owner.lastSentAt = now;
        owner.coveredUntil = owner.coveredUntil === undefined ? toAt : Math.max(owner.coveredUntil, toAt);
      }
      return { digests, held };
    },

    stats() {
      let buffered = 0;
      for (const owner of Object.values(recipients)) {
        for (const bucket of Object.values(owner.periods)) {
          buffered += bucket.omitted;
          for (const line of Object.values(bucket.lines)) buffered += line.count;
        }
      }
      return { accepted, replays: replayed, rejected, buffered, replayKeys: replays.stats() };
    },
  };
}
