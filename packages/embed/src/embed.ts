/**
 * Embed contract for the Bark chart widget.
 *
 * The research (F51) found DexTools distributing through embeddable iframes, which is a
 * distribution strategy rather than a feature - a chart that lives on other people's token pages
 * spreads a brand without paid acquisition.
 *
 * The cost of that strategy is abuse: an embeddable frame is a widget that can be dropped on a
 * phishing page next to a token it does not belong to. This module is the contract that makes the
 * distribution safe:
 *
 *   - every embed is signed, so parameters cannot be edited in the URL bar
 *   - every partner is allowlisted, so an unknown site cannot render Bark's brand
 *   - every partner can be switched off without a deploy, so one bad actor is contained
 *   - every embed expires, so a leaked signed URL stops working
 *
 * Deliberately dependency-free and deterministic: the same canonical string must produce the same
 * signature on a server and in a test, and the client verifier can reimplement it in WebCrypto.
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
  /** Unix seconds after which the embed is refused. */
  expiresAt: number;
  /** Origin of the framing page, when known. */
  origin?: string;
  signature?: string;
}

export type EmbedFailure =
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

export function verifyEmbed(request: EmbedRequest, policy: EmbedPolicy, nowSeconds: number): EmbedResult {
  if (request.mint.length === 0) return { ok: false, reason: "missing-mint" };
  if (!BASE58.test(request.mint)) return { ok: false, reason: "invalid-mint" };

  const partner = policy.partners[request.partnerId];
  if (partner === undefined) return { ok: false, reason: "unknown-partner" };
  if (!partner.enabled) return { ok: false, reason: "partner-disabled" };

  if (request.origin !== undefined && !partner.origins.includes(request.origin)) {
    return { ok: false, reason: "origin-not-allowed" };
  }

  if (request.signature === undefined || request.signature.length === 0) {
    return { ok: false, reason: "missing-signature" };
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(request.signature)) {
    return { ok: false, reason: "malformed-signature" };
  }

  const expected = signEmbed(
    {
      partnerId: request.partnerId,
      mint: request.mint,
      theme: request.theme,
      expiresAt: request.expiresAt,
    },
    policy.secret,
  );
  if (!signaturesMatch(expected, request.signature)) {
    return { ok: false, reason: "bad-signature" };
  }

  if (request.expiresAt <= nowSeconds) {
    return { ok: false, reason: "expired" };
  }

  return { ok: true };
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
