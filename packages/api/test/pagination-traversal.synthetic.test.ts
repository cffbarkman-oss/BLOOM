import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  DEFAULT_LIMIT, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, MAX_CURSOR_LENGTH, MAX_LIMIT, R1_DISCOVERY_CURSOR_SCOPE,
  clampLimit, decodeCursor, encodeCursor, paginate, type Page,
} from "../src/pagination.js";

/**
 * Traversal proof for the cursor pager in src/pagination.ts.
 *
 * Every list below is synthetic. Seeds are fixed, so a failure replays exactly: fast-check prints its
 * seed and the shrunk counterexample, and the list builder is a pure function of its own seed.
 *
 * The oracle never asks the pager what a page should be. Page sizes come from the table below, chunks
 * from slicing the input, and wire budgets from UTF-8 byte arithmetic.
 */

interface Item { id: string }

/** The limits named by the item, with the page size each one must produce. */
const LIMITS: ReadonlyArray<readonly [limit: number, size: number]> = [
  [1, 1], [2, 2], [7, 7], [50, 50], [199, 199], [200, 200], [201, 200], [Number.NaN, 50],
];
const SCOPES = [undefined, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, R1_DISCOVERY_CURSOR_SCOPE] as const;
type Scope = (typeof SCOPES)[number];
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** mulberry32, a tiny and well-known 32-bit generator, shuffles synthetic lists reproducibly. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Id fragments that stress the cursor payload: JSON escapes, multibyte and astral characters, a line
 * separator, NUL, combining marks, right-to-left text, the scope strings and a real cursor string.
 * No fragment is a lone surrogate. Such an id is not a cursor position; the last test pins that refusal.
 */
const FRAGMENTS = [
  "tx", "é", "€", "🐕", "\u2028", "\"", "\\", "/", "\u0000", "e\u0301", "漢", "ש", " ",
  "list", LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, R1_DISCOVERY_CURSOR_SCOPE, encodeCursor("x"),
];

/** Unique ids (no fragment holds "#", so the base-36 suffix decides), shuffled so position is unrelated to id text. */
function syntheticItems(size: number, seed: number): Item[] {
  const next = generator(seed);
  const pick = () => FRAGMENTS[Math.floor(next() * FRAGMENTS.length)]!;
  const list = Array.from({ length: size }, (_, index) => ({ id: pick() + pick() + "#" + index.toString(36) }));
  for (let index = list.length - 1; index > 0; index -= 1) {
    const other = Math.floor(next() * (index + 1));
    [list[index], list[other]] = [list[other]!, list[index]!];
  }
  return list;
}

const ids = (list: readonly Item[]) => list.map((item) => item.id);

/** Matches only an unpaired surrogate. Under the `u` flag a valid pair counts as one astral code point. */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;
/**
 * Any code points, astral pairs included, but never a lone surrogate, because encodeCursor refuses
 * those with RangeError. fast-check 4 already skips U+D800 to U+DFFF for the binary unit. The filter
 * keeps that domain explicit if a later generator version ever widens it.
 */
const wellFormedId = (maxLength: number) =>
  fc.string({ unit: "binary", minLength: 1, maxLength }).filter((text) => !LONE_SURROGATE.test(text));
/** Raw UTF-16 code units, lone surrogates included, for wire text that is never a valid position. */
const codeUnit = fc.integer({ min: 0, max: 0xffff }).map((code) => String.fromCharCode(code));

/** Follows nextCursor until it is absent. A chain longer than one page per item plus one is a poll loop. */
function walk(items: Item[], limit: number, scope: Scope): Page<Item>[] {
  const pages: Page<Item>[] = [];
  let cursor: string | undefined;
  for (let request = 0; request <= items.length + 1; request += 1) {
    const page = paginate(items, limit, cursor, scope);
    pages.push(page);
    if (page.nextCursor === undefined) return pages;
    cursor = page.nextCursor;
  }
  return assert.fail(`cursor chain loops: no final page within ${items.length + 2} requests`);
}

