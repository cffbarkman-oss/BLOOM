import type { ErrorCode } from "@bark/api";

/** Rewrite only the known, canonical public error from an idempotency record.
 * Keep the saved correlation id, mode and other wire fields unchanged. The
 * stored receipt remains locale-independent; never translate arbitrary stored
 * prose or mutate a receipt supplied by a store. */
export function localizeStoredError(
  body: unknown, code: ErrorCode, canonical: string, localized: string,
): unknown {
  if (localized === canonical || body === null || typeof body !== "object" ||
      !("error" in body) || body.error === null || typeof body.error !== "object" ||
      !("code" in body.error) || body.error.code !== code ||
      !("message" in body.error) || body.error.message !== canonical) return body;
  return { ...body, error: { ...body.error, message: localized } };
}
