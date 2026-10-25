/** Source-linked planning validation and explicit MOCK review, never a transaction builder. */
import {mockBoundary,assertMockBoundary} from './boundary.mjs';
import {POLICY,HISTORY,units,need,keys,id,integer,utc,digest,seal,verify,scale} from './primitives.mjs';
export const templates=Object.freeze({'MOCK-SOLANA-CURVE-V1':Object.freeze({path:'curve_to_pool',planningReferences:['solana-S1','solana-S2']}),'MOCK-SOLANA-DIRECT-V1':Object.freeze({path:'direct_pool',planningReferences:['solana-S3M','solana-S3R']})});
const draftFields=['id','creatorId','name','ticker','templateId','token','quote','curve','direct','lockProfile'];
export function createDraft(input){
 keys(input,draftFields,['description']);id(input.id);id(input.creatorId);need(typeof input.name==='string'&&input.name.length<=80&&typeof input.ticker==='string'&&input.ticker.length<=12,'BOUNDED_PROJECT_TEXT_REQUIRED');
 need(input.description===undefined||typeof input.description==='string'&&input.description.length<=1000,'BOUNDED_OPTIONAL_DESCRIPTION');
 return seal({kind:'MOCK_DRAFT',policyVersion:POLICY,historyDigest:HISTORY,boundary:mockBoundary(),...structuredClone(input),description:input.description??'',disclosures:['LOCAL MOCK / UNSIGNED / NO LAUNCH','Provisional planning values; no provider qualification','Missing evidence is not safety; optional AI/media never grants permission']});
}
export function validateDraft(draft){
 const body=verify(draft);keys(body,['kind','policyVersion','historyDigest','boundary',...draftFields,'description','disclosures']);assertMockBoundary(body.boundary);need(body.kind==='MOCK_DRAFT'&&body.policyVersion===POLICY&&body.historyDigest===HISTORY,'LOCAL_POLICY_OR_SOURCE_CHANGED');
 need(typeof body.name==='string'&&body.name.length<=80&&body.name.trim()&&typeof body.ticker==='string'&&body.ticker.length<=12&&body.ticker.trim(),'PROJECT_IDENTITY_REQUIRED');need(typeof body.description==='string'&&body.description.length<=1000,'BOUNDED_OPTIONAL_DESCRIPTION');need(digest(body.disclosures)===digest(['LOCAL MOCK / UNSIGNED / NO LAUNCH','Provisional planning values; no provider qualification','Missing evidence is not safety; optional AI/media never grants permission']),'MOCK_DISCLOSURES_REQUIRED');id(body.id);id(body.creatorId);need(Object.hasOwn(templates,body.templateId),'UNKNOWN_MOCK_TEMPLATE');
 const token=body.token,quote=body.quote;keys(token,['id','tokenProgram','decimals','maximumUnits','teamUnits','creatorBuyUnits']);keys(quote,['id','decimals']);id(token.id);id(quote.id);need(token.id!==quote.id,'DISTINCT_TOKEN_QUOTE_IDS');need(token.tokenProgram==='MOCK_TOKEN_PROGRAM','NO_REAL_OR_UNQUALIFIED_TOKEN_PROGRAM');scale(token.decimals);scale(quote.decimals);
 need(units(token.maximumUnits)>0n&&units(token.teamUnits)===0n&&units(token.creatorBuyUnits)===0n,'ZERO_TEAM_NO_REQUIRED_BUY_ONLY');
 need(['MOCK_NONE','MOCK_DBC_CANDIDATE_A'].includes(body.lockProfile),'UNKNOWN_PLANNING_PROFILE');
 const template=templates[body.templateId];
 if(template.path==='curve_to_pool'){
  need(body.direct===null,'DIRECT_FIELDS_NOT_CURVE_DEFAULTS');keys(body.curve,['saleUnits','grossPoolUnits','netPoolUnits','netQuoteUnits','tokenDeductionBps']);const c=body.curve;const t=scale(token.decimals),q=scale(quote.decimals);
  need(units(token.maximumUnits)===1000000000n*t&&units(c.saleUnits)===800000000n*t&&units(c.netPoolUnits)===200000000n*t&&units(c.netQuoteUnits)===25000n*q,'PROVISIONAL_CURVE_REFERENCE_ONLY');
  need(units(c.saleUnits)+units(c.grossPoolUnits)===units(token.maximumUnits),'SUPPLY_NOT_CONSERVED');const rate=units(c.tokenDeductionBps);need(rate<=10000n,'DEDUCTION_RATE_RANGE');
  need(units(c.grossPoolUnits)*(10000n-rate)/10000n===units(c.netPoolUnits),'CURVE_NET_TOKEN_TARGET_CONFLICT');
 }else{
  need(body.curve===null&&body.lockProfile==='MOCK_NONE','DIRECT_HAS_NO_CURVE_OR_DBC_PROFILE');keys(body.direct,['baseDepositUnits','quoteDepositUnits','range']);need(units(body.direct.baseDepositUnits)>0n&&units(body.direct.baseDepositUnits)<=units(token.maximumUnits)&&units(body.direct.quoteDepositUnits)>0n&&body.direct.range==='MOCK_FULL_RANGE','EXPLICIT_DIRECT_PAIR_REQUIRED');
 }
 return seal({kind:'MOCK_TEMPLATE_VALIDATED',policyVersion:POLICY,draft,configurationDigest:body?draft.integrity:null,path:template.path,planningReferences:template.planningReferences,providerSelected:false,qualification:'mock_only_not_provider_qualified',readiness:{local:'VALIDATED',provider:'UNKNOWN',production:'UNQUALIFIED'}});
}
export function feePreview(input){
 keys(input,['label','basis','rounding','grossUnits','serviceBps','creatorBps','supportBps','provider','cashbackServicePercent','referralPercent','creatorSplit']);need(input.label==='PROVISIONAL_MOCK_FEE_MODEL'&&input.basis==='GROSS_QUOTE_INPUT'&&input.rounding==='FLOOR','EXPLICIT_MOCK_FEE_BASIS_REQUIRED');
 need(input.serviceBps==='60'&&input.creatorBps==='3'&&input.supportBps==='5','PROVISIONAL_RATES_ONLY');const gross=units(input.grossUnits);need(gross>0n,'POSITIVE_MOCK_QUOTE');
 keys(input.provider,['treatment','amountUnits']);need(['NONE','INSIDE_SERVICE','ADDITIONAL'].includes(input.provider.treatment),'PROVIDER_FEE_COUNTED_ONCE');const provider=units(input.provider.amountUnits);need(input.provider.treatment!=='NONE'||provider===0n,'NONE_PROVIDER_ZERO_COST');
 const service=gross*60n/10000n,creator=gross*3n/10000n,support=gross*5n/10000n;
 const cashbackPct=units(input.cashbackServicePercent),referralPct=units(input.referralPercent);need(cashbackPct<=25n&&[0n,15n].includes(referralPct),'EXPLICIT_PILOT_REWARD_BOUNDS');
 const inside=input.provider.treatment==='INSIDE_SERVICE'?provider:0n,additional=input.provider.treatment==='ADDITIONAL'?provider:0n,cashback=service*cashbackPct/100n;need(inside+cashback<=service,'PROVIDER_CASHBACK_EXCEEDS_SERVICE');const referral=(service-inside-cashback)*referralPct/100n,operations=service-inside-cashback-referral;
 keys(input.creatorSplit,['retainedPercent','holderPercent','charityPercent']);const split=['retainedPercent','holderPercent','charityPercent'].map(k=>units(input.creatorSplit[k]));need(split.reduce((a,b)=>a+b,0n)===100n,'CREATOR_SPLIT_MUST_TOTAL_100');
 const retained=creator*split[0]/100n,holders=creator*split[1]/100n,charity=creator*split[2]/100n,dust=creator-retained-holders-charity,total=service+creator+support+additional;need(total<=gross,'FEES_EXCEED_GROSS');
 return seal({kind:'MOCK_FEE_PREVIEW',label:input.label,basis:input.basis,rounding:input.rounding,grossUnits:gross.toString(),netReserveUnits:(gross-total).toString(),totalFeeUnits:total.toString(),serviceUnits:service.toString(),providerUnits:provider.toString(),creatorRetainedUnits:retained.toString(),holderOwedUnits:holders.toString(),charityOwedUnits:charity.toString(),creatorDustOwedUnits:dust.toString(),supportUnits:support.toString(),cashbackOwedUnits:cashback.toString(),referralOwedUnits:referral.toString(),operationsUnits:operations.toString(),providerTreatment:input.provider.treatment,displayOnly:true});
}
export function reviewTerms(validated,terms,now){
 verify(validated);const again=validateDraft(validated.draft);need(again.integrity===validated.integrity,'VALIDATION_CHANGED');utc(now);keys(terms,['label','operationId','quoteId','issuedAt','expiresAt','permissionVersion','refundOwnerId','allowedSuccessorId','budgetUnits','maxCostUnits','maxDebitUnits','minimumNetUnits','feeModel']);
 need(terms.label==='ARTIFICIAL_LOCAL_FIXTURE_NOT_PROVIDER_QUOTE'&&terms.permissionVersion===POLICY,'MOCK_TERMS_LABEL_OR_POLICY');id(terms.operationId);id(terms.quoteId);id(terms.allowedSuccessorId);need(terms.refundOwnerId===validated.draft.creatorId,'REFUND_ENTITLEMENT_OWNER');utc(terms.issuedAt);utc(terms.expiresAt);need(terms.issuedAt<=now&&now<terms.expiresAt,'MOCK_QUOTE_EXPIRED_OR_NOT_YET_VALID');
 const fees=feePreview(terms.feeModel),cost=units(terms.maxCostUnits),deposit=validated.path==='direct_pool'?units(validated.draft.direct.quoteDepositUnits):0n;need(cost>0n&&cost+deposit<=units(terms.maxDebitUnits)&&units(terms.maxDebitUnits)<=units(terms.budgetUnits),'EXPLICIT_MOCK_COST_DEBIT_CEILING');need(units(terms.minimumNetUnits)<=units(fees.netReserveUnits),'MINIMUM_RECEIPT_BREACH');
 if(validated.path==='curve_to_pool')need(fees.netReserveUnits===validated.draft.curve.netQuoteUnits,'GROSS_NET_SCRIPTED_CURVE_QUOTE_MISMATCH');
 return seal({kind:'MOCK_TERMS_REVIEW_REQUIRED',policyVersion:POLICY,validated,terms:structuredClone(terms),fees,maximumCreatorCommitmentUnits:(cost+deposit).toString(),note:'Illustrated trade fee preview is separate from creator setup-cost budget and direct initial deposits. No fee or fund is handled.'});
}
export function preparePlan(review,consent,now){
 verify(review);need(reviewTerms(review.validated,review.terms,now).integrity===review.integrity,'REVIEW_CHANGED');keys(consent,['actorId','nonce','reviewDigest','configurationDigest','acceptMockOnly']);id(consent.nonce);need(consent.actorId===review.validated.draft.creatorId&&consent.reviewDigest===review.integrity&&consent.configurationDigest===review.validated.configurationDigest&&consent.acceptMockOnly===true,'EXACT_MOCK_REVIEW_CONSENT_REQUIRED');
 return seal({kind:'MOCK_UNSIGNED_NONBROADCASTABLE_PLAN',policyVersion:POLICY,historyDigest:HISTORY,boundary:mockBoundary(),familyId:'mock-family-'+digest({draftId:review.validated.draft.id,creatorId:consent.actorId}).slice(0,20),operationId:review.terms.operationId,configurationDigest:review.validated.configurationDigest,reviewDigest:review.integrity,review,consent:structuredClone(consent)});
}
export function assertPlan(plan){
 const b=verify(plan);keys(b,['kind','policyVersion','historyDigest','boundary','familyId','operationId','configurationDigest','reviewDigest','review','consent']);assertMockBoundary(b.boundary);need(b.kind==='MOCK_UNSIGNED_NONBROADCASTABLE_PLAN'&&b.policyVersion===POLICY&&b.historyDigest===HISTORY,'LOCAL_PLAN_ONLY');id(b.familyId);id(b.operationId);const rebuilt=preparePlan(b.review,b.consent,b.review.terms.issuedAt);need(rebuilt.integrity===plan.integrity,'PLAN_REVIEW_OR_BINDING_CHANGED');return plan;
}
