import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { WalletClusterer } from "../src/clusters.js";

test("merges wallets transitively through funding", () => {
  const clusterer = new WalletClusterer();
  clusterer.addFunding({ wallet: "a", funder: "f", lamports: 1_000n });
  clusterer.addFunding({ wallet: "b", funder: "f", lamports: 2_000n });
  clusterer.addFunding({ wallet: "c", funder: "a", lamports: 3_000n });

  const clusters = clusterer.clusters();
  assert.equal(clusters.length, 1);
  assert.deepEqual(clusters[0]?.wallets, ["a", "b", "c", "f"]);
  assert.equal(clusters[0]?.totalLamports, 6_000n);
});

test("keeps unrelated wallets apart", () => {
  const clusterer = new WalletClusterer();
  clusterer.addFunding({ wallet: "a", funder: "f1" });
  clusterer.addFunding({ wallet: "b", funder: "f2" });
  assert.equal(clusterer.clusters().length, 2);
});

test("co-signers join the same cluster", () => {
  const clusterer = new WalletClusterer();
  clusterer.addCoSigners(["x", "y", "z"]);
  assert.equal(clusterer.clusterOf("x")?.wallets.length, 3);
});

test("cluster ids are stable and resolvable", () => {
  const clusterer = new WalletClusterer();
  clusterer.addFunding({ wallet: "a", funder: "f" });
  const root = clusterer.find("a");
  assert.equal(clusterer.find("f"), root);
  assert.equal(clusterer.clusterOf("a")?.id, root);
  assert.equal(clusterer.size, 2);
});

test("AUD-166: querying a cluster is a lookup, not evidence ingestion", () => {
  const clusterer = new WalletClusterer();
  clusterer.addCoSigners(["a", "b"]);
  const snapshot = clusterer.clusters();
  assert.equal(clusterer.clusterOf("c"), null);
  assert.equal(clusterer.find("d"), null);
  assert.equal(clusterer.size, 2);
  assert.deepEqual(clusterer.clusters(), snapshot);
  assert.deepEqual(clusterer.clusterOf("a"), snapshot[0]);
});

test("AUD-167: distinct transfer identities retain independent funding evidence", () => {
  const clusterer = new WalletClusterer();
  const edge = { wallet: "a", funder: "f", slot: 12, lamports: 100n };
  clusterer.addFunding({ ...edge, occurrenceId: "synthetic-transfer:1" });
  clusterer.addFunding({ ...edge, occurrenceId: "synthetic-transfer:2" });
  assert.equal(clusterer.clusterOf("a")?.totalLamports, 200n);
});

test("AUD-167: a conflicting occurrence identity does not change the evidence graph", () => {
  const clusterer = new WalletClusterer();
  const edge = { wallet: "a", funder: "f", slot: 12, lamports: 100n, occurrenceId: "synthetic-transfer:1" };
  clusterer.addFunding(edge);
  const snapshot = clusterer.clusters();
  assert.throws(() => clusterer.addFunding({ ...edge, wallet: "b" }), /conflicting funding occurrence/);
  assert.deepEqual(clusterer.clusters(), snapshot);
});

test("AUD-167: replayed funding observations are idempotent", () => {
  const observations = fc.array(fc.record({
    wallet: fc.constantFrom("a", "b", "c", "d"),
    funder: fc.constantFrom("f1", "f2", "f3"),
    slot: fc.integer({ min: 10, max: 20 }),
    lamports: fc.bigInt({ min: 1n, max: 1_000_000n }),
  }), { minLength: 1, maxLength: 50 });
  fc.assert(fc.property(observations, fc.integer({ min: 1, max: 5 }), (edges, repeats) => {
    for (const withIdentity of [false, true]) {
      const clusterer = new WalletClusterer();
      const funding = edges.map((edge, index) => withIdentity
        ? { ...edge, occurrenceId: "synthetic-transfer:" + index }
        : edge);
      for (const edge of funding) clusterer.addFunding(edge);
      const expected = clusterer.clusters();
      if (withIdentity) {
        assert.equal(expected.reduce((sum, cluster) => sum + cluster.totalLamports, 0n),
          edges.reduce((sum, edge) => sum + edge.lamports, 0n));
      }
      for (let round = 0; round < repeats; round++) {
        for (const edge of [...funding].reverse()) clusterer.addFunding({ ...edge });
      }
      assert.deepEqual(clusterer.clusters(), expected);
    }
  }));
});
