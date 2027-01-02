import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { detectBundles, type BundleOptions, type BundleReport, type WalletBuy } from "../src/bundles.js";
import { assessRisk } from "../src/risk.js";

// Synthetic fixtures only: made-up wallet names, funders, slots and amounts.
// One operator can spread wallets it funded across a block. The shared funder
// links them at any transaction index, while strangers stay under maxTxGap.

const S = 300_000_000;
const GAPS = [1, 5, 6, 50, 1_500];

function buy(wallet: string, slot: number, txIndex: number, funder?: string, tokens = 100n): WalletBuy {
  return { wallet, slot, txIndex, tokens, sol: tokens / 10n, ...(funder === undefined ? {} : { funder }) };
}

function groups(report: BundleReport): string[][] {
  return report.bundles.map((bundle) => bundle.wallets);
}

describe("one funder in one slot", () => {
  test("every transaction gap reports the same single high bundle", () => {
    for (const gap of GAPS) {
      const early = buy("a", S, 7, "f", 300n);
      const late = buy("b", S, 7 + gap, "f", 100n);
      for (const buys of [[early, late], [late, early]]) {
        assert.deepEqual(
          detectBundles(buys),
          {
            bundles: [{
              wallets: ["a", "b"],
              firstSlot: S,
              lastSlot: S,
              tokens: 400n,
              sol: 40n,
              confidence: "high",
              reasons: ["shared funding source", "same slot"],
            }],
            bundledWallets: 2,
            bundledTokenShare: 1,
            largestBundle: 2,
            score: 76,
            buysExamined: 2,
            withoutFunder: 0,
          },
          "gap " + gap,
        );
      }
    }
  });

  test("maxTxGap never limits a shared funder", () => {
    for (const maxTxGap of [0, 1, 5, 2_000]) {
      for (const gap of GAPS) {
        const report = detectBundles([buy("a", S, 0, "f"), buy("b", S, gap, "f")], { maxTxGap });
        assert.deepEqual(groups(report), [["a", "b"]], "maxTxGap " + maxTxGap + ", gap " + gap);
        assert.equal(report.bundles[0]?.confidence, "high");
      }
    }
  });

  test("a spread bundle scores the same bundled-entry risk as a tight bundle does", () => {
    const stranger = buy("x", S + 40, 3, undefined, 200n);
    const risk = (gap: number) =>
      assessRisk({ bundles: detectBundles([buy("a", S, 0, "f"), buy("b", S, gap, "f"), stranger]) });
    const tight = risk(1);
    assert.equal(tight.factors.find((factor) => factor.id === "bundled-entry")?.severity, 1);
    for (const gap of GAPS) {
      assert.deepEqual(risk(gap), tight, "gap " + gap);
    }
  });

  test("wallets spread over a whole block form one bundle without the strangers between them", () => {
    const report = detectBundles([
      buy("a", S, 0, "f"),
      buy("x", S, 2),
      buy("b", S, 400, "f"),
      buy("y", S, 402, "g"),
      buy("c", S, 900, "f"),
      buy("d", S, 1_500, "f"),
    ]);
    // The strangers stay out of it. Each keeps its own weaker link to the wallet it bought next to.
    assert.deepEqual(groups(report), [["a", "b", "c", "d"], ["x"], ["y"]]);
    assert.deepEqual(report.bundles.map((bundle) => bundle.confidence), ["high", "low", "low"]);
    assert.deepEqual(report.bundles.map((bundle) => bundle.nextTo), [undefined, ["a"], ["b"]]);
    assert.deepEqual(report.bundles[0]?.reasons, ["shared funding source", "same slot", "4 wallets"]);
    assert.equal(report.bundles[0]?.tokens, 400n);
    assert.equal(report.bundledWallets, 6);
    assert.equal(report.buysExamined, 6);
    assert.equal(report.withoutFunder, 1);
  });

  test("two funders interleaved in one slot stay two bundles", () => {
    const report = detectBundles([
      buy("a1", S, 10, "f"),
      buy("b1", S, 11, "g"),
      buy("a2", S, 800, "f"),
      buy("b2", S, 801, "g"),
    ]);
    assert.deepEqual(groups(report), [["a1", "a2"], ["b1", "b2"]]);
    assert.deepEqual(report.bundles.map((bundle) => bundle.confidence), ["high", "high"]);
  });

  test("one wallet buying twice far apart is still not a bundle", () => {
    const report = detectBundles([buy("a", S, 0, "f"), buy("a", S, 1_500, "f")]);
    assert.deepEqual(report.bundles, []);
    assert.equal(report.score, 0);
  });

  test("minWallets still counts distinct wallets across a wide gap", () => {
    const pair = [buy("a", S, 0, "f"), buy("b", S, 700, "f"), buy("a", S, 1_400, "f")];
    assert.deepEqual(groups(detectBundles(pair, { minWallets: 3 })), []);
    const three = detectBundles([...pair, buy("c", S, 2_100, "f")], { minWallets: 3 });
    assert.deepEqual(groups(three), [["a", "b", "c"]]);
    assert.equal(three.bundles[0]?.tokens, 400n);
  });
});

