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
 * admit a delivery the reference receiver would refuse. A delivery that is already
 * signed can pass its two headers as `signedHeaders`: they must then verify over
 * exactly this secret, body and timestamp.
 *
 * The secret never appears in a result: refusals carry only fixed reason codes
 * and address positions, the accepted result carries the HMAC output only, and
 * any URL containing the secret, plain or percent-encoded, is refused.
 */
export interface WebhookPreflightInput {
  readonly url: string;
  /** Addresses from the caller's resolver, in resolver order (1 to 64). For a
   * numeric URL host this is that same address: the transport dials the literal. */
  readonly resolvedAddresses: readonly string[];
  /** Shown-once base64url subscription secret text (43 characters). */
  readonly secret: string;
  readonly body: string;
  /** Unix seconds the delivery is signed at. */
  readonly timestampSeconds: number;
  /** Receiver clock, Unix seconds. */
  readonly nowSeconds: number;
  /** Headers of an already signed delivery to verify: exactly these two lowercase
   * names. Omit (or undefined) to have the preflight sign the delivery itself. */
  readonly signedHeaders?: WebhookSignedHeaders;
}

/** The two signature headers of one delivery, as signWebhook and the worker write them. */
export interface WebhookSignedHeaders {
  readonly "x-bark-timestamp": string;
  readonly "x-bark-signature": string;
}

export type WebhookPreflightRefusal =
  | "invalid-input"
  | "destination-refused"
  | "secret-in-destination"
  | "no-resolved-address"
  | "too-many-resolved-addresses"
  | "address-refused"
  | "literal-address-mismatch"
  | "invalid-secret"
  | "invalid-body"
  | "body-too-large"
  | "invalid-timestamp"
  | "invalid-clock"
  | "timestamp-in-future"
  | "outside-replay-window"
  | "malformed-signed-headers"
  | "signed-timestamp-mismatch"
  | "signature-mismatch"
  | "signature-self-check-failed";

export interface WebhookPreflightAccepted {
  readonly ok: true;
  /** Canonical URL as validated (the string the transport is given). */
  readonly url: string;
  readonly hostHeader: string;
  /** Checked copy of the resolver answer; the transport dials the first. */
  readonly addresses: readonly string[];
  readonly headers: Readonly<WebhookSignedHeaders>;
  /** nowSeconds - timestampSeconds, 0 to WEBHOOK_REPLAY_WINDOW_SECONDS inclusive. */
  readonly ageSeconds: number;
  readonly bodyBytes: number;
}

export interface WebhookPreflightRefused {
  readonly ok: false;
  /** Every independent refusal, in a fixed order: destination, addresses, secret, body, time, signed headers. */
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
const timestampHeaderFormat = /^(?:0|[1-9][0-9]{0,15})$/;
const signatureHeaderFormat = /^v1=[a-f0-9]{64}$/;

/** Undo ASCII percent-encoding, nested encoding included (%2541 is %41 is A). Each
 * changing pass shortens the text, so the loop always ends. */
function percentDecoded(text: string): string {
  for (let current = text; ;) {
    const next = current.replace(/%[0-7][0-9a-f]/gi, escape => decodeURIComponent(escape));
    if (next === current) return current;
    current = next;
  }
}

/** One spelling per address, so a compressed and an expanded IPv6 form compare equal. */
const canonicalHost = (address: string): string =>
  validateWebhookUrl("https://" + (address.includes(":") ? "[" + address + "]" : address) + "/").hostname;

/** Checked copy of the two headers, or null. The exact key set refuses a second,
 * differently cased signature header that a receiver might read instead. */
function readSignedHeaders(value: unknown): WebhookSignedHeaders | null {
  if (value === null || typeof value !== "object" || Reflect.ownKeys(value).length !== 2 ||
      !Object.hasOwn(value, "x-bark-timestamp") || !Object.hasOwn(value, "x-bark-signature")) return null;
  const { "x-bark-timestamp": timestamp, "x-bark-signature": signature } = value as Record<string, unknown>;
  if (typeof timestamp !== "string" || !timestampHeaderFormat.test(timestamp) ||
      typeof signature !== "string" || !signatureHeaderFormat.test(signature)) return null;
  return { "x-bark-timestamp": timestamp, "x-bark-signature": signature };
}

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
  const { url, resolvedAddresses, secret, body, timestampSeconds, nowSeconds, signedHeaders } = input;
  const reasons: WebhookPreflightRefusal[] = [];
  const positions: number[] = [];

