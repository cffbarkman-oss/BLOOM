import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { assessRisk, type RiskInput } from "../src/risk.js";
import { analyseConcentration } from "../src/holders.js";
import { detectBundles } from "../src/bundles.js";
import { buildDevProfile } from "../src/dev.js";
import {
  explainRisk,
  RISK_COMPONENTS,
  RISK_EXPLANATION_KEYS,
  type RiskComponentExplanation,
  type RiskExplanation,
  type RiskExplanationKey,
  type RiskMessageParams,
} from "../src/risk-explain.js";

// Same id rule as validateCatalogues in packages/i18n/src/catalogues.ts.
const MESSAGE_ID = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;

function num(params: RiskMessageParams, name: string): number {
  const value = params[name];
  assert.equal(typeof value, "number", name);
  return value as number;
}

// Toy English templates that mirror the risk.ts detail text, to prove the params carry it.
const ENGLISH: Partial<Record<RiskExplanationKey, (params: RiskMessageParams) => string>> = {
  "market-intel.risk.holder-concentration.observed": (p) => "Top 10 wallets hold " + num(p, "top10Percent").toFixed(1) + "% of supply",
  "market-intel.risk.bundled-entry.observed": (p) =>
    num(p, "wallets") + " wallets bundled for " + num(p, "bundledPercent").toFixed(1) + "% of observed tokens",
  "market-intel.risk.holder-concentration.observed-accounts": (p) =>
    "Top 10 token accounts hold " + num(p, "top10Percent").toFixed(1) + "% of supply",
  "market-intel.risk.creator-history.observed": (p) => num(p, "collapsed") + " of " + num(p, "launches") + " prior launches collapsed",
  "market-intel.risk.creator-history.observed-partial": (p) =>
    num(p, "collapsed") + " of " + num(p, "judged") + " prior launches collapsed; " +
    num(p, "unobserved") + " more had no observed peak market cap",
  "market-intel.risk.liquidity.observed": (p) => "Liquidity is $" + num(p, "usd").toLocaleString("en-US"),
  "market-intel.risk.holder-base.observed": (p) => num(p, "holders") + " holders",
  "market-intel.risk.holder-base.observed-accounts": (p) => num(p, "accounts") + " token accounts",
  "market-intel.risk.age.observed": (p) => "Launched " + num(p, "minutes") + " minutes ago",
};

function component(explanation: RiskExplanation, id: string): RiskComponentExplanation {
  const found = explanation.components.find((entry) => entry.component === id);
  assert.ok(found, id);
  return found;
}

function badEverything(): RiskInput {
  return {
    concentration: analyseConcentration(
      [
        { owner: "insider-1", amount: 400n },
        { owner: "insider-2", amount: 300n },
        { owner: "retail", amount: 300n },
      ],
      1_000n,
    ),
    bundles: detectBundles([
      { wallet: "insider-1", slot: 1, txIndex: 1, tokens: 800n, sol: 1n, funder: "f" },
      { wallet: "insider-2", slot: 1, txIndex: 2, tokens: 200n, sol: 1n, funder: "f" },
    ]),
    dev: buildDevProfile(
      "creator",
      Array.from({ length: 5 }, (_, i) => ({ mint: "mint" + i, createdAt: 0, peakMarketCap: 1_000_000n, currentMarketCap: 1n })),
    ),
    liquidityUsd: 500,
    holderCount: 12,
    ageMinutes: 2,
  };
}

