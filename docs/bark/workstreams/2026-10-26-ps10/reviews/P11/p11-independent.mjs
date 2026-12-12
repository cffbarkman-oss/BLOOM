/** Independent pure review and literal-loopback controls. No financial mutations or real services. */
import assert from 'node:assert/strict';import {resolve,join} from 'node:path';import {pathToFileURL} from 'node:url';import {request} from 'node:http';
const root=resolve(process.argv[2]),load=p=>import(pathToFileURL(join(root,p)));
const form=await load('phase-a/launchpad/overnight/beneficiary-study/proposal-form.mjs'),model=await load('phase-a/launchpad/overnight/beneficiary-study/model.mjs'),{startBeneficiaryHarness}=await load('phase-a/launchpad/overnight/beneficiary-study/server.mjs');
const cards=model.scenarioCards().map(c=>model.presentCard(c.id)),allBefore=JSON.stringify(cards),facts=form.proposalFacts(cards),draft={holderId:'mock-holder',charityId:'mock-charity',holderPercent:'60',charityPercent:'40'},source=structuredClone(cards.find(c=>c.id==='prospective')),checks=[];
const a=structuredClone(draft),s=structuredClone(source),f=structuredClone(facts),expectedSource=await form.proposalFingerprint(s),pending=form.reviewProposal(a,s,f);
a.holderPercent='50';a.charityPercent='50';s.description+=' newer';f.holder.name+=' newer';const review=await pending;
assert.deepEqual(review.draft,draft);assert.equal(review.sourceFingerprint,expectedSource);assert.equal(await form.proposalReviewMatches(review,draft,source,facts),true);assert.equal(await form.proposalReviewMatches(review,a,s,f),false);checks.push('async input capture/detachment and exact later-match rejection');
for(const field of ['eligibility','creatorAuthorization','adapter','funding'])assert.equal(review[field],'UNKNOWN');assert.equal(review.operation,'NONE');assert.equal(review.notice,'NOT_STARTED');assert.equal(review.effectiveBoundary,'UNSCHEDULED');
assert.equal(await form.proposalReviewMatches({...review,operation:'CLAIM'},draft,source,facts),false);assert.equal(await form.proposalReviewMatches({...review,funding:'VERIFIED'},draft,source,facts),false);checks.push('forged operation/funding review rejected; no qualification inferred');
let bad=0;for(const text of ['+60','６０','60\n','60 ','0x3c','6e1','060','60.000','-0',null,60]){assert.throws(()=>form.validateProposal({...draft,holderPercent:text},facts));bad++;}
for(const extra of [{account:'x'},{sourceAmount:'100'},{effectiveDate:'tomorrow'}])assert.throws(()=>form.validateProposal({...draft,...extra},facts));checks.push('strict percentage and extra-authority controls:'+bad);
let getterCalls=0;const hostile=structuredClone(source);Object.defineProperty(hostile,'description',{enumerable:true,get(){getterCalls++;return 'x';}});await assert.rejects(form.reviewProposal(draft,hostile,facts));assert.equal(getterCalls,0);
const cycle={};cycle.self=cycle;await assert.rejects(form.proposalFingerprint(cycle));await assert.rejects(form.proposalFingerprint(Object.fromEntries(Array.from({length:12},(_,i)=>['field'+i,'x'.repeat(12000)]))));checks.push('source getter, cycle and aggregate fingerprint byte-limit refusal');
assert.equal(await form.proposalFingerprint({b:2,a:1}),await form.proposalFingerprint({a:1,b:2}));assert.equal(JSON.stringify(cards),allBefore);checks.push('canonical key order and original seven cards unchanged');
let h;const http=[];try{h=await startBeneficiaryHarness();const before=await(await fetch(h.origin+'/api/study')).text();
 for(const [path,init,status]of [
  ['/proposal-form.mjs?x=1',{},404],['//proposal-form.mjs',{},404],['/%70roposal-form.mjs',{},404],['/api/claim',{},404],['/api/apply',{},404],
  ['/proposal-form.mjs',{method:'POST'},405],['/api/study',{method:'OPTIONS'},405],['/api/study',{headers:{Origin:'https://invalid.example'}},403],['/api/study',{headers:{Cookie:'synthetic=1'}},403],['/api/study',{headers:{Host:h.origin.slice(7).replace('127.0.0.1','localhost')}},403]
 ]){const actual=init.headers?.Host?await new Promise((ok,no)=>{const req=request(h.origin+path,init,res=>{res.resume();res.on('end',()=>ok(res.statusCode));});req.on('error',no);req.end();}):(await fetch(h.origin+path,init)).status;http.push({path,status:actual,rawHostTransport:Boolean(init.headers?.Host)});assert.equal(actual,status,JSON.stringify({path,init}));}
 assert.equal(await(await fetch(h.origin+'/api/study')).text(),before);checks.push('ten HTTP negative controls; exact read-only API bytes unchanged');
}finally{if(h)await h.close();}
console.log(JSON.stringify({status:'PASS_FINITE_NONFINANCIAL_REVIEW_ONLY',checks,http,originalCardsUnchanged:JSON.stringify(cards)===allBefore,newOperationsOrFinancialActions:0,modelProviderOrExternalCalls:0},null,2));
