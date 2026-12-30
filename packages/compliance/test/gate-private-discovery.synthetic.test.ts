import assert from "node:assert/strict";
import { test } from "node:test";
import { publicView, PublicViewError } from "../src/index.js";
import type { PublicSurface, PublicViewRefusal } from "../src/index.js";

// Every id, wallet, name and amount here is fictitious. The shapes were captured from
// MarketService.discovery, PortfolioStore.view and CommunityQueries.announcements.
const PRIVATE = "synthetic-private-marker";
const WALLET = "synthetic-wallet";

type Json = Record<string, unknown>;
/** A fresh copy in which no two places share an object, so a change stays at its own place. */
const fresh = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const unknownCoverage = { examined: null, total: null };
const observed = (value: unknown, extra: Json = {}): Json => ({
  kind: "fact", state: "observed", value, source: "synthetic-feed", observedAt: 1767225610.5, method: "synthetic.method",
  coverage: { examined: 1, total: 4 }, confidence: null, modelCard: null, ...extra,
});
const missing = (state: "unknown" | "unavailable"): Json => ({
  kind: "fact", state, value: null, source: null, observedAt: null, method: "synthetic.method",
  coverage: unknownCoverage, confidence: null, modelCard: null,
});
const age = (observedAt: number | null): Json => ({
  observedAt, asOf: 1767225700, ageSeconds: observedAt === null ? null : 1767225700 - observedAt, limitSeconds: 60,
  freshness: observedAt === null ? "unknown" : "stale",
});
const ages = (observedAt: number | null): Json => ({
  name: age(observedAt), symbol: age(observedAt), address: age(observedAt), stage: age(observedAt),
  rankingInputs: { recency: age(observedAt), volume: age(observedAt), holders: age(observedAt), graduationProgress: age(observedAt) },
});

const methodCard = {
  detector: "synthetic-detector", labels: { total: 4, rug: 2, unclear: 1, survivor: 1 },
  heldOutValidated: false, calibrationReference: null, caveats: ["Synthetic caveat."],
};
function marketplace(): Json {
  const fullRow = {
    id: "alpha", match: "browse", commitment: "confirmed", group: "new",
    name: observed("Alpha Art"),
    symbol: observed("ALPHA", { confidence: { basis: "heuristic", level: "low" }, modelCard: methodCard }),
    address: observed({ chain: "solana-localnet", address: "mint-alpha" }),
    rankingInputs: {
      recency: observed(1767225612), volume: observed(1e20, { confidence: { basis: "source-reported", score: 0.5 } }),
      holders: observed(0), graduationProgress: missing("unknown"),
    },
    listing: observed({
      status: "listed", originState: "observed", delistReason: null,
      admission: {
        state: "admitted", reason: "bark-origin-observed",
        evidenceReferences: [{ id: "synthetic-origin", source: "synthetic-registry", observedAt: "2026-01-01T00:00:10.000Z" }],
      },
      history: [
        { action: "admission", at: "2026-01-01T00:00:09.000Z", reason: "origin-not-established", status: "pending" },
        { action: "admission", at: "2026-01-01T00:00:10.000Z", reason: "bark-origin-observed", status: "listed" },
      ],
    }),
    stage: observed("published"),
    streamCoverage: observed({
      chain: "solana-localnet", commitment: "confirmed", window: { from: 1, to: 6 }, coverage: "partial", missingSlots: 1,
      gaps: [{ from: 3, to: 3, status: "unknown", coverage: "unknown", source: null, observedAt: null, evidence: null, commitment: "confirmed" }],
    }),
    projectionAge: age(1767225612), fieldAges: ages(1767225612),
  };
  const sparseRow = {
    ...fullRow, id: "delta", name: missing("unknown"), symbol: missing("unavailable"),
    stage: missing("unknown"), streamCoverage: missing("unknown"), projectionAge: age(null), fieldAges: ages(null),
  };
  return fresh({
    query: "", sort: "volume", ordering: ["exact-address", "selected-data-desc"], rankingInputs: ["recency", "volume"],
    total: 2, state: "observed", coverage: { examined: 5, total: null }, results: [fullRow, sparseRow],
  });
}

