import type { AlertDecision, AlertEvent, AlertRule, Channel } from "./alerts.js";
import { translate, type Locale } from "@bark/i18n";

/**
 * The delivery half of an alert.
 *
 * The rules decide whether an event is worth telling someone about; this decides whether telling
 * them worked. Those are different questions, and conflating them is how an alerting system starts
 * reporting success it never had: a rule that fires is not a notification that arrives.
 *
 * No network channels are included. A stdout writer and a file writer are enough to prove the
 * pipeline, testable without credentials, and honest about what is still missing.
 */

export interface Delivery {
  ruleId: string;
  mint: string;
  /** The channels this rule asked for. */
  channels: Channel[];
  message: string;
  at: number;
}

export interface DeliveryResult {
  channel: Channel;
  ok: boolean;
  /** Present only when the send failed; never a blank "ok". */
  error: string | null;
}

export interface AlertChannel {
  channel: Channel;
  send(delivery: Delivery): Promise<DeliveryResult>;
}

/** Writes one line per delivery to a caller-provided writer - a console, a test buffer, a socket. */
export function stdoutChannel(channel: Channel, write: (line: string) => void): AlertChannel {
  return {
    channel,
    async send(delivery) {
      write("[" + channel + "] " + delivery.message);
      return { channel, ok: true, error: null };
    },
  };
}

/** Appends one JSON object per delivery - the durable channel, and the one that survives a crash. */
export function fileChannel(channel: Channel, path: string, append: (path: string, text: string) => void): AlertChannel {
  return {
    channel,
    async send(delivery) {
      append(path, JSON.stringify({ ...delivery, channel }) + String.fromCharCode(10));
      return { channel, ok: true, error: null };
    },
  };
}

export interface DispatchOutcome {
  /** False when the rule did not fire; then nothing was sent and nothing failed. */
  attempted: boolean;
  results: DeliveryResult[];
  sent: number;
  failed: number;
}

/**
 * Deliver one decision to the channels the rule named.
 *
 * The split that matters: a failed or unconfigured channel is counted and reported, not swallowed.
 * The rule's state advances on fire before attempted delivery, so a failed delivery still consumes
 * the first-touch marker. That limitation is not papered over.
 */
export async function deliver(
  decision: Pick<AlertDecision, "fire">,
  rule: AlertRule,
  event: AlertEvent,
  channels: AlertChannel[],
  locale: Locale = "en",
): Promise<DispatchOutcome> {
  if (!decision.fire) {
    return { attempted: false, results: [], sent: 0, failed: 0 };
  }
  const wanted = channels.filter((channel) => rule.channels.includes(channel.channel));
  const delivery: Delivery = {
    ruleId: rule.id,
    mint: event.mint,
    channels: rule.channels,
    message: translate("alert.delivery.fired", {
      rule: rule.id, mint: event.mint.slice(0, 8), at: new Date(event.at * 1000).toISOString(),
      quote: event.quoteSize.toString(),
      quoteMint: event.quoteMint ?? translate("alert.unknown", {}, locale),
      precision: String(event.quoteDecimals ?? translate("alert.unknown", {}, locale)),
    }, locale),
    at: event.at,
  };
  const results: DeliveryResult[] = [];
  for (const channel of wanted) {
    try {
      results.push(await channel.send(delivery));
    } catch (error) {
      results.push({ channel: channel.channel, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const requested of new Set(rule.channels)) {
    if (!wanted.some(channel => channel.channel === requested)) {
      results.push({ channel: requested, ok: false, error: translate("alert.delivery.channel-missing", {}, locale) });
    }
  }
  const sent = results.filter((result) => result.ok).length;
  return { attempted: true, results, sent, failed: results.length - sent };
}
