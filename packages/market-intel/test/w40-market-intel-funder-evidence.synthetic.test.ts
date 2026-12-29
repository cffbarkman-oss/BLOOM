import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import fc from "fast-check";
import { assessAuthorityFlags, type AuthorityFacts, type Fact, type SourcedAuthorityFacts } from "../src/authority-flags.js";
import { detectBundles, type BundleOptions, type WalletBuy } from "../src/bundles.js";
import { SHARED_FUNDER_KINDS, WalletClusterer, sharedFunders, type FunderLabel, type FundingEdge, type WalletCluster } from "../src/clusters.js";
import { summarizeTokenIntelSignals, type TokenIntelSignalInput } from "../src/intel-signal-summary.js";
import { assessRisk } from "../src/risk.js";
import {
  MAX_LISTED_CLUSTER_WALLETS,
  findEarlySlotBuyers,
  summarizeEarlyBuyerClusters,
  type EarlyBuyObservation,
  type EarlyBuyerClusterOptions,
  type EarlyBuyerClusterReport,
  type EarlySlotInput,
  type EarlySlotReport,
} from "../src/snipers.js";
import { assessTransferRestrictionFlags, missingTransferRestrictionFacts } from "../src/transfer-restriction-flags.js";
import { detectWashTrades, type WashTradeLeg } from "../src/wash-trades.js";

// Synthetic fixtures only: made-up wallets, funders, labels, slots and amounts.
const S = 300_000_000;

function buy(wallet: string, slot: number, txIndex: number, funder?: string, tokens = 100n): WalletBuy {
  return { wallet, slot, txIndex, tokens, sol: tokens / 10n, ...(funder === undefined ? {} : { funder }) };
}

function label(address: string, kind = "exchange", source = "synthetic-labels"): FunderLabel {
  return { address, kind, source };
}

/** Freezes the input all the way down, so any write to it throws. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const part of Object.values(value)) frozen(part);
  }
  return value;
}

/** Severity of the bundled-entry factor. Null when it was not scored. */
function bundledSeverity(buys: WalletBuy[], options: BundleOptions = {}): number | null {
  return assessRisk({ bundles: detectBundles(buys, options) }).factors.find((factor) => factor.id === "bundled-entry")?.severity ?? null;
}

/** Random buys in two crowded slots, where one wallet can buy more than once. */
function crowd(wallets: number): fc.Arbitrary<WalletBuy[]> {
  return fc.array(fc.record({
    wallet: fc.nat(wallets - 1),
    slot: fc.nat(1),
    txIndex: fc.nat(40),
    funder: fc.constantFrom(undefined, "f", "g"),
    tokens: fc.bigInt({ min: 0n, max: 50n }),
  }), { minLength: 1, maxLength: 16 }).map((drafts) =>
    drafts.map((draft) => buy("w" + draft.wallet, S + draft.slot, draft.txIndex, draft.funder, draft.tokens)));
}

const settings = fc.record({
  maxTxGap: fc.nat(7),
  funderSlotWindow: fc.nat(2),
  minWallets: fc.integer({ min: 2, max: 4 }),
});

