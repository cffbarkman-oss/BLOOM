import { createHmac, timingSafeEqual } from "node:crypto";

export const WEBHOOK_REPLAY_WINDOW_SECONDS = 300;
const secretFormat = /^[A-Za-z0-9_-]{43}$/;
const validSecret = (value: unknown): value is string => typeof value === "string" && value.length === 43 && secretFormat.test(value);
export function validWebhookTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
/** Same answer as ES2024 String.prototype.isWellFormed (the repo's TypeScript lib is ES2022):
 * with the /u flag a valid surrogate pair is one code point, so only a lone surrogate matches. */
const wellFormedBody = (value: string): boolean => !/[\uD800-\uDFFF]/u.test(value);

/** v1 HMAC over the exact UTF-8 body preceded by decimal Unix seconds and a dot.
 * The subscription secret is the shown-once base64url TEXT (not decoded bytes).
 * The body must be well-formed UTF-16: UTF-8 encoding turns a lone surrogate into
 * the bytes of U+FFFD, so two different bodies would share one signature. */
export function signWebhook(secret: string, body: string, timestamp: number): string {
  if (!validSecret(secret) || !validWebhookTime(timestamp) || typeof body !== "string" || !wellFormedBody(body))
    throw new Error("Invalid webhook signing input");
  return "v1=" + createHmac("sha256", secret).update(`${timestamp}.`, "utf8").update(body, "utf8").digest("hex");
}

/** Verify the time window and authenticity before parsing. This does not itself
 * deduplicate repeats INSIDE the window: receivers must atomically dedupe the
 * authenticated body deliveryId (not an unauthenticated header). */
export function verifyWebhookSignature(secret: string, body: string, timestamp: string, signature: string, now: number): boolean {
  if (typeof timestamp !== "string" || !/^(0|[1-9][0-9]{0,15})$/.test(timestamp) ||
      typeof signature !== "string" || signature.length !== 67 || !/^v1=[a-f0-9]{64}$/.test(signature) ||
      !validSecret(secret) || typeof body !== "string" || !wellFormedBody(body) || !validWebhookTime(now)) return false;
  const at = Number(timestamp);
  if (!validWebhookTime(at) || String(at) !== timestamp || at > now || now - at > WEBHOOK_REPLAY_WINDOW_SECONDS) return false;
  const expected = signWebhook(secret, body, at);
  return timingSafeEqual(Buffer.from(expected.slice(3), "hex"), Buffer.from(signature.slice(3), "hex"));
}