describe("a closer second buy", () => {
  test("moving it from the next slot into the same slot keeps the link", () => {
    const first = buy("a", S, 0, "f");
    const apart = detectBundles([first, buy("b", S + 1, 1_500, "f")]);
    assert.deepEqual(apart.bundles[0]?.reasons, ["shared funding source", "adjacent slots"]);
    assert.equal(apart.bundles[0]?.confidence, "medium");
    const together = detectBundles([first, buy("b", S, 1_500, "f")]);
    assert.deepEqual(together.bundles[0]?.reasons, ["shared funding source", "same slot"]);
    assert.equal(together.bundles[0]?.confidence, "high");
  });

  test("slot distance alone decides the link, on either side", () => {
    const indexes = [0, 1, 5, 6, 50, 1_500];
    for (const funderSlotWindow of [undefined, 0, 1, 2, 3]) {
      const options: BundleOptions = funderSlotWindow === undefined ? {} : { funderSlotWindow };
      for (const offset of [-4, -3, -2, -1, 0, 1, 2, 3, 4]) {
        for (const from of indexes) {
          for (const to of indexes) {
            const report = detectBundles([buy("a", S, from, "f"), buy("b", S + offset, to, "f")], options);
            assert.equal(
              report.bundles.length,
              Math.abs(offset) <= (funderSlotWindow ?? 1) ? 1 : 0,
              "window " + funderSlotWindow + ", offset " + offset + ", indexes " + from + " and " + to,
            );
          }
        }
      }
    }
  });
});

describe("wallets with no shared funder", () => {
  const pairs: [string, string | undefined, string | undefined][] = [
    ["no funder", undefined, undefined],
    ["different funders", "f", "g"],
    ["one unresolved funder", "f", undefined],
  ];

  test("the default gap of five is the last one linked", () => {
    for (const [label, left, right] of pairs) {
      for (const gap of GAPS) {
        const report = detectBundles([buy("a", S, 3, left), buy("b", S, 3 + gap, right)]);
        if (gap <= 5) {
          assert.deepEqual(groups(report), [["a", "b"]], label + ", gap " + gap);
          assert.equal(report.bundles[0]?.confidence, "medium");
          assert.deepEqual(report.bundles[0]?.reasons, ["same slot"]);
        } else {
          assert.deepEqual(report.bundles, [], label + ", gap " + gap);
        }
      }
    }
  });

  test("a custom maxTxGap moves that limit exactly", () => {
    for (const [label, left, right] of pairs) {
      for (const maxTxGap of [0, 1, 50, 1_499]) {
        const at = (gap: number) =>
          detectBundles([buy("a", S, 0, left), buy("b", S, gap, right)], { maxTxGap }).bundles.length;
        assert.equal(at(maxTxGap), 1, label + ", at " + maxTxGap);
        assert.equal(at(maxTxGap + 1), 0, label + ", past " + maxTxGap);
      }
    }
  });

  test("funderSlotWindow never links them across slots", () => {
    for (const [label, left, right] of pairs) {
      const report = detectBundles([buy("a", S, 1, left), buy("b", S + 1, 1, right)], { funderSlotWindow: 10 });
      assert.deepEqual(report.bundles, [], label);
    }
  });
});

describe("funderSlotWindow", () => {
  test("0 links buys inside a slot but not across slots", () => {
    const report = detectBundles(
      [buy("a", S, 0, "f"), buy("b", S, 1_500, "f"), buy("c", S + 1, 0, "f"), buy("d", S + 1, 1_500, "f")],
      { funderSlotWindow: 0 },
    );
    assert.deepEqual(groups(report), [["a", "b"], ["c", "d"]]);
    assert.deepEqual(report.bundles.map((bundle) => bundle.confidence), ["high", "high"]);
    assert.deepEqual(report.bundles.map((bundle) => [bundle.firstSlot, bundle.lastSlot]), [[S, S], [S + 1, S + 1]]);
    const across = detectBundles([buy("a", S, 1_500, "f"), buy("b", S + 1, 0, "f")], { funderSlotWindow: 0 });
    assert.deepEqual(across.bundles, []);
  });

  test("the window limits each step of a chain, not its span", () => {
    const chain = detectBundles([buy("a", S, 1_500, "f"), buy("b", S + 1, 0, "f"), buy("c", S + 2, 900, "f")]);
    assert.deepEqual(groups(chain), [["a", "b", "c"]]);
    assert.deepEqual([chain.bundles[0]?.firstSlot, chain.bundles[0]?.lastSlot], [S, S + 2]);
    assert.equal(chain.bundles[0]?.confidence, "medium");
    const broken = detectBundles([buy("a", S, 0, "f"), buy("b", S, 900, "f"), buy("c", S + 2, 0, "f")]);
    assert.deepEqual(groups(broken), [["a", "b"]]);
  });
});

