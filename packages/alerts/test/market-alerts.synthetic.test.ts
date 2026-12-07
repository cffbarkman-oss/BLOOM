import assert from "node:assert/strict";
import test from "node:test";
import { CompliancePendingError, PrivacyRequests, PRIVACY_STORES, SyntheticPrivacyStore } from "@bark/compliance";
import { MarketAlertService, type MarketAlertObservation, type MarketAlertRuleInput, type MarketWatchlistInput } from "../src/market-alerts.js";

const asset = { chain: "synthetic-chain", address: "synthetic-token" };
const sourceId = "market-candles-finalized";
const rule: MarketAlertRuleInput = { asset, metric: "price", intervalSeconds: 60, unit: "quote:synthetic-quote-per-base-unit",
  sourceId, cooldownSeconds: 0, condition: { kind: "above", threshold: "10" } };
const setup = (rules: readonly MarketAlertRuleInput[] = [rule], options = {}) => {
  const service = new MarketAlertService({ synthetic: true, ...options });
  const list = service.create("owner-a", { assets: [asset], rules });
  return { service, list };
};
const observation = (closedAt: number, numerator: string | null, denominator = "1"): MarketAlertObservation => ({
  synthetic: true, asset, metric: "price", unit: rule.unit, sourceId, intervalSeconds: 60, closedAt,
  value: numerator === null ? null : { numerator, denominator },
  sourceHref: `/v1/market/synthetic-token/candles?chain=synthetic-chain&interval=1m&commitment=finalized&from=${closedAt - 60}&to=${closedAt}`,
});

test("private watchlist CRUD isolates owners, bounds lists, and invalidates rule incarnations", () => {
  const { service, list } = setup([rule], { maxWatchlistsPerUser: 1 });
  assert.equal(service.get("owner-b", list.id), null);
  assert.deepEqual(service.list("owner-b"), []);
  assert.equal(service.update("owner-b", list.id, { assets: [], rules: [] }), null);
  assert.equal(service.delete("owner-b", list.id), false);
  assert.throws(() => service.create("owner-a", { assets: [], rules: [] }), /limit/);
  const foreign = service.create("owner-b", { assets: [], rules: [] });
  const updated = service.update("owner-a", list.id, { assets: [asset], rules: [rule] })!;
  assert.notEqual(updated.rules[0]!.id, list.rules[0]!.id);
  assert.equal(service.hasRule("owner-a", list.rules[0]!.id), false);
  assert.equal(service.delete("owner-a", list.id), true);
  assert.deepEqual(service.list("owner-b"), [foreign]);
});
test("trusted creation clock fences unseen closes before the rule incarnation", () => {
  const service = new MarketAlertService({ synthetic:true });
  const list = service.create("owner-a", { assets:[asset], rules:[rule] }, 180);
  assert.deepEqual(service.ingest(observation(60,"1"),180),[]);
  assert.deepEqual(service.ingest(observation(120,"11"),180),[]);
  assert.deepEqual(service.ingest(observation(180,"1"),180),[]);
  assert.deepEqual(service.ingest(observation(240,"11"),240),[]);
  const next = service.update("owner-a",list.id,{assets:[asset],rules:[rule]},360)!;
  assert.deepEqual(service.ingest(observation(300,"1"),360),[]);
  assert.deepEqual(service.ingest(observation(360,"11"),360),[]);
  assert.deepEqual(service.ingest(observation(420,"1"),420),[]);
  assert.equal(service.ingest(observation(480,"11"),480)[0]?.ruleId,next.rules[0]!.id);
  assert.throws(() => service.create("owner-b",{assets:[],rules:[]},479));
});

