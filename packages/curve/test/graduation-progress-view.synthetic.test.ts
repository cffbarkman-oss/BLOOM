import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraduationProgressView, GRADUATION_STALE_AFTER_SLOTS, loadConfigurationA, StubCurveEngine } from "@bark/curve";
import type {
  CurveEngine, CurveParams, CurveState, GraduationDoubt, GraduationLaunch, GraduationProgressRequest,
  GraduationProgressView, GraduationReading,
} from "@bark/curve";
import { SyntheticCurveEngine } from "./fixtures/engine.synthetic.js";

// Synthetic fixture. This test chooses the decimals, because the real quote asset is still undecided (Q01).
const TOKEN = 10n ** 6n;
const QUOTE = 10n ** 9n;
const plan = loadConfigurationA();
const params: CurveParams = {
  maxSupply: BigInt(plan.maxSupply) * TOKEN,
  saleInventory: BigInt(plan.saleInventory) * TOKEN,
  teamTokens: BigInt(plan.teamTokens) * TOKEN,
  netPoolTokens: BigInt(plan.netPoolTokens) * TOKEN,
  grossPoolTokens: BigInt(plan.netPoolTokens) * TOKEN,
  netQuoteTarget: BigInt(plan.netQuoteEquivalent) * QUOTE,
  tokenDecimals: 6,
  quoteAsset: { assetId: "synthetic-quote", decimals: 9 },
  openingPrice: { numerator: 1n, denominator: 128n },
  terminalPrice: { numerator: 1n, denominator: 8n },
  feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
};
const TARGET = 25_000_000_000_000n;
const FOR_SALE = 800_000_000_000_000n;

/** The parts of a recorded M2 run that name its launch. */
const recording = {
  target: "devnet",
  launchFacts: { mint: "Mint" + "1".repeat(40), pool: "Curve" + "1".repeat(39) },
} as const;
const launch: GraduationLaunch = {
  network: recording.target, mint: recording.launchFacts.mint, curve: recording.launchFacts.pool, params,
};
const SLOT = 534_224_955;

const RESERVES: CurveState = {
  tokensSold: 533_333_333_333_333n,
  virtualTokenReserve: 533_333_333_333_334n,
  virtualQuoteReserve: 16_666_666_666_667n,
  actualQuoteReserve: 8_333_333_333_334n,
};
const COMPLETE: CurveState = { ...RESERVES, tokensSold: FOR_SALE - 7n, actualQuoteReserve: TARGET + 3n };
/** What a migration leaves behind. */
const DRAINED: CurveState = { ...RESERVES, tokensSold: 0n, actualQuoteReserve: 0n };
const FIELDS = ["tokensSold", "virtualTokenReserve", "virtualQuoteReserve", "actualQuoteReserve"] as const;

function read(change: Partial<GraduationReading> = {}): GraduationReading {
  return {
    network: launch.network, mint: launch.mint, curve: launch.curve, slot: SLOT,
    commitment: "finalized", status: "funding", reserves: RESERVES, ...change,
  };
}

/** `unknown` lets a test pass what no typed caller could. */
function build(reading: unknown, change: Record<string, unknown> = {}): GraduationProgressView {
  const request = { launch, reading, asOfSlot: SLOT + 10, ...change } as unknown as GraduationProgressRequest;
  const view = buildGraduationProgressView(request);
  assert.ok(view.ok, "the launch was refused");
  return view;
}

/** Unknown must carry its reason and nothing that reads as progress, zero included. */
function assertUnknown(view: GraduationProgressView, reason: GraduationDoubt, context = ""): void {
  assert.deepEqual([view.state, view.reason, view.raise, view.buyBudget], ["unknown", reason, null, null], context);
}

test("known reserves of a funding curve give the exact raise and the funding state", () => {
  assert.deepEqual(build(read()), {
    ok: true, label: "devnet-scaled: not Config A", network: "devnet", mint: launch.mint, curve: launch.curve,
    readingSlot: SLOT, ageSlots: 10, state: "funding", reason: null,
    raise: {
      basis: "quote-raised", ratio: { numerator: 8_333_333_333_334n, denominator: TARGET }, bps: 3_333,
      raisedUnits: 8_333_333_333_334n, targetUnits: TARGET, remainingUnits: 16_666_666_666_666n,
      tokensSold: 533_333_333_333_333n, tokensForSale: FOR_SALE,
    },
    buyBudget: { status: "unavailable", reason: "engine-pending" },
  });
  const local = build(read({ network: "localnet" }), { launch: { ...launch, network: "localnet" } });
  assert.deepEqual([local.network, local.label], ["localnet", "localnet: synthetic"]);
});