/** The full traversal contract for a single list, limit and scope. */
function assertTraversal(items: Item[], limit: number, size: number, scope: Scope): void {
  assert.equal(new Set(ids(items)).size, items.length, "precondition: synthetic ids are unique");
  const pages = walk(items, limit, scope);
  assert.equal(pages.length, Math.max(1, Math.ceil(items.length / size)), "no short, empty or missing page");
  pages.forEach((page, index) => {
    const chunk = items.slice(index * size, (index + 1) * size);
    assert.equal(page.items.length, chunk.length);
    page.items.forEach((item, offset) => assert.equal(item, chunk[offset], "items pass through by reference"));
    const final = index === pages.length - 1;
    assert.equal("nextCursor" in page, !final, "a cursor appears on every page except the last");
    if (!final) {
      const cursor = page.nextCursor!;
      assert.match(cursor, BASE64URL);
      assert.ok(cursor.length <= MAX_CURSOR_LENGTH);
      assert.equal(decodeCursor(cursor, scope), chunk.at(-1)!.id, "the cursor names the last item served");
    }
  });
  const visited = ids(pages.flatMap((page) => page.items));
  assert.deepEqual(visited, ids(items), "the concatenation of all pages is the input, in order");
  assert.equal(new Set(visited).size, visited.length, "no item is served twice");
}

/** Page one, the reference answer for every cursor the pager must not resume from. */
const firstPage = (items: Item[], limit: number, scope: Scope) => paginate(items, limit, undefined, scope);

test("clampLimit maps the listed limits and degenerate values to page sizes", () => {
  assert.equal(MAX_LIMIT, 200);
  assert.equal(DEFAULT_LIMIT, 50);
  for (const [limit, size] of LIMITS) assert.equal(clampLimit(limit), size, `limit ${limit}`);
  const degenerate: ReadonlyArray<readonly [number | undefined, number]> = [
    [undefined, 50], [Number.POSITIVE_INFINITY, 50], [Number.NEGATIVE_INFINITY, 50], [0, 1], [-1, 1],
    [0.99, 1], [1.5, 1], [7.99, 7], [199.999, 199], [200.5, 200], [Number.MAX_SAFE_INTEGER, 200],
  ];
  for (const [limit, size] of degenerate) assert.equal(clampLimit(limit), size, `limit ${limit}`);
});

test("boundary list sizes are traversed exactly once at every limit", () => {
  const sizes = [0, 1, 2, 6, 7, 8, 49, 50, 51, 198, 199, 200, 201, 202, 399, 400, 401, 999, 1000];
  for (const size of sizes) {
    const items = syntheticItems(size, 0x5eed + size);
    for (const scope of SCOPES) {
      for (const [limit, pageSize] of LIMITS) assertTraversal(items, limit, pageSize, scope);
    }
  }
});

test("seeded random lists up to 1000 items are traversed exactly once", () => {
  fc.assert(fc.property(
    fc.integer({ min: 0, max: 1000 }), fc.integer(), fc.constantFrom(...LIMITS), fc.constantFrom(...SCOPES),
    (size, seed, [limit, pageSize], scope) => assertTraversal(syntheticItems(size, seed), limit, pageSize, scope),
  ), { seed: 20261220, numRuns: 80 });
});

