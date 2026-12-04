import assert from "node:assert/strict";
import { test } from "node:test";
import {buildMarketplace,buildTerminal,buildIntelligence,buildListingOps,marketObservation,missingMarketObservation,recordedDefaultListing,
  type MarketObservation,type MarketProjectSource,type MarketSearchSource,type PreviewRequest,type PreviewSource,
  type HolderSource,type ResearchSource } from "../src/views/r2/market.js";

const synthetic=true;
const time=1_700_000_000;
const age={observedAt:time,asOf:time+5,ageSeconds:5,limitSeconds:null,freshness:"unknown" as const};
const fieldAges={name:age,symbol:age,address:age,stage:age,rankingInputs:{recency:age,volume:age,holders:age,graduationProgress:age}};
const known=<T>(value:T,method="synthetic.measurement"):MarketObservation<T>=>({
  kind:"fact",state:"observed",value,source:"synthetic-fixture",observedAt:time,method,coverage:{examined:1,total:null},
  confidence:{basis:"source-reported",score:.5},modelCard:null,
});
const missing=<T>()=>missingMarketObservation<T>("synthetic.measurement");
const reference={id:"synthetic-origin",source:"synthetic-fixture",observedAt:new Date(time*1000).toISOString()};
const listing=known({
  status:"listed",admission:{state:"admitted",reason:"bark-origin-observed",evidenceReferences:[reference]},originState:"observed",delistReason:null,
  history:[{action:"admission",at:reference.observedAt,reason:"bark-origin-observed",status:"listed",actorId:"synthetic-admin"}],
} as const);
const project:MarketProjectSource={
  id:"synthetic-project",name:known("Synthetic Token"),symbol:known("SYN"),address:known({chain:"solana-localnet",address:"synthetic-mint"}),
  rankingInputs:{recency:known(time),volume:missing(),holders:known(0),graduationProgress:missing()},listing,commitment:"confirmed",stage:known("published"),
  group:"new",streamCoverage:missing(),projectionAge:age,fieldAges:{...fieldAges,priceUsd:age,liquidityUsd:age,chart:age,history:age},
  priceUsd:known(.2),liquidityUsd:missing(),chart:missing(),history:missing(),
};
const catalog:MarketSearchSource={query:"",sort:"recency",ordering:["exact-address","selected-data-desc","prefix","approximate-prefix","project-id-asc"],
  rankingInputs:["recency","volume","holders","graduationProgress"],total:0,results:[],state:"unknown",coverage:{examined:null,total:null}};