test("progress is exact at both ends of the raise and never rounds up", () => {
  const raiseAt = (actualQuoteReserve: bigint) => build(read({ reserves: { ...RESERVES, actualQuoteReserve } })).raise;
  const cases = [[0n, 0], [1n, 0], [2_499_999_999n, 0], [2_500_000_000n, 1], [TARGET / 2n, 5_000], [TARGET - 1n, 9_999]] as const;
  for (const [raised, bps] of cases) {
    const raise = raiseAt(raised);
    assert.deepEqual([raise?.ratio, raise?.bps], [{ numerator: raised, denominator: TARGET }, bps], String(raised));
    assert.equal(raise?.remainingUnits, TARGET - raised);
  }
  // Both amounts are above 2^53. A double cannot tell them apart.
  const wide = { ...launch, params: { ...params, netQuoteTarget: 2n ** 60n + 1n } };
  const view = build(read({ reserves: { ...RESERVES, actualQuoteReserve: 2n ** 60n } }), { launch: wide });
  assert.deepEqual([view.state, view.raise?.ratio, view.raise?.remainingUnits, view.raise?.bps],
    ["funding", { numerator: 2n ** 60n, denominator: 2n ** 60n + 1n }, 1n, 9_999]);
});

test("a completed curve shows its full raise but is never labelled graduated yet", () => {
  const view = build(read({ status: "awaiting-migration", reserves: COMPLETE }));
  assert.equal(view.state, "awaiting-migration");
  assert.equal(view.buyBudget, null);
  // The three units above the target stay visible, and they do not push the ratio past 1.
  assert.deepEqual(view.raise, {
    basis: "quote-raised", ratio: { numerator: TARGET, denominator: TARGET }, bps: 10_000,
    raisedUnits: TARGET + 3n, targetUnits: TARGET, remainingUnits: 0n,
    tokensSold: FOR_SALE - 7n, tokensForSale: FOR_SALE,
  });
  const exact = build(read({ status: "awaiting-migration", reserves: { ...COMPLETE, tokensSold: FOR_SALE, actualQuoteReserve: TARGET } }));
  assert.deepEqual([exact.state, exact.raise?.bps, exact.raise?.remainingUnits], ["awaiting-migration", 10_000, 0n]);
});

test("a sold-out curve one unit below its target awaits migration", () => {
  // Amounts of `launch_pool`, a finalized devnet account in the LaunchLab layout fixture of @bark/venues. It was
  // recorded after its migration. This reading is the step before, with the same amounts sold and raised.
  const sale = { ...launch, params: { ...params, saleInventory: 793_100_000_000_000n, netQuoteTarget: 2_000_000n } };
  const reserves: CurveState = {
    tokensSold: 793_100_000_000_000n, virtualTokenReserve: 279_925_711_305_415n,
    virtualQuoteReserve: 2_705_901n, actualQuoteReserve: 1_999_999n,
  };
  const view = build(read({ status: "awaiting-migration", reserves }), { launch: sale });
  assert.deepEqual([view.state, view.reason, view.buyBudget], ["awaiting-migration", null, null]);
  // The last unit stays visible as missing. It is not rounded away.
  assert.deepEqual(view.raise, {
    basis: "quote-raised", ratio: { numerator: 1_999_999n, denominator: 2_000_000n }, bps: 9_999,
    raisedUnits: 1_999_999n, targetUnits: 2_000_000n, remainingUnits: 1n,
    tokensSold: 793_100_000_000_000n, tokensForSale: 793_100_000_000_000n,
  });
  // The same amounts under an open status, or with a token left under a closed one, still contradict it.
  assertUnknown(build(read({ reserves }), { launch: sale }), "contradictory-reading");
  const unsold = { ...reserves, tokensSold: reserves.tokensSold - 1n };
  assertUnknown(build(read({ status: "awaiting-migration", reserves: unsold }), { launch: sale }), "contradictory-reading");
});