test("head arrivals between pages are never repeated or skipped", () => {
  // The list is newest-first, so new events arrive at index 0. An offset pager would repeat items here.
  fc.assert(fc.property(
    fc.integer({ min: 0, max: 400 }), fc.integer(), fc.constantFrom(...LIMITS), fc.constantFrom(...SCOPES),
    fc.integer({ min: 0, max: 9 }),
    (size, seed, [limit], scope, arrivalsPerPage) => {
      const items = syntheticItems(size, seed);
      let live = items.slice();
      let arrived = 0;
      const visited: Item[] = [];
      let cursor: string | undefined;
      for (let request = 0; ; request += 1) {
        assert.ok(request <= items.length + 1, "the cursor chain loops");
        const page = paginate(live, limit, cursor, scope);
        visited.push(...page.items);
        if (page.nextCursor === undefined) break;
        cursor = page.nextCursor;
        const fresh = Array.from({ length: arrivalsPerPage }, () => ({ id: "arrival#" + (arrived++).toString(36) }));
        live = [...fresh, ...live];
      }
      assert.deepEqual(ids(visited), ids(items));
    },
  ), { seed: 20261221, numRuns: 120 });
});

test("cursors from one discovery scope decode to null in the other", () => {
  assert.notEqual(LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, R1_DISCOVERY_CURSOR_SCOPE);
  const scopes = [LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, R1_DISCOVERY_CURSOR_SCOPE, undefined] as const;
  fc.assert(fc.property(wellFormedId(64), (id) => {
    for (const own of scopes) {
      const cursor = encodeCursor(id, own);
      assert.equal(decodeCursor(cursor, own), id);
      for (const other of scopes) if (other !== own) assert.equal(decodeCursor(cursor, other), null);
    }
  }), { seed: 20261222, numRuns: 300 });

  // At the pager level a foreign cursor restarts the list instead of resuming it.
  const items = syntheticItems(30, 0xc0de);
  for (const [limit] of LIMITS.slice(0, 3)) {
    const launchpad = paginate(items, limit, undefined, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE).nextCursor!;
    const r1 = paginate(items, limit, undefined, R1_DISCOVERY_CURSOR_SCOPE).nextCursor!;
    assert.notDeepEqual(paginate(items, limit, launchpad, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE),
      firstPage(items, limit, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE), "in its own scope the cursor resumes");
    assert.deepEqual(paginate(items, limit, launchpad, R1_DISCOVERY_CURSOR_SCOPE),
      firstPage(items, limit, R1_DISCOVERY_CURSOR_SCOPE));
    assert.deepEqual(paginate(items, limit, r1, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE),
      firstPage(items, limit, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE));
    assert.deepEqual(paginate(items, limit, launchpad), firstPage(items, limit, undefined));
  }
});

// ---- Wire budget. A cursor is base64url without padding, so P payload bytes need ceil(4P / 3)
// characters, and the largest payload that fits MAX_CURSOR_LENGTH is floor(3 * MAX_CURSOR_LENGTH / 4).

const PAYLOAD_BUDGET = Math.floor((3 * MAX_CURSOR_LENGTH) / 4);
const NAMED_SCOPES = [LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, R1_DISCOVERY_CURSOR_SCOPE, "/trades"] as const;
/** Bytes an id adds to the cursor payload, JSON escapes included. */
const idBytes = (id: string) => Buffer.byteLength(JSON.stringify(id), "utf8") - 2;
/** The largest id byte count that still fits the wire limit in this scope. */
const idBudget = (scope: string) => PAYLOAD_BUDGET - Buffer.byteLength(JSON.stringify([1, scope, ""]), "utf8");
/** Units of known payload width: ASCII, 2-, 3- and 4-byte UTF-8, and characters JSON must escape. */
const UNITS: ReadonlyArray<readonly [unit: string, bytes: number]> = [
  ["a", 1], ["é", 2], ["€", 3], ["\u2028", 3], ["🐕", 4], ["\"", 2], ["\\", 2], ["\u0001", 6], ["\u001f", 6],
];
/** An id of exactly `bytes` payload bytes, mostly `unit`, padded with ASCII "a". */
function idOfWidth(unit: string, width: number, bytes: number, padFirst: boolean): string {
  const body = unit.repeat(Math.floor(bytes / width));
  const pad = "a".repeat(bytes % width);
  return padFirst ? pad + body : body + pad;
}

