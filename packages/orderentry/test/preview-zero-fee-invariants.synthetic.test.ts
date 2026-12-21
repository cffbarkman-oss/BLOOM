import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  FeePreviewError, OrderEntryError, feePreview, preview,
  type CostAmount, type FeePreviewInput, type FeePreviewRefusal, type Quote, type VenueFeeInput,
} from "../src/index.js";

const observed = (units: bigint) => ({ status: "observed", units } as const);

function venue(cost: CostAmount, asset = "lamports"): VenueFeeInput {
  return { label: "Venue fee", recipient: "pool", asset, cost, source: "synthetic route" };
}

function fees(overrides: Partial<FeePreviewInput> = {}): FeePreviewInput {
  return {
    cluster: "devnet",
    barkFee: { bps: 0n, asset: "lamports", source: "synthetic profile" },
    venueFees: [venue(observed(7n))],
    networkFee: observed(11n),
    priorityFee: observed(3n),
    rentDeposit: observed(13n),
    transactionSource: "synthetic message",
    ...overrides,
  };
}

function expectRefusal(input: FeePreviewInput, reason: FeePreviewRefusal) {
  assert.throws(() => feePreview(input), (error: unknown) =>
    error instanceof FeePreviewError && error.reason === reason);
}

test("Bark refuses positive and negative bigint rates", () => {
  for (const bps of [1n, -1n, 10_000n, 1n << 64n, -(1n << 64n)]) {
    expectRefusal(fees({ barkFee: { ...fees().barkFee, bps } }), "bark-fee-not-zero");
  }
});

test("Bark refuses missing rates and coercible zeroes", () => {
  for (const bps of [undefined, null, false, 0, "0", 0.1, Object(0n), { valueOf: () => 0n }]) {
    const barkFee = { ...fees().barkFee, bps } as FeePreviewInput["barkFee"];
    expectRefusal(fees({ barkFee }), "invalid-input");
  }
});

test("Bark shares require known zero even behind disguised venue names", () => {
  for (const identity of [{ recipient: "Ｂa\u200DrK treasury" }, { label: "Partner bA\u200Brk share" }]) {
    for (const cost of [observed(1n), { status: "unknown", reason: "unreported" },
      { status: "unavailable", reason: "offline" }] as const) {
      expectRefusal(fees({ venueFees: [{ ...venue(cost), ...identity }] }), "bark-fee-not-zero");
    }
    const result = feePreview(fees({ venueFees: [{ ...venue(observed(0n)), ...identity }] }));
    assert.deepEqual(result.total, { complete: true, byAsset: [{ asset: "lamports", units: 24n }] });
  }
});

test("cluster allowlist rejects lookalikes and absent values", () => {
  for (const cluster of ["mainnet-beta", "testnet", "DEVNET", "localnet ", "", null, undefined, ["devnet"]]) {
    expectRefusal(fees({ cluster: cluster as FeePreviewInput["cluster"] }), "cluster-not-allowed");
  }
});

test("empty routes and malformed costs cannot imply free execution", () => {
  expectRefusal(fees({ venueFees: [] }), "invalid-input");
  for (const invalid of [observed(-1n), { status: "configured", units: 0 }, { status: "observed" },
    { status: "unknown", reason: " " }, { status: "unavailable" }, { status: "estimated", units: 0n }]) {
    const cost = invalid as CostAmount;
    expectRefusal(fees({ venueFees: [venue(cost)] }), "invalid-input");
    expectRefusal(fees({ networkFee: cost }), "invalid-input");
    expectRefusal(fees({ priorityFee: cost }), "invalid-input");
    expectRefusal(fees({ rentDeposit: cost }), "invalid-input");
  }
});

test("one excess priority lamport fails even above safe integer precision", () => {
  const network = 1n << 53n;
  expectRefusal(fees({ networkFee: observed(network), priorityFee: observed(network + 1n) }),
    "inconsistent-network-fee");
});

function checkTotal(cluster: FeePreviewInput["cluster"], pool: bigint, base: bigint, priority: bigint, rent: bigint) {
  const network = base + priority;
  const result = feePreview(fees({
    cluster,
    venueFees: [venue(observed(pool))],
    networkFee: observed(network),
    priorityFee: observed(priority),
    rentDeposit: observed(rent),
  }));
  assert.equal(result.cluster, cluster);
  assert.equal(result.barkFeeBps, 0n);
  assert.deepEqual(result.rows.map(({ label, cost, counted }) => [label, cost, counted]), [
    ["Bark fee", { status: "configured", units: 0n }, "in-total"],
    ["Venue fee", observed(pool), "in-total"],
    ["Network fee", observed(network), "in-total"],
    ["Priority fee", observed(priority), "within-network-fee"],
    ["Rent deposit", observed(rent), "in-total"],
  ]);
  // Start from disjoint charges, independent of the returned rows.
  const units = pool + base + priority + rent;
  assert.deepEqual(result.total, { complete: true, byAsset: [{ asset: "lamports", units }] });
  assert.equal(result.sentence,
    `all-in cost: Bark fee 0 lamports (0 bps); Venue fee ${pool} lamports; ` +
    `Network fee ${network} lamports, including Priority fee ${priority} lamports; ` +
    `Rent deposit ${rent} lamports; total ${units} lamports`);
}

