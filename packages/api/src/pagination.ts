/**
 * Cursor pagination.
 *
 * Cursors are opaque and encode a position, not an offset. An offset over an append-only stream is
 * wrong the moment a new event arrives: page two repeats or skips. A cursor that names the last id
 * returned is stable regardless of what lands in between.
 */

export interface Page<T> {
  items: T[];
  /** Absent when there is nothing after this page. */
  nextCursor?: string;
}

export const MAX_LIMIT = 200;
export const DEFAULT_LIMIT = 50;
/** Bound wire length before allocating a decoded buffer. */
export const MAX_CURSOR_LENGTH = 4096;
const DEFAULT_SCOPE = "list";
/** Discovery transports re-scope the pure list cursor before returning it. Replay
 * admission uses these same scopes so every accepted project ID fits the wire limit. */
export const LAUNCHPAD_DISCOVERY_CURSOR_SCOPE = "/launchpad/discovery";
export const R1_DISCOVERY_CURSOR_SCOPE = "/v1/views/r1/discovery";

/** Versioned, list-scoped position. Base64url so it survives URLs without escaping. */
export function encodeCursor(id: string, scope = DEFAULT_SCOPE): string {
  if (id.length === 0 || scope.length === 0) throw new RangeError("empty cursor position or scope");
  const cursor = Buffer.from(JSON.stringify([1, scope, id]), "utf8").toString("base64url");
  if (cursor.length > MAX_CURSOR_LENGTH) throw new RangeError("cursor exceeds the supported length");
  return cursor;
}

/** Null means malformed, oversized or from a different list, never a usable position. */
export function decodeCursor(cursor: string, scope = DEFAULT_SCOPE): string | null {
  if (typeof cursor !== "string" || cursor.length === 0 || cursor.length > MAX_CURSOR_LENGTH ||
      !/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
  try {
    const decoded: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(cursor, "base64url")));
    if (!Array.isArray(decoded) || decoded.length !== 3 || decoded[0] !== 1 || decoded[1] !== scope ||
        typeof decoded[2] !== "string" || decoded[2].length === 0) return null;
    // Node's base64 decoder alone does not enforce a single canonical representation.
    return encodeCursor(decoded[2], scope) === cursor ? decoded[2] : null;
  } catch {
    return null;
  }
}

/** Clamps a caller-supplied limit into the supported range. */
export function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  const whole = Math.floor(limit);
  if (whole < 1) return 1;
  return whole > MAX_LIMIT ? MAX_LIMIT : whole;
}

/**
 * Pages a list that is already ordered newest-first.
 *
 * The cursor names the id of the last returned item; anything after it in the list is the next
 * page. An unknown cursor yields the first page rather than an error, because a stale bookmark
 * should not look like a failure. HTTP callers must validate the wire cursor with the expected
 * scope before calling this helper; the pure list operation retains its restart behavior.
 */
export function paginate<T extends { id: string }>(items: T[], limit: number, cursor?: string, scope = DEFAULT_SCOPE): Page<T> {
  const size = clampLimit(limit);
  let start = 0;
  if (cursor !== undefined) {
    const decoded = decodeCursor(cursor, scope);
    if (decoded !== null) {
      const index = items.findIndex((item) => item.id === decoded);
      if (index >= 0) start = index + 1;
    }
  }
  const slice = items.slice(start, start + size);
  const last = slice[slice.length - 1];
  const hasMore = start + size < items.length;
  return hasMore && last !== undefined
    ? { items: slice, nextCursor: encodeCursor(last.id, scope) }
    : { items: slice };
}