/** Encode either refuses with RangeError or round-trips, and the oracle predicts which one. */
function assertEncodeOutcome(id: string, scope: string): void {
  const payload = PAYLOAD_BUDGET - idBudget(scope) + idBytes(id);
  if (payload > PAYLOAD_BUDGET) {
    assert.throws(() => encodeCursor(id, scope), RangeError, `${idBytes(id)} id bytes must not fit ${scope}`);
    return;
  }
  const cursor = encodeCursor(id, scope);
  assert.equal(cursor.length, Math.ceil((4 * payload) / 3));
  assert.ok(cursor.length <= MAX_CURSOR_LENGTH);
  assert.equal(decodeCursor(cursor, scope), id);
}

test("multibyte ids near MAX_CURSOR_LENGTH either round-trip or throw RangeError", () => {
  for (const scope of NAMED_SCOPES) {
    const budget = idBudget(scope);
    for (const [unit, width] of UNITS) {
      assert.equal(idBytes(unit), width, `unit width of ${JSON.stringify(unit)}`);
      for (let bytes = budget - 2 * width - 2; bytes <= budget + 2 * width + 2; bytes += 1) {
        for (const padFirst of [false, true]) {
          const id = idOfWidth(unit, width, bytes, padFirst);
          assert.equal(idBytes(id), bytes);
          assertEncodeOutcome(id, scope);
        }
      }
    }
    // The boundary is exact: a full budget reaches the wire limit and one more byte is refused.
    assert.equal(encodeCursor("€".repeat(Math.floor(budget / 3)) + "a".repeat(budget % 3), scope).length, MAX_CURSOR_LENGTH);
    assert.throws(() => encodeCursor("a".repeat(budget + 1), scope), RangeError);
    // UTF-16 length is not the budget: this astral id is far below the limit in code units.
    const astral = "🐕".repeat(Math.floor(budget / 4) + 1);
    assert.ok(astral.length < MAX_CURSOR_LENGTH);
    assert.throws(() => encodeCursor(astral, scope), RangeError);
  }

  fc.assert(fc.property(
    fc.constantFrom(...NAMED_SCOPES), fc.array(fc.constantFrom(...UNITS), { minLength: 1, maxLength: 64 }),
    fc.integer({ min: -24, max: 24 }),
    (scope, tail, slack) => {
      const tailText = tail.map(([unit]) => unit).join("");
      const id = "a".repeat(idBudget(scope) + slack - idBytes(tailText)) + tailText;
      assert.equal(idBytes(id), idBudget(scope) + slack);
      assertEncodeOutcome(id, scope);
    },
  ), { seed: 20261223, numRuns: 300 });
});

test("paginate never emits a cursor its own decoder would refuse", () => {
  for (const scope of NAMED_SCOPES) {
    const budget = idBudget(scope);
    const fits = { id: "🐕".repeat(Math.floor(budget / 4)) + "a".repeat(budget % 4) };
    const over = { id: "é".repeat(Math.floor((budget + 1) / 2)) + "a".repeat((budget + 1) % 2) };
    const tail = { id: "tail" };
    assert.equal(idBytes(over.id), budget + 1);

    const first = paginate([fits, over, tail], 1, undefined, scope);
    assert.equal(first.nextCursor!.length, MAX_CURSOR_LENGTH);
    assert.equal(decodeCursor(first.nextCursor!, scope), fits.id);
    // A non-final page ending on an id that cannot fit surfaces the RangeError, never an unreadable cursor.
    assert.throws(() => paginate([fits, over, tail], 1, first.nextCursor, scope), RangeError);
    assert.throws(() => paginate([fits, over, tail], 2, undefined, scope), RangeError);
    // A final page needs no cursor, so an oversized id there is served.
    assert.deepEqual(paginate([fits, over], 1, first.nextCursor, scope), { items: [over] });
  }
});