/** Structural rules every explanation must keep, whatever the input. */
function assertWellFormed(explanation: RiskExplanation): void {
  assert.equal(explanation.components.length, RISK_COMPONENTS.length);
  assert.deepEqual([...explanation.components.map((entry) => entry.component)].sort(), [...RISK_COMPONENTS].sort());
  const keyed = [explanation.summary, { key: explanation.levelKey, params: {} }, ...explanation.components];
  for (const message of keyed) {
    assert.ok(Object.hasOwn(RISK_EXPLANATION_KEYS, message.key), message.key);
    assert.match(message.key, MESSAGE_ID);
    assert.deepEqual(Object.keys(message.params).sort(), [...RISK_EXPLANATION_KEYS[message.key]].sort(), message.key);
    for (const value of Object.values(message.params)) {
      assert.ok(typeof value === "number" && Number.isFinite(value), message.key);
    }
  }
  let rank = 0;
  let previousPoints = Infinity;
  const rankOf = { observed: 0, unavailable: 1, unknown: 2 };
  for (const entry of explanation.components) {
    assert.ok(rankOf[entry.state] >= rank, "observed, then unavailable, then unknown");
    if (rankOf[entry.state] > rank) previousPoints = Infinity;
    rank = rankOf[entry.state];
    assert.ok(entry.key.endsWith("." + entry.state) || entry.state === "observed", entry.key);
    if (entry.state === "observed") {
      assert.ok(entry.points !== null && entry.points <= previousPoints, "observed sorted by points");
      previousPoints = entry.points;
      assert.ok(entry.severity !== null && entry.severity >= 0 && entry.severity <= 1);
      assert.ok(entry.weight !== null && entry.weight > 0);
    } else {
      assert.deepEqual([entry.weight, entry.severity, entry.points], [null, null, null]);
      assert.deepEqual(entry.params, {});
    }
  }
  const { observed, unavailable, unknown, total } = explanation.coverage;
  assert.equal(observed + unavailable + unknown, total);
  assert.equal(observed, explanation.components.filter((entry) => entry.state === "observed").length);
  assert.equal(unavailable, explanation.components.filter((entry) => entry.state === "unavailable").length);
  if (observed === 0) {
    assert.equal(explanation.score, null);
    assert.equal(explanation.level, "unknown");
  } else {
    const sum = explanation.components.reduce((acc, entry) => acc + (entry.points ?? 0), 0);
    assert.ok(explanation.score !== null && Math.abs(sum - explanation.score) <= 0.5 + 1e-9, "points add up to the score");
  }
}

