/** marketCopy checks and copies an answer in one walk. Only the time may show that. So the two-pass function that it
 * replaced is kept here, and both get the same values. Synthetic and offline: fixed seeds, no network, no real token. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import { InMemoryRepository } from "@bark/project";
import { createVenueRegistry, liveMarketRows, LiveProjectionFeed } from "@bark/projection";
import { encodeBase58, NATIVE_SOL_MINT } from "@bark/solana";
import { marketCopy, plain } from "../src/data.js";
import { disallowedName, ListingService, MarketService, type ListingRecord } from "../src/index.js";

const NOT_PLAIN = "TypeError: Marketplace response requires plain finite data";
const DISALLOWED = "TypeError: Marketplace response contains a disallowed field";
const upTo = (count: number): readonly number[] => Array.from({ length: count }, (_, index) => index);

// --- The function as it was before this change: check everything, then structuredClone. ---
const oldDisallowed = (key: string): boolean =>
  ["safe", "verified", "trusted", "paidplacement", "sponsoredrank"].includes(key.normalize("NFKC").toLowerCase().replace(/[-_ ]/g, ""));
function oldCopy<T>(value: T): T {
  const visit = (item: unknown, ancestors: Set<object>): void => {
    if (item === null || typeof item === "string" || typeof item === "boolean" || typeof item === "bigint") return;
    if (typeof item === "number" && Number.isFinite(item)) return;
    if (typeof item !== "object" || ancestors.has(item) || !plain(item))
      throw new TypeError("Marketplace response requires plain finite data");
    ancestors.add(item);
    for (const key of Object.keys(item)) {
      if (oldDisallowed(key)) throw new TypeError("Marketplace response contains a disallowed field");
      visit(Object.getOwnPropertyDescriptor(item, key)?.value, ancestors);
    }
    ancestors.delete(item);
  };
  visit(value, new Set());
  return structuredClone(value);
}

type Outcome = { readonly copy: unknown } | { readonly error: string };
function outcome(copy: (value: unknown) => unknown, value: unknown): Outcome {
  try {
    return { copy: copy(value) };
  } catch (error) {
    assert.ok(error instanceof Error);
    return { error: error.name + ": " + error.message };
  }
}

/** Runs `work` and records its structuredClone calls and its name judgements. Each judgement normalizes once. */
function counted<T>(work: () => T): { readonly result: T; readonly cloned: readonly unknown[]; readonly judged: number } {
  const { structuredClone: clone } = globalThis, { normalize } = String.prototype;
  const cloned: unknown[] = [];
  let judged = 0;
  globalThis.structuredClone = ((value: unknown, options?: StructuredSerializeOptions) => {
    cloned.push(value);
    return clone(value, options);
  }) as typeof structuredClone;
  String.prototype.normalize = function (this: string, form?: string) { judged++; return normalize.call(this, form); };
  try {
    return { result: work(), cloned, judged };
  } finally {
    globalThis.structuredClone = clone;
    String.prototype.normalize = normalize;
  }
}

/** Every object that can be reached through the visible fields. */
function objectsIn(value: unknown, found = new Set<object>()): Set<object> {
  if (typeof value !== "object" || value === null || found.has(value)) return found;
  found.add(value);
  for (const child of Object.values(value)) objectsIn(child, found);
  return found;
}
/** Field order, which deepEqual does not compare. */
const inOrder = (value: unknown): string => JSON.stringify(value, (_, item: unknown) => typeof item === "bigint" ? item + "n" : item);

/** Both functions answer alike. Returns the shared outcome and whether the new one needed structuredClone. */
function assertSame(value: unknown, label: string): { readonly outcome: Outcome; readonly cloned: boolean } {
  const before = outcome(oldCopy, value);
  const { result: after, cloned } = counted(() => outcome(marketCopy, value));
  assert.deepEqual(after, before, label);
  if ("copy" in after && "copy" in before) {
    assert.equal(inOrder(after.copy), inOrder(before.copy), label);
    const inputs = objectsIn(value);
    for (const object of objectsIn(after.copy)) assert.ok(!inputs.has(object), label + ": shares an object with the input");
  }
  return { outcome: after, cloned: cloned.length > 0 };
}

