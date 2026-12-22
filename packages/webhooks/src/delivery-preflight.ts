import { signWebhook, validWebhookTime, verifyWebhookSignature, WEBHOOK_REPLAY_WINDOW_SECONDS } from "./signatures.js";
import { isPublicWebhookAddress, validateWebhookUrl } from "./transport.js";

/**
 * Pure delivery preflight: one answer to "would this signed delivery pass the
 * destination policy and the receiver's replay window?" before any network work.
 *
 * It makes no DNS lookup and no connection. The caller supplies the addresses
 * its trusted resolver returned; every one must be public (the transport dials
 * the first, so a single private answer refuses the whole set, as in
 * resolveWebhookTarget). The final word on the signature is signWebhook plus a
 * verifyWebhookSignature round trip at `nowSeconds`, so this helper can never
 * admit a delivery the reference receiver would refuse.
 *
 * The secret never appears in a result: refusals carry only fixed reason codes
 * and address positions, the accepted result carries the HMAC output only, and
 * a destination URL that contains the secret is refused rather than echoed.
 */
export interface WebhookPreflightInput {
  readonly url: string;
  /** Addresses from the caller's resolver, in resolver order (1 to 64). */
  readonly resolvedAddresses: readonly string[];
  /** Shown-once base64url subscription secret text (43 characters). */
  readonly secret: string;
  readonly body: string;
  /** Unix seconds the delivery is signed at. */
  readonly timestampSeconds: number;
  /** Receiver clock, Unix seconds. */
  readonly nowSeconds: number;
}

export type WebhookPreflightRefusal =
  | "invalid-input"
  | "destination-refused"
  | "secret-in-destination"
  | "no-resolved-address"
  | "too-many-resolved-addresses"
  | "address-refused"
  | "invalid-secret"
  | "invalid-body"
  | "body-too-large"
  | "invalid-timestamp"
  | "invalid-clock"
  | "timestamp-in-future"
  | "outside-replay-window"
  | "signature-self-check-failed";

export interface WebhookPreflightAccepted {
  readonly ok: true;
  /** Canonical URL as validated (the string the transport is given). */
  readonly url: string;
  readonly hostHeader: string;
  /** Checked copy of the resolver answer; the transport dials the first. */
  readonly addresses: readonly string[];
  readonly headers: Readonly<{ "x-bark-timestamp": string; "x-bark-signature": string }>;
  /** nowSeconds - timestampSeconds, 0 to WEBHOOK_REPLAY_WINDOW_SECONDS inclusive. */
  readonly ageSeconds: number;
  readonly bodyBytes: number;
}

export interface WebhookPreflightRefused {
  readonly ok: false;
  /** Every independent refusal, in a fixed order: destination, addresses, secret, body, time. */
  readonly reasons: readonly WebhookPreflightRefusal[];
  /** Zero-based positions in resolvedAddresses that failed the public-address policy. */
  readonly refusedAddressPositions: readonly number[];
}

export type WebhookPreflightResult = WebhookPreflightAccepted | WebhookPreflightRefused;

/** Same ceiling as the transport's request bound (transport.ts MAX_REQUEST_BYTES). */
export const WEBHOOK_PREFLIGHT_MAX_BODY_BYTES = 64 * 1024;
/** Same bound as resolveWebhookTarget: larger resolver answers are refused unread. */
export const WEBHOOK_PREFLIGHT_MAX_ADDRESSES = 64;

// Formats owned by signatures.ts (not exported there). Drift between these and
// signWebhook or verifyWebhookSignature fails closed through the self-check below.
const secretFormat = /^[A-Za-z0-9_-]{43}$/;
const loneSurrogate = /[\uD800-\uDFFF]/u;

function refuse(reasons: readonly WebhookPreflightRefusal[], positions: readonly number[] = []): WebhookPreflightRefused {
  return Object.freeze({ ok: false as const, reasons: Object.freeze([...reasons]), refusedAddressPositions: Object.freeze([...positions]) });
}

export function checkWebhookDeliveryPreflight(input: WebhookPreflightInput): WebhookPreflightResult {
  try {
    return checkSnapshot(input);
  } catch {
    // A throwing getter or proxy is a malformed request and never a pass. No
    // exception text is carried over: it could quote caller values.
    return refuse(["invalid-input"]);
  }
}

function checkSnapshot(input: WebhookPreflightInput): WebhookPreflightResult {
  if (input === null || typeof input !== "object") return refuse(["invalid-input"]);
  // Read each field exactly once: later checks and the result use these copies.
  const { url, resolvedAddresses, secret, body, timestampSeconds, nowSeconds } = input;
  const reasons: WebhookPreflightRefusal[] = [];
  const positions: number[] = [];

  const secretValid = typeof secret === "string" && secretFormat.test(secret);
  let canonical: URL | undefined;
  try { canonical = validateWebhookUrl(url); }
  catch { reasons.push("destination-refused"); }
  // A URL that embeds the signing secret would hand it to every log and proxy
  // on the path, and the accepted result would echo it: refuse instead.
  if (canonical !== undefined && secretValid && (url.includes(secret) || canonical.href.includes(secret))) {
    reasons.push("secret-in-destination");
    canonical = undefined;
  }

  let addresses: readonly string[] = [];
  if (!Array.isArray(resolvedAddresses)) reasons.push("invalid-input");
  else if (resolvedAddresses.length === 0) reasons.push("no-resolved-address");
  else if (resolvedAddresses.length > WEBHOOK_PREFLIGHT_MAX_ADDRESSES) reasons.push("too-many-resolved-addresses");
  else {
    addresses = Array.from(resolvedAddresses as readonly unknown[], address => typeof address === "string" ? address : "");
    addresses.forEach((address, position) => { if (!isPublicWebhookAddress(address)) positions.push(position); });
    if (positions.length > 0) reasons.push("address-refused");
  }

  if (!secretValid) reasons.push("invalid-secret");

  let bodyBytes = 0;
  if (typeof body !== "string" || loneSurrogate.test(body)) reasons.push("invalid-body");
  else {
    bodyBytes = Buffer.byteLength(body, "utf8");
    if (bodyBytes > WEBHOOK_PREFLIGHT_MAX_BODY_BYTES) reasons.push("body-too-large");
  }

  const timestampValid = validWebhookTime(timestampSeconds);
  const clockValid = validWebhookTime(nowSeconds);
  if (!timestampValid) reasons.push("invalid-timestamp");
  if (!clockValid) reasons.push("invalid-clock");
  // Both are non-negative safe integers here, so the difference is exact.
  // The receiver refuses every future timestamp: no forward skew.
  if (timestampValid && clockValid) {
    if (timestampSeconds > nowSeconds) reasons.push("timestamp-in-future");
    else if (nowSeconds - timestampSeconds > WEBHOOK_REPLAY_WINDOW_SECONDS) reasons.push("outside-replay-window");
  }

  if (reasons.length > 0 || canonical === undefined) return refuse(reasons, positions);

  let signature: string;
  try { signature = signWebhook(secret, body, timestampSeconds); }
  catch { return refuse(["signature-self-check-failed"]); }
  const timestamp = String(timestampSeconds);
  if (!verifyWebhookSignature(secret, body, timestamp, signature, nowSeconds)) return refuse(["signature-self-check-failed"]);

  return Object.freeze({
    ok: true as const,
    url: canonical.href,
    hostHeader: canonical.host,
    addresses: Object.freeze(addresses),
    headers: Object.freeze({ "x-bark-timestamp": timestamp, "x-bark-signature": signature }),
    ageSeconds: nowSeconds - timestampSeconds,
    bodyBytes,
  });
}