  const secretValid = typeof secret === "string" && secretFormat.test(secret);
  let canonical: URL | undefined;
  try { canonical = validateWebhookUrl(url); }
  catch { reasons.push("destination-refused"); }
  // A URL that embeds the signing secret would hand it to every log and proxy
  // on the path, and the accepted result would echo it: refuse instead.
  if (canonical !== undefined && secretValid &&
      [url, canonical.href].some(text => text.includes(secret) || percentDecoded(text).includes(secret))) {
    reasons.push("secret-in-destination");
    canonical = undefined;
  }

  const addresses: string[] = [];
  // One length read, then exactly that many index reads: an overridden iterator or
  // a changing length can neither hide an address nor grow the set past the bound.
  const count: unknown = Array.isArray(resolvedAddresses) ? resolvedAddresses.length : undefined;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) reasons.push("invalid-input");
  else if (count === 0) reasons.push("no-resolved-address");
  else if (count > WEBHOOK_PREFLIGHT_MAX_ADDRESSES) reasons.push("too-many-resolved-addresses");
  else {
    for (let position = 0; position < count; position++) {
      const address: unknown = resolvedAddresses[position];
      addresses.push(typeof address === "string" ? address : "");
      if (!isPublicWebhookAddress(addresses[position])) positions.push(position);
    }
    if (positions.length > 0) reasons.push("address-refused");
    // The transport dials a numeric URL host itself and never the resolver answer,
    // so any other address here would be a check of the wrong peer.
    const host = canonical?.hostname ?? "";
    if ((host.startsWith("[") || isPublicWebhookAddress(host)) &&
        addresses.some(address => isPublicWebhookAddress(address) && canonicalHost(address) !== host))
      reasons.push("literal-address-mismatch");
  }

  if (!secretValid) reasons.push("invalid-secret");

  let bodyBytes = 0;
  let bodyValid = false;
  if (typeof body !== "string") reasons.push("invalid-body");
  // Every UTF-16 unit takes at least one UTF-8 byte: refuse an oversized body unscanned.
  else if (body.length > WEBHOOK_PREFLIGHT_MAX_BODY_BYTES) reasons.push("body-too-large");
  else if (loneSurrogate.test(body)) reasons.push("invalid-body");
  else {
    bodyBytes = Buffer.byteLength(body, "utf8");
    bodyValid = bodyBytes <= WEBHOOK_PREFLIGHT_MAX_BODY_BYTES;
    if (!bodyValid) reasons.push("body-too-large");
  }

  const timestampValid = validWebhookTime(timestampSeconds);
  const clockValid = validWebhookTime(nowSeconds);
  let timeValid = false;
  if (!timestampValid) reasons.push("invalid-timestamp");
  if (!clockValid) reasons.push("invalid-clock");
  // Both are non-negative safe integers here, so the difference is exact.
  // The receiver refuses every future timestamp: no forward skew.
  if (timestampValid && clockValid) {
    if (timestampSeconds > nowSeconds) reasons.push("timestamp-in-future");
    else if (nowSeconds - timestampSeconds > WEBHOOK_REPLAY_WINDOW_SECONDS) reasons.push("outside-replay-window");
    else timeValid = true;
  }

  if (signedHeaders !== undefined) {
    const supplied = readSignedHeaders(signedHeaders);
    if (supplied === null) reasons.push("malformed-signed-headers");
    else if (timestampValid && supplied["x-bark-timestamp"] !== String(timestampSeconds)) reasons.push("signed-timestamp-mismatch");
    // Only judged when everything it covers is valid; otherwise those reasons already refuse.
    else if (secretValid && bodyValid && timeValid && !verifyWebhookSignature(
      secret, body, supplied["x-bark-timestamp"], supplied["x-bark-signature"], nowSeconds)) reasons.push("signature-mismatch");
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
