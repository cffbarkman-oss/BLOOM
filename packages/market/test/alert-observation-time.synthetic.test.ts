import assert from "node:assert/strict";
import test from "node:test";
import { MarketAlertService } from "@bark/alerts";
import { evidence, type Evidence } from "@bark/evidence";
import { InMemoryRepository } from "@bark/project";
import { discover, FixtureReplaySource, projectEvents } from "@bark/projection";
import { capturedAlertValue, type MarketAlertRead } from "../src/alert-observations.js";
import { capturedAlertSourceId, ListingService, MarketService, type ListingRecord } from "../src/index.js";
import { at, context, event, originReference, registry, seconds, tools } from "./fixtures/service.synthetic.js";

const synthetic = true;
const MINUTE = 60;
/** Start of an aligned one-minute bucket. */
const T = seconds - (seconds % MINUTE);
/** Gap between neighbouring doubles at current Unix times (2^30 to 2^31). */
const ULP = 2 ** -22;
const asset = { chain: "solana-localnet", address: "mint-alpha" };

function liquidityAt(observedAt: number, value = 0.125): Evidence<number> {
  return evidence("fact", "synthetic.liquidity", { state: "observed", value }, { ...context, observedAt });
}
function holdersAt(observedAt: number, value = 7): Evidence<number> {
  return evidence("fact", "synthetic.holder-count", { state: "observed", value }, { ...context, observedAt });
}
function read(metric: "holders" | "liquidity", closedAt = T + MINUTE, intervalSeconds = MINUTE): MarketAlertRead {
  const entry = metric === "holders" ? holdersAt(T) : liquidityAt(T);
  return { synthetic, asset, metric, closedAt, intervalSeconds, sourceId: capturedAlertSourceId(metric, entry)!,
    unit: metric === "holders" ? "holders" : "usd-observed" };
}
const LIQUIDITY = { numerator: "125", denominator: "1000" };
const HOLDERS = { numerator: "7", denominator: "1" };

function marketWith(liquidityUsd: Evidence<number>, holders: Evidence<number>): MarketService {
  const projection = projectEvents(new FixtureReplaySource([
    event("alpha", 1, { type: "stage", stage: "published" }, "finalized"),
  ]), registry);
  const service = new MarketService({ projection, discover, commitment: "finalized", tools,
    listings: new ListingService(new InMemoryRepository<ListingRecord>(() => at)),
    inputs: new Map([["alpha", { liquidityUsd, ranking: { holders },
      origin: { status: "observed", value: "bark-launched", evidence: originReference } }]]) });
  service.review("alpha", "synthetic-admin", at);
  return service;
}

test("readings anywhere in the half-open bucket keep their value", () => {
  assert.equal(T % MINUTE, 0);
  for (const offset of [0, ULP, 0.001, 0.25, 30, 59, 59.999, MINUTE - ULP]) {
    assert.deepEqual(capturedAlertValue(read("liquidity"), liquidityAt(T + offset)), LIQUIDITY, `liquidity +${offset}`);
    assert.deepEqual(capturedAlertValue(read("holders"), holdersAt(T + offset)), HOLDERS, `holders +${offset}`);
  }
});

test("readings outside the bucket stay unknown, down to the nearest double", () => {
  assert.notEqual(T - ULP, T);
  assert.notEqual(T + MINUTE - ULP, T + MINUTE);
  for (const offset of [-MINUTE, -1, -0.001, -ULP, MINUTE, MINUTE + ULP, MINUTE + 0.001, 2 * MINUTE]) {
    assert.equal(capturedAlertValue(read("liquidity"), liquidityAt(T + offset)), null, `liquidity ${offset}`);
    assert.equal(capturedAlertValue(read("holders"), holdersAt(T + offset)), null, `holders ${offset}`);
  }
});

test("times that are not finite Unix seconds stay unknown", () => {
  // The evidence constructor refuses most of these, so plant them on a valid entry.
  // The first bucket after the epoch has the lowest bound a negative time could slip under.
  for (const request of [read("liquidity"), read("liquidity", MINUTE)]) {
    const valid = liquidityAt(request.closedAt - 0.5);
    assert.deepEqual(capturedAlertValue(request, valid), LIQUIDITY);
    for (const observedAt of [NaN, Infinity, -Infinity, -0.001, -1, -T, null]) {
      assert.equal(capturedAlertValue(request, { ...valid, observedAt }), null, String(observedAt));
    }
    for (const observedAt of [String(valid.observedAt), BigInt(request.closedAt - 1), new Date(0), undefined]) {
      assert.equal(capturedAlertValue(request, { ...valid, observedAt } as unknown as Evidence<number>), null, typeof observedAt);
    }
  }
});

test("a fractional time never admits a fractional holder count", () => {
  for (const observedAt of [T, T + 0.25]) {
    for (const count of [0.5, 7.25, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal(capturedAlertValue(read("holders"), holdersAt(observedAt, count)), null, `${count} at ${observedAt}`);
    }
    assert.deepEqual(capturedAlertValue(read("holders"), holdersAt(observedAt)), HOLDERS);
  }
});

test("one reading belongs to exactly one of two adjacent buckets", () => {
  const cases = [[0, 0], [0.001, 0], [59.999, 0], [MINUTE - ULP, 0], [MINUTE, 1], [MINUTE + ULP, 1],
    [MINUTE + 0.001, 1], [2 * MINUTE - ULP, 1]] as const;
  for (const [offset, bucket] of cases) {
    const entry = liquidityAt(T + offset);
    const values = [T + MINUTE, T + 2 * MINUTE].map(closedAt => capturedAlertValue(read("liquidity", closedAt), entry));
    assert.deepEqual(values, bucket === 0 ? [LIQUIDITY, null] : [null, LIQUIDITY], `offset ${offset}`);
  }
});

test("the market service serves fractional-time liquidity and holder readings", () => {
  const service = marketWith(liquidityAt(T + 0.25), holdersAt(T + 59.999));
  const liquidity = read("liquidity"), holders = read("holders");
  assert.deepEqual(service.alertObservation(liquidity, T + MINUTE),
    { ...liquidity, value: LIQUIDITY, sourceHref: "/market/projects/alpha" });
  assert.deepEqual(service.alertObservation(holders, T + MINUTE),
    { ...holders, value: HOLDERS, sourceHref: "/market/projects/alpha/holders" });
  // Read again for the next bucket, the same capture is stale and must not look fresh.
  for (const metric of ["liquidity", "holders"] as const) {
    const later = service.alertObservation(read(metric, T + 2 * MINUTE), T + 2 * MINUTE);
    assert.ok(later);
    assert.equal(later.value, null);
  }
});

test("fractional-time liquidity readings drive an alert crossing", () => {
  const request = read("liquidity");
  const alerts = new MarketAlertService({ synthetic });
  alerts.create("synthetic-owner", { assets: [asset], rules: [{ asset, metric: "liquidity", sourceId: request.sourceId,
    unit: request.unit, intervalSeconds: MINUTE, cooldownSeconds: 0, condition: { kind: "above", threshold: "1" } }] });
  const ingest = (observedAt: number, value: number, closedAt: number) => alerts.ingest(
    marketWith(liquidityAt(observedAt, value), holdersAt(observedAt))
      .alertObservation(read("liquidity", closedAt), closedAt)!, closedAt);
  assert.deepEqual(ingest(T + 59.999, 0.5, T + MINUTE), []);
  const fires = ingest(T + 60.25, 1.5, T + 2 * MINUTE);
  assert.equal(fires.length, 1);
  assert.equal(fires[0]!.sourceHref, "/market/projects/alpha");
});
