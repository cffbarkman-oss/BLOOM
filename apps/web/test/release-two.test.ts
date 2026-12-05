import assert from "node:assert/strict";
import test from "node:test";
import { BarkApiClient } from "@bark/api-client";
import { releaseTwoFixture } from "../src/release-two-fixture.js";

function fixtureClient() {
  const read=releaseTwoFixture();
  return new BarkApiClient("http://fixture.invalid",async (input,init)=>{
    assert.equal(init?.method,"GET");
    const result=await read(new URL(String(input)));
    return new Response(JSON.stringify(result,(_,v:unknown)=>typeof v==="bigint" ? v.toString() : v),
      {status:result===null ? 404 : 200,headers:{"content-type":"application/json","cache-control":"no-store"}});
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
  assert.deepEqual(await read(url), {
    synthetic: true, profile: "test", project: "fixture-oriole",
    asset: {chain:"solana-localnet",address:"fixture-ORI"},
    decision: "refused", decidedAt: "2026-12-03T14:02:00.000Z",
    appealedAt: "2026-12-03T14:03:00.000Z", outcome: "reconsideration-requested",
    reviewedAt: "2026-12-03T14:04:00.000Z", state: "rejected",
  });
  url.searchParams.set("requester", "other");
  assert.equal(await read(url), null);
});