test("closed observations cross only adjacent known values with exact ratios", () => {
  const {service, list} = setup();
  assert.deepEqual(service.ingest(observation(60, "10"), 60), []);
  const [fire] = service.ingest(observation(120, "100000000000000000000001", "10000000000000000000000"), 120);
  assert.equal(fire?.ruleId, list.rules[0]!.id);
  assert.match(fire!.message, /observed/i);
  assert.equal(fire!.sourceHref, observation(120, "11").sourceHref);
  assert.deepEqual(service.ingest(observation(120, "11"), 120), []);
  assert.equal(service.allowsFire(fire!), true);
  assert.equal(service.allowsFire({...fire!, sourceHref: "/other"}), false);
  service.delete("owner-a", list.id);
  assert.equal(service.allowsFire(fire!), false);
});
test("gaps, unknown readings, and out-of-order candle replay cannot fire a below rule", () => {
  const {service} = setup([{...rule, condition: {kind: "below", threshold: "10"}}]);
  assert.deepEqual(service.ingest(observation(60, "12"), 60), []);
  assert.deepEqual(service.ingest(observation(120, null), 120), []);
  assert.deepEqual(service.ingest(observation(180, "1"), 180), []);
  assert.deepEqual(service.ingest(observation(120, "20"), 180), []);
  assert.deepEqual(service.ingest(observation(300, "20"), 300), []); // omitted bucket
  assert.deepEqual(service.ingest(observation(240, "1"), 300), []); // late bucket
  assert.equal(service.ingest(observation(360, "1"), 360).length, 1);
});
test("percent change uses exact window endpoints with contiguous known readings", () => {
  const {service} = setup([{...rule, condition:{kind: "percent-change",direction:"increase",threshold:"10",windowSeconds:120}}]);
  assert.deepEqual(service.ingest(observation(60, "100"), 60), []);
  assert.deepEqual(service.ingest(observation(120, null), 120), []);
  assert.deepEqual(service.ingest(observation(180, "120"), 180), []);
  assert.deepEqual(service.ingest(observation(240, "100"), 240), []);
  assert.deepEqual(service.ingest(observation(300, "130"), 300), []);
  assert.equal(service.ingest(observation(360, "110"), 360).length, 1);
});
test("stale clock: one alert per known reading; unknown initial data ignored", () => {
  const {service} = setup([{...rule, condition:{kind:"stale",staleSeconds:120}}]);
  assert.deepEqual(service.tick(60), []);
  assert.deepEqual(service.ingest(observation(120, null), 120), []);
  assert.deepEqual(service.tick(240), []);
  assert.deepEqual(service.ingest(observation(300, "10"), 300), []);
  assert.deepEqual(service.tick(419), []);
  const [fire] = service.tick(420);
  assert.equal(fire?.observedAt, 420);
  assert.deepEqual(service.tick(600), []);
  assert.deepEqual(service.ingest(observation(660, "10"), 660), []);
  assert.equal(service.tick(780).length, 1);
});
test("cooldown consumes suppressed crossings without deferring them", () => {
  const {service} = setup([{...rule, cooldownSeconds:180}]);
  service.ingest(observation(60, "1"), 60);
  assert.equal(service.ingest(observation(120, "11"), 120).length, 1);
  service.ingest(observation(180, "1"), 180);
  assert.deepEqual(service.ingest(observation(240, "11"), 240), []);
  assert.deepEqual(service.ingest(observation(300, "12"), 300), []);
  service.ingest(observation(360, "1"), 360);
  assert.equal(service.ingest(observation(420, "11"), 420).length, 1);
});
test("invalid thresholds, spoofed provenance, unresolved and nonclosed readings are refused", () => {
  const {service} = setup();
  const bad = (candidate: unknown) => assert.throws(() => service.create("owner-b", candidate as MarketWatchlistInput));
  bad({ assets: [asset], rules: [{...rule, condition:{kind:"above",threshold:"1e1"}}] });
  bad({ assets: [asset], rules: [{...rule, ownerId: "owner-a"}] });
  bad({ assets: [asset,asset], rules: [] });
  bad({ assets: [asset], rules: [{...rule, asset: {...asset,address:"other"}}] });
  assert.throws(() => service.ingest({...observation(60,"1"),sourceHref:"https://remote.example"},60));
  assert.throws(() => service.ingest(observation(120,"1"),60));
  assert.throws(() => service.ingest(observation(60,"1","0"),60));
  assert.throws(() => service.ingest({...observation(60,"1"),synthetic:false} as unknown as MarketAlertObservation,60));
});