describe("neighbours of a shared-funder bundle", () => {
  test("each stranger keeps its same-slot link as separate low evidence", () => {
    const buys = frozen([
      buy("a", S, 1, "f", 300n),
      buy("x", S, 3, undefined, 150n),
      buy("b", S, 100, "f", 100n),
      buy("y", S, 103, "g", 250n),
      buy("far", S, 500, undefined, 200n),
    ]);
    const low = { firstSlot: S, lastSlot: S, confidence: "low", reasons: ["same slot", "next to a wallet of a shared-funder bundle"] };
    const expected = {
      bundles: [
        {
          wallets: ["a", "b"], firstSlot: S, lastSlot: S, tokens: 400n, sol: 40n,
          confidence: "high", reasons: ["shared funding source", "same slot"],
        },
        { ...low, wallets: ["x"], tokens: 150n, sol: 15n, nextTo: ["a"] },
        { ...low, wallets: ["y"], tokens: 250n, sol: 25n, nextTo: ["b"] },
      ],
      bundledWallets: 4,
      bundledTokenShare: 0.8,
      largestBundle: 2,
      score: 62,
      buysExamined: 5,
      withoutFunder: 2,
    };
    assert.deepEqual(detectBundles(buys), expected);
    assert.deepEqual(detectBundles([...buys].reverse()), expected);
    assert.equal(
      assessRisk({ bundles: detectBundles(buys) }).factors[0]?.detail,
      "4 wallets bundled for 80.0% of observed tokens",
    );
  });

  test("a claimed wallet between two strangers still connects them", () => {
    // x and y are eight transactions apart, so only the funded wallet between them joins them.
    const report = detectBundles([buy("x", S, 1), buy("a", S, 5, "f"), buy("y", S, 9), buy("b", S, 400, "f")]);
    assert.deepEqual(report.bundles.map((bundle) => [bundle.wallets, bundle.confidence, bundle.nextTo]), [
      [["a", "b"], "high", undefined],
      [["x", "y"], "low", ["a"]],
    ]);
    // One transaction further away, y is out of reach. The link of x stays.
    const apart = detectBundles([buy("x", S, 1), buy("a", S, 5, "f"), buy("y", S, 11), buy("b", S, 400, "f")]);
    assert.deepEqual(apart.bundles.slice(1).map((bundle) => [bundle.wallets, bundle.nextTo]), [[["x"], ["a"]]]);
  });

  test("strangers that are direct neighbours stay medium and name the funded wallet too", () => {
    const report = detectBundles([buy("x", S, 1), buy("y", S, 2), buy("a", S, 5, "f"), buy("z", S, 9), buy("b", S, 400, "f")]);
    assert.deepEqual(report.bundles.map((bundle) => [bundle.wallets, bundle.confidence, bundle.reasons, bundle.nextTo]), [
      [["a", "b"], "high", ["shared funding source", "same slot"], undefined],
      [["x", "y"], "medium", ["same slot", "next to a wallet of a shared-funder bundle"], ["a"]],
      [["z"], "low", ["same slot", "next to a wallet of a shared-funder bundle"], ["a"]],
    ]);
  });

  test("neighbour evidence stays below a shared-funder bundle that is only medium", () => {
    const report = detectBundles([buy("a", S, 0, "f"), buy("x", S, 2), buy("b", S + 1, 0, "f")]);
    assert.deepEqual(report.bundles.map((bundle) => [bundle.wallets, bundle.confidence]), [[["a", "b"], "medium"], [["x"], "low"]]);
  });

  test("a later buy of a funded wallet also links its neighbour", () => {
    const report = detectBundles([buy("a", S, 0, "f"), buy("b", S, 700, "f"), buy("a", S + 40, 1, "f", 7n), buy("z", S + 40, 3, undefined, 9n)]);
    assert.deepEqual(report.bundles.map((bundle) => [bundle.wallets, bundle.tokens, bundle.firstSlot]), [[["a", "b"], 200n, S], [["z"], 9n, S + 40]]);
    assert.deepEqual(report.bundles[1]?.nextTo, ["a"]);
    // The later buy of a is in no bundle, so it is not in the share.
    assert.equal(report.bundledTokenShare, 209 / 216);
  });

  test("a run of funded wallets only adds nothing", () => {
    const report = detectBundles([buy("a1", S, 10, "f"), buy("b1", S, 11, "g"), buy("a2", S, 800, "f"), buy("b2", S, 801, "g")]);
    assert.deepEqual(report.bundles.map((bundle) => bundle.wallets), [["a1", "a2"], ["b1", "b2"]]);
    assert.ok(report.bundles.every((bundle) => !Object.hasOwn(bundle, "nextTo")));
  });

  test("minWallets counts the funded neighbours, and maxTxGap still limits the link", () => {
    const three = [buy("a", S, 0, "f"), buy("b", S, 50, "f"), buy("c", S, 90, "f")];
    const wallets = (buys: WalletBuy[], options: BundleOptions) => detectBundles(buys, options).bundles.map((bundle) => bundle.wallets);
    assert.deepEqual(wallets([...three, buy("x", S, 2)], { minWallets: 3 }), [["a", "b", "c"]]);
    assert.deepEqual(wallets([...three, buy("x", S, 2), buy("y", S, 3)], { minWallets: 3 }), [["a", "b", "c"], ["x", "y"]]);
    for (const maxTxGap of [0, 1, 5, 40]) {
      const count = (gap: number) => detectBundles([buy("a", S, 0, "f"), buy("x", S, gap), buy("b", S, 1_000, "f")], { maxTxGap }).bundles.length;
      assert.deepEqual([count(maxTxGap), count(maxTxGap + 1)], [2, 1], "maxTxGap " + maxTxGap);
    }
  });

  test("a dense slot names only the funded wallets within reach", () => {
    // Every tenth wallet has the funder f. All buys are three transactions apart, so the whole slot is one run.
    const dense = (count: number): WalletBuy[] =>
      Array.from({ length: count }, (_, i) => buy("w" + i, S, 3 * i, i % 10 === 9 ? "f" : undefined));
    const [shared, ...beside] = detectBundles(dense(100)).bundles;
    assert.equal(shared?.wallets.length, 10);
    assert.deepEqual(beside.map((bundle) => [bundle.wallets[0], bundle.wallets.length, bundle.confidence, bundle.nextTo]),
      Array.from({ length: 10 }, (_, k) => ["w" + 10 * k, 9, "medium", k === 0 ? ["w9"] : ["w" + (10 * k - 1), "w" + (10 * k + 9)]]));
    // The lists grow with the slot, not with its square.
    const names = detectBundles(dense(2_000)).bundles.reduce((sum, bundle) => sum + (bundle.nextTo?.length ?? 0), 0);
    assert.equal(names, 399);
  });

  test("a wallet of another bundle is no funded neighbour", () => {
    // m bought twice. Its first buy puts it in a bundle with p. Its second buy stands between z and the funded a.
    const before = [buy("m", S, 0), buy("p", S, 2)];
    const later = [buy("z", S + 9, 0), buy("m", S + 9, 4), buy("a", S + 9, 8, "f"), buy("b", S + 9, 700, "f")];
    const found = (buys: WalletBuy[]) => detectBundles(buys).bundles.slice(1).map((bundle) => [bundle.wallets, bundle.confidence, bundle.reasons, bundle.nextTo]);
    const pair = [["m", "p"], "medium", ["same slot"], undefined];
    assert.deepEqual(found([...before, ...later]), [pair]);
    // Only w is within reach of a, so z is not listed beside it.
    assert.deepEqual(found([...before, ...later, buy("w", S + 9, 12)]), [
      pair,
      [["w"], "low", ["same slot", "next to a wallet of a shared-funder bundle"], ["a"]],
    ]);
    // The same holds for direct neighbours, which are a bundle on their own.
    assert.deepEqual(found([...before, ...later, buy("y", S + 9, 1)]), [pair, [["z", "y"], "medium", ["same slot"], undefined]]);
  });

  test("nextTo is every funded wallet within reach and no other", () => {
    const seen = { named: 0, leftOut: 0 };
    fc.assert(fc.property(crowd(9), fc.boolean(), settings, (drafts, repeats, options) => {
      const buys = repeats ? drafts : drafts.map((draft, i) => ({ ...draft, wallet: "w" + i }));
      const { bundles } = detectBundles(buys, options);
      const shared = new Set(bundles.filter((bundle) => bundle.reasons.includes("shared funding source")).flatMap((bundle) => bundle.wallets));
      for (const bundle of bundles.filter((entry) => !entry.reasons.includes("shared funding source"))) {
        const slot = buys.filter((entry) => entry.slot === bundle.firstSlot);
        const own = slot.filter((entry) => bundle.wallets.includes(entry.wallet));
        const inReach = new Set(slot.filter((entry) => shared.has(entry.wallet) &&
          own.some((mine) => Math.abs(mine.txIndex - entry.txIndex) <= options.maxTxGap)).map((entry) => entry.wallet));
        // With one buy per wallet the bundle holds all its buys in the slot, so the lists are equal.
        // A repeat buyer can have one more buy outside the bundle, so then only nothing false may be named.
        const named = bundle.nextTo ?? [];
        assert.equal(new Set(named).size, named.length);
        assert.ok(named.every((wallet) => inReach.has(wallet)), named.join(", "));
        if (!repeats) assert.equal(named.length, inReach.size);
        if (named.length > 0) seen.named += 1;
        if ([...shared].some((wallet) => !inReach.has(wallet) && slot.some((entry) => entry.wallet === wallet))) seen.leftOut += 1;
      }
    }), { seed: 4_022, numRuns: 1_500 });
    assert.ok(seen.named > 100 && seen.leftOut > 100, JSON.stringify(seen));
  });

  test("two low bundles never share a list of neighbours", () => {
    const report = detectBundles([buy("x", S, 1), buy("y", S, 2), buy("a", S, 5, "f"), buy("z", S, 9), buy("b", S, 400, "f")]);
    report.bundles[1]!.nextTo!.push("edited");
    assert.deepEqual(report.bundles[2]?.nextTo, ["a"]);
  });

  test("resolving a funder never takes a wallet out of the evidence", () => {
    const seen = { recovered: 0 };
    fc.assert(fc.property(crowd(1_000_000), settings, (drafts, options) => {
      const buys = drafts.map((draft, i) => ({ ...draft, wallet: "w" + i }));
      const blind = detectBundles(buys.map(({ funder: _funder, ...rest }) => rest), options);
      const report = detectBundles(buys, options);
      const kept = new Set(report.bundles.flatMap((bundle) => bundle.wallets));
      for (const wallet of blind.bundles.flatMap((bundle) => bundle.wallets)) assert.ok(kept.has(wallet), wallet);
      assert.ok(report.bundledWallets >= blind.bundledWallets);
      assert.ok(report.bundledTokenShare >= blind.bundledTokenShare);
      if (report.bundles.some((bundle) => bundle.confidence === "low")) seen.recovered += 1;
    }), { seed: 4_022, numRuns: 400 });
    assert.ok(seen.recovered > 40, "low evidence seen: " + seen.recovered);
  });

  test("bundles stay disjoint, add up exactly and rank below the bundle they point to", () => {
    const rank = { low: 1, medium: 2, high: 3 };
    const seen = { low: 0, medium: 0 };
    fc.assert(fc.property(crowd(9), settings, (buys, options) => {
      const report = detectBundles(frozen(buys), options);
      const listed = report.bundles.flatMap((bundle) => bundle.wallets);
      assert.equal(new Set(listed).size, listed.length);
      assert.equal(report.bundledWallets, listed.length);
      const sum = report.bundles.reduce((total, bundle) => total + bundle.tokens, 0n);
      const all = buys.reduce((total, entry) => total + entry.tokens, 0n);
      assert.equal(report.bundledTokenShare, all === 0n ? 0 : Number(sum) / Number(all));
      assert.ok(report.bundledTokenShare <= 1);
      const shared = report.bundles.filter((bundle) => bundle.reasons.includes("shared funding source"));
      for (const bundle of report.bundles) {
        assert.equal(bundle.reasons.includes("next to a wallet of a shared-funder bundle"), bundle.nextTo !== undefined);
        if (bundle.confidence === "low") assert.ok(bundle.nextTo !== undefined);
        for (const wallet of bundle.nextTo ?? []) {
          const owner = shared.find((candidate) => candidate.wallets.includes(wallet));
          assert.ok(owner, "no shared-funder bundle lists " + wallet);
          if (bundle.confidence === "low") assert.ok(rank[owner.confidence] > rank.low);
        }
        if (bundle.nextTo !== undefined && bundle.confidence !== "high") seen[bundle.confidence] += 1;
      }
    }), { seed: 4_022, numRuns: 1_500 });
    assert.ok(seen.low > 100 && seen.medium > 10, JSON.stringify(seen));
  });
});