// --- Random values. One number gives one value, so a failure names the seed that repeats it. ---
function seeded(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return below => { // mulberry32
    state = state + 0x6d2b79f5 >>> 0;
    let mixed = Math.imul(state ^ state >>> 15, state | 1);
    mixed ^= mixed + Math.imul(mixed ^ mixed >>> 7, mixed | 61);
    return ((mixed ^ mixed >>> 14) >>> 0) % below;
  };
}
const ALLOWED = ["amount", "value", "coverage", "state", "safety", "unverified", "verifiedAt", "safe1", "7", "0", "", "é", "ﬁeld", "価格", "length"];
const INHERITED = ["constructor", "toString", "valueOf", "hasOwnProperty"];
const FORBIDDEN = ["safe", "SAFE", "Verified", "TRUSTED", "paid_placement", "Paid Placement", "sponsored-rank", "sponsoredRank",
  "_s-a f_e", "ｓａｆｅ", "ＶＥＲＩＦＩＥＤ", "ｐａｉｄ＿placement", "ⓣⓡⓤⓢⓣⓔⓓ"];
class Quote { readonly amount = 1n; }
class Rows extends Array<number> {}
let accessorRuns = 0;
const field = (target: object, name: PropertyKey, value: unknown, enumerable = true): object =>
  Object.defineProperty(target, name, { value, enumerable, writable: true, configurable: true });

/** Of 100 parts, `trouble` parts need care. Zero gives plain data only. */
function randomValue(seed: number, trouble: number): unknown {
  const random = seeded(seed), made: object[] = [], frozen = random(2) === 0;
  const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;
  const leaf = (): unknown => pick<() => unknown>([
    () => "text " + random(9), () => random(1_000), () => -random(1_000) / 7, () => -0, () => 2n ** 64n + BigInt(random(9)),
    () => random(2) === 0, () => null, () => "verified", () => Number.MAX_VALUE,
  ])();
  const hostileLeaf = (): unknown => pick<() => unknown>([
    () => NaN, () => -Infinity, () => undefined, () => Symbol("synthetic"), () => () => 1,
    () => new Date(0), () => new Map([["a", 1]]), () => new Quote(), () => Rows.of(1), () => Object.create({ safe: true }),
  ])();
  const troubled = (): boolean => random(100) < trouble;
  const list = (depth: number, around: readonly object[]): object => {
    const items: unknown[] = [], inside = [...around, items];
    for (const _ of upTo(random(4))) items.push(part(depth - 1, inside));
    if (troubled()) pick([
      () => { items.length += 1 + random(2); },
      () => { items[items.length + 1] = part(depth - 1, inside); },
      () => { field(items, pick(["note", "7", "01", "-1", ...FORBIDDEN.slice(0, 4)]), leaf()); },
      // As many names as items, but one is no index.
      () => { items.length = 2; delete items[0]; field(items, "note", leaf()); },
      () => { field(items, items.length, leaf(), false); },
    ])();
    return items;
  };
  const record = (depth: number, around: readonly object[]): object => {
    const fields = (random(5) === 0 ? Object.create(null) : {}) as object, inside = [...around, fields];
    for (const _ of upTo(1 + random(4))) field(fields, pick(ALLOWED), part(depth - 1, inside));
    if (troubled()) pick([
      () => field(fields, pick(FORBIDDEN), pick([leaf, hostileLeaf])()),
      () => field(fields, pick(FORBIDDEN), leaf(), false),
      () => field(fields, "__proto__", part(depth - 1, inside)),
      () => field(fields, pick(INHERITED), part(depth - 1, inside)),
      () => field(fields, Symbol("safe"), hostileLeaf()),
      () => Object.defineProperty(fields, pick(ALLOWED), { enumerable: true, configurable: true, get: () => { accessorRuns++; return 1; } }),
      () => Object.defineProperty(fields, "late", { enumerable: true, set: () => { accessorRuns++; } }),
      () => { for (const name of Object.keys(fields)) Reflect.deleteProperty(fields, name); return fields; },
    ])();
    return fields;
  };
  const part = (depth: number, around: readonly object[]): unknown => {
    if (troubled()) {
      const odd = random(4);
      if (odd === 0) return hostileLeaf();
      if (odd === 1 && around.length > 0) return pick(around); // a cycle
      if (odd === 2 && made.length > 0) return pick(made); // the same object again, or a cycle
      if (odd === 3) return new Proxy((random(2) === 0 ? list : record)(depth, around), {});
    }
    if (depth <= 0 || random(3) === 0) return leaf();
    const object = (random(3) === 0 ? list : record)(depth, around);
    if (frozen) Object.freeze(object); // a write to the input would throw
    made.push(object);
    return object;
  };
  return random(8) === 0 ? part(5, []) : (random(3) === 0 ? list : record)(5, []);
}

