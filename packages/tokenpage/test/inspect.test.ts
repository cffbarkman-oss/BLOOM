import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildTokenInspect,
  INSPECT_HOLDERS_FIELDS,
  INSPECT_POOL_FIELDS,
  INSPECT_SECTION_KEYS,
  type InspectHoldersFacts,
  type InspectNotKnown,
  type InspectSection,
  type TokenInspectInput,
} from "../src/inspect.js";
import { buildRiskSection, type RiskFact } from "../src/risk-section.js";
import { composeHoldersSection } from "../src/holders-section.js";
import { buildVenuesSection, type VenueRouteFact } from "../src/venues-section.js";

// Synthetic identifiers and amounts only; nothing here is recorded chain data.
const MINT = "InspectMintSynthetic";
const WSOL = "QuoteMintSyntheticWsol";
const USDC = "QuoteMintSyntheticUsdc";
const NOW = 1_765_800_000;
const AT = 1_765_799_000;
const SUPPLY = 1_000_000n;

function riskFacts(): RiskFact[] {
  return [
    { id: "mint-authority", label: "Mint authority", state: "observed", present: false, sentence: "mint authority revoked", source: "mint-account", observedAt: AT },
    { id: "lp-locked", label: "LP locked", state: "observed", present: true, severity: "high", sentence: "pool liquidity is not locked", source: "pool-account", observedAt: AT },
    { id: "freeze-authority", label: "Freeze authority", state: "unknown", reason: "freeze field could not be decoded", source: "mint-account", observedAt: AT },
    { id: "source-match", label: "Source match", state: "unavailable", reason: "definition pending" },
  ];
}

function holdersFacts(): InspectHoldersFacts {
  return {
    totalSupply: SUPPLY,
    holders: {
      state: "observed",
      coverage: "complete",
      identity: "owner",
      observedAt: AT,
      holders: [
        { address: "HolderA", amount: 300_000n },
        { address: "HolderB", amount: 200_000n },
        { address: "HolderC", amount: 100_000n },
        { address: "HolderD", amount: 400_000n, label: "bonding curve" },
      ],
    },
    holderCount: 4,
    clusters: [
      { id: "c-funder", members: ["HolderB", "HolderC"], evidence: "common funder" },
      { id: "c-deployer", members: ["HolderA", "HolderZ"], evidence: "funded by the deployer" },
    ],
  };
}

function routes(): VenueRouteFact[] {
  return [
    {
      venue: "raydium-cpmm",
      pool: "PoolCpmm",
      quoteMint: WSOL,
      liquidity: { status: "observed", value: { quoteAtomic: 12_500_000_000n }, source: "pool-account", observedAt: AT },
      venueFeeBps: { status: "observed", value: 25, source: "pool-config", observedAt: AT },
    },
    {
      venue: "meteora-dlmm",
      pool: "PoolDlmm",
      quoteMint: USDC,
      venueFeeBps: { status: "unavailable", reason: "fee account unreadable" },
    },
  ];
}

function full(): TokenInspectInput {
  return { mint: MINT, now: NOW, risk: riskFacts(), holders: holdersFacts(), venues: routes() };
}

function contentOf<S>(section: InspectSection<S>): S {
  if (section.state !== "present") return assert.fail("expected a present section, got " + section.state);
  return section.content;
}

/** Every object key anywhere in the value, depth first. */
function keysDeep(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const item of value) keysDeep(item, out);
  else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      out.push(key);
      keysDeep(item, out);
    }
  }
  return out;
}

/** Every string value anywhere in the value. */
function stringsDeep(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsDeep(item, out);
  else if (typeof value === "object" && value !== null) for (const item of Object.values(value)) stringsDeep(item, out);
  return out;
}