describe("funders labelled as an exchange or a service", () => {
  const spread = [buy("a", S, 0, "hot"), buy("b", S, 700, "hot"), buy("c", S + 1, 30, "hot")];

  test("shared exchange funding alone is no bundle and no risk", () => {
    const plain = detectBundles(spread);
    assert.deepEqual(plain.bundles.map((bundle) => bundle.wallets), [["a", "b", "c"]]);
    assert.equal(bundledSeverity(spread), 1);
    assert.equal(assessRisk({ bundles: plain }).level, "critical");
    for (const kind of SHARED_FUNDER_KINDS) {
      const funderLabels = frozen([label("hot", kind)]);
      const report = detectBundles(frozen(spread), { funderLabels });
      assert.deepEqual(report, {
        bundles: [],
        bundledWallets: 0,
        bundledTokenShare: 0,
        largestBundle: 0,
        score: 0,
        buysExamined: 3,
        withoutFunder: 0,
        // The fact is still reported, with the label that explains it.
        serviceFunding: [{ funder: "hot", kind, source: "synthetic-labels", wallets: ["a", "b", "c"], firstSlot: S, lastSlot: S + 1 }],
      });
      assert.equal(bundledSeverity(spread, { funderLabels }), 0);
      assert.equal(assessRisk({ bundles: report }).level, "low");
    }
  });

  test("a label hides neither same-slot neighbours nor a private funder", () => {
    const report = detectBundles([
      buy("a", S, 0, "hot"), buy("b", S, 2, "hot"), buy("c", S, 900, "hot"),
      buy("p", S, 300, "private"), buy("q", S, 600, "private"),
    ], { funderLabels: [label("hot")] });
    assert.deepEqual(report.bundles.map((bundle) => [bundle.wallets, bundle.confidence, bundle.reasons]), [
      [["p", "q"], "high", ["shared funding source", "same slot"]],
      [["a", "b"], "medium", ["same slot"]],
    ]);
    assert.deepEqual(report.serviceFunding?.map((entry) => entry.wallets), [["a", "b", "c"]]);
  });

  test("only runs that the funder would have linked are listed", () => {
    const funderLabels = [label("hot")];
    const listed = (buys: WalletBuy[], options: BundleOptions = {}) =>
      detectBundles(buys, { funderLabels, ...options }).serviceFunding?.map((entry) => [entry.wallets, entry.firstSlot, entry.lastSlot]);
    assert.equal(listed([buy("a", S, 0, "hot"), buy("b", S + 9, 0, "hot")]), undefined);
    assert.equal(listed([buy("a", S, 0, "hot"), buy("a", S, 9, "hot")]), undefined);
    assert.equal(listed(spread, { minWallets: 4 }), undefined);
    assert.deepEqual(listed(spread, { funderSlotWindow: 0 }), [[["a", "b"], S, S]]);
    assert.deepEqual(listed([...spread, buy("d", S + 9, 0, "hot"), buy("e", S + 10, 0, "hot")]), [[["a", "b", "c"], S, S + 1], [["d", "e"], S + 9, S + 10]]);
  });

  test("a wallet stays listed under an exchange when a private bundle holds it too", () => {
    const privately = [buy("a", S, 0, "private"), buy("b", S, 400, "private")];
    const exchanged = [buy("a", S, 700, "hot"), buy("c", S, 900, "hot")];
    // The first buy decides which funder is looked at first. That must not matter.
    for (const shift of [0, 1_000]) {
      const buys = [...privately.map((entry) => ({ ...entry, txIndex: entry.txIndex + shift })), ...exchanged];
      const report = detectBundles(buys, { funderLabels: [label("hot")] });
      assert.deepEqual(report.bundles.map((bundle) => bundle.wallets), [["a", "b"]]);
      assert.deepEqual(report.serviceFunding?.map((entry) => entry.wallets), [["a", "c"]]);
    }
  });

  test("a labelled funder counts exactly like no shared funder", () => {
    const seen = { listed: 0, bundled: 0 };
    fc.assert(fc.property(crowd(9), settings, (buys, options) => {
      const { serviceFunding, withoutFunder, ...labelled } = detectBundles(buys, { ...options, funderLabels: [label("g")] });
      const unfunded = buys.map(({ funder, ...rest }): WalletBuy => funder === "f" ? { ...rest, funder } : rest);
      const { withoutFunder: _count, ...expected } = detectBundles(unfunded, options);
      assert.deepEqual(labelled, expected);
      // The label is evidence about the funder. It does not make the funder unresolved.
      assert.equal(withoutFunder, buys.filter((entry) => entry.funder === undefined).length);
      if (serviceFunding !== undefined) seen.listed += 1;
      if (labelled.bundles.length > 0) seen.bundled += 1;
    }), { seed: 4_022, numRuns: 400 });
    assert.ok(seen.listed > 40 && seen.bundled > 40, JSON.stringify(seen));
  });

  test("any other label leaves the report as it is", () => {
    const plain = detectBundles(spread);
    for (const kind of ["creator", "fund", "bot", "team", "personal", "contract", "behavior", "Exchange", "constructor"]) {
      assert.deepEqual(detectBundles(spread, { funderLabels: [label("hot", kind)] }), plain, kind);
    }
    assert.deepEqual(detectBundles(spread, { funderLabels: [] }), plain);
    // A label on a buyer, or on a longer name, is not about this funder at all.
    assert.deepEqual(detectBundles(spread, { funderLabels: [label("a"), label("hot "), label("__proto__")] }), plain);
  });

  test("several labels for one address give one answer in any order", () => {
    const labels = [label("hot", "service", "b"), label("hot", "exchange", "z"), label("hot", "exchange", "c"), label("hot", "fund", "a")];
    for (const order of [labels, [...labels].reverse()]) {
      assert.deepEqual(sharedFunders(order)["hot"], { funder: "hot", kind: "exchange", source: "c" });
    }
    assert.equal(sharedFunders(labels)["constructor"], undefined);
    assert.deepEqual(sharedFunders([label("__proto__")])["__proto__"], { funder: "__proto__", kind: "exchange", source: "synthetic-labels" });
  });

  test("a malformed label is refused and never drops a link silently", () => {
    const holey: FunderLabel[] = [];
    holey[1] = label("hot");
    const bad: unknown[] = [
      null, {}, "hot", holey, [null], ["hot"], [{}],
      [{ ...label("hot"), source: "" }], [{ ...label("hot"), source: "  " }], [{ address: "hot", kind: "exchange" }],
      [{ ...label("hot"), kind: 1 }], [{ ...label("hot"), address: undefined }], [label("hot"), label("")],
    ];
    for (const funderLabels of bad) {
      const options = { funderLabels } as unknown as BundleOptions;
      assert.throws(() => detectBundles(spread, options), TypeError);
      assert.throws(() => new WalletClusterer(options), TypeError);
    }
  });
});