// ---- Canonical form. Node's base64url decoder accepts several spellings of the same bytes; the pager
// accepts exactly one, so a cursor cannot be forged into a second identity for the same position.

interface Spelling { kind: string; cursor: string }

/** Wire spellings of a valid cursor that are not the canonical one (padding, alphabet, whitespace, spare bits). */
function nonCanonicalSpellings(cursor: string): Spelling[] {
  const spellings: Spelling[] = [
    { kind: "pad=", cursor: cursor + "=" },
    { kind: "pad==", cursor: cursor + "==" },
    { kind: "standard", cursor: Buffer.from(cursor, "base64url").toString("base64") },
    { kind: "swapped", cursor: cursor.replaceAll("-", "+").replaceAll("_", "/") },
    { kind: "newline", cursor: cursor.slice(0, 4) + "\n" + cursor.slice(4) },
    { kind: "space", cursor: " " + cursor },
  ];
  const residue = cursor.length % 4;
  if (residue === 0) spellings.push({ kind: "dangling", cursor: cursor + "A" });
  if (residue !== 0) {
    // The last character carries 4 (residue 2) or 2 (residue 3) unused low bits. Setting one keeps the bytes.
    const unused = residue === 2 ? 0b1111 : 0b11;
    const last = BASE64URL_ALPHABET.indexOf(cursor.at(-1)!);
    assert.equal(last & unused, 0, "the encoder leaves unused bits clear");
    spellings.push({ kind: "trailing-bits", cursor: cursor.slice(0, -1) + BASE64URL_ALPHABET[last | 1] });
  }
  return spellings.filter((spelling) => spelling.cursor !== cursor);
}

/** JSON spellings of the same tuple (spacing, number form, escapes, BOM), each wrapped in canonical base64url. */
function aliasPayloads(id: string, scope: string): string[] {
  const canonical = JSON.stringify([1, scope, id]);
  const head = id.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0");
  const aliases = [
    `[ 1, ${JSON.stringify(scope)}, ${JSON.stringify(id)} ]`,
    `[1.0,${JSON.stringify(scope)},${JSON.stringify(id)}]`,
    `[1e0,${JSON.stringify(scope)},${JSON.stringify(id)}]`,
    `[1,${JSON.stringify(scope)},"\\u${head}${JSON.stringify(id.slice(1)).slice(1)}]`,
    `[1,${JSON.stringify(scope).replaceAll("/", "\\/")},${JSON.stringify(id)}]`,
    "\ufeff" + canonical,
    canonical + "\n",
  ];
  return aliases.filter((alias) => alias !== canonical);
}

test("non-canonical base64url and JSON aliases of a cursor decode to null", () => {
  const seen = new Set<string>();
  fc.assert(fc.property(
    wellFormedId(48), fc.constantFrom(...NAMED_SCOPES),
    (id, scope) => {
      const cursor = encodeCursor(id, scope);
      const bytes = Buffer.from(cursor, "base64url");
      assert.equal(decodeCursor(cursor, scope), id, "the canonical spelling decodes");
      for (const spelling of nonCanonicalSpellings(cursor)) {
        seen.add(spelling.kind);
        // Node's decoder maps the spelling to the very same bytes, so only the pager's strictness refuses it.
        assert.deepEqual(Buffer.from(spelling.cursor, "base64url"), bytes, `${spelling.kind} is a byte alias`);
        assert.equal(decodeCursor(spelling.cursor, scope), null, `${spelling.kind} spelling accepted`);
      }
      for (const alias of aliasPayloads(id, scope)) {
        assert.deepEqual(JSON.parse(alias.replace(/^\ufeff/, "")), [1, scope, id], "the alias names the same position");
        assert.equal(decodeCursor(Buffer.from(alias, "utf8").toString("base64url"), scope), null, `alias ${alias}`);
      }
    },
  ), { seed: 20261224, numRuns: 300 });
  // Every spelling family ran, so no branch above is vacuous.
  assert.deepEqual([...seen].sort(), ["dangling", "newline", "pad=", "pad==", "space", "standard", "swapped", "trailing-bits"]);
});