const request:PreviewRequest={inputMint:"synthetic-other",outputMint:"synthetic-mint",amount:9007199254740993123n,network:"simulation"};
const preview:PreviewSource={projectId:project.id,listing,state:"observed",coverage:{examined:null,total:null},preview:{
  kind:"route-quote-preview",request,state:"observed",coverage:{examined:null,total:null},quote:{
    inAmount:known(request.amount),outAmount:missing(),otherAmountThreshold:missing(),slippageBps:missing(),priceImpactPct:missing(),
    swapUsdValue:missing(),contextSlot:missing(),timeTaken:missing(),routePlan:missing(),
  },fees:{feeBps:known(0),feeMint:missing(),signatureFeeLamports:missing(),prioritizationFeeLamports:missing(),rentFeeLamports:missing()},
  expiry:{expiresAt:missing(),lastValidBlockHeight:missing()},
}};
test("market view distinguishes unset observations from empty catalog",()=>{
  const partial=buildMarketplace("demo",catalog,50);
  assert.equal(partial.synthetic,synthetic);
  assert.equal(partial.state,"partial");
  assert.equal(partial.data?.matchingCount,null);
  assert.equal(partial.data?.localResultCount,null);
  const empty=buildMarketplace("demo",{...catalog,state:"observed"},50);
  assert.equal(empty.state,"empty");
  assert.equal(empty.data?.matchingCount,0);
  const view=buildMarketplace("demo",{...catalog,state:"observed",total:1,results:[{...project,match:"browse"}]},50);
  assert.equal(view.state,"partial");
  assert.equal(view.data?.results[0]?.rankingInputs.holders.value,0);
  assert.equal(view.data?.results[0]?.rankingInputs.volume.value,null);
  assert.equal(view.data?.results[0]?.commitment,"confirmed");
});
test("catalog retains original recorded listing and source ages",()=>{
  const stale={...project,fieldAges:{...project.fieldAges,name:{...age,freshness:"stale" as const}}};
  const view=buildMarketplace("demo",{...catalog,state:"observed",total:1,results:[{...stale,match:"exact-address"}]},50);
  assert.equal(view.state,"stale");
  assert.equal(view.data?.results[0]?.fieldAges.name.observedAt,time);
  assert.equal(view.data?.results[0]?.match,"exact-address");
  assert.doesNotMatch(JSON.stringify(view),/actorId|synthetic-admin/);
  assert.equal(view.action,"blocked");
});
test("wider recorded policy cannot qualify catalog or preview",()=>{
  const widened={...project,listing:known({...listing.value!,admission:{...listing.value!.admission,reason:"configured-policy" as const}})};
  assert.equal(recordedDefaultListing(widened.listing),false);
  assert.throws(()=>buildMarketplace("demo",{...catalog,state:"observed",total:1,results:[{...widened,match:"browse"}]},50));
  const result=buildTerminal("demo",widened,request,preview);
  assert.equal(result.state,"blocked");
  assert.equal(result.data?.preview.data,null);
  const ops=buildListingOps("demo",widened);
  assert.equal(ops.data?.listing.value?.admission.reason,"configured-policy");
  assert.equal(ops.action,"blocked");
});
test("terminal preserves exact nonbinding observations without deriving review",()=>{
  const result=buildTerminal("demo",project,request,preview);
  assert.equal(result.data?.preview.label,"non-binding");
  assert.equal(result.data?.preview.data?.quote.inAmount.value,request.amount.toString());
  assert.equal(result.data?.preview.data?.fees.feeBps.value,0);
  assert.equal(result.data?.preview.data?.fees.signatureFeeLamports.value,null);
  assert.equal(result.data?.preview.data?.expiry.expiresAt.value,null);
  assert.equal(result.data?.preview.validity.status,"unavailable");
  assert.deepEqual(result.data?.disclosureRegions,["identity","warnings","authority","fees"]);
  assert.deepEqual(result.data?.executableQuote,{status:"frontier-pending",item:"F3"});
  assert.deepEqual(result.data?.execution,{status:"frontier-pending",item:"F6"});
  assert.equal(result.action,"blocked");
  assert.equal(buildTerminal("paper",project,request,preview).data?.preview.data,null);
  const mismatch={...preview,preview:{...preview.preview!,request:{...request,amount:1n}}};
  assert.equal(buildTerminal("demo",project,request,mismatch).data?.preview.data,null);
});
test("market metadata checks finite values and independent coverage",()=>{
  const v=known(0);
  assert.deepEqual(marketObservation(v,x=>x),v);
  assert.throws(()=>marketObservation({...v,coverage:{examined:2,total:1}},x=>x));
  assert.throws(()=>marketObservation({...v,observedAt:Number.NaN},x=>x));
  assert.throws(()=>marketObservation({...v,confidence:{basis:"source-reported",score:2}},x=>x));
  assert.throws(()=>marketObservation({...v,kind:"prediction"},x=>x));
  assert.throws(()=>marketObservation({...v,state:"unknown"},x=>x));
});
test("intelligence withholds private attribution and unsupported forecasts",()=>{
  const risk={...known([{id:"liquidity",severity:.6,weight:1}],"market-intel.assessRisk"),kind:"risk" as const,
    modelCard:{detector:"market-intel.assessRisk",labels:{total:282,rug:213,unclear:47,survivor:22},
      heldOutValidated:false as const,calibrationReference:null,caveats:["Historical skewed labels"]}};
  const metrics={...known({mint:"synthetic-mint",trades:2,buys:1,sells:1,reportedAttributed:1,reportedUnattributed:1,
    amountIncomplete:1,uniqueTraders:1,firstTradeAt:time,lastTradeAt:time,orderUnknown:true,wallet:"synthetic-withheld-owner"},
    "market-intel.deriveTokenMetrics"),kind:"interpretation" as const,modelCard:{...risk.modelCard,detector:"market-intel.deriveTokenMetrics"}};
  const privateHistory=known([{creatorAddress:"synthetic-withheld-owner"}],"projection.developerHistory");
  const prediction={...risk,kind:"prediction" as const};
  const riskyNoCard={...risk,modelCard:null};
  const evidence:ResearchSource={projectId:project.id,state:"observed",coverage:{examined:null,total:null},projectionAge:age,bundle:{
    subject:{kind:"token",mint:"synthetic-mint"},asOf:time+5,entries:[risk,privateHistory,prediction,riskyNoCard,metrics],
    grade:{freshness:[{index:0,observedAt:time,ageSeconds:5}]},
  }};
  const snapshot=known({snapshotReference:"synthetic-snapshot",population:"token-accounts" as const,truncated:true,
    accounts:[{address:"synthetic-token-account",owner:"synthetic-withheld-owner",amount:request.amount}],observedSupply:request.amount});
  const holders:HolderSource={projectId:project.id,snapshot:{...snapshot,coverage:{examined:1,total:1}},totalSupply:missing(),
    supplyCoverage:known({numerator:request.amount,denominator:request.amount}),holderCount:missing(),projectionAge:age,
    fieldAges:{snapshot:age,totalSupply:age,supplyCoverage:age,holderCount:age}};
  const view=buildIntelligence("demo",project,evidence,holders);
  assert.equal(view.data?.research?.risks.length,2);
  assert.equal(view.data?.research?.interpretations.length,1);
  assert.equal(view.data?.research?.sourceState,"observed");
  assert.equal(view.data?.research?.risks[0]?.observation.source,"synthetic-fixture");
  assert.equal(view.data?.research?.risks[0]?.observation.observedAt,time);
  assert.equal(view.data?.research?.risks[0]?.observation.confidence?.basis,"source-reported");
  assert.equal(view.data?.research?.risks[1]?.observation.state,"unavailable");
  assert.deepEqual(view.data?.holders?.snapshot.coverage,{examined:1,total:null});
  assert.equal(view.data?.holders?.snapshot.value?.accounts[0]?.rawBaseUnits,request.amount.toString());
  assert.equal(view.data?.holders?.holderCount.value,null);
  assert.doesNotMatch(JSON.stringify(view),/synthetic-withheld-owner|prediction|creatorAddress/);
  assert.equal(view.data?.developerHistory.status,"unavailable");
  assert.equal(view.action,"blocked");
});
test.todo("F3 executable all-in route review requires qualified terms");
test.todo("F6 venue execution plan and authorization stay pending");
