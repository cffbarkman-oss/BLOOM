import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { unwrapFixture } from "../src/fixture-envelope.synthetic.js";
import { scenarioObservation, observationState } from "../src/observation.synthetic.js";
import { fixtureServer } from "../src/preview.js";
import { BarkApiClient } from "@bark/api-client";
import { releaseTwoFixture } from "../src/release-two-fixture.js";

function fixtureClient() {
  const read=releaseTwoFixture();
  return new BarkApiClient("http://fixture.invalid",async (input,init)=>{
    assert.equal(init?.method,"GET");
    const result=await read(new URL(String(input)));
    return unwrapFixture(Response.json(result, {status:result===null ? 404 : 200,
      headers:{"cache-control":"no-store","x-bark-synthetic":"true"}}), new URL(String(input)));
  });
}
test("market reads bind listed identity, preserve exact partial quote and reject changed mint or cluster",async()=>{
  const client=fixtureClient(),params={projectId:"Copper Finch"};
  const catalog=await client.request("GET /market/discovery",{});
  assert.equal(catalog.results.length,2);
  assert.ok(catalog.results.every(row=>row.listing.value?.admission.reason==="bark-origin-observed"));
  const empty=await client.request("GET /market/search",{query:{q:"External example"}});
  assert.equal(empty.state,"observed");
  assert.deepEqual(empty.results,[]);
  const query={amount:"900719925474099312345",inputMint:"fixture-credit",outputMint:"fixture-FIN",network:"simulation"} as const;
  const quote=await client.request("GET /market/projects/:projectId/quote",{params,query});
  assert.equal(quote.preview?.quote.inAmount.value,query.amount);
  assert.equal(quote.preview?.quote.outAmount.value,null);
  assert.equal(quote.preview?.fees.signatureFeeLamports.value,null);
  assert.equal(quote.preview?.expiry.expiresAt.value,null);
  for(const changed of [{amount:"01"},{outputMint:"fixture-ALM"},{network:"devnet" as const}]) {
    await assert.rejects(client.request("GET /market/projects/:projectId/quote",{params,query:{...query,...changed}}));
  }
});
test("scoped social responses withhold originals and private settings before browser delivery",async()=>{
  const client=fixtureClient();
  const feed=await client.request("GET /social/feed/asset/:assetId",{params:{assetId:"fixture-FIN"}});
  assert.equal(feed.items.length,1);
  assert.doesNotMatch(JSON.stringify(feed),/Private fixture journal|Suppressed fixture original/);
  const profile=await client.request("GET /social/profiles/:principalId",{params:{principalId:"fixture-author"}});
  assert.deepEqual(profile.privacy,{visibility:"public"});
  const actions=await client.request("GET /social/moderation",{}),appeals=await client.request("GET /social/appeals",{});
  assert.equal(actions[0]?.state,"active");
  assert.equal(appeals[0]?.state,"pending");
});

test("listing history projects only the fixed synthetic request and accepts no scope selector", async () => {
  const read = releaseTwoFixture();
  const url = new URL("http://fixture.invalid/fixtures/listing-history.synthetic.json");
  assert.deepEqual((await read(url))?.data, {
    synthetic: true, profile: "test", project: "fixture-oriole",
    asset: {chain:"solana-localnet",address:"fixture-ORI"},
    decision: "refused", decidedAt: "2026-12-03T14:02:00.000Z",
    appealedAt: "2026-12-03T14:03:00.000Z", outcome: "reconsideration-requested",
    reviewedAt: "2026-12-03T14:04:00.000Z", state: "rejected",
  });
  url.searchParams.set("requester", "other");
  assert.equal(await read(url), null);
});

test("every loopback R2 fixture response retains its request identity, lane and exact wire hash", async t => {
  const server = fixtureServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const project = "/market/projects/Copper%20Finch";
  for (const path of ["/market/discovery", "/market/search?q=absent", project, project+"/holders", project+"/evidence",
    project+"/quote?amount=9007199254740993&network=simulation&inputMint=fixture-credit&outputMint=fixture-FIN",
    "/social/feed/asset/fixture-FIN","/social/feed/asset/fixture-ALM","/social/profiles/fixture-author",
    "/social/moderation","/social/appeals","/fixtures/paper","/fixtures/listing-history.synthetic.json",
    "/fixtures/stale.synthetic.json","/fixtures/partial.synthetic.json"]) {
    const url: URL = new URL(path, "http://127.0.0.1:"+address.port);
    const response: Response = await fetch(url);
    assert.equal(response.status, 200, path);
    const body = await response.clone().json();
    assert.equal(body.synthetic, true);
    assert.equal(body.profile, "test");
    assert.equal(body.fixtureId, "r2.synthetic"+path);
    assert.equal(body.contentHash, createHash("sha256").update(JSON.stringify(body.data)).digest("hex"));
    assert.deepEqual(await (await unwrapFixture(response, url)).json(), body.data);
    for (const changed of [{synthetic:false},{profile:null},{fixtureId:"other"},{data:"changed"}]) {
      await assert.rejects(unwrapFixture(Response.json({...body,...changed}, {headers:{"x-bark-synthetic":"true"}}), url));
    }
    await assert.rejects(unwrapFixture(Response.json(body),url));
  }
});

test("stale and partial transforms preserve the fresh observation", () => {
  const fresh = Object.freeze({observedAt: Date.parse("2026-12-03T14:00:00Z")/1000, examined:2, total:2});
  assert.equal(observationState(fresh), "archive");
  const stale = scenarioObservation(fresh, "stale"), partial = scenarioObservation(fresh, "partial");
  assert.deepEqual(stale, {...fresh, observedAt:fresh.observedAt-86400});
  assert.deepEqual(partial, {...fresh, total:null});
  assert.equal(observationState(stale), "stale");
  assert.equal(observationState(partial), "partial");
});
