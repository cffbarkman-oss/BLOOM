import assert from "node:assert/strict";
import test from "node:test";
import { evidence } from "@bark/evidence";
import { InMemoryRepository } from "@bark/project";
import { discover, FixtureReplaySource, projectEvents } from "@bark/projection";
import {
  MarketService, ListingService, capturedAlertSourceId, type ListingRecord, type MarketProjectInputs,
} from "../src/index.js";
import { at, event, originReference, registry, seconds, tools, context } from "./fixtures/service.synthetic.js";

const synthetic = true;
const asset = {chain: "solana-localnet", address: "mint-alpha"};
const origin = {status: "observed", value: "bark-launched", evidence: originReference} as const;
const request = {synthetic, asset, intervalSeconds: 1, closedAt: seconds + 2, sourceId: "market-candles-finalized",
  unit: "quote:synthetic-quote-per-base-unit", metric: "price"} as const;

function source(inputs: MarketProjectInputs = {origin}) {
  const trade = (slot: number, baseSize: bigint, quoteSize: bigint, quoteMint?: string) => ({
    ...event("alpha", slot, {type: "trade", baseSize, quoteSize, quoteMint}, "finalized"), synthetic,
  } as const);
  const projection = projectEvents(new FixtureReplaySource([
    trade(4, 1n, 9n, "another-quote"), trade(1, 3n, 2n, "synthetic-quote"),
    trade(2, 9007199254740993n, 9007199254740994n, "synthetic-quote"),
  ]), registry);
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
  const service = new MarketService({projection, discover, commitment: "finalized", tools, listings,
    inputs: new Map([["alpha", inputs]])});
  return service;
}

test("alert observations use exact finalized candle ratios, raw volume and explicit gaps", () => {
  const service = source();
  assert.equal(service.alertObservation(request, seconds + 2), null);
  service.review("alpha", "synthetic-admin", at);
  const first = service.alertObservation(request, seconds + 2)!;
  assert.equal(first.synthetic, true);
  assert.deepEqual(first.value, {numerator: "2", denominator: "3"});
  assert.equal(first.sourceHref, `/v1/market/mint-alpha/candles?chain=solana-localnet&interval=1s&commitment=finalized&from=${seconds+1}&to=${seconds+2}`);
  const next = service.alertObservation({...request, closedAt: seconds+3}, seconds+3)!;
  assert.deepEqual(next.value, {numerator: "9007199254740994", denominator: "9007199254740993"});
  assert.deepEqual(service.alertObservation({...request, metric: "volume", unit: "base-units", closedAt: seconds+3}, seconds+3)?.value,
    {numerator: "9007199254740993", denominator: "1"});
  assert.equal(service.alertObservation({...request, closedAt: seconds+4}, seconds+4)?.value, null);
  assert.equal(service.alertObservation({...request, closedAt: seconds+5}, seconds+5)?.value, null, "different denomination");
  assert.equal(service.alertObservation({...request, sourceId:"market-candles-confirmed"}, seconds+2), null,
    "never relabel finalized/confirmed evidence");
  assert.equal(service.alertObservation({...request, asset: {...asset, chain:"wrong-chain"}}, seconds+2), null);
  assert.throws(() => service.alertObservation(request, seconds+1), /closed/);
  service.delist("alpha", "administrative", "synthetic-admin", at);
  assert.equal(service.alertObservation(request, seconds+2), null);
});

test("captured holder/liquidity readings require provenance and original bucket time", () => {
  const observed = {...context, observedAt: seconds+1};
  const holders = evidence("fact", "synthetic.holder-count", {state:"observed",value:0}, observed);
  const liquidity = evidence("fact", "synthetic.liquidity", {state:"observed",value:0.125}, observed);
  const service = source({origin, ranking: {holders}, liquidityUsd: liquidity});
  service.review("alpha", "synthetic-admin", at);
  const holderRequest = {...request, metric:"holders" as const, unit:"holders",
    sourceId: capturedAlertSourceId("holders", holders)!};
  const liquidityRequest = {...request, metric:"liquidity" as const, unit:"usd-observed",
    sourceId: capturedAlertSourceId("liquidity", liquidity)!};
  assert.deepEqual(service.alertObservation(holderRequest, seconds+2)?.value, {numerator:"0", denominator:"1"});
  const reading = service.alertObservation(liquidityRequest, seconds+2)!;
  assert.deepEqual(reading.value, {numerator:"125", denominator:"1000"});
  assert.equal(reading.sourceHref, "/market/projects/alpha");
  assert.equal(service.alertObservation(holderRequest, seconds+2)?.sourceHref, "/market/projects/alpha/holders");
  assert.equal(service.alertObservation({...holderRequest, closedAt:seconds+3}, seconds+3)?.value, null);
  assert.equal(service.alertObservation({...liquidityRequest, closedAt:seconds+1}, seconds+1)?.value, null);
  assert.equal(service.alertObservation({...holderRequest, sourceId:"market-holders:other"}, seconds+2), null);
  assert.equal(capturedAlertSourceId("holders", {...holders, source:null}), null);
  assert.equal(capturedAlertSourceId("holders", {...holders, kind:"interpretation"}), null);
  assert.equal(source({origin}).alertObservation(holderRequest, seconds+2), null);
});

test("actual closed candle adapter drives informational crossing and never a gap or correction", async () => {
  const { MarketAlertService } = await import("@bark/alerts");
  const market = source();
  market.review("alpha", "synthetic-admin", at);
  const alerts = new MarketAlertService({ synthetic });
  const list = alerts.create("synthetic-owner", {assets: [asset], rules: [{
    asset, metric:"price", sourceId:request.sourceId, unit: request.unit, intervalSeconds: 1, cooldownSeconds:0,
    condition:{kind:"above",threshold:"1"},
  }]});
  const bucket = (closedAt: number) => market.alertObservation({...request, closedAt}, closedAt)!;
  const first = bucket(seconds+2);
  const crossing = bucket(seconds+3);
  assert.deepEqual(alerts.ingest(first, seconds+2), []);
  const [fire] = alerts.ingest(crossing, seconds+3);
  assert.equal(fire?.synthetic, true);
  assert.equal(fire?.ruleId, list.rules[0]?.id);
  assert.equal(fire?.sourceHref, crossing.sourceHref);
  assert.match(fire!.message, /observed/i);
  assert.equal(alerts.ingest(crossing, seconds+3).length, 0);
  assert.equal(alerts.ingest(bucket(seconds+4), seconds+4).length, 0);
  assert.equal(alerts.ingest(first, seconds+4).length, 0);
  assert.equal(alerts.ingest(bucket(seconds+5), seconds+5).length, 0);
});

test("source adapter denies observations in an explicit non-test profile", () => {
  const market = source();
  market.review("alpha", "synthetic-admin", at);
  const prior = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "production";
    assert.throws(() => market.alertObservation(request, seconds+2), /Q05/);
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});
