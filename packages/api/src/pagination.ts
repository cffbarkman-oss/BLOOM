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

/**
 * With the `u` flag a surrogate pair is one astral code point, so this range matches only
 * an unpaired surrogate. Such a string is not Unicode text: any UTF-8 path that does not
 * escape it (Buffer, TextEncoder, a non-JSON wire) rewrites it to U+FFFD, so two different ids
 * would collapse into one position.
 */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;

/**
 * Unpadded base64url in its one canonical spelling: whole bytes only, and the unused low bits of a
 * short final group are zero. It also excludes every non-ASCII code unit, surrogates included.
 */
const CANONICAL_BASE64URL = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-][AQgw]|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048])?$/;

/**
 * The base64url characters that the bytes of `head` decide on their own, so every encoding of a
 * longer text that starts with `head` begins with them.
 */
function decidedWirePrefix(head: string): string {
  const bytes = Buffer.from(head, "utf8");
  return bytes.toString("base64url").slice(0, Math.floor((bytes.length * 4) / 3));
}

/** A cursor position or list scope: a non-empty, well-formed UTF-16 string. */
function isCursorText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !LONE_SURROGATE.test(value);
}

/** TypeError for a wrong type (a caller bug), RangeError for a string outside the cursor domain. */
function assertCursorText(value: unknown, role: "position" | "scope"): asserts value is string {
  if (typeof value !== "string") throw new TypeError("cursor " + role + " must be a string");
  if (value.length === 0) throw new RangeError("empty cursor " + role);
  if (LONE_SURROGATE.test(value)) throw new RangeError("cursor " + role + " contains a lone UTF-16 surrogate");
}

/**
 * Every index must hold an item. A hole or a nullish entry reads as `undefined`, which would end a
 * page without a next cursor while items remain (silently truncated history) or crash mid-page.
 */
function assertDenseItems(items: unknown): void {
  if (!Array.isArray(items)) throw new TypeError("paginate items must be an array");
  for (let position = 0; position < items.length; position += 1) {
    if (!Object.hasOwn(items, position)) {
      throw new TypeError("paginate items must be a dense array: index " + position + " is a hole");
    }
    const item: unknown = items[position];
    if (item === undefined || item === null) {
      throw new TypeError("paginate items must not hold null or undefined: index " + position);
    }
  }
}

/** Versioned, list-scoped position. Base64url so it survives URLs without escaping. */
export function encodeCursor(id: string, scope = DEFAULT_SCOPE): string {
  assertCursorText(id, "position");
  assertCursorText(scope, "scope");
  const cursor = Buffer.from(JSON.stringify([1, scope, id]), "utf8").toString("base64url");
  if (cursor.length > MAX_CURSOR_LENGTH) throw new RangeError("cursor exceeds the supported length");
  return cursor;
}

/**
 * Null means malformed, oversized or from a different list, never a usable position. An invalid
 * expected scope (not a non-empty, well-formed string) matches no list, so it also yields null.
 *
 * It accepts exactly what `encodeCursor` mints for this scope, and refuses as early as it can:
 * a wrong type, length, spelling, version or list is refused before the wire text is decoded, and
 * bytes that are not UTF-8 before anything is parsed. Only the position, one JSON string, is ever
 * parsed, so wire text cannot build an object (or a `__proto__`, `constructor` or `prototype` key).
 * Those three words are still ordinary positions: a position is compared, never used as a key.
 */
export function decodeCursor(cursor: string, scope = DEFAULT_SCOPE): string | null {
  if (!isCursorText(scope)) return null;
  if (typeof cursor !== "string" || cursor.length === 0 || cursor.length > MAX_CURSOR_LENGTH ||
      !CANONICAL_BASE64URL.test(cursor)) return null;
  // The payload is [1,"scope","position"]; everything before the position is known from the scope.
  const head = "[1," + JSON.stringify(scope) + ",";
  if (!cursor.startsWith(decidedWirePrefix(head + "\""))) return null;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(cursor, "base64url"));
    // A position opens with a quote, so only a string literal is ever handed to the parser. The wire
    // prefix alone cannot prove that quote: a space, for one, shares its leading bits.
    if (!text.startsWith(head + "\"")) return null;
    const position: unknown = JSON.parse(text.slice(head.length, -1));
    // JSON can spell a lone surrogate as the escape "\ud800"; refuse that position too.
    if (!isCursorText(position)) return null;
    // Any other JSON spelling of the same position (spaces, escapes) is not the cursor we mint.
    return encodeCursor(position, scope) === cursor ? position : null;
  } catch {
    return null;
  }
}

/**
 * The page size for any input. A finite number is rounded down and clamped into `1..MAX_LIMIT`.
 * Anything else (`undefined`, `NaN`, either infinity, a non-number) counts as no limit and gets
 * `DEFAULT_LIMIT`, so an infinity can never ask for the largest page.
 */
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
 *
 * Because the cursor names an item and not an offset, items added at either end between two
 * fetches never move the resume point: later additions are reached in list order, earlier ones
 * are not revisited.
 *
 * A malformed list or scope is a caller bug, not a stale bookmark, so it throws on every call
 * (not only when a next cursor is due): TypeError unless `items` is a dense array of non-nullish
 * items, and the same TypeError or RangeError as `encodeCursor` for an invalid scope.
 */
export function paginate<T extends { id: string }>(items: T[], limit: number, cursor?: string, scope = DEFAULT_SCOPE): Page<T> {
  assertDenseItems(items);
  assertCursorText(scope, "scope");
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
