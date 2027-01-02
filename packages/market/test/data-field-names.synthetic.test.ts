/** The server judges each field name once in each body that it sends. `marketCopy` already did so in its own walk.
 * The refused names must stay exactly the same. Synthetic and offline: no network, no real token. */
import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import test from "node:test";
import { matchRoute, type RouteMatch } from "@bark/api";
import { marketCopy } from "../src/data.js";
import * as market from "../src/index.js";

const upTo = (count: number): readonly number[] => Array.from({ length: count }, (_, index) => index);
const REFUSED = ["safe", "Verified", "TRUSTED", "paid_placement", "sponsored-rank", "ｓａｆｅ", "ＶＥＲＩＦＩＥＤ", "ｐａｉｄ＿ｐｌａｃｅｍｅｎｔ",
  "ｓｐｏｎｓｏｒｅｄ－ｒａｎｋ", "Paid Placement", "_s-a f_e"];
const ACCEPTED = ["safety", "verifiedAt", "unverified", "trustedBy", "paid", "rank", "", "constructor", "__proto__"];
/** The rule as both packages had it before this change. */
const oldRule = (name: string): boolean =>
  ["safe", "verified", "trusted", "paidplacement", "sponsoredrank"].includes(name.normalize("NFKC").toLowerCase().replace(/[-_ ]/g, ""));

/** Lists the names that are judged until `stop`. Each judgement normalizes its name once, with NFKC. */
function watchJudgements(): { readonly names: string[]; readonly stop: () => void } {
  const { normalize } = String.prototype, names: string[] = [];
  String.prototype.normalize = function (this: string, form?: string) {
    if (form === "NFKC") names.push(String(this));
    return normalize.call(this, form);
  };
  return { names, stop: () => { String.prototype.normalize = normalize; } };
}
function judgedIn(work: () => void): readonly string[] {
  const { names, stop } = watchJudgements();
  try { work(); } finally { stop(); }
  return names;
}

test("a refused spelling is refused on the first check and on every later one", () => {
  const refuses = market.createFieldNameCheck();
  for (const name of REFUSED) {
    const answers: boolean[] = [];
    const judged = judgedIn(() => { for (const _ of upTo(3)) answers.push(refuses(name)); });
    assert.deepEqual(answers, [true, true, true], name);
    assert.deepEqual(judged, [name, name, name], name);
  }
});

test("safety, verifiedAt and other near names are accepted, and each is judged once", () => {
  const refuses = market.createFieldNameCheck();
  for (const name of ACCEPTED) {
    const answers: boolean[] = [];
    const judged = judgedIn(() => { for (const _ of upTo(3)) answers.push(refuses(name)); });
    assert.deepEqual(answers, [false, false, false], name);
    assert.deepEqual(judged, [name], name);
  }
  // Another check has its own memory. So nothing that one answer holds can reach the next one.
  const other = market.createFieldNameCheck();
  assert.deepEqual(judgedIn(() => { for (const name of ACCEPTED) other(name); }), ACCEPTED);
});

test("after 2,000 different names it remembers the first 1,000 and still refuses a new forbidden name", () => {
  const refuses = market.createFieldNameCheck();
  const names = upTo(2_000).map(index => "field" + index);
  assert.deepEqual(judgedIn(() => { for (const name of names) assert.equal(refuses(name), false, name); }), names);
  // A remembered name is not judged again. So the names that are judged now are the ones it does not hold.
  for (const _ of upTo(2))
    assert.deepEqual(judgedIn(() => { for (const name of names) assert.equal(refuses(name), false, name); }), names.slice(1_000));
  for (const name of REFUSED) for (const _ of upTo(2)) assert.equal(refuses(name), true, name);
});

test("refused names take no place in the memory", () => {
  const refuses = market.createFieldNameCheck();
  for (const index of upTo(2_000)) assert.equal(refuses("safe" + "_".repeat(index)), true);
  const names = upTo(1_000).map(index => "field" + index);
  for (const name of names) refuses(name);
  assert.deepEqual(judgedIn(() => { for (const name of names) refuses(name); }), []);
});