describe("risk explanations", () => {
  test("explains a fully observed assessment, largest contribution first", () => {
    const input = badEverything();
    const assessment = assessRisk(input);
    const explanation = explainRisk(input);
    assertWellFormed(explanation);
    assert.equal(explanation.score, assessment.score);
    assert.equal(explanation.level, "critical");
    assert.equal(explanation.levelKey, "market-intel.risk.level.critical");
    assert.deepEqual(explanation.summary, {
      key: "market-intel.risk.summary.complete",
      params: { score: assessment.score, observed: 6, total: 6 },
    });
    assert.deepEqual(explanation.coverage, { observed: 6, unavailable: 0, unknown: 0, total: 6 });
    // The first two tie at 25 points and keep component order.
    assert.deepEqual(explanation.components.map((entry) => entry.component), [
      "holder-concentration", "bundled-entry", "creator-history", "liquidity", "holder-base", "age",
    ]);
    for (const factor of assessment.factors) {
      const entry = component(explanation, factor.id);
      assert.equal(entry.state, "observed");
      assert.equal(entry.severity, factor.severity);
      assert.equal(entry.weight, factor.weight);
    }
  });

  test("sorts by score points, not by component order", () => {
    const explanation = explainRisk({ liquidityUsd: 25_000, holderCount: 200, ageMinutes: 0 });
    assertWellFormed(explanation);
    assert.deepEqual(explanation.components.map((entry) => [entry.component, entry.state]), [
      ["age", "observed"],
      ["liquidity", "observed"],
      ["holder-base", "observed"],
      ["holder-concentration", "unknown"],
      ["bundled-entry", "unknown"],
      ["creator-history", "unknown"],
    ]);
    assert.ok(Math.abs(component(explanation, "age").points! - 100 / 6) < 1e-9);
    assert.equal(component(explanation, "liquidity").points, 0);
  });

  test("params reproduce every assessRisk detail text", () => {
    const inputs: RiskInput[] = [
      badEverything(),
      { liquidityUsd: 1_234_567.5, holderCount: 3, ageMinutes: 59.6 },
      {
        concentration: analyseConcentration(Array.from({ length: 30 }, (_, i) => ({ owner: "w" + i, amount: BigInt(i + 1) })), 10_000n),
        dev: buildDevProfile("creator", [
          { mint: "a", createdAt: 0, peakMarketCap: 100n, currentMarketCap: 1n },
          { mint: "b", createdAt: 0, peakMarketCap: 100n, currentMarketCap: 90n },
          { mint: "c", createdAt: 0, peakMarketCap: 100n, currentMarketCap: 2n },
        ]),
      },
      // Token-account counts and a history with unobserved outcomes.
      {
        concentration: analyseConcentration([
          { owner: "acct-1", amount: 600n, identity: "token-account" },
          { owner: "acct-2", amount: 300n, identity: "token-account" },
        ], 1_000n),
        dev: buildDevProfile("creator", [
          { mint: "a", createdAt: 0, peakMarketCap: 100n, currentMarketCap: 1n },
          { mint: "b", createdAt: 0, peakMarketCap: 0n, currentMarketCap: 0n },
        ]),
      },
    ];
    let compared = 0;
    for (const input of inputs) {
      const explanation = explainRisk(input);
      for (const factor of assessRisk(input).factors) {
        const entry = component(explanation, factor.id);
        const render = ENGLISH[entry.key];
        assert.ok(render, entry.key);
        assert.equal(render(entry.params), factor.detail);
        compared += 1;
      }
    }
    assert.equal(compared, 15);
  });

  test("an empty input has no score and an unknown level", () => {
    assert.deepEqual(assessRisk({}), { score: 0, level: "low", factors: [] });
    const explanation = explainRisk({});
    assertWellFormed(explanation);
    assert.equal(explanation.score, null);
    assert.equal(explanation.level, "unknown");
    assert.equal(explanation.levelKey, "market-intel.risk.level.unknown");
    assert.deepEqual(explanation.summary, { key: "market-intel.risk.summary.no-evidence", params: { total: 6 } });
    assert.deepEqual(explanation.components.map((entry) => entry.component), [...RISK_COMPONENTS]);
    assert.deepEqual(explanation.components.map((entry) => entry.key), RISK_COMPONENTS.map((id) => "market-intel.risk." + id + ".unknown"));
    assert.deepEqual(component(explanation, "holder-base").evidence, { holderCount: null, "concentration.holderCount": null });
    assert.deepEqual(component(explanation, "liquidity").evidence, { liquidityUsd: null });
  });

  test("one benign component reads as partial evidence, never complete", () => {
    const explanation = explainRisk({ ageMinutes: 24 * 60 });
    assertWellFormed(explanation);
    assert.equal(explanation.score, 0);
    assert.equal(explanation.level, "low");
    assert.deepEqual(explanation.summary, { key: "market-intel.risk.summary.partial", params: { score: 0, observed: 1, total: 6 } });
    assert.deepEqual(explanation.coverage, { observed: 1, unavailable: 0, unknown: 5, total: 6 });
  });

  test("a report without a top-10 share is unavailable, not zero", () => {
    const report = analyseConcentration([{ owner: "a", amount: 5n }, { owner: "b", amount: 5n }], 100n, { topCuts: [1] });
    const explanation = explainRisk({ concentration: report });
    assertWellFormed(explanation);
    const concentration = component(explanation, "holder-concentration");
    assert.equal(concentration.state, "unavailable");
    assert.equal(concentration.key, "market-intel.risk.holder-concentration.unavailable");
    assert.deepEqual(concentration.evidence, {
      "concentration.topShares[10]": null,
      "concentration.holderCount": 2,
      "concentration.identity": "owner",
      "concentration.observedSupply": 10n,
      "concentration.totalSupply": 100n,
    });
    // assessRisk still falls back to the report's holder count for the holder base.
    const base = component(explanation, "holder-base");
    assert.equal(base.key, "market-intel.risk.holder-base.observed");
    assert.deepEqual(base.evidence, { "concentration.holderCount": 2, "concentration.identity": "owner" });
    assert.deepEqual(explanation.summary.params, { score: explanation.score!, observed: 1, total: 6 });
  });

  test("caller-marked unavailable sources sort before unknown ones", () => {
    const explanation = explainRisk({ holderCount: 40 }, { unavailable: ["age", "bundled-entry", "age"] });
    assertWellFormed(explanation);
    assert.deepEqual(explanation.components.map((entry) => [entry.component, entry.state]), [
      ["holder-base", "observed"],
      ["bundled-entry", "unavailable"],
      ["age", "unavailable"],
      ["holder-concentration", "unknown"],
      ["creator-history", "unknown"],
      ["liquidity", "unknown"],
    ]);
    assert.equal(component(explanation, "age").key, "market-intel.risk.age.unavailable");
    assert.deepEqual(component(explanation, "bundled-entry").evidence, { bundles: null });
    assert.deepEqual(explanation.coverage, { observed: 1, unavailable: 2, unknown: 3, total: 6 });
    // A report with no top-10 share may also be marked unavailable by the caller.
    const report = analyseConcentration([{ owner: "a", amount: 1n }], 1n, { topCuts: [] });
    const marked = explainRisk({ concentration: report }, { unavailable: ["holder-concentration"] });
    assert.equal(component(marked, "holder-concentration").state, "unavailable");
  });

  test("rejects contradictory, unknown and invalid evidence", () => {
    assert.throws(() => explainRisk({ liquidityUsd: 10 }, { unavailable: ["liquidity"] }), {
      name: "RangeError", message: /liquidity is supplied and also marked unavailable/,
    });
    // The holder base is supplied through the concentration report's fallback count.
    const report = analyseConcentration([{ owner: "a", amount: 1n }], 2n);
    assert.throws(() => explainRisk({ concentration: report }, { unavailable: ["holder-base"] }), /holder-base is supplied/);
    assert.throws(() => explainRisk({}, { unavailable: ["volume" as never] }), { name: "RangeError", message: /unknown risk component/ });
    assert.throws(() => explainRisk({}, { unavailable: "age" as never }), { name: "TypeError" });
    // Invalid numbers are refused by assessRisk itself, before any explanation.
    assert.throws(() => explainRisk({ liquidityUsd: NaN }), { name: "RangeError", message: /liquidityUsd/ });
    assert.throws(() => explainRisk({ holderCount: -1 }), { name: "RangeError", message: /holderCount/ });
    const dev = buildDevProfile("creator", [{ mint: "a", createdAt: 0, peakMarketCap: 100n, currentMarketCap: 1n }]);
    assert.throws(() => explainRisk({ dev: { ...dev, collapsed: 2 } }), { name: "RangeError", message: /dev\.collapsed must not exceed/ });
    assert.throws(() => explainRisk({ dev: { ...dev, collapseRate: 0.5 } }), { name: "RangeError", message: /dev\.collapseRate must equal/ });
    assert.throws(() => explainRisk({ dev: { ...dev, launches: 0, collapsed: 0 } }), /dev\.collapseRate must equal/);
  });

  test("dust balances and dust liquidity round down but keep their severity", () => {
    const holders = Array.from({ length: 500 }, (_, i) => ({ owner: "dust" + i, amount: 1n }));
    const report = analyseConcentration(holders, 1_000_000_000n);
    const explanation = explainRisk({ concentration: report, liquidityUsd: 0.4 });
    assertWellFormed(explanation);
    const concentration = component(explanation, "holder-concentration");
    assert.equal(concentration.key, "market-intel.risk.holder-concentration.observed");
    assert.deepEqual(concentration.params, { top10Percent: 0, holders: 500 });
    assert.equal(concentration.severity, 0);
    assert.equal(concentration.evidence["concentration.topShares[10]"], report.topShares["10"]);
    assert.ok(report.topShares["10"]! > 0, "a positive share that rounds to 0% is still recorded exactly");
    // Exact bigint coverage stays visible: almost all supply sits outside the observed holders.
    assert.equal(concentration.evidence["concentration.observedSupply"], 500n);
    assert.equal(concentration.evidence["concentration.totalSupply"], 1_000_000_000n);
    const liquidity = component(explanation, "liquidity");
    assert.deepEqual(liquidity.params, { usd: 0 });
    assert.deepEqual(liquidity.evidence, { liquidityUsd: 0.4 });
    assert.ok(liquidity.severity! > 0.99, "dollar rounding must not hide a near-maximal severity");
    assert.equal(explanation.components[0]!.component, "liquidity");
  });

  test("self-transfers and repeated buys from one wallet detect no bundle", () => {
    const bundles = detectBundles([
      { wallet: "buyer", slot: 1, txIndex: 1, tokens: 100n, sol: 1n, funder: "buyer" },
      { wallet: "buyer", slot: 1, txIndex: 2, tokens: 200n, sol: 2n, funder: "buyer" },
    ]);
    const explanation = explainRisk({ bundles });
    assertWellFormed(explanation);
    const entry = component(explanation, "bundled-entry");
    assert.equal(entry.state, "observed");
    assert.equal(entry.key, "market-intel.risk.bundled-entry.none-detected");
    assert.deepEqual(entry.params, {});
    assert.deepEqual(entry.evidence, {
      "bundles.bundledTokenShare": 0,
      "bundles.bundledWallets": 0,
      "bundles.buysExamined": 2,
      "bundles.withoutFunder": 0,
    });
    assert.equal(entry.points, 0);
    // An empty buy set measured nothing, so it is unavailable and not "none detected".
    const empty = component(explainRisk({ bundles: detectBundles([]) }), "bundled-entry");
    assert.equal(empty.state, "unavailable");
    assert.equal(empty.key, "market-intel.risk.bundled-entry.unavailable");
  });

  test("self-funded wallets in one slot still explain as a bundle", () => {
    const bundles = detectBundles([
      { wallet: "a", slot: 7, txIndex: 1, tokens: 300n, sol: 1n, funder: "a" },
      { wallet: "b", slot: 7, txIndex: 2, tokens: 100n, sol: 1n, funder: "b" },
      { wallet: "c", slot: 9, txIndex: 1, tokens: 600n, sol: 1n },
    ]);
    const entry = component(explainRisk({ bundles }), "bundled-entry");
    assert.equal(entry.key, "market-intel.risk.bundled-entry.observed");
    assert.deepEqual(entry.params, { wallets: 2, bundledPercent: 40 });
  });

  test("a bundle of zero-token buys is shown, not hidden as none", () => {
    const bundles = detectBundles([
      { wallet: "a", slot: 3, txIndex: 1, tokens: 0n, sol: 0n },
      { wallet: "b", slot: 3, txIndex: 2, tokens: 0n, sol: 0n },
    ]);
    assert.equal(bundles.bundledTokenShare, 0);
    const entry = component(explainRisk({ bundles }), "bundled-entry");
    assert.equal(entry.key, "market-intel.risk.bundled-entry.observed");
    assert.deepEqual(entry.params, { wallets: 2, bundledPercent: 0 });
  });

  test("an empty holder report and an empty creator history say so", () => {
    const report = analyseConcentration([{ owner: "zero", amount: 0n }], 1_000n);
    assert.equal(report.holderCount, 0);
    const explanation = explainRisk({ concentration: report, dev: buildDevProfile("creator", []) });
    assertWellFormed(explanation);
    const concentration = component(explanation, "holder-concentration");
    assert.equal(concentration.key, "market-intel.risk.holder-concentration.no-holders");
    assert.equal(concentration.severity, 0);
    // The fallback holder base of zero is the maximal concern, and its identity is not owner-keyed.
    const base = component(explanation, "holder-base");
    assert.equal(base.key, "market-intel.risk.holder-base.observed-accounts");
    assert.deepEqual(base.params, { accounts: 0 });
    assert.equal(base.severity, 1);
    assert.equal(explanation.components[0], base);
    // An empty creator history measured nothing, so it is unavailable and keeps its counts as evidence.
    const history = component(explanation, "creator-history");
    assert.equal(history.state, "unavailable");
    assert.equal(history.key, "market-intel.risk.creator-history.unavailable");
    assert.deepEqual(history.evidence, { "dev.collapseRate": 0, "dev.collapsed": 0, "dev.launches": 0, "dev.outcomeUnknown": 0 });
    // A hand-built report that claims a share without holders is not called empty.
    const contradictory = explainRisk({ concentration: { ...report, topShares: { "10": 0.9 } } });
    assert.equal(component(contradictory, "holder-concentration").key, "market-intel.risk.holder-concentration.observed-accounts");
  });

  test("token-account distributions are never described as wallets", () => {
    const accounts = analyseConcentration(
      [
        { owner: "acct-1", amount: 600n, identity: "token-account" },
        { owner: "acct-2", amount: 300n, identity: "token-account" },
      ],
      1_000n,
    );
    const explanation = explainRisk({ concentration: accounts });
    assertWellFormed(explanation);
    const concentration = component(explanation, "holder-concentration");
    assert.equal(concentration.key, "market-intel.risk.holder-concentration.observed-accounts");
    assert.deepEqual(concentration.params, { top10Percent: 90, accounts: 2 });
    assert.equal(concentration.evidence["concentration.identity"], "token-account");
    assert.equal(component(explanation, "holder-base").key, "market-intel.risk.holder-base.observed-accounts");
    const mixed = analyseConcentration([{ owner: "o", amount: 1n }, { owner: "t", amount: 1n, identity: "token-account" }], 2n);
    assert.equal(component(explainRisk({ concentration: mixed }), "holder-concentration").key,
      "market-intel.risk.holder-concentration.observed-accounts");
    // An explicit holder count wins over the report, as in assessRisk.
    const explicit = component(explainRisk({ concentration: accounts, holderCount: 75 }), "holder-base");
    assert.equal(explicit.key, "market-intel.risk.holder-base.observed");
    assert.deepEqual(explicit.evidence, { holderCount: 75 });
  });

  test("level keys follow every assessRisk level", () => {
    const levels: Record<string, RiskInput> = {
      low: { liquidityUsd: 25_000 },
      medium: { liquidityUsd: 15_000 },
      high: { liquidityUsd: 10_000 },
      critical: { liquidityUsd: 0 },
    };
    for (const [level, input] of Object.entries(levels)) {
      const explanation = explainRisk(input);
      assert.equal(explanation.level, level);
      assert.equal(explanation.levelKey, "market-intel.risk.level." + level);
    }
  });

  test("is deterministic and leaves its input untouched", () => {
    const input = badEverything();
    const before = structuredClone(input);
    const unavailable = ["age"] as const;
    const withoutAge = { ...input, ageMinutes: undefined };
    assert.deepEqual(explainRisk(input), explainRisk(input));
    assert.deepEqual(explainRisk(withoutAge, { unavailable }), explainRisk(withoutAge, { unavailable }));
    assert.deepEqual(input, before);
    assert.deepEqual(unavailable, ["age"]);
  });

  test("the key catalogue is closed, well formed and fully reachable", () => {
    const keys = Object.keys(RISK_EXPLANATION_KEYS) as RiskExplanationKey[];
    for (const key of keys) assert.match(key, MESSAGE_ID);
    const reached: Record<string, true> = Object.create(null);
    const inputs: [RiskInput, RiskComponentExplanation["component"][]][] = [
      [{}, []],
      [{}, [...RISK_COMPONENTS]],
      [badEverything(), []],
      [{ liquidityUsd: 15_000 }, []],
      [{ liquidityUsd: 10_000 }, []],
      [{ liquidityUsd: 25_000 }, []],
      [{ bundles: detectBundles([]), dev: buildDevProfile("c", []) }, []],
      [{
        bundles: detectBundles([{ wallet: "a", slot: 1, txIndex: 1, tokens: 1n, sol: 1n }]),
        dev: buildDevProfile("c", [
          { mint: "a", createdAt: 0, peakMarketCap: 100n, currentMarketCap: 1n },
          { mint: "b", createdAt: 0, peakMarketCap: 0n, currentMarketCap: 0n },
        ]),
      }, []],
      [{ concentration: analyseConcentration([], 1n) }, []],
      [{ concentration: analyseConcentration([{ owner: "t", amount: 1n, identity: "token-account" }], 1n) }, []],
      [{ concentration: analyseConcentration([{ owner: "o", amount: 1n }], 1n, { topCuts: [] }) }, []],
    ];
    for (const [input, unavailable] of inputs) {
      const explanation = explainRisk(input, { unavailable });
      assertWellFormed(explanation);
      reached[explanation.summary.key] = true;
      reached[explanation.levelKey] = true;
      for (const entry of explanation.components) reached[entry.key] = true;
    }
    assert.deepEqual(Object.keys(reached).sort(), [...keys].sort());
  });
});