test("20,000 random values are copied or refused exactly as before", t => {
  const seen = { copied: 0, cloned: 0, notPlain: 0, disallowed: 0, notCloneable: 0 };
  accessorRuns = 0;
  for (const seed of upTo(20_000)) {
    const trouble = [0, 3, 10][seed % 3]!;
    const { outcome: answer, cloned } = assertSame(randomValue(seed, trouble), "seed " + seed + ", trouble " + trouble);
    // Plain data is never refused and needs no clone. (A bare null is cloned, which costs nothing.)
    if (trouble === 0) assert.ok("copy" in answer && cloned === (answer.copy === null), "seed " + seed);
    if ("copy" in answer) seen[cloned ? "cloned" : "copied"]++;
    else if (answer.error === NOT_PLAIN) seen.notPlain++;
    else if (answer.error === DISALLOWED) seen.disallowed++;
    else seen.notCloneable++;
  }
  assert.equal(accessorRuns, 0);
  t.diagnostic(JSON.stringify(seen));
  // Every kind of answer came up often. So no comparison above was empty.
  for (const [kind, count] of Object.entries(seen)) assert.ok(count >= 200, kind + " came up " + count + " times");
});

const disguised = (object: object, prototype: object | null = Object.prototype): unknown => Object.setPrototypeOf(object, prototype);
function argumentsOf(..._items: readonly number[]): unknown {
  return arguments;
}
const MODULE: string = "data:text/javascript,export const amount = 1";
/** These pass the check, but a copy made field by field would be wrong. structuredClone copies or refuses them. */
const SPECIAL: readonly (readonly [string, unknown])[] = [
  ["proxy of a record", new Proxy({ amount: 1n }, {})], ["proxy of a list", new Proxy([1], {})],
  ["list with a hole", [1, , 3]], ["list that ends in a hole", [1, ,]], ["list of holes", new Array(3)],
  ["list with a name", Object.assign([1, 2], { note: "a" })], ["list with a hole and a name", Object.assign([, 1], { note: "a" })],
  ["own __proto__", JSON.parse('{"a":1,"__proto__":{"b":[2]}}')], ["own constructor", { constructor: "a", toString: 1 }],
  ["empty record", {}], ["arguments", argumentsOf(1, 2)], ["module", await import(MODULE)],
  ["disguised Map", disguised(new Map([["a", 1]]))], ["disguised Date", disguised(new Date(0), null)],
  ["disguised bytes", disguised(new Uint8Array([1, 2]))], ["disguised WeakMap", disguised(new WeakMap())],
];

test("values with special copy rules end as before, alone and inside an answer", () => {
  for (const [label, value] of SPECIAL)
    for (const input of [value, { amount: 1n, value, later: [1] }, [0, [value], { later: 1 }]])
      assert.equal(assertSame(input, label).cloned, true, label);
  const endings = new Set(SPECIAL.map(([label, value]) => "copy" in assertSame(value, label).outcome));
  assert.deepEqual(endings, new Set([true, false]));
  assert.equal(assertSame({ empty: [], none: null }, "empty list").cloned, false);
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  assert.ok("error" in assertSame({ proxy }, "revoked proxy").outcome);
});

