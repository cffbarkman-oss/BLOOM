/**
 * Embed contract for the Bark chart widget.
 *
 * The research (F51) found DexTools distributing through embeddable iframes, which is a
 * distribution strategy rather than a feature - a chart that lives on other people's token pages
 * spreads a brand without paid acquisition.
 *
 * The cost of that strategy is abuse: an embeddable frame is a widget that can be dropped on a
 * phishing page next to a token it does not belong to. This module is the server-side parameter
 * contract for distribution:
 *
 *   - every embed is signed, so parameters cannot be edited in the URL bar
 *   - every partner is allowlisted before serving data
 *   - every partner can be switched off without a deploy, so one bad actor is contained
 *   - every embed expires, so a leaked signed URL stops working
 *
 * Deliberately dependency-free and deterministic. This verifier is not a framing policy; the
 * future HTTP host must enforce framing independently. It must keep the signing material server-side.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export interface EmbedPartner {
  enabled: boolean;
  /** Origins permitted to frame the widget, exact match only. */
  origins: string[];
}

export interface EmbedPolicy {
  secret: string;
  partners: Record<string, EmbedPartner>;
}

export interface EmbedRequest {
  partnerId: string;
  mint: string;
  theme: "light" | "dark";
  /** Exclusive expiry, an exact nonnegative Unix second. */
  expiresAt: number;
  /** Observed framing origin, when known; absence does not establish permitted framing. */
  origin?: string;
  signature?: string;
}

export type EmbedFailure =
  | "invalid-request"
  | "invalid-policy"
  | "invalid-clock"
  | "invalid-expiry"
  | "missing-signature"
  | "malformed-signature"
  | "bad-signature"
  | "expired"
  | "unknown-partner"
  | "partner-disabled"
  | "origin-not-allowed"
  | "invalid-mint"
  | "missing-mint";

export type EmbedResult = { ok: true } | { ok: false; reason: EmbedFailure };

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Inputs are plain decoded data records, not class instances or executable accessors. */
function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null)
    && Object.values(Object.getOwnPropertyDescriptors(value)).every((descriptor) => Object.hasOwn(descriptor, "value"));
}

function ownValue(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function isNonblankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isUnixSecond(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** An exact serialized HTTP(S) origin; no paths, opaque origins or implicit canonicalization. */
function isOrigin(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "https:" || parsed.protocol === "http:")
      && !parsed.hostname.includes("*") && parsed.origin === value;
  } catch {
    return false;
  }
}

function isPolicy(value: unknown): value is EmbedPolicy {
  if (!isRecord(value) || !isNonblankString(ownValue(value, "secret"))) return false;
  const partners = ownValue(value, "partners");
  if (!isRecord(partners)) return false;
  for (const partnerId of Object.getOwnPropertyNames(partners)) {
    const partner = partners[partnerId];
    if (!isNonblankString(partnerId) || !isRecord(partner)
      || typeof ownValue(partner, "enabled") !== "boolean") return false;
    const origins = ownValue(partner, "origins");
    if (!Array.isArray(origins)) return false;
    // Array.every would skip missing elements; sparse configuration is not valid.
    for (let i = 0; i < origins.length; i++) {
      const descriptor = Object.getOwnPropertyDescriptor(origins, i);
      if (descriptor === undefined || !Object.hasOwn(descriptor, "value") || !isOrigin(descriptor.value)) return false;
    }
  }
  return true;
}

/**
 * The canonical string that gets signed.
 *
 * A JSON array rather than a joined string, because a separator that appears in a field makes two
 * different requests sign identically - a test caught exactly that with partnerId "a|b" and mint
 * "b|...". JSON escaping removes the ambiguity, and array order is fixed here.
 */
export function canonicalPayload(request: Omit<EmbedRequest, "signature" | "origin">): string {
  return JSON.stringify([request.partnerId, request.mint, request.theme, request.expiresAt]);
}

/** Signs an embed request. Returns base64url without padding. */
export function signEmbed(request: Omit<EmbedRequest, "signature" | "origin">, secret: string): string {
  return createHmac("sha256", secret).update(canonicalPayload(request)).digest("base64url");
}

/** Constant-time comparison; a cheap signature check that leaks timing is not a check. */
function signaturesMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Validate decoded input and configuration before cryptographic verification. Invalid input
 * produces a fixed reason rather than a thrown exception or a coerced value. The clock is supplied
 * by the trusted server; an indeterminate observation is not a time value.
 */
export function verifyEmbed(request: unknown, policy: unknown, nowSeconds: unknown): EmbedResult {
  if (!isRecord(request)) return { ok: false, reason: "invalid-request" };
  const partnerId = ownValue(request, "partnerId");
  const theme = ownValue(request, "theme");
  const origin = ownValue(request, "origin");
  if (!isNonblankString(partnerId) || (theme !== "light" && theme !== "dark")
    || (origin !== undefined && !isOrigin(origin))) return { ok: false, reason: "invalid-request" };

  const mint = ownValue(request, "mint");
  if (mint === undefined || mint === "") return { ok: false, reason: "missing-mint" };
  if (typeof mint !== "string" || !BASE58.test(mint)) return { ok: false, reason: "invalid-mint" };
  const expiresAt = ownValue(request, "expiresAt");
  if (!isUnixSecond(expiresAt)) return { ok: false, reason: "invalid-expiry" };
  if (!isUnixSecond(nowSeconds)) return { ok: false, reason: "invalid-clock" };
  if (!isPolicy(policy)) return { ok: false, reason: "invalid-policy" };

  if (!Object.hasOwn(policy.partners, partnerId)) return { ok: false, reason: "unknown-partner" };
  const partner = policy.partners[partnerId];
  if (!partner.enabled) return { ok: false, reason: "partner-disabled" };

  if (origin !== undefined && !Array.prototype.includes.call(partner.origins, origin)) {
    return { ok: false, reason: "origin-not-allowed" };
  }

  const signature = ownValue(request, "signature");
  if (signature === undefined || signature === "") {
    return { ok: false, reason: "missing-signature" };
  }
  if (typeof signature !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(signature)) {
    return { ok: false, reason: "malformed-signature" };
  }

  const expected = signEmbed(
    {
      partnerId,
      mint,
      theme,
      expiresAt,
    },
    policy.secret,
  );
  if (!signaturesMatch(expected, signature)) {
    return { ok: false, reason: "bad-signature" };
  }

  if (expiresAt <= nowSeconds) {
    return { ok: false, reason: "expired" };
  }

  return { ok: true };
}

/**
 * Presentation contract for a future, separately approved host: never reflect verifier reasons
 * or decoded query parameters in a failed widget. A ready result is not framing authorization.
 */
export type EmbedRenderState = { state: "ready" } | { state: "unavailable"; message: "Widget unavailable" };

export function embedRenderState(result: EmbedResult): EmbedRenderState {
  return result.ok === true ? { state: "ready" } : { state: "unavailable", message: "Widget unavailable" };
}

/** Builds the iframe URL a partner embeds, signature included. */
export function embedUrl(base: string, request: Omit<EmbedRequest, "signature" | "origin">, secret: string): string {
  const signature = signEmbed(request, secret);
  const params = new URLSearchParams({
    partner: request.partnerId,
    mint: request.mint,
    theme: request.theme,
    exp: String(request.expiresAt),
    sig: signature,
  });
  return base.replace(/\/$/, "") + "/embed?" + params.toString();
}