test("a curve at its target with tokens left is still open, and finishing it is never free", () => {
  // Vector `integer_quote_target_before_sale` in docs/frontier/curve-engine-and-final-fill.md: 5 of 6 tokens sold,
  // 8 of 8 raised, and 4 more needed for the last token.
  const toy = { ...launch, params: { ...params, saleInventory: 6n, netQuoteTarget: 8n } };
  const reserves: CurveState = { tokensSold: 5n, virtualTokenReserve: 4n, virtualQuoteReserve: 12n, actualQuoteReserve: 8n };
  const at = (budget: bigint) => build(read({ reserves }), { launch: toy, engine: { graduationThreshold: () => budget } });
  const view = at(4n);
  assert.deepEqual([view.state, view.reason, view.raise?.bps, view.raise?.remainingUnits], ["funding", null, 10_000, 0n]);
  assert.deepEqual(view.buyBudget, { status: "simulated", grossUnits: 4n });
  assert.deepEqual(at(0n).buyBudget, { status: "unavailable", reason: "engine-refused" });
});

test("a migrated curve is graduated and its drained reserves never read as zero progress", () => {
  for (const reserves of [DRAINED, COMPLETE]) {
    const view = build(read({ status: "migrated", reserves }));
    assert.deepEqual([view.state, view.reason, view.raise, view.buyBudget], ["graduated", null, null, null]);
  }
  // Final, so neither age nor a missing clock takes it back.
  const old = build(read({ status: "migrated", reserves: DRAINED }), { asOfSlot: SLOT + 1_000_000 });
  assert.deepEqual([old.state, old.ageSlots], ["graduated", 1_000_000]);
  const unclocked = build(read({ status: "migrated", reserves: DRAINED }), { asOfSlot: null });
  assert.deepEqual([unclocked.state, unclocked.readingSlot, unclocked.ageSlots], ["graduated", SLOT, null]);
});

test("missing or unknown reserves stay unknown under every status", () => {
  for (const status of ["funding", "awaiting-migration", "migrated"] as const) {
    const reserves = status === "funding" ? RESERVES : COMPLETE;
    for (const field of FIELDS) {
      const { [field]: _left, ...without } = reserves;
      for (const partial of [{ ...reserves, [field]: null }, { ...reserves, [field]: undefined }, without]) {
        assertUnknown(build(read({ status }), { reading: { ...read({ status }), reserves: partial } }), "partial-reading", status + " " + field);
      }
    }
    for (const reserves of [null, undefined, {}]) assertUnknown(build({ ...read({ status }), reserves }), "partial-reading", status);
  }
  for (const absent of [null, undefined]) {
    const view = build(absent);
    assertUnknown(view, "no-reading");
    assert.deepEqual([view.readingSlot, view.ageSlots], [null, null]);
  }
});

test("impossible reserves are malformed and never progress", () => {
  const over = 2n ** 64n;
  const cases: readonly [string, unknown][] = [
    ["tokensSold", -1n], ["tokensSold", over], ["tokensSold", 5], ["tokensSold", "5"],
    ["actualQuoteReserve", -1n], ["actualQuoteReserve", over], ["actualQuoteReserve", 8_333], ["actualQuoteReserve", Number.NaN],
    ["virtualTokenReserve", 0n], ["virtualTokenReserve", -1n], ["virtualTokenReserve", 1],
    ["virtualQuoteReserve", 0n], ["virtualQuoteReserve", -1n], ["virtualQuoteReserve", 1],
  ];
  for (const status of ["funding", "awaiting-migration", "migrated"]) {
    for (const [field, value] of cases) {
      const view = build({ ...read(), status, reserves: { ...RESERVES, [field]: value } });
      assertUnknown(view, "malformed-reading", status + " " + field + " " + String(value));
    }
  }
});