const labels = { synthetic: true, indicative: true };
const mark = { ...labels, source: "candle-source", observedAt: 120, stale: false, numerator: "340282366920938463463374607431768211456", denominator: "1" };
function portfolio(): Json {
  return fresh({
    ...labels, trackingId: "synthetic-tracking", address: WALLET, chain: "solana-localnet", asOf: 180, coverage: "partial",
    holdings: [
      { ...labels, mint: "mint-a", decimals: 2, amountBaseUnits: "98765", observedAt: 61, source: "transfer-source", price: mark, valueBaseUnits: "424242" },
      { ...labels, mint: "mint-b", decimals: "unknown", amountBaseUnits: "unknown", observedAt: 62, source: "balance-source", price: "unknown", valueBaseUnits: "unknown" },
    ],
    quoteMint: "mint-quote", quoteDecimals: 6, totalValueBaseUnits: "424242", excludedCount: 1,
    freshness: { level: "partial", reasons: ["amount-unknown", "price-unknown"], asOf: 180, maxAgeSeconds: 60 },
    conflicts: [{ synthetic: true, mint: "mint-b", fact: "amount" }],
  });
}
const publicPortfolio = {
  ...labels, chain: "solana-localnet", asOf: 180, coverage: "partial",
  holdings: [
    { ...labels, mint: "mint-a", decimals: 2, price: mark },
    { ...labels, mint: "mint-b", decimals: "unknown", price: "unknown" },
  ],
  quoteMint: "mint-quote", quoteDecimals: 6, excludedCount: 1,
  freshness: { level: "partial", reasons: ["amount-unknown", "price-unknown"], asOf: 180, maxAgeSeconds: 60 },
  conflicts: [{ synthetic: true, mint: "mint-b", fact: "amount" }],
};

const statement = { statement: "creator-statement", endorsement: "not-implied" };
function publication(): Json {
  return fresh({
    items: [
      { id: "post-1", projectId: "alpha", authorId: "synthetic-owner", kind: "announcement", authorRole: "creator", createdAt: 1767225600,
        content: [{ kind: "text", text: "hello " }, { kind: "link", text: "the site", href: "https://synthetic.example/?ref=synthetic-owner" }],
        attribution: { origin: "x", ...statement, post: { postId: "123", claimedHandle: "synthetic" },
          verification: { state: "unavailable" } } },
      { id: "post-2", projectId: "alpha", authorId: "synthetic-member", kind: "chat", createdAt: 1767225601,
        content: [{ kind: "strong", text: "hi" }],
        attribution: { origin: "bark", ...statement, verification: { state: "unknown" } } },
    ],
    nextCursor: "synthetic-cursor",
  });
}
const publicPublication = {
  items: [
    { id: "post-1", projectId: "alpha", kind: "announcement", authorRole: "creator", createdAt: 1767225600,
      content: [{ kind: "text", text: "hello " }, { kind: "link", text: "the site" }],
      attribution: { origin: "x", ...statement, post: { postId: "123", claimedHandle: "synthetic" },
        verification: { state: "unavailable" } } },
    { id: "post-2", projectId: "alpha", kind: "chat", createdAt: 1767225601, content: [{ kind: "strong", text: "hi" }],
      attribution: { origin: "bark", ...statement, verification: { state: "unknown" } } },
  ],
  nextCursor: "synthetic-cursor",
};

/** Each surface: a response as the service makes it, its public body by hand, and how much is withheld. */
const CASES: readonly { surface: PublicSurface; response: () => Json; body: unknown; withheld: number }[] = [
  { surface: "marketplace", response: marketplace, body: marketplace(), withheld: 0 },
  { surface: "portfolio", response: portfolio, body: publicPortfolio, withheld: 3 + 2 * 4 },
  { surface: "publication", response: publication, body: publicPublication, withheld: 2 + 1 },
];

type Path = readonly (string | number)[];
interface Node { readonly path: Path; readonly value: unknown }
/** The value itself and everything inside it, with its position. */
function nodes(value: unknown, path: Path = []): Node[] {
  const inside = typeof value !== "object" || value === null ? []
    : Object.entries(value).flatMap(([key, child]) => nodes(child, [...path, Array.isArray(value) ? Number(key) : key]));
  return [{ path, value }, ...inside];
}
const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const at = (root: unknown, path: Path): unknown => path.reduce<unknown>((value, step) => (value as Json)[step], root);
function replaced(root: Json, path: Path, value: unknown): unknown {
  if (path.length === 0) return value;
  (at(root, path.slice(0, -1)) as Json)[path.at(-1)!] = value;
  return root;
}
const spell = (path: Path): string => path.reduce<string>((all, step) =>
  typeof step === "number" ? `${all}[${step}]` : all === "" ? step : `${all}.${step}`, "");