test("one check answers 20,000 mixed names like the old rule", () => {
  const parts = ["sa", "fe", "SA", "ＦＥ", "ver", "ified", "At", "-", "_", " ", "ﬁ", "trus", "ted", "x", "paid", "placement", "sponsored", "rank", "ty", "."];
  const refuses = market.createFieldNameCheck(), different = new Set<string>();
  let state = 69_403, refused = 0;
  const below = (limit: number): number => { // a linear congruential generator, so each run has the same names
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor(state / 2 ** 32 * limit);
  };
  for (const _ of upTo(20_000)) {
    const name = upTo(1 + below(4)).map(() => parts[below(parts.length)]!).join("");
    assert.equal(refuses(name), oldRule(name), name);
    different.add(name);
    if (oldRule(name)) refused++;
  }
  assert.ok(different.size > 2_000 && refused > 100, different.size + " different names, " + refused + " refused");
});

test("marketCopy refuses and accepts the same names", () => {
  for (const name of REFUSED) for (const _ of upTo(2))
    assert.throws(() => marketCopy([{ amount: 1n }, { amount: 2n, [name]: null }]), /disallowed field/, name);
  const row = { safety: "unknown", verifiedAt: null };
  assert.deepEqual(marketCopy([row, row]), [row, row]);
});

// --- The body that the server sends. ---
type Reply = { readonly status: number; readonly body: unknown };
type Handler = (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string) => Promise<Reply>;
const NOW = 1_900_000_000;
// The server depends on this package, so its build is loaded at run time and not as a dependency.
const load = async (path: string): Promise<unknown> => import(new URL("../../../server/dist/src/" + path, import.meta.url).href);

/** Answers GET /market/projects/:projectId with `body` from an injected service. */
async function projectPage(body: unknown): Promise<() => Promise<Reply>> {
  const { createMarketHandler } = await load("routes/market/http.js") as
    { createMarketHandler(keys: undefined, options: object, consumeWindow: unknown, clock: () => number): Handler };
  const { createRateLimiter } = await load("rate-limit.js") as { createRateLimiter(now: number): { readonly consumeRoute: unknown } };
  const handler = createMarketHandler(undefined, { service: { project: () => body } }, createRateLimiter(NOW).consumeRoute, () => NOW);
  const url = new URL("http://synthetic.invalid/market/projects/synthetic-project"), match = matchRoute("GET", url.pathname);
  assert.ok(match);
  return () => handler(Object.assign(Readable.from([]), { headers: {}, headersDistinct: {} }) as unknown as IncomingMessage,
    url, match, NOW, "synthetic-request");
}
const rowsOf = (count: number): readonly Record<string, unknown>[] => upTo(count).map(index => ({
  mint: "synthetic-" + index, volume: 9_007_199_254_740_993n + BigInt(index), safety: "unknown", verifiedAt: null,
  steps: [{ state: "unavailable" }, { state: "observed" }],
}));
const asSent = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (_, item: unknown) => typeof item === "bigint" ? item.toString() : item));

test("the server judges each field name once in a body of 200 rows, and no list position", async () => {
  // Without the list rule, these 1,500 positions would fill the memory before the first row.
  const body = { synthetic: true, positions: upTo(1_500), results: rowsOf(200) };
  const read = await projectPage(body);
  for (const _ of upTo(2)) {
    const { names, stop } = watchJudgements();
    const reply = await read().finally(stop);
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body, asSent(body));
    // The empty name is the body itself.
    assert.deepEqual(names, ["", "synthetic", "positions", "results", "mint", "volume", "safety", "verifiedAt", "steps", "state"]);
  }
});

test("the server refuses a forbidden name in the last row, on the first and the second request", async () => {
  const many = Object.fromEntries(upTo(2_000).map(index => ["field" + index, index]));
  for (const name of REFUSED) for (const before of [rowsOf(200), [many, many]]) {
    const read = await projectPage({ synthetic: true, results: [...before, { deep: [[{ [name]: "fixture-value" }]] }] });
    for (const _ of upTo(2)) {
      const reply = await read();
      assert.equal(reply.status, 500, name);
      assert.equal((reply.body as { error: { code: string } }).error.code, "internal", name);
      assert.equal(JSON.stringify(reply.body).includes("fixture-value"), false, name);
    }
  }
  const read = await projectPage({ synthetic: true, results: [many, many] });
  assert.deepEqual(await read().then(reply => [reply.status, reply.body]), [200, { synthetic: true, results: [many, many] }]);
});
