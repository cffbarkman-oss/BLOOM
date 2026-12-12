import assert from 'node:assert/strict';import {resolve,join} from 'node:path';import {pathToFileURL} from 'node:url';
const root=resolve(process.argv[2]),load=p=>import(pathToFileURL(join(root,p)).href);
const {costAmount,feeCostView,feeCostBreakdown,traderCostSummary,traderCostReceipts}=await load('phase-a/launchpad/overnight/interface/activity-ui.js');
let formatting=0,controls=0;
for(let d=0;d<=18;d++)for(const n of [0n,1n,9n,10n,999n,10n**BigInt(d),10n**BigInt(d)+1n,BigInt('9'.repeat(80))]){
 const scale=10n**BigInt(d),whole=n/scale,rem=n%scale,frac=rem.toString().padStart(d,'0').replace(/0+$/,'');
 const expected=whole.toString()+(d&&frac?'.'+frac:'');
 assert.ok(costAmount(n.toString(),'UNIT',d).startsWith(expected+' UNIT '));formatting++;
}
for(const value of [null,undefined,'',-1,1,'01','1.0','1e2','-0',' 1','9'.repeat(81)]){assert.equal(costAmount(value,'UNIT',6),'Unavailable / not supplied');controls++;}
for(const d of [-1,19,1.5,'6',NaN,null]){assert.ok(costAmount('1','UNIT',d).includes('asset / decimals unavailable'));controls++;}
const common={grossUnits:'10000',serviceUnits:'1000',creatorRetainedUnits:'120',holderOwedUnits:'50',charityOwedUnits:'20',creatorDustOwedUnits:'10',supportUnits:'50',cashbackOwedUnits:'100',referralOwedUnits:'200'};
for(const mode of ['NONE','INSIDE_SERVICE','ADDITIONAL']){
 const f={...common,providerTreatment:mode,providerUnits:mode==='NONE'?'0':'17',operationsUnits:mode==='INSIDE_SERVICE'?'683':'700',totalFeeUnits:mode==='ADDITIONAL'?'1267':'1250',netReserveUnits:mode==='ADDITIONAL'?'8733':'8750'},old=JSON.stringify(f),v=feeCostView(f);
 assert.equal(v.creator,'200');assert.equal(v.service,'1000');assert.equal(v.components,f.totalFeeUnits);assert.equal(v.gross,'10000');assert.ok(v.componentsMatch&&v.serviceMatch&&v.grossMatch);
 for(const k of ['creatorRetainedUnits','holderOwedUnits','charityOwedUnits','creatorDustOwedUnits','supportUnits','totalFeeUnits']){const x=structuredClone(f);delete x[k];assert.equal(feeCostView(x).componentsMatch,false);controls++;}
 for(const k of ['cashbackOwedUnits','referralOwedUnits','operationsUnits']){const x=structuredClone(f);x[k]='bad';assert.equal(feeCostView(x).serviceMatch,false);controls++;}
 const html=feeCostBreakdown(f,'UNIT',0,'<script>alert(1)</script>');assert.ok(!html.includes('<script>'));assert.ok(html.includes('Do not add them again'));assert.ok(html.includes('unknown, not zero'));assert.equal(JSON.stringify(f),old);
}
const quote={tokenId:'OLD',side:'sell',integrity:'ORIGINAL_DIGEST',debitUnits:'1234567',receivedUnits:'7654321',returnedQuoteDustUnits:'0',fee:{}};
for(const status of ['SUBMITTED','OUTCOME_UNKNOWN','INVALID']){const html=traderCostSummary(quote,{status});assert.ok(html.includes('there is no final synthetic receipt'));assert.ok(!html.includes('Actual recorded synthetic debit'));controls++;}
for(const status of ['SIMULATED_FAILED','SIMULATED_CONFIRMED']){const html=traderCostSummary(quote,{status,receipt:{actualDebitUnits:'0',actualReceivedUnits:'0'}});assert.ok(html.includes('0 OLD'));assert.ok(html.includes('0 MOCK-Q'));controls++;}
const state={quote:{tokenId:'NEW',integrity:'NEW_DIGEST'},receipts:[{id:'receipt-old',status:'SIMULATED_CONFIRMED',quote,actualDebitUnits:'1234567',actualReceivedUnits:'7654321'}]},before=JSON.stringify(state),html=traderCostReceipts(state);assert.ok(html.includes('ORIGINAL_DIGEST'));assert.ok(!html.includes('NEW_DIGEST'));assert.ok(html.includes('1.234567 OLD'));assert.ok(html.includes('7.654321 MOCK-Q'));assert.equal(JSON.stringify(state),before);
console.log(JSON.stringify({root,formattingVectors:formatting,independentNegativeAndStatusControls:controls,providerModes:3,priorReceiptIdentityRetained:true,inputUnchanged:true,qualification:'display only; no fee model rerun'},null,2));