test("only a finalized, whole reading of this very curve can be labelled graduated", () => {
  const seen = new Set<string>();
  const other = { network: "localnet", mint: "Other" + "1".repeat(39), curve: "Next" + "1".repeat(40) };
  for (const status of ["funding", "awaiting-migration", "migrated", "unknown"] as const) {
    for (const commitment of ["processed", "confirmed", "finalized"] as const) {
      for (const swapped of [null, "network", "mint", "curve"] as const) {
        for (const whole of [true, false]) {
          for (const age of [0, GRADUATION_STALE_AFTER_SLOTS + 1]) {
            const reserves = !whole ? null : status === "funding" ? RESERVES : COMPLETE;
            const reading = { ...read({ status, commitment, reserves }), ...(swapped && { [swapped]: other[swapped] }) };
            const view = build(reading, { asOfSlot: SLOT + age });
            const trusted = commitment === "finalized" && swapped === null && whole && status !== "unknown";
            const expected = trusted && status === "migrated" ? "graduated" : trusted && age === 0 ? status : "unknown";
            assert.equal(view.state, expected, [status, commitment, swapped, whole, age].join(" "));
            assert.equal(view.raise !== null, expected === "funding" || expected === "awaiting-migration");
            assert.equal(view.reason === null, expected !== "unknown");
            seen.add(view.state);
          }
        }
      }
    }
  }
  assert.equal(seen.size, 4);
});

test("a doubtful reading names its reason", () => {
  assertUnknown(build(read({ mint: "Other" + "1".repeat(39) })), "other-entity");
  assertUnknown(build(read({ curve: "Next" + "1".repeat(40), status: "migrated" })), "other-entity");
  assertUnknown(build(read({ network: "mainnet-beta", status: "migrated" })), "other-entity");
  assertUnknown(build(read({ commitment: "confirmed", status: "migrated" })), "not-finalized");
  assertUnknown(build({ ...read(), commitment: undefined }), "not-finalized");
  assertUnknown(build(read({ status: "unknown" })), "status-unknown");
  // A venue word that this view does not know is not guessed at.
  for (const status of ["graduated", "Migrated", "", 2, null, undefined]) assertUnknown(build({ ...read(), status }), "status-unknown");
  for (const slot of [0, -1, 1.5, Number.NaN, 2 ** 53, String(SLOT), null]) assertUnknown(build({ ...read(), slot }), "malformed-reading");
  for (const name of ["network", "mint", "curve"]) assertUnknown(build({ ...read(), [name]: undefined }), "malformed-reading");
  for (const reading of [{}, [], "reading", 7, () => read()]) assertUnknown(build(reading), "malformed-reading");
});

test("an open or completed curve expires with its reading, at the exact slot", () => {
  assert.equal(GRADUATION_STALE_AFTER_SLOTS, 150);
  for (const [status, reserves] of [["funding", RESERVES], ["awaiting-migration", COMPLETE]] as const) {
    const reading = read({ status, reserves });
    assert.equal(build(reading, { asOfSlot: SLOT }).state, status);
    assert.equal(build(reading, { asOfSlot: SLOT + 150 }).state, status);
    const stale = build(reading, { asOfSlot: SLOT + 151 });
    assertUnknown(stale, "stale-reading");
    assert.deepEqual([stale.readingSlot, stale.ageSlots], [SLOT, 151]);
    // The host's newest slot is behind the reading, or it is not a slot.
    for (const asOfSlot of [SLOT - 1, 0, -1, SLOT + 0.5, Number.NaN, Infinity, String(SLOT), null, undefined]) {
      const view = build(reading, { asOfSlot });
      assertUnknown(view, "age-unknown", String(asOfSlot));
      assert.deepEqual([view.readingSlot, view.ageSlots], [SLOT, null]);
    }
  }
});

test("a replay shows each recorded step as it was, in any order and after a restart", () => {
  const steps = [
    [read({ slot: SLOT }), "funding"],
    [read({ slot: SLOT + 100, status: "awaiting-migration", reserves: COMPLETE }), "awaiting-migration"],
    [read({ slot: SLOT + 200, status: "migrated", reserves: DRAINED }), "graduated"],
  ] as const;
  const show = (reading: GraduationReading) => build(reading, { asOfSlot: reading.slot });
  const forward = steps.map(([reading]) => show(reading));
  assert.deepEqual(forward.map(view => view.state), steps.map(([, state]) => state));
  assert.deepEqual([...steps].reverse().map(([reading]) => show(reading)).reverse(), forward);
  // By the last step, the first reading is stale. It cannot reopen the curve.
  assertUnknown(build(steps[0][0], { asOfSlot: SLOT + 200 }), "stale-reading");
});

