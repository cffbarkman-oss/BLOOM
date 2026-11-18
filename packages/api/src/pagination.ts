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

/** Encodes the last id of a page. Base64url so it survives URLs without escaping. */
export function encodeCursor(id: string): string {
  return Buffer.from(id, "utf8").toString("base64url");
}

/** Decodes a cursor, returning null for anything malformed rather than throwing at the edge. */
export function decodeCursor(cursor: string): string | null {
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    return decoded.length === 0 ? null : decoded;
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
 * should not look like a failure.
 */
export function paginate<T extends { id: string }>(items: T[], limit: number, cursor?: string): Page<T> {
  const size = clampLimit(limit);
  let start = 0;
  if (cursor !== undefined) {
    const decoded = decodeCursor(cursor);
    if (decoded !== null) {
      const index = items.findIndex((item) => item.id === decoded);
      if (index >= 0) start = index + 1;
    }
  }
  const slice = items.slice(start, start + size);
  const last = slice[slice.length - 1];
  const hasMore = start + size < items.length;
  return hasMore && last !== undefined
    ? { items: slice, nextCursor: encodeCursor(last.id) }
    : { items: slice };
}
