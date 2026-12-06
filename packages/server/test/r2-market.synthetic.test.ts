import assert from "node:assert/strict";
import { test } from "node:test";
import { matchRoute } from "@bark/api";
import { evidence, createEvidenceBundle } from "@bark/evidence";
import { MarketService, ListingService, RouteQuoteService, type ListingRecord, type RouteQuoteRequest } from "@bark/market";
import { InMemoryRepository } from "@bark/project";
import { discover, FixtureReplaySource, projectEvents,createVenueRegistry, type FixtureEvent } from "@bark/projection";
import { readMarket,type R2MarketPorts } from "../src/routes/r2/market.js";
const synthetic=true as const;
const now=1700000000,at=new Date(now*1000).toISOString(),id="synthetic-project",mint="synthetic-mint",other="synthetic-other";
const programId="synthetic-program",amount=9007199254740993123n;
const event:FixtureEvent={synthetic,id:"synthetic-event:0",signature:"synthetic-event",index:0,slot:1,blockTime:now,
  kind:"launch",source:"bark",projectId:id,chain:"solana-localnet",mint,programId,commitment:"confirmed",observedAt:at,
  payload:{type:"stage",stage:"published"}};
const tools={evidence,createEvidenceBundle},reference={id:"synthetic-origin",source:"synthetic-fixture",observedAt:at};
const context={source:"synthetic-fixture",observedAt:now,coverage:{examined:1,total:null},confidence:null};
function setup(listed=true){
  const listings=new ListingService(new InMemoryRepository<ListingRecord>(()=>at));
  const calls:RouteQuoteRequest[]=[];
  const projection=projectEvents(new FixtureReplaySource([event]),createVenueRegistry([{programId,name:"Synthetic venue",role:"curve",accounts:{}}]));
  const service=new MarketService({projection,discover,tools,listings,commitment:"confirmed",inputs:new Map([[id,{
    origin:{status:"observed",value:"bark-launched",evidence:reference},
    identity:evidence("fact","synthetic.identity",{state:"observed",value:{name:"Synthetic token",symbol:"SYN"}},context),
  }]]),quotes:new RouteQuoteService({async quote(request){
    calls.push(request);
    return {state:"observed",context,value:{request,quote:{inAmount:request.amount,outAmount:3n},fees:{feeBps:0}}};
  }},tools)});
  if(listed) service.review(id,"synthetic-administrator",at); // Explicit synthetic fixture setup only.
  return {ports:{service} as R2MarketPorts,listings,calls};
}
const read=(ports:R2MarketPorts|undefined,path:string,mode:"paper"|"demo"="demo")=>{
  const url=new URL("http://synthetic.invalid"+path);
  const match=matchRoute("GET",url.pathname);
  assert.ok(match);
  return readMarket(ports,url,match,now,mode);
};
const market="/v1/views/r2/marketplace",terminal="/v1/views/r2/terminal/"+id,
  intelligence="/v1/views/r2/intelligence/"+id,listing="/v1/views/r2/listing-ops/"+id;
const query="?inputMint="+other+"&outputMint="+mint+"&amount="+amount;
test("read adapters retain real captured synthetic project data",async()=>{
  const {ports,calls,listings}=setup();
  const prior=listings.get(id);
  const catalog=await read(ports,market+"?q="+mint+"&limit=1");
  assert.equal(catalog.screen,"R2-01");
  if(catalog.screen!=="R2-01") throw new Error("unexpected screen");
  assert.equal(catalog.data?.results[0]?.id,id);
  assert.equal(catalog.data?.results[0]?.match,"exact-address");
  assert.equal((await read(ports,terminal)).screen,"R2-02");
  assert.equal((await read(ports,intelligence)).screen,"R2-03");
  assert.equal((await read(ports,listing)).screen,"R2-10");
  assert.equal(calls.length,0);
  assert.deepEqual(listings.get(id),prior);
});
test("preview binds subject, network, mode and listing without effects",async()=>{
  const {ports,calls}=setup();
  const result=await read(ports,terminal+query);
  assert.equal(result.screen,"R2-02");
  if(result.screen!=="R2-02") throw new Error("unexpected screen");
  assert.equal(result.data?.preview.label,"non-binding");
  assert.equal(result.data?.preview.data?.quote.inAmount.value,amount.toString());
  assert.equal(result.data?.preview.data?.fees.signatureFeeLamports.value,null);
  assert.deepEqual(result.data?.execution,{status:"frontier-pending",item:"F6"});
  assert.equal(calls.length,1);
  await assert.rejects(read(ports,terminal+query+"&network=devnet"),{code:"bad_request"});
  await assert.rejects(read(ports,terminal+query.replace(mint,"synthetic-wrong")),{code:"bad_request"});
  await read(ports,terminal+query,"paper");
  assert.equal(calls.length,1);
  const pending=setup(false);
  await read(pending.ports,terminal+query);
  assert.equal(pending.calls.length,0);
});
test("market read input and feature unavailability are explicit",async()=>{
  const {ports,calls}=setup();
  for(const q of ["?limit=0","?limit=201","?limit=02","?sort=arbitrary","?q=%00"]){
    await assert.rejects(read(ports,market+q),{code:"bad_request"});
  }
  for(const q of ["?inputMint=synthetic-only",query.replace(amount.toString(),"00"),query+"&network=mainnet"]){
    await assert.rejects(read(ports,terminal+q),{code:"bad_request"});
  }
  await assert.rejects(read(undefined,market),{code:"not_implemented"});
  await assert.rejects(read(ports,"/v1/views/r2/terminal/synthetic-missing"),{code:"not_found"});
  assert.equal(calls.length,0);
});

test("R2 marketplace compliance refuses unapproved promotional catalogue without changing factual project reads", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  process.env.BARK_FRONTIER_PROFILE = "test";
  const { ports } = setup();
  const project = await read(ports, intelligence);
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    const fail = () => assert.fail("restricted read reached catalogue port");
    const injected: R2MarketPorts = {
      service: { search: fail, discovery: fail, project: ports.service.project.bind(ports.service),
        holders: ports.service.holders.bind(ports.service), evidence: ports.service.evidence.bind(ports.service),
        quote: ports.service.quote.bind(ports.service) },
    };
    await assert.rejects(() => read(injected, market), { code: "compliance-pending" });
    await assert.rejects(() => read(injected, market + "?q=SYN"), { code: "compliance-pending" });
    assert.deepEqual(await read(injected, intelligence), project);
  }
});

test("R2 embed compliance refuses approved fixture framing preview before project access outside test", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  process.env.BARK_FRONTIER_PROFILE = "test";
  const { ports } = setup();
  const { readEmbed } = await import("../src/routes/r2/conditional.js");
  const origin = "https://synthetic-partner.invalid";
  let reads = 0;
  const embed = {
    bind: () => ({ synthetic: true as const, projectId: id, origin, expiresAt: now + 10 }),
    projects: { project(projectId: string) { reads++; return ports.service.project(projectId); } },
  };
  assert.equal(readEmbed(embed, "demo", "synthetic-credential", id, origin, now).screen, "R2-11");
  assert.equal(reads, 1);
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    assert.throws(() => readEmbed(embed, "demo", "synthetic-credential", id, "https://other.invalid", now), { code: "unauthorized" });
    assert.throws(() => readEmbed(embed, "demo", "synthetic-credential", id, origin, now + 10), { code: "unauthorized" });
    assert.throws(() => readEmbed(embed, "demo", "synthetic-credential", id, origin, now), { code: "compliance-pending" });
    assert.equal(reads, 1);
    assert.equal((await read(ports, intelligence)).screen, "R2-03");
  }
});