test("a status that its own reserves contradict is unknown", () => {
  const at = (status: GraduationReading["status"], tokensSold: bigint, actualQuoteReserve: bigint) =>
    build(read({ status, reserves: { ...RESERVES, tokensSold, actualQuoteReserve } }));
  assertUnknown(at("funding", FOR_SALE, TARGET - 1n), "contradictory-reading", "open and sold out");
  assertUnknown(at("funding", FOR_SALE + 1n, 0n), "contradictory-reading", "oversold");
  assertUnknown(at("awaiting-migration", FOR_SALE - 1n, TARGET - 1n), "contradictory-reading", "complete below both limits");
  assertUnknown(at("awaiting-migration", FOR_SALE + 1n, TARGET), "contradictory-reading", "complete and oversold");
  assert.equal(at("funding", FOR_SALE - 1n, TARGET - 1n).state, "funding");
  assert.equal(at("funding", FOR_SALE - 1n, TARGET).state, "funding");
  // One limit is enough to complete a curve.
  for (const [sold, raised] of [[FOR_SALE, TARGET], [FOR_SALE, TARGET - 1n], [FOR_SALE - 1n, TARGET]] as const) {
    assert.equal(at("awaiting-migration", sold, raised).state, "awaiting-migration", sold + " " + raised);
  }
});

test("planning values in whole units cannot stand in for the launch's own targets", () => {
  const whole = { ...params, saleInventory: BigInt(plan.saleInventory), netQuoteTarget: BigInt(plan.netQuoteEquivalent) };
  assertUnknown(build(read(), { launch: { ...launch, params: whole } }), "contradictory-reading");
  assertUnknown(build(read(), { launch: { ...launch, params: plan } }), "targets-unknown");
  for (const field of ["saleInventory", "netQuoteTarget"]) {
    for (const value of [0n, -1n, 2n ** 64n, 5, null, undefined]) {
      const view = build(read(), { launch: { ...launch, params: { ...params, [field]: value } } });
      assertUnknown(view, "targets-unknown", field + " " + String(value));
    }
  }
  assertUnknown(build(read(), { launch: { ...launch, params: null } }), "targets-unknown");
});

test("the buy budget is a labelled simulation of the curve engine", () => {
  const small = { ...launch, params: { ...params, saleInventory: 3n, netQuoteTarget: 3n } };
  const reserves = { ...RESERVES, tokensSold: 1n, actualQuoteReserve: 0n };
  const view = build(read({ reserves }), { launch: small, engine: new SyntheticCurveEngine() });
  assert.deepEqual([view.state, view.raise?.remainingUnits, view.buyBudget], ["funding", 3n, { status: "simulated", grossUnits: 3n }]);
  for (const engine of [undefined, new StubCurveEngine()]) {
    assert.deepEqual(build(read(), { engine }).buyBudget, { status: "unavailable", reason: "engine-pending" });
  }
  const missing = TARGET - RESERVES.actualQuoteReserve;
  const answer = (value: unknown) => build(read(), { engine: { graduationThreshold: () => value } });
  // Without fees, selling out the recorded LaunchLab curves costs a unit less than what is missing from the raise.
  for (const grossUnits of [missing, missing - 1n]) assert.deepEqual(answer(grossUnits).buyBudget, { status: "simulated", grossUnits });
  const plain = build(read()).raise;
  for (const value of [0n, -1n, 2n ** 64n, Number(missing), String(missing), null, undefined, Promise.resolve(missing)]) {
    const refused = answer(value);
    assert.deepEqual(refused.buyBudget, { status: "unavailable", reason: "engine-refused" }, String(value));
    assert.deepEqual([refused.state, refused.raise], ["funding", plain]);
  }
  // Only the shared error class means pending. A look-alike name does not count.
  const lookAlike = Object.assign(new Error("synthetic"), { name: "NotImplementedError" });
  for (const engine of [null, {}, 7, { graduationThreshold() { throw lookAlike; } }]) {
    assert.deepEqual(build(read(), { engine }).buyBudget, { status: "unavailable", reason: "engine-refused" });
  }
});