describe("clusters with a labelled funder", () => {
  const edges: FundingEdge[] = [
    { wallet: "a", funder: "hot", lamports: 5n, slot: 1 },
    { wallet: "b", funder: "hot", lamports: 7n, slot: 2 },
    { wallet: "c", funder: "b", lamports: 1n, slot: 3 },
  ];
  const clustersOf = (clusterer: WalletClusterer) =>
    clusterer.clusters().map((cluster) => [cluster.wallets, cluster.funders, cluster.totalLamports, cluster.fundingSourceCount]).sort();
  const build = (funderLabels: FunderLabel[], extra: FundingEdge[] = []): WalletClusterer => {
    const clusterer = new WalletClusterer({ funderLabels });
    for (const edge of [...edges, ...extra]) clusterer.addFunding(frozen({ ...edge }));
    return clusterer;
  };

  test("an exchange joins nobody, while its transfers and private links stay", () => {
    assert.deepEqual(clustersOf(build([])), [[["a", "b", "c", "hot"], ["b", "hot"], 13n, 2]]);
    for (const kind of SHARED_FUNDER_KINDS) {
      const labelled = build([label("hot", kind)]);
      // The only link of a is the left-out one. Listing a alone would say that it has no links.
      assert.deepEqual(clustersOf(labelled), [[["b", "c"], ["b", "hot"], 8n, 2]]);
      assert.equal(labelled.clusterOf("a"), null);
      assert.equal(labelled.clusterOf("hot"), null);
      assert.equal(labelled.size, 4);
      assert.notEqual(labelled.find("a"), labelled.find("b"));
    }
    assert.deepEqual(clustersOf(build([label("hot", "contract")])), clustersOf(build([])));
    assert.deepEqual(clustersOf(new WalletClusterer()), []);
  });

  test("deposits to an exchange join nobody, and co-signing still does", () => {
    const deposits: FundingEdge[] = [{ wallet: "hot", funder: "d", lamports: 2n }, { wallet: "hot", funder: "e", lamports: 3n }];
    const clusterer = build([label("hot")], deposits);
    assert.deepEqual(clusterer.clusters().map((cluster) => cluster.wallets), [["b", "c"]]);
    clusterer.addCoSigners(["a", "d"]);
    assert.deepEqual(clusterer.clusterOf("a")?.wallets, ["a", "d"]);
    assert.deepEqual(clusterer.clusterOf("a")?.funders, ["hot"]);
    assert.equal(clusterer.clusterOf("e"), null);
  });

  test("a transfer to itself does not hide the left-out link of a wallet", () => {
    const itself: FundingEdge = { wallet: "a", funder: "a" };
    const alone = new WalletClusterer({ funderLabels: [label("hot")] });
    alone.addFunding(itself);
    assert.deepEqual(alone.clusters().map((cluster) => cluster.wallets), [["a"]]);
    for (const order of [[itself, edges[0]!], [edges[0]!, itself]]) {
      const clusterer = new WalletClusterer({ funderLabels: [label("hot")] });
      for (const edge of order) clusterer.addFunding(edge);
      assert.deepEqual(clusterer.clusters(), []);
    }
  });

  test("a labelled transfer groups the wallets exactly like no transfer", () => {
    const names = ["a", "b", "c", "d", "hot"];
    const pairs = fc.uniqueArray(fc.constantFrom(...names), { minLength: 2, maxLength: 2 });
    const grouped = (transfers: string[][], funderLabels: FunderLabel[] = []) => {
      const clusterer = new WalletClusterer({ funderLabels });
      for (const [wallet, funder] of transfers) clusterer.addFunding({ wallet: wallet!, funder: funder! });
      return clusterer.clusters().map((cluster) => cluster.wallets).sort();
    };
    const seen = { left: 0 };
    fc.assert(fc.property(fc.array(pairs, { maxLength: 6 }), (transfers) => {
      const rest = transfers.filter((pair) => !pair.includes("hot"));
      const found = grouped(frozen(transfers), [label("hot")]);
      assert.deepEqual(found, grouped(rest));
      assert.ok(found.every((wallets) => wallets.length > 1));
      if (rest.length < transfers.length && found.length > 0) seen.left += 1;
    }), { seed: 4_022, numRuns: 300 });
    assert.ok(seen.left > 100, JSON.stringify(seen));
  });

  test("replays and conflicting occurrences keep their rules", () => {
    const clusterer = build([label("hot")]);
    const before = clustersOf(clusterer);
    clusterer.addFunding(edges[0]!);
    assert.deepEqual(clustersOf(clusterer), before);
    clusterer.addFunding({ ...edges[0]!, occurrenceId: "t:1" });
    assert.throws(() => clusterer.addFunding({ ...edges[1]!, occurrenceId: "t:1" }), /conflicting funding occurrence/);
  });

  test("two customers of one exchange stay unknown to the trade checks", () => {
    const leg = (id: string, trader: string, side: "buy" | "sell", blockTime: number): WashTradeLeg =>
      ({ id, trader, side, baseSize: 1_000n, quoteSize: 50n, quoteMint: "quote", quoteDecimals: 9, blockTime, slot: S + blockTime, transactionIndex: 0, index: 0 });
    const legs = [leg("t1", "a", "buy", 1), leg("t2", "b", "sell", 2)];
    const early: EarlySlotInput = {
      creation: { slot: S }, totalSupply: 1_000n,
      buys: ["a", "b"].map((wallet, i) => ({ id: "t" + i, wallet, slot: S, txIndex: i, tokens: 10n })),
    };
    const outcome = (funderLabels: FunderLabel[], transfers: FundingEdge[]) => {
      const clusterer = new WalletClusterer({ funderLabels });
      for (const transfer of transfers) clusterer.addFunding(transfer);
      const clusters = clusterer.clusters();
      const wash = detectWashTrades(legs, { clusters });
      const slots = observed(findEarlySlotBuyers({ ...early, clusters }));
      const summary = observed(summarizeEarlyBuyerClusters({ ...early, clusters }));
      return {
        wash: [wash.finding, wash.roundTrips.length, wash.clusterUncovered],
        limit: wash.limits.find((text) => text.includes("in no supplied cluster")),
        buyers: slots.buyers.map((buyer) => buyer.cluster.state),
        groups: [slots.groups.length, summary.clusters.length, summary.withoutCluster],
      };
    };
    const funded = edges.slice(0, 2);
    assert.deepEqual(outcome([], funded), {
      wash: ["observed", 1, 0], limit: undefined, buyers: ["observed", "observed"], groups: [1, 1, 0],
    });
    const unknown = {
      wash: ["unknown", 0, 2],
      limit: "2 traders in no supplied cluster: cross-wallet round trips not examined for them",
      buyers: ["unknown", "unknown"],
      groups: [0, 0, 2],
    };
    for (const kind of SHARED_FUNDER_KINDS) assert.deepEqual(outcome([label("hot", kind)], funded), unknown);
    // Taking the exchange link away leaves the same answer as no transfer at all.
    assert.deepEqual(outcome([], []), unknown);
    // The same holds when both sent funds to the exchange.
    assert.deepEqual(outcome([label("hot")], funded.map(({ wallet, funder }) => ({ wallet: funder, funder: wallet }))), unknown);
  });
});

