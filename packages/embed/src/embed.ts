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
 *   - every embed expires within a bounded lifetime, so a leaked signed URL stops working soon
 *
 * Deliberately dependency-free and deterministic. This verifier is not a framing policy: only the
 * host's `Content-Security-Policy: frame-ancestors <partner origins>` response header enforces where
 * the widget may be framed. It must keep the signing material server-side.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export interface EmbedPartner {
  enabled: boolean;
  /** Origins permitted to frame the widget, exact match only. */
  origins: string[];
}

/**
 * Freeze every level (policy, partners, each partner and each origins array) and the verifier
 * checks the configuration once instead of on every request. To change a frozen policy, for
 * example to switch a partner off, build a new one and pass that. Any level left unfrozen keeps
 * the full check on each call, so an edit in place always takes effect.
 */
export interface EmbedPolicy {
  /** HMAC-SHA-256 key material: at least 32 bytes of UTF-8 (256 bits). */
  secret: string;
  partners: Record<string, EmbedPartner>;
  /**
   * Longest accepted remaining lifetime, `expiresAt - nowSeconds`, as a positive safe integer of
   * seconds. When omitted, a default of 3600 seconds applies (a proposed default, not an owner decision).
   */
  maxLifetimeSeconds?: number;
}

export interface EmbedRequest {
  partnerId: string;
  mint: string;
  theme: "light" | "dark";
  /** Exclusive expiry, an exact nonnegative Unix second. */
  expiresAt: number;
  /**
   * Observed framing origin, when known. Advisory only: it is not signed, and its absence does not
   * establish permitted framing. Hosts must send `Content-Security-Policy: frame-ancestors <partner
   * origins>` to enforce where the widget is framed.
   */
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
  | "lifetime-too-long"
  | "unknown-partner"
  | "partner-disabled"
  | "origin-not-allowed"
  | "invalid-mint"
  | "missing-mint";

export type EmbedResult = { ok: true } | { ok: false; reason: EmbedFailure };

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const MINT_BYTES = 32;

/** With the `u` flag this matches only an unpaired surrogate; a valid pair reads as one character. */
const LONE_SURROGATE = /\p{Surrogate}/u;

/** Minimum HMAC-SHA-256 key length in UTF-8 bytes (256 bits). */
const MIN_SECRET_BYTES = 32;

/** Remaining-lifetime cap when a policy omits one. Proposed default; the owner may change it. */
const DEFAULT_MAX_LIFETIME_SECONDS = 3600;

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

function isStrongSecret(value: unknown): value is string {
  return isNonblankString(value) && Buffer.from(value, "utf8").length >= MIN_SECRET_BYTES;
}

/**
 * Base58 text that decodes to exactly 32 bytes, the size of a Solana address.
 * Character count alone does not prove that. A text of 44 characters can overflow 32 bytes,
 * and one of 32 can fall short. The regular expression bounds the work first.
 */
function isMintAddress(value: string): boolean {
  if (!BASE58.test(value)) return false;
  // Big-endian multiply-and-add, one digit at a time. A carry out of the first byte means the value is too large.
  const bytes = new Uint8Array(MINT_BYTES);
  for (const digit of value) {
    let carry = BASE58_ALPHABET.indexOf(digit);
    for (let i = MINT_BYTES - 1; i >= 0; i--) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    if (carry !== 0) return false;
  }
  // Each leading "1" is one leading zero byte, so the length is 32 only if both runs end together.
  let zeros = 0;
  while (bytes[zeros] === 0 && value[zeros] === "1") zeros++;
  return bytes[zeros] !== 0 && value[zeros] !== "1";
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

/**
 * Verdicts for policies that can never change again, valid or not. It holds no copy of the
 * configuration, and the weak keys let a replaced policy be collected.
 */
const settledVerdicts = new WeakMap<object, boolean>();

function isPolicy(value: unknown): value is EmbedPolicy {
  if (value === null || typeof value !== "object") return false;
  const settled = settledVerdicts.get(value);
  if (settled !== undefined) return settled;
  const { valid, immutable } = inspectPolicy(value);
  if (immutable) settledVerdicts.set(value, valid);
  return valid;
}

/**
 * Checks a policy and reports whether every object behind the verdict is frozen.
 * Object.freeze is shallow, so each object is tested before it is read, in the same pass that
 * validates it. A nested object that could still change is therefore never missed.
 */
function inspectPolicy(value: object): { valid: boolean; immutable: boolean } {
  let immutable = Object.isFrozen(value);
  const verdict = (valid: boolean) => ({ valid, immutable });

  if (!isRecord(value) || !isStrongSecret(ownValue(value, "secret"))) return verdict(false);
  const maxLifetime = ownValue(value, "maxLifetimeSeconds");
  if (maxLifetime !== undefined
    && !(typeof maxLifetime === "number" && Number.isSafeInteger(maxLifetime) && maxLifetime > 0)) return verdict(false);
  const partners = ownValue(value, "partners");
  immutable &&= Object.isFrozen(partners);
  if (!isRecord(partners)) return verdict(false);
  for (const partnerId of Object.getOwnPropertyNames(partners)) {
    const partner = partners[partnerId];
    immutable &&= Object.isFrozen(partner);
    if (!isNonblankString(partnerId) || !isRecord(partner)
      || typeof ownValue(partner, "enabled") !== "boolean") return verdict(false);
    const origins = ownValue(partner, "origins");
    immutable &&= Object.isFrozen(origins);
    if (!Array.isArray(origins)) return verdict(false);
    // Array.every would skip missing elements; sparse configuration is not valid.
    for (let i = 0; i < origins.length; i++) {
      const descriptor = Object.getOwnPropertyDescriptor(origins, i);
      if (descriptor === undefined || !Object.hasOwn(descriptor, "value") || !isOrigin(descriptor.value)) return verdict(false);
    }
  }
  return verdict(true);
}

/**
 * The canonical string that gets signed.
 *
 * A JSON array rather than a joined string, because a separator that appears in a field makes two
 * different requests sign identically - a test caught exactly that with partnerId "a|b" and mint
 * "b|...". JSON escaping removes the ambiguity, and array order is fixed here.
 *
 * A pure serializer: it checks nothing. JSON writes NaN and null alike, so only fields that
 * signEmbed accepts have a payload of their own.
 */
export function canonicalPayload(request: Omit<EmbedRequest, "signature" | "origin">): string {
  return JSON.stringify([request.partnerId, request.mint, request.theme, request.expiresAt]);
}

/**
 * The four signed fields, read once from a plain data record, so what was checked is what gets signed.
 * A field of the wrong type throws TypeError. A value outside its type's accepted set throws
 * RangeError: a blank partnerId, another theme, or an expiry that is not a nonnegative safe integer.
 * Messages name the field but never repeat its value.
 *
 * The mint needs only to be a string here. Any string has a payload of its own, so mint text that is
 * no address stays signable; embedUrl refuses it before signing and verifyEmbed refuses it after.
 */
function signedFields(request: unknown): Omit<EmbedRequest, "signature" | "origin"> {
  if (!isRecord(request)) throw new TypeError("embed request must be a plain data record");
  const partnerId = ownValue(request, "partnerId");
  const mint = ownValue(request, "mint");
  const theme = ownValue(request, "theme");
  const expiresAt = ownValue(request, "expiresAt");
  if (typeof partnerId !== "string") throw new TypeError("embed partnerId must be a string");
  if (!isNonblankString(partnerId)) throw new RangeError("embed partnerId must not be blank");
  if (typeof mint !== "string") throw new TypeError("embed mint must be a string");
  if (typeof theme !== "string") throw new TypeError("embed theme must be a string");
  if (theme !== "light" && theme !== "dark") throw new RangeError("embed theme must be light or dark");
  if (typeof expiresAt !== "number") throw new TypeError("embed expiresAt must be a number");
  if (!isUnixSecond(expiresAt)) throw new RangeError("embed expiresAt must be a nonnegative safe integer");
  return { partnerId, mint, theme, expiresAt };
}

/**
 * Signs an embed request. Returns base64url without padding. Throws before any signature is computed
 * when a field is malformed (see signedFields), so an ambiguous payload such as a NaN expiry is never
 * signed. Then throws when the secret is shorter than 32 bytes of UTF-8, so a weak key cannot sign either.
 */
export function signEmbed(request: Omit<EmbedRequest, "signature" | "origin">, secret: string): string {
  const fields = signedFields(request);
  if (!isStrongSecret(secret)) throw new RangeError("embed signing secret must be at least 32 bytes");
  return createHmac("sha256", secret).update(canonicalPayload(fields)).digest("base64url");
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
 * by the trusted server; an indeterminate observation is not a time value. After the signature
 * verifies, an expiry further ahead than the policy's lifetime cap is refused.
 *
 * The origin comparison is advisory: the origin is not signed and may be absent. A result of
 * `ok` is not framing authorization; hosts must send `Content-Security-Policy: frame-ancestors
 * <partner origins>` on the embed response to enforce placement.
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
  if (typeof mint !== "string" || !isMintAddress(mint)) return { ok: false, reason: "invalid-mint" };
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
  if (expiresAt - nowSeconds > (policy.maxLifetimeSeconds ?? DEFAULT_MAX_LIFETIME_SECONDS)) {
    return { ok: false, reason: "lifetime-too-long" };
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

/** A host is a dot-separated run of letters, digits and hyphens, or a bracketed IPv6 literal. */
const BASE_HOST = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])$/;

/**
 * The origin part of an embed URL.
 * `base` must already be a serialized https origin, optionally followed by one "/".
 * Anything else is refused, never repaired:
 * no other scheme, userinfo, path, query, fragment, whitespace or control character,
 * and no implicit canonicalization such as an upper-case host,
 * an explicit ":443" or a Unicode host (pass its xn-- form).
 * Error messages never repeat the input, which could carry a credential.
 */
function httpsOriginBase(base: unknown): string {
  if (typeof base !== "string") throw new TypeError("embed base must be a string");
  const origin = base.endsWith("/") ? base.slice(0, -1) : base;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new RangeError("embed base must be an https origin");
  }
  if (parsed.protocol !== "https:" || parsed.origin !== origin || !BASE_HOST.test(parsed.hostname)) {
    throw new RangeError("embed base must be an https origin");
  }
  return origin;
}

/**
 * The fields embedUrl signs, read once, so the signature and the URL always describe the same values.
 * On top of the checks in signedFields, two values that could never verify from a URL throw RangeError:
 * a mint that is not a 32-byte address, and a partnerId with a lone surrogate. The signature would
 * cover the surrogate, but a query string can only carry U+FFFD in its place.
 */
function signableRequest(request: unknown): Omit<EmbedRequest, "signature" | "origin"> {
  const fields = signedFields(request);
  if (LONE_SURROGATE.test(fields.partnerId)) throw new RangeError("embed partnerId must be well-formed Unicode");
  if (!isMintAddress(fields.mint)) throw new RangeError("embed mint must be base58 for exactly 32 bytes");
  return fields;
}

/**
 * Builds the iframe URL a partner embeds, signature included.
 * Both checks run before signing. `base` must be an https origin (see httpsOriginBase).
 * The request must have the shape that verifyEmbed accepts and survive URL encoding unchanged,
 * so the issuer never signs a URL that the verifier refuses on shape alone.
 */
export function embedUrl(base: string, request: Omit<EmbedRequest, "signature" | "origin">, secret: string): string {
  const origin = httpsOriginBase(base);
  const fields = signableRequest(request);
  const signature = signEmbed(fields, secret);
  const params = new URLSearchParams({
    partner: fields.partnerId,
    mint: fields.mint,
    theme: fields.theme,
    exp: String(fields.expiresAt),
    sig: signature,
  });
  return origin + "/embed?" + params.toString();
}
