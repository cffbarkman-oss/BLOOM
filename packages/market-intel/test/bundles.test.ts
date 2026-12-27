import assert from "node:assert/strict";
import { test } from "node:test";
import { detectBundles, type WalletBuy } from "../src/bundles.js";

function buy(wallet: string, slot: number, txIndex: number, tokens: bigint, funder?: string): WalletBuy {
  return { wallet, slot, txIndex, tokens, sol: tokens / 10n, ...(funder === undefined ? {} : { funder }) };
}

test("flags wallets that entered in the same slot from one funder", () => {
  const report = detectBundles([
    buy("a", 100, 1, 1_000n, "f"),
    buy("b", 100, 2, 1_000n, "f"),
    buy("c", 100, 3, 1_000n, "f"),
  ]);
  assert.equal(report.bundles.length, 1);
  assert.equal(report.bundles[0]?.confidence, "high");
  assert.equal(report.bundledWallets, 3);
  assert.equal(report.bundledTokenShare, 1);
  assert.ok(report.bundles[0]?.reasons.includes("shared funding source"));
});

test("does not flag wallets separated in time", () => {
  const report = detectBundles([
    buy("a", 100, 1, 1_000n),
    buy("b", 500, 1, 1_000n),
  ]);
  assert.equal(report.bundles.length, 0);
  assert.equal(report.score, 0);
});

test("reports same-slot adjacency even without funding evidence", () => {
  const report = detectBundles([
    buy("a", 100, 10, 500n),
    buy("b", 100, 12, 500n),
  ]);
  assert.equal(report.bundles.length, 1);
  assert.equal(report.bundles[0]?.confidence, "medium");
});

test("measures bundled share of total tokens", () => {
  const report = detectBundles([
    buy("a", 100, 1, 500n, "f"),
    buy("b", 100, 2, 500n, "f"),
    buy("c", 900, 1, 1_000n),
  ]);
  assert.equal(report.bundledWallets, 2);
  assert.equal(report.bundledTokenShare, 0.5);
  assert.ok(report.score > 0 && report.score <= 100);
});

test("does not treat repeated buys from one wallet as a bundle", () => {
  for (const funder of [undefined, "f"]) {
    const report = detectBundles([
      buy("a", 100, 1, 100n, funder),
      buy("a", 100, 2, 200n, funder),
    ]);
    assert.deepEqual(report, {
      bundles: [],
      bundledWallets: 0,
      bundledTokenShare: 0,
      largestBundle: 0,
      score: 0,
      buysExamined: 2,
      withoutFunder: funder === undefined ? 2 : 0,
    });
  }
});

test("counts distinct wallets while retaining every buy in a qualifying run", () => {
  for (const funder of [undefined, "f"]) {
    const report = detectBundles([
      buy("a", 100, 1, 100n, funder),
      buy("b", 100, 2, 200n, funder),
      buy("a", 100, 3, 300n, funder),
      buy("b", 100, 4, 400n, funder),
      buy("c", 900, 1, 1_000n),
    ]);
    assert.equal(report.bundles.length, 1);
    assert.deepEqual(report.bundles[0]?.wallets, ["a", "b"]);
    assert.equal(report.bundles[0]?.tokens, 1_000n);
    assert.equal(report.bundles[0]?.sol, 100n);
    assert.deepEqual(
      report.bundles[0]?.reasons,
      funder === undefined ? ["same slot"] : ["shared funding source", "same slot"],
    );
    assert.equal(report.bundledWallets, 2);
    assert.equal(report.bundledTokenShare, 0.5);
    assert.equal(report.largestBundle, 2);
    assert.equal(report.score, 41);
  }
});

test("applies a custom minimum to distinct wallets, not buys", () => {
  for (const funder of [undefined, "f"]) {
    const buys = [
      buy("a", 100, 1, 100n, funder),
      buy("b", 100, 2, 100n, funder),
      buy("a", 100, 3, 100n, funder),
    ];
    assert.equal(detectBundles(buys, { minWallets: 3 }).bundles.length, 0);
    const report = detectBundles([...buys, buy("c", 100, 4, 100n, funder)], { minWallets: 3 });
    assert.deepEqual(report.bundles[0]?.wallets, ["a", "b", "c"]);
    assert.ok(report.bundles[0]?.reasons.includes("3 wallets"));
    assert.equal(report.largestBundle, 3);
  }
});

test("does not claim a wallet again in a later disjoint run", () => {
  for (const funder of [undefined, "f"]) {
    const report = detectBundles([
      buy("a", 100, 1, 100n, funder),
      buy("b", 100, 2, 100n, funder),
      buy("a", 102, 1, 100n, funder),
      buy("c", 102, 2, 100n, funder),
      buy("d", 102, 3, 100n, funder),
    ]);
    assert.deepEqual(report.bundles.map((bundle) => bundle.wallets), [["a", "b"], ["c", "d"]]);
    assert.deepEqual(report.bundles.map((bundle) => bundle.tokens), [200n, 200n]);
    assert.equal(report.bundledWallets, 4);
    assert.equal(report.bundledTokenShare, 0.8);
    assert.equal(report.largestBundle, 2);
  }
});

test("a previously claimed wallet does not split a later shared-funder run", () => {
  const report = detectBundles([
    buy("a", 100, 1, 100n, "f"),
    buy("b", 100, 2, 100n, "f"),
    buy("c", 102, 1, 100n, "f"),
    buy("a", 102, 2, 100n, "f"),
    buy("d", 103, 1, 100n, "f"),
  ]);
  assert.deepEqual(report.bundles.map((bundle) => bundle.wallets), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(report.bundles.map((bundle) => bundle.tokens), [200n, 200n]);
  assert.deepEqual(report.bundles[1]?.reasons, ["shared funding source", "adjacent slots"]);
  assert.equal(report.bundledWallets, 4);
  assert.equal(report.bundledTokenShare, 0.8);
});

test("AUD-123: same-funder history reports its observed slot range", () => {
  const history = Array.from({ length: 160_000 }, (_, i) => buy("owner-" + i, 10 + Math.floor(i / 500), i % 500, 10n, "funder"));
  const report = detectBundles(history);
  assert.equal(report.bundledWallets, history.length);
  assert.equal(report.bundles[0]?.firstSlot, 10);
  assert.equal(report.bundles[0]?.lastSlot, 329);
  assert.equal(report.bundles[0]?.tokens, 1_600_000n);
});