test("all metrics track exact separate source, asset, denomination and commitment identities", () => {
  const volume = {...rule, metric: "volume" as const, unit:"base-units"};
  const holder = {...rule, metric:"holders" as const, unit:"holders",sourceId:"market-holders:synthetic-source"};
  const liquidity = {...rule, metric:"liquidity" as const, unit:"usd-observed", sourceId:"market-liquidity:synthetic-source"};
  const {service, list} = setup([rule, volume, holder, liquidity]);
  const reading = (r: MarketAlertRuleInput, at: number, value: string, denominator = "1"): MarketAlertObservation => ({
    ...observation(at, value, denominator), metric:r.metric,unit:r.unit,sourceId:r.sourceId,
    sourceHref:r.metric === "holders" ? "/market/projects/synthetic-project/holders" :
      r.metric === "liquidity" ? "/market/projects/synthetic-project" : observation(at, value).sourceHref,
  });
  for (const r of [rule,volume,holder,liquidity])
    assert.deepEqual(service.ingest(reading(r,60,"5"),60), []);
  // A mismatched provisional candle must not update the finalized rule or share its baseline.
  assert.deepEqual(service.ingest({...reading(rule,120,"99"), sourceId:"market-candles-confirmed",
    sourceHref:observation(120,"99").sourceHref.replace("finalized","confirmed")},120), []);
  // A different quote denomination remains isolated.
  assert.deepEqual(service.ingest({...reading(rule,120,"99"),unit:"quote:another-quote-per-base-unit"},120), []);
  for (const [i, r] of [rule,volume,holder,liquidity].entries()) {
    const [fire] = service.ingest(reading(r,120,r.metric === "liquidity" ? "101" : r.metric === "volume" ? "1" + "0".repeat(130) : "11",
      r.metric === "liquidity" ? "10" : "1"),120);
    assert.equal(fire?.ruleId,list.rules[i]!.id);
    assert.equal(service.allowsOccurrence("owner-b",fire!.ruleId,fire!.observedAt,fire!.eventId),false);
  }
  assert.throws(() => service.ingest(reading(holder,180,"111","10"),180));
  assert.throws(() => service.ingest({...reading(holder,180,"11"),sourceHref:"/market/projects/../holders"},180));
});

test("a known zero baseline does not define a percentage; decrease requires matching exact magnitude", () => {
  const {service} = setup([{...rule,metric:"volume",unit:"base-units",
    condition:{kind:"percent-change",direction:"decrease",threshold:"25",windowSeconds:60}}]);
  const volume = (at:number, value:string):MarketAlertObservation => ({
    ...observation(at,value),metric:"volume",unit:"base-units",
  });
  assert.deepEqual(service.ingest(volume(60,"0"),60),[]);
  assert.deepEqual(service.ingest(volume(120,"20"),120),[]);
  assert.deepEqual(service.ingest(volume(180,"16"),180),[]); // only 20% decrease
  assert.equal(service.ingest(volume(240,"12"),240).length,1);
});

test("replacing rules or deleting private data revokes old firings and blocks historical replay", () => {
  const {service,list} = setup();
  service.create("owner-b",{assets:[asset],rules:[rule]});
  service.ingest(observation(60,"5"),60);
  const fires=service.ingest(observation(120,"11"),120);
  const first=fires.find(fire => fire.ownerId === "owner-a")!;
  const other=fires.find(fire => fire.ownerId === "owner-b")!;
  const replaced=service.update("owner-a",list.id,{assets:[asset],rules:[rule]})!;
  assert.equal(service.allowsFire(first),false);
  assert.deepEqual(service.ingest(observation(60,"5"),120),[]);
  assert.deepEqual(service.ingest(observation(120,"11"),120),[]);
  assert.deepEqual(service.ingest(observation(180,"20"),180),[]);
  assert.equal(service.hasRule("owner-a",replaced.rules[0]!.id),true);
  const privacy=service.privacyPort();
  assert.throws(() => privacy.purge("owner-b"));
  const rows=privacy.exportRows("owner-b");
  assert.ok(rows.length > 0);
  assert.ok(rows.every(row => row.fields.every(field => field.subject === "owner-b" && field.disclosure === "subject-only")));
  assert.match(JSON.stringify(rows),new RegExp(other.eventId));
  assert.ok(!JSON.stringify(rows).includes(first.eventId));
  privacy.tombstone("owner-b");
  assert.equal(service.allowsFire(other),false);
  assert.deepEqual(service.list("owner-b"),[]);
  privacy.purge("owner-b");
  assert.deepEqual(privacy.exportRows("owner-b"),[]);
  assert.throws(() => service.create("owner-b",{assets:[],rules:[]}));
  assert.equal(service.get("owner-a",list.id),replaced);
});