test("what comes after a value that needs a clone is still checked first", () => {
  for (const [label, value] of SPECIAL) {
    assert.deepEqual(assertSame({ value, later: { Safe: 1 } }, label).outcome, { error: DISALLOWED }, label);
    assert.deepEqual(assertSame([value, [NaN]], label).outcome, { error: NOT_PLAIN }, label);
    accessorRuns = 0;
    const later = { get amount() { accessorRuns++; return 1; } };
    assert.deepEqual(assertSame({ value, later }, label).outcome, { error: NOT_PLAIN }, label);
    assert.equal(accessorRuns, 0, label);
  }
});

test("the first refusal wins, as before", () => {
  const loop: Record<string, unknown> = { amount: 1 };
  loop.again = { loop };
  for (const [value, error] of [
    [{ a: NaN, safe: 1 }, NOT_PLAIN], [{ safe: NaN, a: 1 }, DISALLOWED], [{ a: loop, safe: 1 }, NOT_PLAIN],
    [{ a: { trusted: loop }, b: undefined }, DISALLOWED], [Object.assign([NaN], { safe: 1 }), NOT_PLAIN], [Object.assign([1], { safe: NaN }), DISALLOWED],
  ] as const) assert.deepEqual(assertSame(value, error).outcome, { error });
});

test("an object that the input holds twice becomes two copies", () => {
  const shared = { list: [-0] };
  const copy = marketCopy({ a: shared, b: [shared] });
  assert.deepEqual(copy, { a: { list: [-0] }, b: [{ list: [-0] }] });
  assert.notEqual(copy.a, copy.b[0]);
  copy.a.list.push(1);
  assert.deepEqual([copy.b[0], shared], [{ list: [-0] }, { list: [-0] }]);
});

test("the name memory holds 1,000 names and no refused name", () => {
  const names = (count: number) => Object.fromEntries(upTo(count).map(index => ["field " + index, index]));
  // A name is judged once while there is room for it. The names after that are judged in every row.
  for (const [count, judged] of [[999, 999], [1_000, 1_000], [1_001, 1_002], [2_000, 3_000]] as const) {
    const rows = [names(count), names(count)];
    const { result, judged: times, cloned } = counted(() => marketCopy(rows));
    assert.deepEqual([times, cloned.length], [judged, 0], count + " names");
    assert.deepEqual(result, rows);
  }
  for (const name of FORBIDDEN) {
    assert.deepEqual(outcome(marketCopy, [names(2_000), { [name]: 1 }]), { error: DISALLOWED }, name);
    for (const _ of upTo(2)) assert.deepEqual(outcome(marketCopy, { [name]: null }), { error: DISALLOWED }, name);
  }
});

test("disallowedName refuses every spelling and nothing else", () => {
  for (const name of FORBIDDEN) for (const _ of upTo(2)) assert.equal(disallowedName(name), true, name);
  for (const name of [...ALLOWED, ...INHERITED, "__proto__", "safe.", "paid", "rank"]) assert.equal(disallowedName(name), false, name);
  const random = seeded(73_102), parts = ["sa", "fe", "SA", "ＦＥ", "ver", "ified", "-", "_", " ", "ﬁ", "trus", "ted", "x", "paid", "placement", "."];
  let refused = 0;
  for (const _ of upTo(20_000)) {
    const name = upTo(1 + random(4)).map(() => parts[random(parts.length)]!).join("");
    assert.equal(disallowedName(name), oldDisallowed(name), name);
    if (disallowedName(name)) refused++;
  }
  assert.ok(refused >= 200, refused + " refused names");
});