describe("the token signal summary", () => {
  const address = (name: string): string => name + "1".repeat(44 - name.length);
  const [A, B, C, X, HOT, PRIVATE] = ["BuyerA", "BuyerB", "BuyerC", "BuyerX", "Hot", "Pvt"].map(address) as [string, string, string, string, string, string];
  const summarize = (buys: WalletBuy[], funderLabels?: unknown) => summarizeTokenIntelSignals({
    mint: address("Mint"),
    authoritySources: [],
    earlyBuys: { status: "observed", value: buys },
    belief: { status: "unknown", reason: "ambiguous" },
    ...(funderLabels === undefined ? {} : { funderLabels }),
  } as TokenIntelSignalInput).bundledEntry;

  test("shared exchange funding is a gap, not a concern and not an all-clear", () => {
    const buys = [buy(A, S, 0, HOT), buy(B, S, 700, HOT)];
    assert.deepEqual([summarize(buys).status, summarize(buys).facts?.highestConfidence], ["observed-true", "high"]);
    const labelled = summarize(frozen(buys), frozen([label(HOT)]));
    assert.deepEqual([labelled.status, labelled.reason], ["unknown", "service-funder"]);
    assert.equal(labelled.text, "Not known: no bundle found, but wallets share an exchange or service funder.");
    assert.equal(labelled.facts?.bundledTokens, 0n);
    assert.deepEqual(labelled.facts?.serviceFunding.map((entry) => entry.wallets), [[A, B]]);
    // Too far apart in time to be a bundle under any funder, so the check is answered.
    assert.equal(summarize([buy(A, S, 0, HOT), buy(B, S + 50, 0, HOT)], [label(HOT)]).status, "observed-false");
    // An unresolved funder is still the first reason.
    assert.equal(summarize([...buys, buy(C, S + 90, 0)], [label(HOT)]).reason, "funders-unresolved");
  });

  test("a bundle beside exchange funding keeps its numbers and says what is left out", () => {
    const facts = summarize([buy(A, S, 0, HOT), buy(B, S, 700, HOT), buy(C, S, 300, PRIVATE), buy(X, S, 900, PRIVATE)], [label(HOT)]);
    assert.equal(facts.status, "observed-true");
    assert.equal(facts.facts?.bundledShareBps, 5_000);
    assert.equal(
      facts.text,
      "Bundled entry: 2 wallets in 1 bundle, highest confidence high. " +
        "Together they bought 50.00% of the tokens in 4 examined buys from slot 300000000 to slot 300000000. " +
        "Shared funding from an exchange or service is not counted as a link.",
    );
  });

  test("a neighbour adds its wallet and tokens once", () => {
    const signal = summarize([buy(A, S, 0, PRIVATE), buy(X, S, 2, HOT), buy(B, S, 700, PRIVATE), buy(C, S + 90, 0, HOT)]);
    assert.deepEqual(signal.facts?.bundles.map((bundle) => [bundle.wallets, bundle.confidence]), [[[A, B], "high"], [[X], "low"]]);
    assert.equal(signal.facts?.highestConfidence, "high");
    assert.equal(signal.facts?.bundledWallets, 3);
    assert.equal(signal.facts?.bundledTokens, 300n);
    assert.equal(signal.facts?.bundledShareBps, 7_500);
  });

  test("malformed labels are refused with their position", () => {
    const holey: unknown[] = [];
    holey[1] = label(HOT);
    const bad: [unknown, RegExp][] = [
      [null, /input\.funderLabels must be an array/],
      [holey, /input\.funderLabels\[0\] must be an object/],
      [[label(HOT), label("hot")], /input\.funderLabels\[1\]\.address must be a base58 address/],
      [[label(HOT, " ")], /input\.funderLabels\[0\]\.kind must be a nonempty string/],
      [[{ address: HOT, kind: "exchange" }], /input\.funderLabels\[0\]\.source must be a nonempty string/],
    ];
    for (const [funderLabels, error] of bad) assert.throws(() => summarize([buy(A, S, 0, HOT)], funderLabels), error);
  });
});