test("the view creates no transaction, sends nothing and asks for one estimate only", t => {
  const calls: string[] = [];
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("no network"); });
  const engine = new Proxy(new SyntheticCurveEngine() as CurveEngine, {
    get: (target, name) => {
      calls.push(String(name));
      return Reflect.get(target, name) as unknown;
    },
  });
  build(read(), { engine });
  assert.deepEqual(calls, ["graduationThreshold"]);
  const views = [
    build(read()),
    build(read({ status: "awaiting-migration", reserves: COMPLETE }), { engine }),
    build(read({ status: "migrated", reserves: DRAINED }), { engine }),
    build(null, { engine }),
  ];
  assert.deepEqual(calls, ["graduationThreshold"], "only a funding curve has a buy budget");
  assert.equal(network.mock.callCount(), 0);
  for (const view of views) {
    assert.deepEqual(Object.keys(view).sort(),
      ["ageSlots", "buyBudget", "curve", "label", "mint", "network", "ok", "raise", "readingSlot", "reason", "state"]);
    // Data only. structuredClone refuses every function, so nothing in the view can act.
    assert.deepEqual(structuredClone(view), view);
    assert.ok(Object.isFrozen(view) && (view.raise === null || Object.isFrozen(view.raise) && Object.isFrozen(view.raise.ratio)));
    assert.ok(view.buyBudget === null || Object.isFrozen(view.buyBudget));
  }
});

test("another network and an unnamed launch are refused", () => {
  const refuse = (change: Record<string, unknown>) =>
    buildGraduationProgressView({ launch: { ...launch, ...change }, reading: read(), asOfSlot: SLOT } as unknown as GraduationProgressRequest);
  for (const network of ["mainnet", "mainnet-beta", "testnet", "Devnet", "constructor", null, undefined, ["devnet"]]) {
    assert.deepEqual(refuse({ network }), { ok: false, reason: "network-not-allowed" });
  }
  for (const address of ["", "short", "0".repeat(44), "1".repeat(45), launch.mint + "\n", null, 7]) {
    assert.deepEqual(refuse({ mint: address }), { ok: false, reason: "launch-malformed" }, String(address));
    assert.deepEqual(refuse({ curve: address }), { ok: false, reason: "launch-malformed" }, String(address));
  }
  assert.deepEqual(refuse({ curve: launch.mint }), { ok: false, reason: "launch-malformed" });
});

test("hostile input never throws, and every field is read once", () => {
  const throwing = new Proxy({}, { get() { throw new Error("trap"); }, ownKeys() { throw new Error("trap"); } });
  for (const request of [null, undefined, 7, throwing, { launch: throwing }]) {
    assert.equal(buildGraduationProgressView(request as unknown as GraduationProgressRequest).ok, false);
  }
  assertUnknown(build(throwing), "malformed-reading");
  assertUnknown(build({ ...read(), get status() { throw new Error("trap"); } }), "malformed-reading");
  assertUnknown(build(Object.create(read({ status: "migrated" }))), "malformed-reading", "inherited fields are not a reading");

  // Each getter tells the truth once. A second read claims "migrated" or a full raise instead.
  const reads: string[] = [];
  const once = (name: string, first: unknown, later: unknown): PropertyDescriptor => ({
    enumerable: true, get: () => reads.push(name) && reads.filter(item => item === name).length === 1 ? first : later,
  });
  const reserves = Object.defineProperty({ ...RESERVES }, "actualQuoteReserve", once("raised", 5n, TARGET));
  const reading = Object.defineProperty({ ...read(), reserves }, "status", once("status", "funding", "migrated"));
  const request = Object.defineProperties({}, {
    launch: once("launch", launch, null), reading: once("reading", reading, null),
    asOfSlot: once("asOfSlot", SLOT, null), engine: once("engine", undefined, null),
  }) as GraduationProgressRequest;
  const view = buildGraduationProgressView(request);
  assert.ok(view.ok);
  assert.deepEqual([view.state, view.raise?.raisedUnits, view.buyBudget],
    ["funding", 5n, { status: "unavailable", reason: "engine-pending" }]);
  assert.deepEqual([...reads].sort(), ["asOfSlot", "engine", "launch", "raised", "reading", "status"]);
});

test("an engine cannot change the view or the caller's records", () => {
  const reading = read();
  const before = structuredClone({ launch, reading });
  const engine = {
    graduationThreshold(ownParams: { netQuoteTarget: bigint }, ownReserves: { actualQuoteReserve: bigint }) {
      ownParams.netQuoteTarget = 1n;
      ownReserves.actualQuoteReserve = TARGET;
      return TARGET;
    },
  };
  const view = build(reading, { engine });
  assert.deepEqual([view.state, view.raise], ["funding", build(reading).raise]);
  assert.deepEqual(view.buyBudget, { status: "simulated", grossUnits: TARGET });
  assert.deepEqual({ launch, reading }, before);
});
