import type { ErrorCode } from "@bark/api";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Rewrite only the known, canonical public error from an idempotency record.
 * Keep the saved correlation id, mode and other wire fields unchanged. The
 * stored receipt remains locale-independent. Never translate arbitrary stored
 * prose, and never mutate a receipt supplied by a store. Arrays and inherited
 * fields are not wire receipts, so only own fields of plain records are read. */
export function localizeStoredError(
  body: unknown, code: ErrorCode, canonical: string, localized: string,
): unknown {
  if (localized === canonical || !isRecord(body) || !Object.hasOwn(body, "error")) return body;
  const error = body.error;
  if (!isRecord(error) || !Object.hasOwn(error, "code") || error.code !== code ||
      !Object.hasOwn(error, "message") || error.message !== canonical) return body;
  return { ...body, error: { ...error, message: localized } };
}