test("all-in cost counts each seeded charge exactly once", () => {
  const amount = fc.bigInt({ min: 0n, max: (1n << 62n) - 1n });
  fc.assert(fc.property(amount, amount, amount, amount, (pool, base, priority, rent) => {
    checkTotal("devnet", pool, base, priority, rent);
    checkTotal("localnet", pool, base, priority, rent);
  }), { seed: 70501, numRuns: 128 });
});

test("venue and priority boundaries conserve individual lamports", async (t) => {
  for (const pool of [0n, 1n, (1n << 53n) + 1n]) {
    for (const [base, priority] of [[0n, 0n], [5_000n, 0n], [0n, 1n], [1n, 5_000n]]) {
      await t.test(`pool=${pool} base=${base} priority=${priority}`, () => {
        checkTotal("devnet", pool, base, priority, 0n);
      });
    }
  }
});

test("repeated mint fees stay separate from native costs", () => {
  const result = feePreview(fees({
    barkFee: { ...fees().barkFee, asset: "synthetic-A" },
    venueFees: [
      venue(observed(1n << 53n), "synthetic-A"),
      venue(observed(17n), "synthetic-B"),
      { ...venue({ status: "configured", units: 1n }, "synthetic-A"), label: "Creator fee" },
      venue(observed(7n)),
    ],
  }));
  assert.deepEqual(result.total, { complete: true, byAsset: [
    { asset: "synthetic-A", units: 9_007_199_254_740_993n },
    { asset: "synthetic-B", units: 17n },
    { asset: "lamports", units: 31n },
  ] });
  assert.match(result.sentence, /; total 9007199254740993 synthetic-A and 17 synthetic-B and 31 lamports$/);
});

test("each missing cost preserves its status and only a lower bound", () => {
  for (const status of ["unknown", "unavailable"] as const) {
    const reason = status === "unknown" ? "unresolved" : "no data source";
    const cost = { status, reason };
    for (const [label, overrides, units] of [
      ["Venue fee", { venueFees: [venue(cost)] }, 24n],
      ["Network fee", { networkFee: cost }, 20n],
      ["Priority fee", { priorityFee: cost }, 31n],
      ["Rent deposit", { rentDeposit: cost }, 18n],
    ] as const) {
      const result = feePreview(fees(overrides));
      assert.deepEqual(result.rows.find(row => row.label === label)?.cost, { status, reason });
      assert.deepEqual(result.total, {
        complete: false, missing: [{ label, status, reason }], atLeast: [{ asset: "lamports", units }],
      });
      assert.ok(result.sentence.includes(`${label} ${status} (${reason})`));
      assert.ok(result.sentence.endsWith(`total incomplete (${label} ${status}), at least ${units} lamports`));
    }
  }
});

test("mixed missing costs retain every reason across assets", () => {
  const result = feePreview(fees({
    venueFees: [
      venue({ status: "unknown", reason: "unreported" }, "synthetic-A"),
      venue(observed(19n), "synthetic-A"),
    ],
    priorityFee: { status: "unavailable", reason: "no budget" },
    rentDeposit: { status: "unknown", reason: "size missing" },
  }));
  assert.deepEqual(result.total, {
    complete: false,
    missing: [
      { label: "Venue fee", status: "unknown", reason: "unreported" },
      { label: "Priority fee", status: "unavailable", reason: "no budget" },
      { label: "Rent deposit", status: "unknown", reason: "size missing" },
    ],
    atLeast: [{ asset: "lamports", units: 11n }, { asset: "synthetic-A", units: 19n }],
  });
});

const quote: Quote = {
  requestId: "synthetic-order", expectedOut: 10_000_000_000_000_001n, minOut: 9_999_000_000_000_000n,
  totalLamports: 9_007_199_254_740_993n, lastValidBlockHeight: 100n, quotedAt: 1,
};

test("preview preserves wallet units and rounds just above one basis point", () => {
  assert.deepEqual(preview(quote, quote.expectedOut), {
    expectedOut: 10_000_000_000_000_001n, minOut: 9_999_000_000_000_000n,
    slippageBps: 2, totalLamports: 9_007_199_254_740_993n,
    sentence: "receive about 10000000000000001, at least 9999000000000000 " +
      "(up to 2 bps of slippage); wallet needs 9007199254740993 lamports",
  });
});

test("slippage uses the original expectation and floors improvements at zero", () => {
  const exact = preview(quote, 10_000_000_000_000_000n);
  assert.equal(exact.slippageBps, 1);
  assert.equal(exact.expectedOut, 10_000_000_000_000_001n);
  assert.equal(preview(quote, quote.minOut).slippageBps, 0);
  assert.equal(preview(quote, quote.minOut - 1n).slippageBps, 0);
});

test("preview refuses nonpositive expectations and negative minimums", () => {
  for (const expected of [0n, -1n]) {
    assert.throws(() => preview(quote, expected), { name: OrderEntryError.name, message: "expected output must be positive" });
  }
  assert.throws(() => preview({ ...quote, minOut: -1n }, quote.expectedOut),
    { name: OrderEntryError.name, message: "minimum output cannot be negative" });
});