type Observed<T extends { state: string }> = Extract<T, { state: "observed" }>;

function observed<T extends EarlySlotReport | EarlyBuyerClusterReport>(report: T): Observed<T> {
  assert.equal(report.state, "observed");
  return report as Observed<T>;
}

function cluster(id: string, wallets: string[], funders: string[] = []): WalletCluster {
  return { id, wallets, funders, totalLamports: 0n, fundingSourceCount: funders.length };
}

function early(id: string, wallet: string | null, offset: number | null, txIndex: number | null, tokens: bigint | null): EarlyBuyObservation {
  return { id, wallet, slot: offset === null ? null : S + offset, txIndex, tokens, from: "synthetic-curve" };
}

const nameOf = (i: number): string => "m-" + String(i).padStart(6, "0");

/** One cluster of `count` early buyers and as many funders, both supplied in reverse. */
function large(count: number): EarlySlotInput {
  const order = Array.from({ length: count }, (_, i) => count - 1 - i);
  return {
    creation: { slot: S, txIndex: 0, creator: "dev" },
    totalSupply: 1_000_000_000n,
    buys: order.map((i) => early("t" + i, nameOf(i), i % 3, i + 1, 1n)),
    clusters: [cluster("large", ["dev", ...order.map(nameOf)], order.map((i) => "f-" + nameOf(i)))],
    buysComplete: true,
  };
}

/** Counts the leaves inside a value, plus the objects that hold them all. */
function sizeOf(value: unknown): number {
  return typeof value !== "object" || value === null ? 1 : 1 + Object.values(value).reduce<number>((sum, part) => sum + sizeOf(part), 0);
}

