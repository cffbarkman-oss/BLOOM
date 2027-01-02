import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraduationProgressView, GRADUATION_STALE_AFTER_SLOTS } from "@bark/curve";
import type { CurveParams, CurveState, GraduationLaunch, GraduationReading } from "@bark/curve";
import { sellProgressLabel } from "../src/sell-progress-label.js";
import type { SellProgressDoubt, SellProgressInput, SellProgressLabel } from "../src/sell-progress-label.js";

// Synthetic fixture. Only the sale inventory and the quote target matter here.
const TARGET = 25_000_000_000_000n;
const FOR_SALE = 800_000_000_000_000n;
const params: CurveParams = {
  maxSupply: 1_000_000_000_000_000n, saleInventory: FOR_SALE, teamTokens: 0n,
  netPoolTokens: 200_000_000_000_000n, grossPoolTokens: 200_000_000_000_000n, netQuoteTarget: TARGET,
  tokenDecimals: 6, quoteAsset: { assetId: "synthetic-quote", decimals: 9 },
  openingPrice: { numerator: 1n, denominator: 128n }, terminalPrice: { numerator: 1n, denominator: 8n },
  feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
};
const launch: GraduationLaunch = { network: "devnet", mint: "Mint" + "1".repeat(40), curve: "Curve" + "1".repeat(39), params };
const OTHER_MINT = "Other" + "1".repeat(39);
const OTHER_CURVE = "Next" + "1".repeat(40);
const SLOT = 534_224_955;

const RESERVES: CurveState = {
  tokensSold: 533_333_333_333_333n, virtualTokenReserve: 533_333_333_333_334n,
  virtualQuoteReserve: 16_666_666_666_667n, actualQuoteReserve: 8_333_333_333_334n,
};
const COMPLETE: CurveState = { ...RESERVES, tokensSold: FOR_SALE - 7n, actualQuoteReserve: TARGET + 3n };
/** What a migration leaves behind. */
const DRAINED: CurveState = { ...RESERVES, tokensSold: 0n, actualQuoteReserve: 0n };

/** The fields of a `MarketSellPreview` of @bark/launch. */
const preview = {
  network: "devnet", side: "sell", requestId: "sell-1", tokenMint: launch.mint, quoteMint: "Quote" + "1".repeat(39),
  amount: "400000000000000", barkFeeBps: 0, previewedAt: 1_798_761_600,
  quote: {
    state: "observed", quoteId: "quote-1", expectedOutput: "6000000000000", worstOutput: "5900000000000",
    quotedAt: 1_798_761_590, expiresAt: 1_798_761_615,
  },
} as const;

function read(change: Partial<GraduationReading> = {}): GraduationReading {
  return {
    network: launch.network, mint: launch.mint, curve: launch.curve, slot: SLOT,
    commitment: "finalized", status: "funding", reserves: RESERVES, ...change,
  };
}

/** `unknown` lets a test pass what no typed caller could. */
function label(reading: unknown, change: Record<string, unknown> = {}): SellProgressLabel {
  return sellProgressLabel({ preview, launch, reading, asOfSlot: SLOT + 10, ...change } as unknown as SellProgressInput);
}