function refusal(surface: PublicSurface, response: unknown): PublicViewError {
  try {
    publicView(surface, response);
  } catch (error) {
    assert.ok(error instanceof PublicViewError, "only a PublicViewError may leave: " + String(error));
    assert.equal(error.surface, surface);
    assert.ok(!(String(error) + JSON.stringify(error)).includes(PRIVATE), "the error must not repeat private data");
    return error;
  }
  return assert.fail("expected a refusal");
}
function refuses(surface: PublicSurface, response: unknown, reason: PublicViewRefusal, path: string): void {
  const { reason: actual, path: where } = refusal(surface, response);
  assert.deepEqual([actual, where], [reason, path]);
}
function deepFreeze<T>(value: T): T {
  for (const node of nodes(value)) Object.freeze(node.value);
  return value;
}

test("each surface keeps exactly its public fields at every level", () => {
  for (const { surface, response, body, withheld } of CASES) {
    const view = publicView(surface, response());
    assert.deepEqual(view.body, body, surface);
    assert.equal(view.withheld, withheld, surface);
  }
});

test("a portfolio view withholds the address, tracking id, amounts, values and amount times", () => {
  const { body } = publicView("portfolio", portfolio());
  const shown = JSON.stringify(body);
  for (const secret of [WALLET, "synthetic-tracking", "98765", "424242", "transfer-source", "balance-source", ":61", ":62"]) {
    assert.ok(JSON.stringify(portfolio()).includes(secret), secret);
    assert.ok(!shown.includes(secret), secret);
  }
  // The held mints stay, and they can identify a wallet. So this view is not anonymous.
  assert.deepEqual(body.holdings.map(holding => holding.mint), ["mint-a", "mint-b"]);
  const { freshness: _, conflicts: __, ...recorded } = portfolio();
  assert.deepEqual(Object.keys(publicView("portfolio", recorded).body).filter(name => name === "freshness" || name === "conflicts"), []);
});

test("nested private wallet, account and moderation fields never surface", () => {
  const names = ["wallet", "walletAddress", "owner", "ownerId", "accountId", "userId", "principalId", "credentialId", "email", "ip",
    "actorId", "requesterId", "reviewerId", "appellantId", "moderation", "moderationLabels", "moderatorNote", "abuse", "appeal",
    "original", "label", "safe", "verified", "constructor", "toJSON"];
  for (const { surface, response, body, withheld } of CASES) {
    const planted = response();
    const records = nodes(planted).map(node => node.value).filter(isRecord);
    for (const target of records) {
      for (const [index, name] of names.entries()) {
        assert.ok(!Object.hasOwn(target, name), name);
        target[name] = index % 2 === 0 ? PRIVATE : { nested: [{ [PRIVATE]: PRIVATE }] };
      }
      Object.defineProperty(target, "__proto__", { value: { wallet: PRIVATE }, enumerable: true });
      Object.defineProperty(target, Symbol(PRIVATE), { value: PRIVATE, enumerable: true });
      Object.defineProperty(target, "hiddenNote", { value: PRIVATE, enumerable: false });
    }
    const view = publicView(surface, planted);
    assert.deepEqual(view.body, body, surface);
    assert.ok(!JSON.stringify(view).includes(PRIVATE), surface);
    // The withheld portfolio and link fields are scalars, so each record found above is a public one.
    assert.equal(view.withheld, withheld + records.length * (names.length + 3), surface);
  }
});