// --- A real list answer: 200 listed tokens, each with a finalized trade on a synthetic devnet feed. ---
const ROWS = 200, NOW = 1_900_000_000_000, at = new Date(NOW).toISOString();
const PUMP = [...createVenueRegistry().values()].find(venue => venue.name === "pump.fun")!.programId;
const hash = (algorithm: string, label: string): string => encodeBase58(createHash(algorithm).update(label).digest());
const context = { source: "synthetic-provider", observedAt: NOW / 1000 - 1, coverage: { examined: 1, total: null }, confidence: null };
const fact = <T>(value: T) => evidence("fact", "synthetic.fact", { state: "observed", value }, context);
function market(): MarketService {
  const feed = new LiveProjectionFeed({ network: "devnet", now: () => NOW });
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
  const origin = { status: "observed", value: "bark-launched",
    evidence: { id: "synthetic-origin", source: "synthetic-registry", observedAt: at } } as const;
  const tokens = upTo(ROWS).map(index => ({ index, mint: hash("sha256", "copy mint " + index), signature: hash("sha512", "copy signature " + index) }));
  for (const { mint } of tokens) listings.review({ projectId: "solana-devnet:" + mint, origin }, "synthetic-operator", at);
  feed.observe({ commitment: "finalized", programId: PUMP, events: tokens.map(({ mint, signature }) => ({
    id: signature + ":pumpfun:trade:0", kind: "trade", source: "pumpfun", slot: 100, index: 0, blockTime: 1_800_000_100, signature, mint,
    payload: { price: 0.5, baseSize: 9_007_199_254_740_993n, quoteSize: 9_007_199_254_740_995n, quoteMint: NATIVE_SOL_MINT,
      trader: hash("sha256", "alice"), side: "buy" },
  })) });
  return new MarketService({
    live: { network: "devnet", feed, rows: liveMarketRows }, commitment: "finalized", listings, clock: () => NOW / 1000,
    freshnessLimitSeconds: 60, tools: { createEvidenceBundle, evidence },
    inputs: new Map(tokens.map(({ index, mint }) => ["solana-devnet:" + mint,
      { identity: fact({ name: "Token " + index, symbol: "T" + index }), ranking: { volume: fact(index % 7), holders: fact(index % 3) } }])),
  });
}

test("a real answer of 200 rows is copied without a clone and judges each field name once", () => {
  const service = market();
  const { result: answer, cloned } = counted(() => service.search("", "recency", ROWS));
  assert.equal(answer.results.length, ROWS);
  // The listing store still clones its own records. The answer itself is not cloned a second time.
  assert.equal(cloned.filter(value => typeof value === "object" && value !== null && "results" in value).length, 0);

  const names = new Set<string>();
  for (const object of objectsIn(answer)) if (!Array.isArray(object)) for (const name of Object.keys(object)) names.add(name);
  const copy = counted(() => marketCopy(answer));
  assert.deepEqual([copy.judged, copy.cloned.length], [names.size, 0]);
  assert.ok(names.size > 30 && names.size < 200, names.size + " names");
  assert.deepEqual(copy.result, oldCopy(answer));
  assert.equal(inOrder(copy.result), inOrder(oldCopy(answer)));
});

test("budget: checking and copying a list answer of 200 rows", t => {
  const answer = market().search("", "recency", ROWS);
  /** Other processes can take the processor away, and that is not the time of this code. So a run counts with its time
   * on the clock or its processor time, whichever is smaller. */
  const median = (copy: typeof marketCopy, runs: number): number => {
    const times = upTo(runs).map(() => {
      const cpu = process.cpuUsage(), start = process.hrtime.bigint();
      copy(answer);
      const clock = Number(process.hrtime.bigint() - start) / 1e6, { user, system } = process.cpuUsage(cpu);
      return Math.min(clock, (user + system) / 1000);
    });
    return times.sort((a, b) => a - b)[Math.ceil(runs / 2) - 1]!;
  };
  median(marketCopy, 40); // warm-up
  // A busy machine only makes a run slower. So the best of a few rounds counts.
  const rounds: number[] = [];
  while (rounds.length < 20 && !(Math.min(...rounds) < 8)) rounds.push(median(marketCopy, 21));
  const best = Math.min(...rounds);
  t.diagnostic("p50 of each round: " + rounds.map(time => time.toFixed(2) + " ms").join(", ") + "; before: " + median(oldCopy, 21).toFixed(2) + " ms");
  assert.ok(best < 8, "p50 " + best.toFixed(2) + " ms, budget 8 ms");
});