/** Unknown carries its reason, and nothing that reads as progress or as another state. */
function assertUnknown(got: SellProgressLabel, reason: SellProgressDoubt, context = ""): void {
  assert.deepEqual([got.state, got.curveState, got.progressBps, got.reason], ["unknown", "unknown", null, reason], context);
  assert.match(got.text, /^Unknown: [a-z ,']+\.$/, context);
}

/** The percentage in a text, in hundredths of a percent, and whether the text marks it as cut. */
function shownPercent(text: string): { readonly hundredths: bigint; readonly cut: boolean } {
  const match = /^In progress: (over |less than )?(\d+)(?:\.(\d{1,2}))?% of the graduation target raised\. /.exec(text);
  assert.ok(match, text);
  const [, mark, whole, fraction = ""] = match;
  const hundredths = BigInt(String(whole) + fraction.padEnd(2, "0"));
  if (mark !== "less than ") return { hundredths, cut: mark !== undefined };
  assert.equal(hundredths, 1n, text);
  return { hundredths: 0n, cut: true };
}

test("observed reserves give an in-progress label with the exact progress", () => {
  assert.deepEqual(label(read()), {
    network: "devnet", tokenMint: launch.mint, curve: launch.curve, dataLabel: "devnet-scaled: not Config A",
    readingSlot: SLOT, ageSlots: 10, state: "in-progress", curveState: "funding", progressBps: 3_333, reason: null,
    text: "In progress: over 33.33% of the graduation target raised. The curve is still open.",
  });
  const local = { launch: { ...launch, network: "localnet" }, preview: { ...preview, network: "localnet" } };
  const got = label(read({ network: "localnet" }), local);
  assert.deepEqual([got.state, got.network, got.dataLabel], ["in-progress", "localnet", "localnet: synthetic"]);
});

test("progress never runs ahead of the observed reserves, at any amount", () => {
  const at = (raised: bigint, target: bigint) =>
    label(read({ reserves: { ...RESERVES, actualQuoteReserve: raised } }), { launch: { ...launch, params: { ...params, netQuoteTarget: target } } });
  const check = (raised: bigint, target: bigint) => {
    const got = at(raised, target);
    const context = raised + " of " + target;
    assert.equal(got.state, "in-progress", context);
    const { hundredths, cut } = shownPercent(got.text);
    assert.equal(BigInt(got.progressBps), hundredths, context);
    // The shown step is reached, and the next one is not. Anything between the two is marked as cut.
    assert.ok(hundredths * target <= raised * 10_000n, "ahead of the reserves: " + context);
    assert.ok((hundredths + 1n) * target > raised * 10_000n, "behind the reserves: " + context);
    assert.equal(cut, hundredths * target !== raised * 10_000n, context);
  };
  for (const target of [1n, 3n, 7n, 9_999n, 10_001n]) for (let raised = 0n; raised <= target; raised += 1n + target / 500n) check(raised, target);
  // Every basis point that a label can show.
  for (let raised = 0n; raised <= 10_000n; raised += 1n) check(raised, 10_000n);
  // A double cannot tell these amounts from the target.
  for (const target of [TARGET, 2n ** 60n + 1n, 2n ** 64n - 1n]) for (const raised of [0n, 1n, target / 2n, target - 1n, target]) check(raised, target);

  const words = (raised: bigint) => at(raised, TARGET).text.replace(/^In progress: (.*) of the graduation .*$/, "$1");
  assert.deepEqual([0n, 1n, TARGET / 2n, TARGET - 1n, TARGET].map(words), ["0%", "less than 0.01%", "50%", "over 99.99%", "100%"]);
});

test("the sell in the preview does not count as progress", () => {
  const plain = label(read());
  for (const amount of ["1", "800000000000000", null]) assert.deepEqual(label(read(), { preview: { ...preview, amount } }), plain);
});

test("a newer reading after sells shows the lower progress", () => {
  const after = { ...RESERVES, tokensSold: 200_000_000_000_000n, actualQuoteReserve: 2_500_000_000_000n };
  const labels = [read(), read({ slot: SLOT + 5, reserves: after })].map(reading => label(reading));
  assert.deepEqual(labels.map(({ readingSlot, progressBps }) => [readingSlot, progressBps]), [[SLOT, 3_333], [SLOT + 5, 1_000]]);
});

test("unknown reserves are unknown and never 0 percent", () => {
  for (const status of ["funding", "awaiting-migration", "migrated"] as const) {
    const whole = status === "funding" ? RESERVES : COMPLETE;
    for (const field of Object.keys(whole)) {
      for (const missing of [null, undefined]) {
        assertUnknown(label({ ...read({ status }), reserves: { ...whole, [field]: missing } }), "partial-reading", status + " " + field);
      }
    }
    for (const reserves of [null, undefined, {}]) assertUnknown(label({ ...read({ status }), reserves }), "partial-reading", status);
  }
  for (const reading of [null, undefined]) {
    const got = label(reading);
    assertUnknown(got, "no-reading");
    assert.deepEqual([got.tokenMint, got.readingSlot, got.ageSlots], [launch.mint, null, null]);
  }
  // Observed as zero is another thing.
  const empty = label(read({ reserves: DRAINED }));
  assert.deepEqual([empty.state, empty.progressBps], ["in-progress", 0]);
});

test("a migrated curve is labelled graduated and never as still on the curve", () => {
  for (const reserves of [DRAINED, COMPLETE]) {
    for (const asOfSlot of [SLOT, SLOT + 1_000_000, null]) {
      assert.deepEqual(label(read({ status: "migrated", reserves }), { asOfSlot }), {
        network: "devnet", tokenMint: launch.mint, curve: launch.curve, dataLabel: "devnet-scaled: not Config A",
        readingSlot: SLOT, ageSlots: asOfSlot === null ? null : asOfSlot - SLOT,
        state: "graduated", curveState: "graduated", progressBps: null, reason: null,
        text: "Graduated: the curve has migrated into its pool.",
      });
    }
  }
});

test("a complete curve is not graduated before it migrates, and not open either", () => {
  const got = label(read({ status: "awaiting-migration", reserves: COMPLETE }));
  assert.deepEqual([got.state, got.curveState, got.progressBps, got.text], ["in-progress", "awaiting-migration", 10_000,
    "In progress: 100% of the graduation target raised. The curve is complete, but it has not migrated yet."]);
  // A curve can sell out one unit below its target. The missing unit is not rounded away.
  const soldOut = { ...COMPLETE, tokensSold: FOR_SALE, actualQuoteReserve: TARGET - 1n };
  const short = label(read({ status: "awaiting-migration", reserves: soldOut }));
  assert.deepEqual([short.state, short.progressBps, short.text], ["in-progress", 9_999,
    "In progress: over 99.99% of the graduation target raised. The curve is complete, but it has not migrated yet."]);
});

test("an open curve at its target is still open, not graduated", () => {
  const got = label(read({ reserves: { ...RESERVES, actualQuoteReserve: TARGET } }));
  assert.deepEqual([got.state, got.curveState, got.progressBps, got.text],
    ["in-progress", "funding", 10_000, "In progress: 100% of the graduation target raised. The curve is still open."]);
});

test("a preview of another token, network or side gets no label of this launch", () => {
  const cases: readonly [unknown, SellProgressDoubt][] = [
    [{ ...preview, tokenMint: OTHER_MINT }, "other-launch"],
    [{ ...preview, tokenMint: launch.curve }, "other-launch"],
    [{ ...preview, tokenMint: undefined }, "other-launch"],
    [{ ...preview, tokenMint: [launch.mint] }, "other-launch"],
    [{ ...preview, network: "localnet" }, "other-launch"],
    [{ ...preview, network: "mainnet-beta" }, "other-launch"],
    [{ ...preview, side: "buy" }, "not-a-sell"],
    [{ ...preview, side: undefined }, "not-a-sell"],
    [Object.create(preview), "not-a-sell"],
    [null, "malformed-input"],
    [undefined, "malformed-input"],
  ];
  for (const reading of [read(), read({ status: "migrated", reserves: DRAINED }), null]) {
    for (const [other, reason] of cases) {
      const got = label(reading, { preview: other });
      assertUnknown(got, reason, JSON.stringify(other));
      assert.deepEqual([got.network, got.tokenMint, got.curve, got.dataLabel, got.readingSlot, got.ageSlots], [null, null, null, null, null, null]);
    }
  }
});

test("another network and an unnamed launch are refused", () => {
  for (const network of ["mainnet-beta", "mainnet", "testnet", undefined]) {
    assertUnknown(label(read(), { launch: { ...launch, network }, preview: { ...preview, network } }), "network-not-allowed");
  }
  for (const mint of ["", "short", undefined]) {
    assertUnknown(label(read(), { launch: { ...launch, mint }, preview: { ...preview, tokenMint: mint } }), "launch-malformed");
  }
});

test("every label equals the state of this very curve", () => {
  const seen = new Set<string>();
  const other = { network: "localnet", mint: OTHER_MINT, curve: OTHER_CURVE };
  for (const status of ["funding", "awaiting-migration", "migrated", "unknown"] as const) {
    for (const commitment of ["processed", "confirmed", "finalized"] as const) {
      for (const swapped of [null, "network", "mint", "curve"] as const) {
        for (const whole of [true, false]) {
          for (const age of [0, GRADUATION_STALE_AFTER_SLOTS, GRADUATION_STALE_AFTER_SLOTS + 1]) {
            const reserves = !whole ? null : status === "funding" ? RESERVES : COMPLETE;
            const reading = { ...read({ status, commitment, reserves }), ...(swapped && { [swapped]: other[swapped] }) };
            const got = label(reading, { asOfSlot: SLOT + age });
            const context = [status, commitment, swapped, whole, age].join(" ");
            const trusted = commitment === "finalized" && swapped === null && whole && status !== "unknown";
            const expected = trusted && status === "migrated" ? "graduated"
              : trusted && age <= GRADUATION_STALE_AFTER_SLOTS ? status : "unknown";
            assert.equal(got.curveState, expected, context);
            assert.equal(got.state, expected === "graduated" || expected === "unknown" ? expected : "in-progress", context);
            assert.equal(got.progressBps !== null, got.state === "in-progress", context);
            assert.equal(got.text.split(":")[0], { "in-progress": "In progress", graduated: "Graduated", unknown: "Unknown" }[got.state], context);
            const view = buildGraduationProgressView({ launch, reading, asOfSlot: SLOT + age });
            assert.ok(view.ok);
            assert.deepEqual([got.curveState, got.reason, got.progressBps, got.readingSlot, got.ageSlots],
              [view.state, view.reason, view.raise?.bps ?? null, view.readingSlot, view.ageSlots], context);
            seen.add(got.curveState);
          }
        }
      }
    }
  }
  assert.equal(seen.size, 4);
});

test("each doubt has its own text", () => {
  const cases: Readonly<Record<SellProgressDoubt, SellProgressLabel>> = {
    "malformed-input": sellProgressLabel(null as unknown as SellProgressInput),
    "not-a-sell": label(read(), { preview: { ...preview, side: "buy" } }),
    "other-launch": label(read(), { preview: { ...preview, tokenMint: OTHER_MINT } }),
    "network-not-allowed": label(read(), { launch: { ...launch, network: "mainnet-beta" } }),
    "launch-malformed": label(read(), { launch: { ...launch, curve: launch.mint } }),
    "no-reading": label(null),
    "malformed-reading": label(read({ reserves: { ...RESERVES, actualQuoteReserve: -1n } })),
    "other-entity": label(read({ curve: OTHER_CURVE })),
    "not-finalized": label(read({ commitment: "confirmed" })),
    "status-unknown": label(read({ status: "unknown" })),
    "partial-reading": label(read({ reserves: null })),
    "age-unknown": label(read(), { asOfSlot: SLOT - 1 }),
    "stale-reading": label(read(), { asOfSlot: SLOT + GRADUATION_STALE_AFTER_SLOTS + 1 }),
    "targets-unknown": label(read(), { launch: { ...launch, params: { ...params, netQuoteTarget: 0n } } }),
    "contradictory-reading": label(read({ reserves: { ...RESERVES, tokensSold: FOR_SALE + 1n } })),
  };
  for (const [reason, got] of Object.entries(cases)) assertUnknown(got, reason as SellProgressDoubt, reason);
  assert.equal(new Set(Object.values(cases).map(got => got.text)).size, 15);
  assert.equal(cases["stale-reading"].text, "Unknown: the curve reading is stale.");
});

test("a replay gives the same labels in any order, and an old reading cannot reopen the curve", () => {
  const steps = [
    [read(), "funding"],
    [read({ slot: SLOT + 100, status: "awaiting-migration", reserves: COMPLETE }), "awaiting-migration"],
    [read({ slot: SLOT + 200, status: "migrated", reserves: DRAINED }), "graduated"],
  ] as const;
  const show = (reading: GraduationReading) => label(reading, { asOfSlot: reading.slot });
  const forward = steps.map(([reading]) => show(reading));
  assert.deepEqual(forward.map(got => got.curveState), steps.map(([, state]) => state));
  assert.deepEqual([...steps].reverse().map(([reading]) => show(reading)).reverse(), forward);
  assertUnknown(label(steps[0][0], { asOfSlot: SLOT + 200 }), "stale-reading");
});

test("hostile input never throws, and every field is read once", () => {
  const throwing = new Proxy({}, { get() { throw new Error("trap"); }, ownKeys() { throw new Error("trap"); } });
  for (const input of [null, undefined, throwing, { preview: throwing }, { preview, get reading() { throw new Error("trap"); } }]) {
    assertUnknown(sellProgressLabel(input as unknown as SellProgressInput), "malformed-input");
  }
  for (const input of [7, {}, []]) assertUnknown(sellProgressLabel(input as unknown as SellProgressInput), "malformed-input");
  assertUnknown(label(read(), { launch: throwing }), "network-not-allowed");
  assertUnknown(label(throwing), "malformed-reading");

  // Each getter tells the truth once. A second read names another token, a full raise or a graduated curve.
  const reads: string[] = [];
  const once = (name: string, first: unknown, later: unknown): PropertyDescriptor => ({
    enumerable: true, get: () => reads.push(name) && reads.filter(item => item === name).length === 1 ? first : later,
  });
  const reserves = Object.defineProperty({ ...RESERVES }, "actualQuoteReserve", once("raised", 5n, TARGET));
  const input = Object.defineProperties({}, {
    preview: once("preview", Object.defineProperties({ ...preview }, {
      network: once("network", "devnet", "mainnet-beta"), side: once("side", "sell", "buy"),
      tokenMint: once("tokenMint", launch.mint, OTHER_MINT),
    }), null),
    launch: once("launch", launch, null),
    reading: once("reading", Object.defineProperty({ ...read(), reserves }, "status", once("status", "funding", "migrated")), null),
    asOfSlot: once("asOfSlot", SLOT, null),
  }) as SellProgressInput;
  const got = sellProgressLabel(input);
  assert.deepEqual([got.state, got.tokenMint, got.text],
    ["in-progress", launch.mint, "In progress: less than 0.01% of the graduation target raised. The curve is still open."]);
  assert.deepEqual([...reads].sort(), ["asOfSlot", "launch", "network", "preview", "raised", "reading", "side", "status", "tokenMint"]);
});

test("the label is frozen data: nothing is sent, asked or changed", t => {
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("no network"); });
  const engine = { graduationThreshold: t.mock.fn(() => 1n) };
  const reading = read();
  const before = structuredClone({ preview, launch, reading });
  const labels = [label(reading, { engine }), label(read({ status: "migrated", reserves: DRAINED }), { engine }), label(null, { engine })];
  assert.deepEqual(labels.map(got => got.state), ["in-progress", "graduated", "unknown"]);
  for (const got of labels) {
    assert.deepEqual(Object.keys(got).sort(), ["ageSlots", "curve", "curveState", "dataLabel", "network", "progressBps", "readingSlot", "reason",
      "state", "text", "tokenMint"]);
    // Flat and without bigints, so a host can send it as JSON as it is.
    assert.deepEqual(JSON.parse(JSON.stringify(got)), got);
    assert.ok(Object.isFrozen(got));
  }
  assert.equal(network.mock.callCount(), 0);
  assert.equal(engine.graduationThreshold.mock.callCount(), 0, "a label needs no estimate");
  assert.deepEqual({ preview, launch, reading }, before);
});