test("private data inside a public name refuses the view everywhere", () => {
  let checked = 0;
  for (const { surface, response, body } of CASES) {
    for (const { path } of nodes(body)) {
      for (const smuggled of [{ wallet: PRIVATE }, [{ wallet: PRIVATE }], () => PRIVATE, Symbol(PRIVATE), 7n]) {
        const error = refusal(surface, replaced(response(), path, smuggled));
        assert.ok(error.path.startsWith(spell(path)), `${spell(path)} refused at ${error.path}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 1500, String(checked));
});

test("verdicts, listing decisions and labels come from a closed set", () => {
  const closed: Record<PublicSurface, readonly string[]> = {
    marketplace: ["state", "coverage.examined", "results[0].commitment", "results[0].name.kind", "results[0].name.state",
      "results[0].symbol.confidence.basis", "results[0].symbol.confidence.level", "results[0].symbol.modelCard.heldOutValidated",
      "results[0].listing.value.status", "results[0].listing.value.originState", "results[0].listing.value.delistReason",
      "results[0].listing.value.admission.state", "results[0].listing.value.admission.reason",
      "results[0].listing.value.history[1].action", "results[0].listing.value.history[1].reason",
      "results[0].listing.value.history[1].status", "results[0].projectionAge.freshness",
      "results[0].streamCoverage.value.coverage", "results[0].streamCoverage.value.gaps[0].source"],
    portfolio: ["synthetic", "indicative", "coverage", "holdings[0].synthetic", "holdings[0].indicative", "holdings[0].price.synthetic",
      "holdings[0].price.stale", "holdings[0].decimals", "freshness.level", "conflicts[0].fact"],
    publication: ["items[0].kind", "items[0].authorRole", "items[0].content[0].kind", "items[0].attribution.origin",
      "items[0].attribution.statement", "items[0].attribution.endorsement", "items[0].attribution.verification.state"],
  };
  for (const { surface, response } of CASES) {
    const byName = new Map(nodes(response()).map(({ path }) => [spell(path), path]));
    for (const name of closed[surface]) {
      for (const word of [PRIVATE, "safe", ""]) refuses(surface, replaced(response(), byName.get(name)!, word), "unexpected-value", name);
    }
  }
  // Discovery publishes listed projects. A pending or removed one is a moderation outcome.
  for (const status of ["pending", "refused", "delisted"]) {
    refuses("marketplace", replaced(marketplace(), ["results", 1, "listing", "value", "status"], status),
      "unexpected-value", "results[1].listing.value.status");
  }
  refuses("portfolio", replaced(portfolio(), ["synthetic"], false), "unexpected-value", "synthetic");
});

test("an absent public field refuses the view unless it is optional", () => {
  const optional = new Set(["portfolio freshness", "portfolio conflicts", "publication nextCursor"]);
  const seen = new Set<string>();
  for (const { surface, response, body } of CASES) {
    for (const { path } of nodes(body)) {
      const name = path.at(-1);
      if (typeof name !== "string") continue;
      const removed = response(), blank = replaced(response(), path, undefined);
      delete (at(removed, path.slice(0, -1)) as Json)[name];
      const key = surface + " " + spell(path).replace(/\[\d+\]/g, "[]");
      if (optional.has(key)) {
        seen.add(key);
        const expected = fresh(body);
        delete (at(expected, path.slice(0, -1)) as Json)[name];
        assert.deepEqual(publicView(surface, removed).body, expected, key);
        assert.deepEqual(publicView(surface, blank).body, expected, key);
      } else {
        refuses(surface, removed, "missing-field", spell(path));
        refuses(surface, blank, "missing-field", spell(path));
      }
    }
  }
  assert.deepEqual(seen, optional);
});

test("a record that says it is not public refuses the view at any level", () => {
  for (const { surface, response, body, withheld } of CASES) {
    for (const { path, value } of nodes(body)) {
      if (!isRecord(value)) continue;
      const marked = (visibility: unknown) => {
        const root = response();
        (at(root, path) as Json).visibility = visibility;
        return root;
      };
      for (const visibility of ["private", "followers", "friends", "PUBLIC", "", null, undefined, true, { state: "public" }]) {
        refuses(surface, marked(visibility), "not-public", spell(path));
      }
      const shown = publicView(surface, marked("public"));
      assert.deepEqual([shown.body, shown.withheld], [body, withheld + 1]);
    }
  }
});

test("a record holds exactly what the state it claims allows", () => {
  const name = ["results", 0, "name"];
  const sure = { basis: "heuristic", level: "high" };
  for (const [change, field] of [
    [{ state: "unknown" }, "value"], [{ state: "unavailable" }, "value"], [{ value: null }, "value"],
    [{ ...missing("unknown"), confidence: sure }, "confidence"], [{ ...missing("unavailable"), confidence: sure }, "confidence"],
    [{ kind: "prediction" }, "kind"], [{ state: "toString" }, "state"], [{ state: "__proto__" }, "state"], [{ state: true }, "state"],
  ] as const) refuses("marketplace", replaced(marketplace(), name, observed("Alpha Art", change)), "unexpected-value", "results[0].name." + field);

  // A field of another variant is not public here, so it is withheld like any unknown one.
  const { attribution: x } = (publication().items as Json[])[0]! as { attribution: Json };
  for (const [change, attribution, extra] of [
    [{ origin: "bark" }, { ...x, origin: "bark", post: undefined }, 1],
    [{ verification: { state: "unknown", evidenceReference: PRIVATE, observedAt: 1767225590 } }, { ...x, verification: { state: "unknown" } }, 2],
  ] as const) {
    const view = publicView("publication", replaced(publication(), ["items", 0, "attribution"], { ...x, ...change }));
    assert.deepEqual([view.body.items[0]?.attribution, view.withheld], [fresh(attribution), 3 + extra]);
  }
});

test("an observed verification refuses the view and keeps its evidence out of the error", () => {
  const evidence = { state: "observed", evidenceReference: PRIVATE, observedAt: 1767225590 };
  // The first post has the origin x and the second has the origin bark. The error is checked for PRIVATE.
  for (const index of [0, 1]) {
    const path = ["items", index, "attribution", "verification"];
    refuses("publication", replaced(publication(), path, evidence), "unexpected-value", spell(path) + ".state");
  }
});

test("the input is neither changed nor shared and the body is frozen for good", () => {
  for (const { surface, response, body } of CASES) {
    const input = response();
    const view = publicView(surface, input);
    assert.deepEqual(input, response());
    for (const node of nodes(view)) assert.ok(Object.isFrozen(node.value), spell(node.path));
    const shared = new Set(nodes(input).map(node => node.value).filter(value => typeof value === "object" && value !== null));
    assert.ok(nodes(view.body).every(node => !shared.has(node.value as object)));
    assert.deepEqual(publicView(surface, deepFreeze(input)).body, body);
    // A public body has nothing left to withhold.
    assert.deepEqual(publicView(surface, view.body), { body, withheld: 0 });
  }
});

test("no code from the input runs", () => {
  let runs = 0;
  const trap = () => { runs++; throw new Error(PRIVATE); };
  const getter = (target: object, name: string) => Object.defineProperty(target, name, { get: trap, enumerable: true });

  const withheld = portfolio();
  getter(withheld, "address");
  assert.deepEqual(publicView("portfolio", withheld).body, publicPortfolio);
  const post = (publication().items as Json[])[0]!;
  getter(post, "id");
  refuses("publication", { items: [post] }, "not-plain-data", "items[0].id");
  refuses("publication", { items: getter(["filler"], "0") }, "not-plain-data", "items[0]");
  refuses("portfolio", getter(portfolio(), "visibility"), "not-plain-data", "");
  // A tag picks the fields of its record. It must not be turned into a string first.
  const tag = ["results", 0, "name", "state"];
  refuses("marketplace", replaced(marketplace(), tag, { toString: trap }), "unexpected-value", spell(tag));

  const traps = Object.fromEntries(Object.getOwnPropertyNames(Reflect).map(name => [name, trap]));
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  for (const { surface, response, body } of CASES) {
    for (const { path, value } of nodes(body)) {
      if (typeof value !== "object" || value === null) continue;
      for (const hostile of [new Proxy(at(response(), path) as object, traps), revoked.proxy]) {
        refuses(surface, replaced(response(), path, hostile), "not-plain-data", spell(path));
      }
    }
  }
  assert.equal(runs, 0);
});

test("only plain records and dense lists are read", () => {
  class Post { constructor(fields: Json) { Object.assign(this, fields); } }
  class Items extends Array<unknown> {}
  const [first, second] = publication().items as [Json, Json];
  for (const [item, reason, path] of [
    [new Post(first), "not-plain-data", "items[0]"],
    [Object.create(first), "not-plain-data", "items[0]"],
    [Object.defineProperty({ ...first }, "id", { enumerable: false }), "not-plain-data", "items[0].id"],
    [new Date(0), "not-plain-data", "items[0]"],
    [Object.assign([], first), "unexpected-value", "items[0]"],
  ] as const) refuses("publication", { items: [item] }, reason, path);
  refuses("publication", { items: Items.from([first]) }, "not-plain-data", "items");
  refuses("publication", { items: [first, , second] }, "not-plain-data", "items[1]");
  refuses("publication", { items: { 0: first, length: 1 } }, "unexpected-value", "items");

  const bare = Object.assign(Object.create(null) as Json, { items: Object.assign([first], { owner: PRIVATE, [Symbol("owner")]: PRIVATE }) });
  // The author, one link target and the two extra keys of the list.
  assert.deepEqual(publicView("publication", bare), { body: { items: [publicPublication.items[0]] }, withheld: 4 });
});

test("a planted prototype property reaches neither the view nor the checks", () => {
  const planted = ["nextCursor", "value", "visibility"] as const;
  const prototype = Object.prototype as unknown as Json;
  const accessor = Object.defineProperty(portfolio(), "chain", { get: () => PRIVATE, enumerable: true });
  const { nextCursor: _, ...lastPage } = publication();
  const outcomes: unknown[] = [];
  try {
    // A planted setter swallows a value that is assigned rather than defined there.
    Object.defineProperty(prototype, "projectId", { set: () => undefined, configurable: true });
    for (const name of planted) prototype[name] = PRIVATE;
    outcomes.push(publicView("publication", lastPage).body);
    try { publicView("portfolio", accessor); } catch (error) { outcomes.push((error as PublicViewError).reason); }
  } finally {
    for (const name of [...planted, "projectId"]) delete prototype[name];
  }
  assert.deepEqual(outcomes, [{ items: publicPublication.items }, "not-plain-data"]);
});

test("numbers stay finite and exact ratios stay whole decimal strings", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "2"]) {
    refuses("marketplace", replaced(marketplace(), ["total"], bad), "unexpected-value", "total");
  }
  const numerator = ["holdings", 0, "price", "numerator"];
  for (const bad of [5, 5n, "", "05", "-1", "+1", "1.5", "1e3", " 1", "1\n", "٣", "unknown"]) {
    refuses("portfolio", replaced(portfolio(), numerator, bad), "unexpected-value", "holdings[0].price.numerator");
  }
  assert.equal(at(publicView("portfolio", replaced(portfolio(), numerator, "0")).body, numerator), "0");
});

test("an oversized response is refused, but a full discovery page passes", () => {
  const rows = marketplace().results as Json[];
  const page = (count: number) => ({ ...marketplace(), total: count, results: Array.from({ length: count }, (_, i) => rows[i % 2]) });
  assert.equal(publicView("marketplace", page(200)).body.results.length, 200);
  assert.match(refusal("marketplace", page(3000)).message, /^public marketplace view refused at results\[\d+\]\S*: too-large$/);
  // Refused by its length alone, before the first hole.
  refuses("publication", { items: new Array(2 ** 32 - 1) }, "too-large", "items");
  refuses("marketplace", { ...marketplace(), query: "x".repeat(2_000_001) }, "too-large", "query");
  // Many small values cost as much as one long text.
  const gaps = ["results", 0, "streamCoverage", "value", "gaps"];
  const [gap] = at(marketplace(), gaps) as Json[];
  assert.equal(refusal("marketplace", replaced(marketplace(), gaps, Array(250_000).fill(gap))).reason, "too-large");
  // A cycle can only sit in a withheld field, which is never entered.
  const looped = portfolio();
  looped.self = looped;
  assert.deepEqual(publicView("portfolio", looped).body, publicPortfolio);
});

test("a response from another surface or an unknown surface is refused", () => {
  for (const { surface } of CASES) {
    for (const other of CASES) if (other.surface !== surface) assert.equal(refusal(surface, other.response()).reason, "missing-field");
    for (const absent of [null, undefined, "", 0, []]) refuses(surface, absent, "unexpected-value", "");
    refuses(surface, {}, "missing-field", surface === "marketplace" ? "query" : surface === "portfolio" ? "synthetic" : "items");
  }
  assert.equal(refusal("portfolio", {}).message, "public portfolio view refused at synthetic: missing-field");
  assert.equal(refusal("portfolio", null).message, "public portfolio view refused at the response: unexpected-value");
  for (const name of ["", "Portfolio", "constructor", "toString", "__proto__", PRIVATE, ["portfolio"], null]) {
    assert.throws(() => publicView(name as PublicSurface, portfolio()), { name: "TypeError", message: "unknown public surface" });
  }
});

test("the body type offers the public fields and no private one", () => {
  const { body } = publicView("portfolio", portfolio());
  const mint: string | undefined = body.holdings[0]?.mint;
  const decimals: number | "unknown" | undefined = body.holdings[1]?.decimals;
  assert.deepEqual([mint, decimals], ["mint-a", "unknown"]);
  // @ts-expect-error The wallet address is not part of the public body.
  assert.equal(body.address, undefined);
  // @ts-expect-error Neither is an amount.
  assert.equal(body.holdings[0]?.amountBaseUnits, undefined);
  const name = publicView("marketplace", marketplace()).body.results[0]?.name;
  const label: string | null | undefined = name?.value;
  assert.equal(label, "Alpha Art");
});