/** JSON with bigints spelled out, so key order and array order both count in a comparison. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => (typeof item === "bigint" ? item.toString() + "n" : item));
}

function rotate<T>(items: readonly T[], by: number): T[] {
  const shift = items.length === 0 ? 0 : by % items.length;
  return [...items.slice(shift), ...items.slice(0, shift)];
}

test("every section key is present and an omitted section is unavailable", () => {
  const page = buildTokenInspect({ mint: MINT, now: NOW });
  assert.deepEqual(Object.keys(page.sections), [...INSPECT_SECTION_KEYS]);
  assert.deepEqual(INSPECT_SECTION_KEYS, ["risk", "holders", "venues"]);
  assert.equal(page.mint, MINT);
  assert.equal(page.generatedAt, NOW);
  assert.deepEqual(page.sections, {
    risk: { state: "unavailable", reason: "no risk facts were supplied", fieldsObserved: 0, fieldsTotal: 0 },
    holders: { state: "unavailable", reason: "no holder facts were supplied", fieldsObserved: 0, fieldsTotal: 0 },
    venues: { state: "unavailable", reason: "no venue route facts were supplied", fieldsObserved: 0, fieldsTotal: 0 },
  });
  assert.deepEqual(page.notKnown, [
    { section: "risk", path: [], state: "unavailable", reason: "no risk facts were supplied" },
    { section: "holders", path: [], state: "unavailable", reason: "no holder facts were supplied" },
    { section: "venues", path: [], state: "unavailable", reason: "no venue route facts were supplied" },
  ]);
});

test("one supplied section leaves the two others unavailable, never empty", () => {
  const page = buildTokenInspect({ mint: MINT, now: NOW, venues: routes() });
  assert.equal(page.sections.risk.state, "unavailable");
  assert.equal(page.sections.holders.state, "unavailable");
  assert.equal(page.sections.venues.state, "present");
  assert.deepEqual(page.notKnown.filter((entry) => entry.path.length === 0).map((entry) => entry.section), ["risk", "holders"]);
});

test("a caller's own unavailable reason is kept for each section", () => {
  const page = buildTokenInspect({
    mint: MINT,
    now: NOW,
    risk: { state: "unavailable", reason: "risk index timed out" },
    holders: { state: "unavailable", reason: "holder index refused the request" },
    venues: { state: "unavailable", reason: "route source is down" },
  });
  assert.deepEqual(
    INSPECT_SECTION_KEYS.map((key) => page.sections[key]),
    [
      { state: "unavailable", reason: "risk index timed out", fieldsObserved: 0, fieldsTotal: 0 },
      { state: "unavailable", reason: "holder index refused the request", fieldsObserved: 0, fieldsTotal: 0 },
      { state: "unavailable", reason: "route source is down", fieldsObserved: 0, fieldsTotal: 0 },
    ],
  );
  assert.deepEqual(page.notKnown.map((entry) => [entry.section, entry.state, entry.reason]), [
    ["risk", "unavailable", "risk index timed out"],
    ["holders", "unavailable", "holder index refused the request"],
    ["venues", "unavailable", "route source is down"],
  ]);
});

test("a full page holds each builder's section and its field counts", () => {
  const page = buildTokenInspect(full());
  const { risk, holders, venues } = page.sections;

  assert.deepEqual(contentOf(risk), buildRiskSection(riskFacts()));
  assert.deepEqual(contentOf(holders), composeHoldersSection({ ...holdersFacts(), mint: MINT, now: NOW }));
  assert.deepEqual(contentOf(venues), buildVenuesSection({ mint: MINT, routes: routes() }));

  // Risk: four flags, two observed (one present, one absent); unknown and unavailable are not.
  assert.deepEqual([risk.fieldsObserved, risk.fieldsTotal], [2, 4]);
  // Holders: a complete owner scan that sums to supply, plus clusters, so all six fields are observed.
  assert.deepEqual([holders.fieldsObserved, holders.fieldsTotal], [6, 6]);
  // Venues: two pools, two fields each; only the CPMM pool's facts were observed.
  assert.deepEqual([venues.fieldsObserved, venues.fieldsTotal], [2, 4]);

  // The joined venues section keeps Bark's fee at the 0 bps policy constant on every pool.
  const venuesContent = contentOf(venues);
  assert.deepEqual(venuesContent.barkFee, { bps: 0, basis: "zero-fee-policy" });
  assert.deepEqual(venuesContent.pools.map((line) => line.barkFeeBps), [0, 0]);
});

test("not-known lists each unobserved field once, in section then row order", () => {
  const expected: InspectNotKnown[] = [
    { section: "risk", path: ["freeze-authority"], state: "unknown", reason: "freeze field could not be decoded" },
    { section: "risk", path: ["source-match"], state: "unavailable", reason: "definition pending" },
    { section: "venues", path: ["meteora-dlmm", "PoolDlmm", "liquidity"], state: "unknown", reason: null },
    { section: "venues", path: ["meteora-dlmm", "PoolDlmm", "venueFeeBps"], state: "unavailable", reason: "fee account unreadable" },
  ];
  assert.deepEqual(buildTokenInspect(full()).notKnown, expected);
});

test("an empty risk list stays present and is listed in not-known", () => {
  const page = buildTokenInspect({ mint: MINT, now: NOW, risk: [] });
  const risk = page.sections.risk;
  assert.deepEqual([risk.state, risk.fieldsObserved, risk.fieldsTotal], ["present", 0, 0]);
  assert.equal(contentOf(risk).coverage.summary, "empty");
  assert.deepEqual(page.notKnown[0], {
    section: "risk",
    path: [],
    state: "unknown",
    reason: "no risk flag was checked; missing evidence is not an all-clear",
  });
});

test("an empty route list stays present and is listed in not-known", () => {
  const page = buildTokenInspect({ mint: MINT, now: NOW, venues: [] });
  const venues = page.sections.venues;
  assert.deepEqual([venues.state, venues.fieldsObserved, venues.fieldsTotal], ["present", 0, 0]);
  assert.equal(contentOf(venues).status, "none-observed");
  assert.deepEqual(page.notKnown.at(-1), {
    section: "venues",
    path: [],
    state: "unknown",
    reason: "no pool was observed, which does not mean the token has no pool",
  });
});

test("holders without balances count only the facts that were read", () => {
  const unavailableBalances = buildTokenInspect({
    mint: MINT,
    now: NOW,
    holders: { totalSupply: SUPPLY, holders: { state: "unavailable", reason: "holder index refused the request" }, holderCount: null },
  });
  assert.deepEqual([unavailableBalances.sections.holders.fieldsObserved, unavailableBalances.sections.holders.fieldsTotal], [1, 6]);
  assert.deepEqual(unavailableBalances.notKnown.filter((entry) => entry.section === "holders"), [
    { section: "holders", path: ["balances"], state: "unavailable", reason: "holder index refused the request" },
    { section: "holders", path: ["holderCount"], state: "unknown", reason: null },
    { section: "holders", path: ["concentration"], state: "unavailable", reason: "holder index refused the request" },
    { section: "holders", path: ["concentrationLevel"], state: "unavailable", reason: "holder index refused the request" },
    { section: "holders", path: ["clusters"], state: "unknown", reason: "no cluster evidence was gathered" },
  ]);

  const unread = buildTokenInspect({
    mint: MINT,
    now: NOW,
    holders: { totalSupply: null, holders: { state: "unknown" }, holderCount: 120, clusters: [] },
  });
  assert.deepEqual([unread.sections.holders.fieldsObserved, unread.sections.holders.fieldsTotal], [1, 6]);
  assert.deepEqual(unread.notKnown.filter((entry) => entry.section === "holders").map((entry) => [entry.path[0], entry.state]), [
    ["balances", "unknown"],
    ["totalSupply", "unknown"],
    ["concentration", "unknown"],
    ["concentrationLevel", "unknown"],
    ["clusters", "unknown"],
  ]);
});

test("lower-bound shares that prove no level leave the level not known", () => {
  const partial = (amount: bigint): InspectHoldersFacts => ({
    totalSupply: SUPPLY,
    holders: {
      state: "observed",
      coverage: "partial",
      identity: "owner",
      observedAt: AT,
      holders: [{ address: "HolderA", amount }, { address: "HolderB", amount: 500n }],
    },
    holderCount: 9_000,
    clusters: [],
  });

  const calm = buildTokenInspect({ mint: MINT, now: NOW, holders: partial(1_000n) });
  const calmContent = contentOf(calm.sections.holders);
  assert.equal(calmContent.concentration.state === "observed" && calmContent.concentration.level, "unknown");
  assert.deepEqual([calm.sections.holders.fieldsObserved, calm.sections.holders.fieldsTotal], [5, 6]);
  assert.deepEqual(calm.notKnown.filter((entry) => entry.section === "holders"), [
    {
      section: "holders",
      path: ["concentrationLevel"],
      state: "unknown",
      reason: "the observed shares are lower bounds and prove no concentration level",
    },
  ]);

  // A lower bound that already reaches a level proves it, so the level counts as observed.
  const high = buildTokenInspect({ mint: MINT, now: NOW, holders: partial(300_000n) });
  assert.deepEqual([high.sections.holders.fieldsObserved, high.sections.holders.fieldsTotal], [6, 6]);
  assert.equal(high.notKnown.some((entry) => entry.section === "holders" && entry.path.length > 0), false);
});

test("unknown supply leaves supply, concentration and level not known", () => {
  const facts = holdersFacts();
  const page = buildTokenInspect({ mint: MINT, now: NOW, holders: { ...facts, totalSupply: null } });
  assert.deepEqual([page.sections.holders.fieldsObserved, page.sections.holders.fieldsTotal], [3, 6]);
  assert.deepEqual(page.notKnown.filter((entry) => entry.section === "holders").map((entry) => [entry.path[0], entry.reason]), [
    ["totalSupply", null],
    ["concentration", "total supply is unknown"],
    ["concentrationLevel", "total supply is unknown"],
  ]);
});

test("field counts and not-known entries agree in every section", () => {
  const inputs: TokenInspectInput[] = [
    full(),
    { mint: MINT, now: NOW },
    { mint: MINT, now: NOW, risk: [], venues: [] },
    { mint: MINT, now: NOW, holders: { totalSupply: null, holders: { state: "unknown" }, holderCount: null } },
    { ...full(), holders: { state: "unavailable", reason: "holder index down" } },
  ];
  for (const input of inputs) {
    const page = buildTokenInspect(input);
    let lastSection = 0;
    for (const entry of page.notKnown) {
      const index = INSPECT_SECTION_KEYS.indexOf(entry.section);
      assert.ok(index >= lastSection, "not-known entries follow the section order");
      lastSection = index;
    }
    for (const key of INSPECT_SECTION_KEYS) {
      const section = page.sections[key];
      const entries = page.notKnown.filter((entry) => entry.section === key);
      const fieldEntries = entries.filter((entry) => entry.path.length > 0);
      assert.ok(section.fieldsObserved >= 0 && section.fieldsObserved <= section.fieldsTotal);
      assert.equal(fieldEntries.length, section.fieldsTotal - section.fieldsObserved, key + " unobserved fields");
      if (section.state === "unavailable") {
        assert.deepEqual(entries, [{ section: key, path: [], state: "unavailable", reason: section.reason }]);
      }
      if (key === "holders" && section.state === "present") {
        assert.equal(section.fieldsTotal, INSPECT_HOLDERS_FIELDS.length);
      }
      if (key === "venues" && section.state === "present") {
        const pools = contentOf(page.sections.venues).pools.length;
        assert.equal(section.fieldsTotal, pools * INSPECT_POOL_FIELDS.length);
      }
    }
  }
});

test("the output has no score, rating, safe or verified key anywhere", () => {
  const forbidden = /score|rating|grade|verdict|safe|verif|clean|trust/i;
  const pages = [buildTokenInspect(full()), buildTokenInspect({ mint: MINT, now: NOW, risk: [], venues: [] })];
  for (const page of pages) {
    assert.deepEqual(keysDeep(page).filter((key) => forbidden.test(key)), []);
    // The fixtures' own sentences avoid these words, so any hit would be text the builders authored.
    assert.deepEqual(stringsDeep(page).filter((text) => /\b(safe|verified|clean|score)\b/i.test(text)), []);
  }
});

test("extra verdict keys smuggled into facts never reach the output", () => {
  const smuggle = { score: 97, safe: true, verified: true, rating: "A" };
  const risk = riskFacts().map((fact) => ({ ...fact, ...smuggle }));
  const facts = holdersFacts();
  const observed = facts.holders.state === "observed" ? facts.holders : assert.fail("fixture is observed");
  const holders: InspectHoldersFacts = {
    ...facts,
    ...smuggle,
    holders: { ...observed, ...smuggle, holders: observed.holders.map((holder) => ({ ...holder, ...smuggle })) },
    clusters: (facts.clusters ?? []).map((cluster) => ({ ...cluster, ...smuggle })),
  } as InspectHoldersFacts;
  const venues = routes().map((route) => ({ ...route, ...smuggle }));
  const page = buildTokenInspect({ mint: MINT, now: NOW, risk, holders, venues });
  assert.deepEqual(keysDeep(page).filter((key) => key in smuggle), []);
  assert.equal(canonical(page), canonical(buildTokenInspect(full())));
});

test("the output does not change when every input list is reordered", () => {
  const baseline = canonical(buildTokenInspect(full()));
  const facts = holdersFacts();
  const observed = facts.holders.state === "observed" ? facts.holders : assert.fail("fixture is observed");
  for (let by = 0; by < 4; by += 1) {
    for (const reverse of [false, true]) {
      const order = <T>(items: readonly T[]): T[] => (reverse ? rotate(items, by).reverse() : rotate(items, by));
      const reordered: TokenInspectInput = {
        // Input keys in a different order as well.
        venues: order(routes()),
        holders: {
          clusters: order((facts.clusters ?? []).map((cluster) => ({ ...cluster, members: order(cluster.members) }))),
          holderCount: facts.holderCount,
          holders: { ...observed, holders: order(observed.holders) },
          totalSupply: facts.totalSupply,
        },
        risk: order(riskFacts()),
        now: NOW,
        mint: MINT,
      };
      assert.equal(canonical(buildTokenInspect(reordered)), baseline, "rotation " + by.toString() + (reverse ? " reversed" : ""));
    }
  }
});

test("malformed page input is refused without echoing it", () => {
  const marker = "leakMarker";
  const cases: [unknown, ErrorConstructor][] = [
    [null, TypeError],
    [[], TypeError],
    [{ now: NOW }, TypeError],
    [{ mint: "  ", now: NOW }, TypeError],
    [{ mint: 7, now: NOW }, TypeError],
    [{ mint: MINT }, RangeError],
    [{ mint: MINT, now: -1 }, RangeError],
    [{ mint: MINT, now: 1.5 }, RangeError],
    [{ mint: MINT, now: "1765800000" }, RangeError],
    [{ mint: MINT, now: Number.MAX_SAFE_INTEGER + 1 }, RangeError],
    [{ mint: MINT, now: NOW, [marker]: 1 }, TypeError],
    [{ mint: MINT, now: NOW, score: 50 }, TypeError],
    [{ mint: MINT, now: NOW, risk: null }, TypeError],
    [{ mint: MINT, now: NOW, risk: { facts: [] } }, TypeError],
    [{ mint: MINT, now: NOW, risk: { state: "unavailable" } }, TypeError],
    [{ mint: MINT, now: NOW, risk: { state: "unavailable", reason: "   " } }, TypeError],
    [{ mint: MINT, now: NOW, holders: [] }, TypeError],
    [{ mint: MINT, now: NOW, holders: { ...holdersFacts(), mint: marker } }, TypeError],
    [{ mint: MINT, now: NOW, holders: { ...holdersFacts(), now: NOW } }, TypeError],
    [{ mint: MINT, now: NOW, venues: { routes: routes() } }, TypeError],
    [{ mint: MINT, now: NOW, venues: "raydium-cpmm" }, TypeError],
  ];
  for (const [input, kind] of cases) {
    assert.throws(
      () => buildTokenInspect(input as TokenInspectInput),
      (error: unknown) => error instanceof kind && !(error as Error).message.includes(marker),
      canonical(input),
    );
  }
});

test("a fact a builder refuses fails the page instead of reading as unavailable", () => {
  const duplicate = [...riskFacts(), riskFacts()[0] as RiskFact];
  assert.throws(() => buildTokenInspect({ mint: MINT, now: NOW, risk: duplicate }), /id repeats an earlier fact/);

  const badFee = routes();
  badFee[0] = { ...badFee[0] as VenueRouteFact, venueFeeBps: { status: "observed", value: 10_001, source: "pool-config", observedAt: AT } };
  assert.throws(() => buildTokenInspect({ mint: MINT, now: NOW, venues: badFee }), RangeError);

  assert.throws(
    () => buildTokenInspect({ mint: MINT, now: NOW, holders: { ...holdersFacts(), totalSupply: 999_999n } }),
    /more than total supply/,
  );
});

test("the page mint and time reach the holders and venues builders", () => {
  const page = buildTokenInspect(full());
  const holders = contentOf(page.sections.holders);
  assert.equal(holders.mint, MINT);
  assert.equal(holders.generatedAt, NOW);
  assert.deepEqual(holders.dataAge, { state: "observed", observedAt: AT, ageSeconds: NOW - AT });
  assert.equal(contentOf(page.sections.venues).mint, MINT);

  // A route that pairs the page's own mint with itself is refused by the venues builder.
  const selfPair = [{ venue: "raydium-cpmm", pool: "PoolSelf", quoteMint: MINT }];
  assert.throws(() => buildTokenInspect({ mint: MINT, now: NOW, venues: selfPair }), /different quote mint/);
  // A holder observation later than the page time is refused by the holders builder.
  assert.throws(() => buildTokenInspect({ mint: MINT, now: AT - 1, holders: holdersFacts() }), /later than now/);
});

test("B1: future risk (observed/attempt) and venue (liquidity/fee) timestamps are rejected; equality at now is allowed", () => {
  const base = full();
  const boundary = base.now;
  // Equality at boundary now passes across all paths.
  const atBoundary = buildTokenInspect({
    ...base,
    risk: [
      { id: "mint-authority", label: "Mint authority", state: "observed", present: false, sentence: "mint authority revoked", source: "rpc", observedAt: boundary },
      { id: "freeze-authority", label: "Freeze authority", state: "unknown", reason: "timeout", source: "rpc", observedAt: boundary },
    ],
    venues: [{
      venue: "raydium-cpmm", pool: "Pool111111111111111111111111111111111111111", quoteMint: "So11111111111111111111111111111111111111112",
      liquidity: { status: "observed", value: { quoteAtomic: 1_000n }, source: "rpc", observedAt: boundary },
      venueFeeBps: { status: "observed", value: 25, source: "rpc", observedAt: boundary },
    }],
  });
  assert.equal(atBoundary.sections.risk.state, "present");
  assert.equal(atBoundary.sections.venues.state, "present");

  // Future risk observation throws RangeError.
  assert.throws(() => buildTokenInspect({
    ...base,
    risk: [{ id: "mint-authority", label: "Mint authority", state: "observed", present: false, sentence: "mint authority revoked", source: "rpc", observedAt: boundary + 1 }],
  }), RangeError);

  // Future risk unknown attempt throws RangeError.
  assert.throws(() => buildTokenInspect({
    ...base,
    risk: [{ id: "freeze-authority", label: "Freeze authority", state: "unknown", reason: "timeout", source: "rpc", observedAt: boundary + 1 }],
  }), RangeError);

  // Future venue liquidity throws RangeError.
  assert.throws(() => buildTokenInspect({
    ...base,
    venues: [{
      venue: "raydium-cpmm", pool: "Pool111111111111111111111111111111111111111", quoteMint: "So11111111111111111111111111111111111111112",
      liquidity: { status: "observed", value: { quoteAtomic: 1_000n }, source: "rpc", observedAt: boundary + 1 },
      venueFeeBps: { status: "observed", value: 25, source: "rpc", observedAt: boundary },
    }],
  }), RangeError);

  // Future venue fee throws RangeError.
  assert.throws(() => buildTokenInspect({
    ...base,
    venues: [{
      venue: "raydium-cpmm", pool: "Pool111111111111111111111111111111111111111", quoteMint: "So11111111111111111111111111111111111111112",
      liquidity: { status: "observed", value: { quoteAtomic: 1_000n }, source: "rpc", observedAt: boundary },
      venueFeeBps: { status: "observed", value: 25, source: "rpc", observedAt: boundary + 1 },
    }],
  }), RangeError);
});

test("B2: holders clusters validates array shape (omitted, empty, populated allowed; malformed string/non-array rejected)", () => {
  const base = full();
  const baseHolders = holdersFacts();
  // Omitted clusters -> unknown.
  const { clusters: _omitted, ...withoutClusters } = baseHolders;
  const omitted = buildTokenInspect({ ...base, holders: withoutClusters });
  assert.equal(omitted.sections.holders.state, "present");
  if (omitted.sections.holders.state === "present") assert.equal(omitted.sections.holders.content.clusters.state, "unknown");

  // Empty array -> observed empty.
  const empty = buildTokenInspect({ ...base, holders: { ...withoutClusters, clusters: [] } });
  assert.equal(empty.sections.holders.state, "present");
  if (empty.sections.holders.state === "present") assert.equal(empty.sections.holders.content.clusters.state, "observed");

  // Malformed string "" or non-array -> throws TypeError.
  for (const bad of ["", "abc", 42, {}, null]) {
    assert.throws(() => buildTokenInspect({ ...base, holders: { ...withoutClusters, clusters: bad as unknown as [] } }), TypeError);
  }
});