test("an unknown cursor restarts at page 1", () => {
  // Documented in paginate: a stale bookmark yields the first page rather than an error.
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 300 }), fc.integer(), fc.constantFrom(...LIMITS), fc.constantFrom(...SCOPES),
    // Junk is wire text, so it may hold lone surrogates: a malformed cursor restarts and never throws.
    fc.nat(), fc.string({ unit: codeUnit, maxLength: 40 }),
    (size, seed, [limit, pageSize], scope, pick, junk) => {
      const items = syntheticItems(size, seed);
      const present = items[pick % items.length]!.id;
      const foreign = SCOPES.find((other) => other !== scope);
      const unknown = [
        encodeCursor("absent#" + pick.toString(36), scope),
        encodeCursor(present, foreign),
        ...nonCanonicalSpellings(encodeCursor(present, scope)).map((spelling) => spelling.cursor),
        "", "A".repeat(MAX_CURSOR_LENGTH + 1), "not-a-real-cursor", junk,
      ];
      const expected = firstPage(items, limit, scope);
      assert.deepEqual(ids(expected.items), ids(items.slice(0, pageSize)));
      for (const cursor of unknown) assert.deepEqual(paginate(items, limit, cursor, scope), expected, `cursor ${JSON.stringify(cursor)}`);
      // Spelled canonically, the same position resumes, so the restarts above are not vacuous.
      const after = ids(items).indexOf(present) + 1;
      const resumed = paginate(items, limit, encodeCursor(present, scope), scope);
      assert.deepEqual(ids(resumed.items), ids(items.slice(after, after + pageSize)));
    },
  ), { seed: 20261225, numRuns: 150 });
  for (const scope of SCOPES) assert.deepEqual(paginate([], 7, encodeCursor("absent", scope), scope), { items: [] });
});

test("a cursor naming the last item ends the walk", () => {
  for (const scope of SCOPES) {
    for (const [limit] of LIMITS) {
      const items = syntheticItems(12, 0xfeed);
      assert.deepEqual(paginate(items, limit, encodeCursor(items.at(-1)!.id, scope), scope), { items: [] });
    }
  }
});

test("a lone-surrogate id fails its page boundary loudly and a lone-surrogate wire cursor restarts", () => {
  const refused = (error: unknown) => error instanceof RangeError && /lone UTF-16 surrogate/.test(error.message);
  for (const id of ["\ud800", "\udfff", "tx\ud83d", "\ude00tx", "a\udc00\ud800b"]) {
    assert.ok(LONE_SURROGATE.test(id), "precondition: the fixture is not well-formed text");
    const broken = { id };
    const list = [{ id: "head" }, broken, { id: "tail" }];
    for (const scope of SCOPES) {
      const first = paginate(list, 1, undefined, scope);
      assert.deepEqual(first.items, [list[0]]);
      assert.equal(decodeCursor(first.nextCursor!, scope), "head");
      // Items remain after this page, so its cursor would have to name the id, and the pager refuses instead.
      assert.throws(() => paginate(list, 1, first.nextCursor, scope), refused);
      assert.throws(() => paginate(list, 2, undefined, scope), refused);
      // As the last item served it needs no cursor, so the pager passes it through by reference.
      const whole = paginate(list.slice(0, 2), 1, first.nextCursor, scope);
      assert.deepEqual(whole, { items: [broken] });
      assert.equal(whole.items[0], broken);
      assert.deepEqual(paginate(list, 3, undefined, scope), { items: list });
      // A wire cursor carrying a lone surrogate is malformed, never a position, so the walk restarts.
      for (const wire of [id, first.nextCursor + id, id + first.nextCursor]) {
        assert.deepEqual(paginate(list, 1, wire, scope), first, JSON.stringify(wire));
      }
    }
  }
});