describe("bounded early-buyer clusters", () => {
  test("one large cluster gives its full count and the first members in entry order", () => {
    const report = observed(summarizeEarlyBuyerClusters(frozen(large(1_500))));
    const first = Array.from({ length: 20 }, (_, i) => nameOf(3 * i));
    const funders = Array.from({ length: 20 }, (_, i) => "f-" + nameOf(i));
    assert.equal(report.maxListed, 20);
    assert.deepEqual(report.clusters, [{
      clusterId: "large",
      clusterSize: 1_501,
      funders: { total: 1_500, listed: funders, omitted: 1_480 },
      earlyBuyers: { total: 1_500, listed: first, omitted: 1_480 },
      withCreator: true,
      // Amounts cover all 1,500 buyers, not only the 20 listed.
      tokens: { state: "observed", value: 1_500n },
      supplyShare: { state: "observed", value: { tokens: 1_500n, totalSupply: 1_000_000_000n, ppm: 1n } },
      facts: [
        "1500 early buyers are in cluster large (1501 wallets)",
        "funders recorded for the cluster: " + funders.join(", ") + " and 1480 more",
        "the creator is in this cluster",
        "together received 0.0001% of supply inside the window",
        "only the first 20 early buyers are listed",
      ],
    }]);
    assert.equal(report.withoutCluster, 0);
    assert.equal(report.totals.groupedWallets, 1_500);
    assert.equal(report.coverage.complete, true);
  });

  test("a cluster entry stays equally large for any number of wallets", () => {
    const entry = (count: number, maxListed: number) => observed(summarizeEarlyBuyerClusters(large(count), { maxListed })).clusters;
    for (const maxListed of [1, 20, 50]) {
      assert.equal(sizeOf(entry(60, maxListed)), sizeOf(entry(600, maxListed)), "maxListed " + maxListed);
    }
    // The existing report lists every member beside every other one, which is why the capped one exists.
    const full = (count: number) => sizeOf(observed(findEarlySlotBuyers(large(count))).buyers.map((buyer) => buyer.cluster));
    assert.ok(full(600) > 50 * full(60));
    // As full pairs, these members would be 900 million names.
    const huge = entry(30_000, 5);
    assert.deepEqual([huge[0]?.earlyBuyers.total, huge[0]?.earlyBuyers.omitted, huge[0]?.earlyBuyers.listed.length], [30_000, 29_995, 5]);
  });

  test("a list that fits is whole, at the exact limit too", () => {
    const lists = (maxListed: number) => observed(summarizeEarlyBuyerClusters(large(6), { maxListed })).clusters[0]!;
    for (const maxListed of [6, 7, MAX_LISTED_CLUSTER_WALLETS]) {
      const whole = lists(maxListed);
      assert.deepEqual([whole.earlyBuyers.listed.length, whole.earlyBuyers.omitted, whole.funders.omitted], [6, 0, 0]);
      assert.ok(whole.facts.every((fact) => !/more$|only the first/.test(fact)));
    }
    const cut = lists(5);
    assert.deepEqual([cut.earlyBuyers.listed.length, cut.earlyBuyers.omitted, cut.funders.omitted], [5, 1, 1]);
    assert.ok(cut.facts.includes("only the first 5 early buyers are listed"));
  });

  test("an unusable limit is refused", () => {
    for (const maxListed of [0, -1, 1.5, NaN, Infinity, MAX_LISTED_CLUSTER_WALLETS + 1, "5", 5n]) {
      const options = { maxListed } as unknown as EarlyBuyerClusterOptions;
      assert.throws(() => summarizeEarlyBuyerClusters(large(2), options), RangeError);
    }
  });

  test("missing evidence stays missing", () => {
    const input = large(4);
    const noSlot = { ...input, creation: null };
    assert.deepEqual(summarizeEarlyBuyerClusters(noSlot), findEarlySlotBuyers(noSlot));
    assert.equal(summarizeEarlyBuyerClusters(noSlot).state, "unavailable");

    const { clusters: _clusters, ...unclustered } = input;
    const none = observed(summarizeEarlyBuyerClusters(unclustered));
    assert.deepEqual([none.clusters, none.withoutCluster], [[], 4]);
    assert.equal(none.limitations.at(-1), "No cluster evidence was supplied, so an empty cluster list shows nothing about links.");

    const empty = observed(summarizeEarlyBuyerClusters({ ...input, clusters: [] }));
    assert.deepEqual([empty.clusters, empty.withoutCluster, empty.limitations.length], [[], 4, none.limitations.length - 1]);

    const partial = observed(summarizeEarlyBuyerClusters({
      ...input, totalSupply: null, creation: { slot: S },
      buys: [...input.buys, early("u1", "loner", 0, 9, 1n), early("u2", nameOf(0), 0, 9, null)],
    }));
    assert.equal(partial.withoutCluster, 1);
    assert.equal(partial.clusters[0]?.withCreator, null);
    assert.deepEqual(partial.clusters[0]?.tokens, { state: "unknown", reason: "amount unknown for 1 of 5 buys" });
    assert.deepEqual(partial.clusters[0]?.supplyShare, { state: "unavailable", reason: "total supply not observed" });
  });

  test("every cluster entry agrees with the group of the full report", () => {
    const names = ["w0", "w1", "w2", "w3", "w4", "w5", "w6", "dev", "__proto__"];
    const shuffled = <T>(values: readonly T[]): fc.Arbitrary<T[]> => fc.shuffledSubarray([...values], { minLength: values.length });
    const seen = { cut: 0, creatorOnly: 0, refused: 0 };
    fc.assert(fc.property(
      fc.array(fc.nat(3), { minLength: names.length, maxLength: names.length }),
      fc.constantFrom("dev", "w0", null),
      fc.constantFrom(1_000n, null),
      fc.array(fc.record({
        wallet: fc.option(fc.constantFrom(...names), { freq: 12 }),
        offset: fc.option(fc.integer({ min: 0, max: 4 }), { freq: 12 }),
        txIndex: fc.option(fc.nat(6), { freq: 6 }),
        // Now and then more than the whole supply, which both reports must refuse.
        tokens: fc.option(fc.constantFrom(0n, 1n, 99n, 333n, 200n, 7n, 1_001n), { freq: 8 }),
      }), { minLength: 2, maxLength: 16 }),
      fc.integer({ min: 1, max: 4 }),
      (homes, creator, totalSupply, drafts, maxListed) => {
        const input: EarlySlotInput = frozen({
          creation: { slot: S, txIndex: 0, creator },
          totalSupply,
          buys: drafts.map(({ wallet, offset, txIndex, tokens }, i) => early("t" + i, wallet, offset, txIndex, tokens)),
          clusters: [0, 1, 2].map((home) => cluster("k" + (home % 2), names.filter((_, i) => homes[i] === home), ["fa", "fb", "fc"].slice(0, home + 1))),
        });
        let full: Observed<EarlySlotReport>;
        try {
          full = observed(findEarlySlotBuyers(input));
        } catch (error) {
          assert.throws(() => summarizeEarlyBuyerClusters(input, { maxListed }), { message: (error as Error).message });
          seen.refused += 1;
          return;
        }
        const report = observed(summarizeEarlyBuyerClusters(input, { maxListed }));
        const { window, totals, coverage, limitations } = full;
        assert.deepEqual([report.window, report.totals, report.coverage, report.limitations], [window, totals, coverage, limitations]);
        assert.equal(report.withoutCluster, full.buyers.filter((buyer) => buyer.cluster.state !== "observed").length);
        assert.equal(report.clusters.length, full.groups.length);
        for (const [i, entry] of report.clusters.entries()) {
          const group = full.groups[i]!;
          const { earlyBuyers, funders, facts, ...same } = entry;
          const { wallets, funders: allFunders, facts: allFacts, ...expected } = group;
          assert.deepEqual(same, expected);
          assert.deepEqual(earlyBuyers, { total: wallets.length, listed: wallets.slice(0, maxListed), omitted: Math.max(0, wallets.length - maxListed) });
          assert.deepEqual(funders, { total: allFunders.length, listed: allFunders.slice(0, maxListed), omitted: Math.max(0, allFunders.length - maxListed) });
          if (earlyBuyers.omitted === 0 && funders.omitted === 0) assert.deepEqual(facts, allFacts);
          else seen.cut += 1;
          if (earlyBuyers.total === 1) seen.creatorOnly += 1;
        }
      },
    ), { seed: 4_022, numRuns: 400 });
    for (const [name, count] of Object.entries(seen)) assert.ok(count >= 20, name + " occurred only " + count + " times");

    const base = large(9);
    const expected = summarizeEarlyBuyerClusters(base, { maxListed: 4 });
    const funders = base.clusters![0]!.funders;
    fc.assert(fc.property(shuffled(base.buys), shuffled(funders), (buys, order) => {
      assert.deepEqual(summarizeEarlyBuyerClusters({ ...base, buys, clusters: [{ ...base.clusters![0]!, funders: order }] }, { maxListed: 4 }), expected);
    }), { seed: 4_022, numRuns: 50 });
  });
});