test("non-test owner data and observation methods fail closed after a profile change", () => {
  const {service,list}=setup();
  const privacy=service.privacyPort();
  const original=process.env.BARK_FRONTIER_PROFILE;
  try {
    for (const profile of ["production","devnet","localnet","simulation"]) {
      process.env.BARK_FRONTIER_PROFILE=profile;
      assert.throws(() => new MarketAlertService({synthetic:true}),CompliancePendingError);
      assert.throws(() => service.list("owner-a"),CompliancePendingError);
      assert.throws(() => service.delete("owner-a",list.id),CompliancePendingError);
      assert.throws(() => service.ingest(observation(60,"1"),60),CompliancePendingError);
      assert.throws(() => service.tick(60),CompliancePendingError);
      assert.throws(() => privacy.exportRows("owner-a"),CompliancePendingError);
    }
  } finally {
    if (original===undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE=original;
  }
  assert.equal(service.get("owner-a",list.id),list);
});

test("S74 jobs export and purge the actual watchlist store only after explicit retention facts", () => {
  const {service, list} = setup();
  const foreign = service.create("owner-b", {assets:[asset],rules:[rule]});
  service.ingest(observation(60,"1"),60);
  service.ingest(observation(120,"11"),120);
  const facts = (subject:string) => subject === "owner-a" ? {triggerAt:120n,hold:false as const} : {triggerAt:null,hold:"unknown" as const};
  const port=service.privacyPort(facts);
  const retention=Object.fromEntries(PRIVACY_STORES.map(def => [def.retentionKey,60n]));
  const adapters = PRIVACY_STORES.filter(def => def.id !== "privacy-requests" && def.id !== port.id)
    .map(def => new SyntheticPrivacyStore(def.id));
  const job=new PrivacyRequests({synthetic:true,adapters:[port,...adapters],retention});
  const req=job.create("owner-a","export",130n);
  assert.equal(job.run(req.id,130n)?.status,"complete");
  const bundle=job.bundle("owner-a",req.id,130n);
  const rows=bundle?.stores.find(store => store.storeId === port.id)?.rows;
  assert.ok(rows?.some(row => row.watchlistId === list.id));
  assert.ok(rows?.some(row => row.record === "fire"));
  assert.ok(!JSON.stringify(bundle).includes(foreign.id));
  assert.equal(job.bundle("owner-b",req.id,130n),null);
  const deletion=job.create("owner-a","delete",140n);
  const resultAt140=job.run(deletion.id,140n);
  assert.equal(resultAt140?.stores.find(store => store.storeId === port.id)?.reason,"retention-window");
  assert.equal(service.get("owner-a",list.id),list);
  const resultAt180=job.run(deletion.id,180n);
  // The other synthetic adapters are incomplete for deletion; never imply
  // that this one component proves all-store erasure.
  assert.equal(resultAt180?.status,"review-required");
  assert.equal(resultAt180?.stores.find(store => store.storeId === port.id)?.status,"purged");
  assert.equal(job.bundle("owner-a",req.id,180n),null);
  assert.equal(service.get("owner-a",list.id),null);
  assert.equal(service.get("owner-b",foreign.id),foreign);
});

test.todo("TODO(frontier: F14): owner-approved privacy, durable watchlist restore fencing and observation source/delivery qualification");

test("market fire localization requires the same current occurrence and preserves its English identity", () => {
  const { service, list } = setup();
  service.ingest(observation(60, "1"), 60);
  const [fire] = service.ingest(observation(120, "11"), 120);
  assert.ok(fire);
  assert.equal(fire.message, "Observed market reading crossed above the configured threshold.");
  assert.equal(service.localizeFire(fire, "en"), fire.message);
  assert.equal(service.localizeFire(fire, "sv"), "Det observerade marknadsvärdet steg över det inställda tröskelvärdet.");
  assert.equal(service.allowsFire(fire), true);
  assert.equal(service.localizeFire({ ...fire, ownerId: "owner-b" }, "sv"), null);
  assert.equal(service.localizeFire({ ...fire, message: "tampered" }, "sv"), null);
  service.delete("owner-a", list.id);
  assert.equal(service.localizeFire(fire, "sv"), null);
});
