import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
import type { Channel } from "./alerts.js";
import type { AlertChannel, Delivery, DeliveryResult } from "./delivery.js";

/**
 * Network alert channels: Telegram, Discord and a generic webhook.
 *
 * Payloads are built by pure functions so they can be asserted without a token, and the HTTP call is
 * injected so a test can prove both the success and the failure path. No credentials are read here and
 * no message is sent by this module on its own.
 *
 * Limits that are part of the platforms, not preferences: Telegram caps a message at 4096 characters,
 * Discord at 2000, and Telegram MarkdownV2 requires sixteen characters to be escaped. Truncating
 * instead of failing is deliberate - a trimmed alert beats a silent one.
 */

export const TELEGRAM_MAX = 4096;
export const DISCORD_MAX = 2000;

/**
 * Type guards for callers outside TypeScript (CLI flags, JSON-built rules, injected fetch results).
 * A non-string would otherwise be coerced: `String(undefined)` posts the word "undefined" as an alert,
 * and `.replace` on a number throws an unhelpful message. The error names the input, never its value.
 */
function requireString(value: unknown, what: string): asserts value is string {
  if (typeof value !== "string") throw new TypeError(what + " must be a string");
}

/** Every request builder reads `delivery.message`; refuse a missing delivery before touching it. */
function requireDeliveryMessage(delivery: unknown): asserts delivery is Delivery {
  if (typeof delivery !== "object" || delivery === null) throw new TypeError("a delivery must be an object");
  requireString((delivery as { message?: unknown }).message, "a delivery message");
}

/**
 * Strict WHATWG parse of an outbound HTTPS destination. The returned URL is the one that was checked,
 * so the caller posts to `href` and the fetch cannot re-read a different authority from the raw text.
 * Embedded credentials are refused, since they would leak into logs and previews and are never needed.
 * The error text is fixed and never echoes the URL, which may hold a webhook token.
 */
function httpsDestination(raw: unknown, refusal: string): URL {
  requireString(raw, "a destination URL");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(refusal);
  }
  if (url.protocol !== "https:" || url.hostname.length === 0 || url.username !== "" || url.password !== "") throw new Error(refusal);
  return url;
}

const DISCORD_HOSTS: readonly string[] = ["discord.com", "discordapp.com"];
const DISCORD_WEBHOOK_PATH = "/api/webhooks/";