describe("source-name screens", () => {
  const MINT = "Mint" + "1".repeat(40);
  const missing = { status: "unavailable", reason: "source-error" } as const;
  const facts = Object.fromEntries(
    ["mintAuthority", "freezeAuthority", "metadataUpdateAuthority", "permanentDelegate", "transferFee", "transferHook"].map((key) => [key, missing satisfies Fact<never>]),
  ) as unknown as AuthorityFacts;
  const provider = (source: string) => ({ kind: "provider", source, observedAt: 1_797_206_400 }) as const;
  const screens: [string, (source: string) => unknown][] = [
    ["authority flags", (source) => assessAuthorityFlags(MINT, [{ mint: MINT, source: provider(source), facts } satisfies SourcedAuthorityFacts])],
    ["transfer restrictions", (source) =>
      assessTransferRestrictionFlags(MINT, { mint: MINT, source: provider(source), facts: missingTransferRestrictionFacts(missing) })],
  ];
  /** A character class of the evidence package. Read as text, because that package depends on this one. */
  const evidenceText = readFileSync(new URL("../../../evidence/src/evidence.ts", import.meta.url), "utf8");
  const evidenceClass = (name: string): RegExp => {
    const found = new RegExp("^const " + name + " = /(.+)/([a-z]*);$", "m").exec(evidenceText);
    assert.ok(found, name + " not found in the evidence package");
    return new RegExp(found[1]!, found[2]!.replace("g", ""));
  };

  test("both refuse every character that the evidence package drops or refuses", () => {
    const classes = [evidenceClass("INVISIBLE"), evidenceClass("DISRUPTIVE")];
    const isHidden = (code: number): boolean => classes.some((one) => one.test(String.fromCodePoint(code)));
    const hidden: number[] = [];
    const visible: number[] = [];
    for (let code = 0; code <= 0x10ffff; code += 1) {
      if (isHidden(code)) hidden.push(code);
      // The neighbours of each hidden range, plus ASCII and Latin-1.
      else if (code < 0x100 || isHidden(code - 1) || (code < 0x10ffff && isHidden(code + 1))) visible.push(code);
    }
    assert.ok(hidden.length > 4_000 && visible.length > 200, hidden.length + " hidden, " + visible.length + " visible");
    for (const [name, screen] of screens) {
      const refusal = (source: string): string => {
        try {
          screen(source);
          return "";
        } catch (error) {
          assert.ok(error instanceof TypeError);
          return error.message;
        }
      };
      const wrong = [
        ...hidden.filter((code) => !refusal("Go" + String.fromCodePoint(code) + "Plus").endsWith(".source must not hold hidden characters")),
        ...visible.filter((code) => refusal("Go" + String.fromCodePoint(code) + "Plus").includes("hidden")),
      ];
      assert.deepEqual(wrong.map((code) => code.toString(16)), [], name);
    }
  });

  test("a listed word is still refused, split or whole, and never echoed back", () => {
    const FORBIDDEN = evidenceClass("FORBIDDEN");
    for (const [name, screen] of screens) {
      for (const word of ["safe", "clean", "trusted", "scam"]) {
        assert.ok(FORBIDDEN.test(word));
        for (const mark of ["\u200b", "\u00ad", "\u2060", "\u202e", "\ufe0f", "\u2800", "\u0000", "\u2028"]) {
          for (const source of [word[0] + mark + word.slice(1), mark + word, word + mark, "Go" + mark]) {
            assert.throws(() => screen(source), (error: Error) => /hidden characters$/.test(error.message) && !error.message.includes(mark), name);
          }
        }
        assert.throws(() => screen(word.toUpperCase() + "Scan"), /must be a short neutral source name$/, name);
      }
      for (const source of ["", " GoPlus", "Go\u0301Plus", "\uff53\uff41\uff46\uff45", "x".repeat(65)]) {
        assert.throws(() => screen(source), /must be a short neutral source name$/, name);
      }
      for (const source of ["GoPlus", "Solana devnet RPC", "bark-rpc_2.v1", "7"]) assert.doesNotThrow(() => screen(source), name);
    }
  });
});