describe("generated blocks", () => {
  type Linked = (left: WalletBuy, right: WalletBuy) => boolean;

  /** Reference grouping: join every directly linked pair until nothing changes. */
  function components(buys: WalletBuy[], linked: Linked): string[][] {
    let sets = buys.map((entry) => [entry]);
    for (let merged = true; merged;) {
      merged = false;
      for (let i = 0; i < sets.length && !merged; i += 1) {
        const j = sets.findIndex((other, k) => k > i && other.some((right) => sets[i]!.some((left) => linked(left, right))));
        if (j !== -1) {
          const joined = [...sets[i]!, ...sets[j]!];
          sets = [...sets.filter((_, k) => k !== i && k !== j), joined];
          merged = true;
        }
      }
    }
    return sets.filter((set) => set.length >= 2).map((set) => set.map((entry) => entry.wallet).sort());
  }

  const sortGroups = (found: string[][]): string[] => found.map((group) => [...group].sort().join(",")).sort();

  test("bundles match a pairwise reference for any order and options", () => {
    const spot = fc.record({
      slot: fc.integer({ min: 0, max: 5 }),
      txIndex: fc.oneof(fc.integer({ min: 0, max: 20 }), fc.integer({ min: 0, max: 1_500 })),
      funder: fc.constantFrom(undefined, undefined, "f", "g"),
    });
    const input = fc.record({
      spots: fc.uniqueArray(spot, { minLength: 2, maxLength: 12, selector: (entry) => entry.slot * 10_000 + entry.txIndex }),
      maxTxGap: fc.integer({ min: 0, max: 8 }),
      funderSlotWindow: fc.integer({ min: 0, max: 3 }),
    });
    const seen = { spread: 0, near: 0, beside: 0 };
    fc.assert(
      fc.property(input, ({ spots, maxTxGap, funderSlotWindow }) => {
        const buys = spots.map((entry, i) => buy("w" + i, S + entry.slot, entry.txIndex, entry.funder, BigInt(i + 1)));
        const report = detectBundles(buys, { maxTxGap, funderSlotWindow });

        const funded = components(buys, (left, right) =>
          left.funder !== undefined && left.funder === right.funder &&
          Math.abs(left.slot - right.slot) <= funderSlotWindow);
        const claimed = new Set(funded.flat());
        const adjacent: Linked = (left, right) =>
          left.slot === right.slot && Math.abs(left.txIndex - right.txIndex) <= maxTxGap;
        const near = components(buys.filter((entry) => !claimed.has(entry.wallet)), adjacent);
        // Wallets that only a funded neighbour connects: what is left of each run that holds one.
        const paired = new Set(near.flat());
        const beside = components(buys, adjacent)
          .filter((set) => set.some((wallet) => claimed.has(wallet)))
          .map((set) => set.filter((wallet) => !claimed.has(wallet) && !paired.has(wallet)))
          .filter((set) => set.length > 0);

        const shared = report.bundles.filter((bundle) => bundle.reasons.includes("shared funding source"));
        const other = report.bundles.filter((bundle) => !bundle.reasons.includes("shared funding source"));
        assert.deepEqual(sortGroups(shared.map((bundle) => bundle.wallets)), sortGroups(funded));
        const at = (confidence: string) => other.filter((bundle) => bundle.confidence === confidence).map((bundle) => bundle.wallets);
        assert.deepEqual(sortGroups(at("medium")), sortGroups(near));
        assert.deepEqual(sortGroups(at("low")), sortGroups(beside));
        assert.equal(shared.length + near.length + beside.length, report.bundles.length);

        const byWallet = new Map(buys.map((entry) => [entry.wallet, entry]));
        for (const bundle of report.bundles) {
          const members = bundle.wallets.map((wallet) => byWallet.get(wallet)!);
          assert.equal(bundle.tokens, members.reduce((sum, entry) => sum + entry.tokens, 0n));
        }
        seen.near += near.length;
        seen.beside += beside.length;
        seen.spread += shared.filter((bundle) => {
          const indexes = bundle.wallets.map((wallet) => byWallet.get(wallet)!.txIndex);
          return bundle.firstSlot === bundle.lastSlot && Math.max(...indexes) - Math.min(...indexes) > maxTxGap * bundle.wallets.length;
        }).length;
      }),
      { seed: 20_261_227, numRuns: 400 },
    );
    // The run must reach every pass and link past maxTxGap.
    assert.ok(seen.spread > 20, "spread bundles seen: " + seen.spread);
    assert.ok(seen.near > 20, "near bundles seen: " + seen.near);
    assert.ok(seen.beside > 20, "neighbour bundles seen: " + seen.beside);
  });
});