export function escapeTelegramMarkdownV2(text: string): string {
  requireString(text, "Telegram text");
  return text.replace(/[_*[\]()~`>#+\-=|{}.!\\]/g, (match) => "\\" + match);
}

export function clampMessage(text: string, max: number): string {
  requireString(text, "message text");
  return clampEncodedMessage(text, max, value => value);
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Keep whole code points (and their combining marks), conservatively budgeting UTF-16 units. */
function clampEncodedMessage(text: string, max: number, encode: (value: string) => string): string {
  if (!Number.isSafeInteger(max) || max < 0) throw new Error("message limit must be a nonnegative integer");
  if (max === 0) return "";
  const encoded = encode(text);
  if (encoded.length <= max) return encoded;
  let prefix = "";
  for (const { segment } of graphemes.segment(text)) {
    const token = encode(segment);
    // Encode whole segments, so Markdown escape prefixes cannot be detached either.
    if (prefix.length + token.length > max - 1) break;
    prefix += token;
  }
  return prefix + "…";
}

export interface TelegramRequest {
  method: "sendMessage";
  chatId: string;
  body: { chat_id: string; text: string; parse_mode: "MarkdownV2"; disable_web_page_preview: true };
}

export function telegramRequest(chatId: string, delivery: Delivery): TelegramRequest {
  requireString(chatId, "a Telegram chat id");
  if (chatId.trim().length === 0) throw new Error("a Telegram channel needs a chat id");
  requireDeliveryMessage(delivery);
  const text = clampEncodedMessage(delivery.message, TELEGRAM_MAX, escapeTelegramMarkdownV2);
  return { method: "sendMessage", chatId, body: { chat_id: chatId, text, parse_mode: "MarkdownV2", disable_web_page_preview: true } };
}

export interface DiscordRequest {
  url: string;
  body: { content: string; allowed_mentions: { parse: [] } };
}

/**
 * Only Discord's own webhook endpoint on the default port. The check runs on the parsed, lowercased
 * hostname: a suffix host, a trailing-dot host, or a "discord.com@" prefix that makes the real host
 * something else all fail. The first segment after /api/webhooks/ (the webhook id) must be present.
 */
export function discordRequest(webhookUrl: string, delivery: Delivery): DiscordRequest {
  const refusal = "not a Discord webhook URL";
  const url = httpsDestination(webhookUrl, refusal);
  if (!DISCORD_HOSTS.includes(url.hostname) || url.port !== "" || !url.pathname.startsWith(DISCORD_WEBHOOK_PATH)) throw new Error(refusal);
  if (url.pathname.slice(DISCORD_WEBHOOK_PATH.length).split("/")[0] === "") throw new Error(refusal);
  requireDeliveryMessage(delivery);
  return { url: url.href, body: { content: clampMessage(delivery.message, DISCORD_MAX), allowed_mentions: { parse: [] } } };
}

export interface WebhookRequest {
  url: string;
  body: { ruleId: string; mint: string; message: string; at: number; channels: Channel[] };
}

/** Every body field is forwarded as is, so each one is checked here rather than serialized blindly. */
export function webhookRequest(url: string, delivery: Delivery): WebhookRequest {
  const destination = httpsDestination(url, "not a valid https webhook URL");
  requireDeliveryMessage(delivery);
  requireString(delivery.ruleId, "a delivery rule id");
  requireString(delivery.mint, "a delivery mint");
  if (typeof delivery.at !== "number" || !Number.isFinite(delivery.at)) throw new TypeError("a delivery time must be a finite number");
  if (!Array.isArray(delivery.channels) || !delivery.channels.every(channel => typeof channel === "string")) {
    throw new TypeError("delivery channels must be a list of strings");
  }
  return { url: destination.href, body: { ruleId: delivery.ruleId, mint: delivery.mint, message: delivery.message, at: delivery.at, channels: delivery.channels } };
}

/** A dry-run preview may be shared or logged. Do not include destination details beyond the origin.
 * Syntax/redaction only: does not qualify a URL for live endpoint access or network egress. */
export function webhookPreviewOrigin(destination: string): string {
  try {
    const url = new URL(destination);
    if (url.protocol !== "https:" || url.hostname.length === 0) throw new Error();
    return url.origin;
  } catch {
    // Do not leak unparsed URL text through an error diagnostic either.
    throw new Error("not a valid HTTPS webhook URL");
  }
}

export type FetchLike = (input: string, init: {
  method: string;
  headers: Record<string, string>;
  body: string;
  /** Aborted at the deadline, so a transport can release its connection. */
  signal?: AbortSignal;
  /** "error" on every send: a redirect would post the alert to an address nobody configured. */
  redirect?: "error";
}) => Promise<{ status: number; text(): Promise<string> }>;

export interface HttpChannelOptions {
  /** Where the JSON body is posted. */
  url: string;
  /** Optional channel-specific transform, e.g. a Telegram bot URL. */
  build?: (delivery: Delivery) => { url: string; body: unknown };
  fetch: FetchLike;
  /** Bounds one send, from the request to the last byte of a failure body. Default: 10 seconds. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
/** setTimeout turns a longer delay into one millisecond, and every send would then fail at once. */
const LONGEST_TIMEOUT_MS = 2_147_483_647;

const REDACTED_URL = "[redacted URL]";
/** A shorter piece of a URL is no token. Removing it would eat ordinary words and markup. */
const SHORTEST_SECRET = 8;

/**
 * Removes the destination from text that came from outside. Everything after the origin
 * may be a token. Servers echo the path alone, or escape it, so each longer piece is removed as well.
 */
function redactDestination(text: string, destination: unknown): string {
  requireString(text, "message text");
  const raw = String(destination ?? "");
  const spellings = [raw];
  try {
    const url = new URL(raw);
    const path = url.pathname + url.search;
    const pieces = [url.username, url.password, path, url.hash].join("/").split(/%[0-9a-f]{2}|[^\w.~-]/i);
    spellings.push(url.href, path, url.pathname, ...pieces);
  } catch {
    // Not a URL: a transport can still quote the raw text.
  }
  return spellings.filter(spelling => spelling.length >= SHORTEST_SECRET)
    .sort((a, b) => b.length - a.length)
    .reduce((rest, spelling) => rest.replaceAll(spelling, REDACTED_URL), text);
}

/** The result text of a send that the Q05 compliance hook refused before any network call. */
const COMPLIANCE_PENDING_ERROR = "compliance-pending (Q05)";

/**
 * A channel that POSTs JSON and reports the status it got. The response body is included on failure,
 * trimmed, because "failed with 403" without the platform's sentence is a support ticket, not a report.
 *
 * R3-G10-006: this is the one sender through which an alert leaves the process, so every family
 * (rule deliveries, digests, quiet-hours releases, dev-sell alerts) is a Q05 publication here. The
 * hook runs on every send, before any payload is built or fetched. A refusal is a
 * failed result, never a throw. Outside the synthetic test profile, no alert is posted before Q05
 * has an answer. Nothing is cached, so a profile change takes effect on the next send.
 *
 * Channels are sent one after another, so a hung platform must cost only its own alert. One deadline
 * covers the request and the body. The signal lets a transport stop; the race holds even when a
 * transport ignores it. A timeout is no proof of a lost alert: the platform may still have it.
 */
export function httpChannel(channel: Channel, options: HttpChannelOptions): AlertChannel {
  const timeoutMs = options.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : options.timeoutMs;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > LONGEST_TIMEOUT_MS) {
    throw new RangeError("timeoutMs must be a positive number of milliseconds, at most " + LONGEST_TIMEOUT_MS);
  }
  const failed = (error: unknown, destination: unknown): DeliveryResult => ({
    channel, ok: false, error: redactDestination(String(error instanceof Error ? error.message : error), destination),
  });
  return {
    channel,
    async send(delivery: Delivery): Promise<DeliveryResult> {
      try {
        requireReconCompliance("publication");
      } catch (error) {
        // Fail closed on any refusal; only the hook's own Q05 refusal gets the fixed text.
        if (error instanceof CompliancePendingError) return { channel, ok: false, error: COMPLIANCE_PENDING_ERROR };
        return { channel, ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      let request: { url: string; body: unknown };
      let destination: unknown;
      try {
        request = options.build ? options.build(delivery) : { url: options.url, body: delivery };
        // Read here, so a builder that returned nothing is a failed result as well.
        destination = request.url;
      } catch (error) {
        return failed(error, options.url);
      }
      const abort = new AbortController();
      let status: number | null = null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const expired = new Promise<DeliveryResult>(resolve => {
        timer = setTimeout(() => {
          const error = status === null
            ? "no response within " + timeoutMs + " ms; delivery is unconfirmed"
            : "HTTP " + status + ": the response body did not end within " + timeoutMs + " ms";
          // Settle first, so the abort cannot replace this result with the transport's own error.
          resolve({ channel, ok: false, error });
          abort.abort();
        }, timeoutMs);
      });
      const exchange = async (): Promise<DeliveryResult> => {
        const response = await options.fetch(request.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(request.body),
          signal: abort.signal,
          redirect: "error",
        });
        status = response.status;
        if (status >= 200 && status < 300) return { channel, ok: true, error: null };
        const text = await response.text();
        // Redact before the trim: a trim through the middle of the URL would leave part of a token.
        return { channel, ok: false, error: "HTTP " + status + ": " + clampMessage(redactDestination(text, destination), 200) };
      };
      try {
        return await Promise.race([exchange(), expired]);
      } catch (error) {
        return failed(error, destination);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
