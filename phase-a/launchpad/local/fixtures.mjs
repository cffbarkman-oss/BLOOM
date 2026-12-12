/** Artificial local examples; no quote, provider promise, tariff or real asset. */
import {createDraft,validateDraft,feePreview,reviewTerms,preparePlan} from './contract.mjs';
import {scale,POLICY} from './primitives.mjs';
export const clock='2026-10-25T12:00:00.000Z';
export function fixtureInput(path='curve',decimals=6){
 const t=scale(decimals),q=scale(decimals);
 return {id:`mock-project-${path}-${decimals}`,creatorId:'mock-creator',name:'MOCK Bark project',ticker:'MOCK',templateId:path==='curve'?'MOCK-SOLANA-CURVE-V1':'MOCK-SOLANA-DIRECT-V1',token:{id:'mock-base-token',tokenProgram:'MOCK_TOKEN_PROGRAM',decimals,maximumUnits:((path==='curve'?1000000000n:1000000n)*t).toString(),teamUnits:'0',creatorBuyUnits:'0'},quote:{id:'mock-quote-token',decimals},curve:path==='curve'?{saleUnits:(800000000n*t).toString(),grossPoolUnits:(200000000n*t).toString(),netPoolUnits:(200000000n*t).toString(),netQuoteUnits:(25000n*q).toString(),tokenDeductionBps:'0'}:null,direct:path==='direct'?{baseDepositUnits:(3n*t).toString(),quoteDepositUnits:(7n*q).toString(),range:'MOCK_FULL_RANGE'}:null,lockProfile:'MOCK_NONE'};
}
export function feeModel(grossUnits){return {label:'PROVISIONAL_MOCK_FEE_MODEL',basis:'GROSS_QUOTE_INPUT',rounding:'FLOOR',grossUnits,serviceBps:'60',creatorBps:'3',supportBps:'5',provider:{treatment:'NONE',amountUnits:'0'},cashbackServicePercent:'10',referralPercent:'15',creatorSplit:{retainedPercent:'100',holderPercent:'0',charityPercent:'0'}};}
export function fixtureReview(path='curve',decimals=6,patch={}){
 const draft=createDraft(fixtureInput(path,decimals)),validated=validateDraft(draft),q=scale(decimals),target=25000n*q;
 let gross=path==='curve'?target*10000n/9932n:100n*q;
 if(path==='curve'){while(BigInt(feePreview(feeModel(gross.toString())).netReserveUnits)>target)gross--;while(BigInt(feePreview(feeModel(gross.toString())).netReserveUnits)<target)gross++;}
 const terms={label:'ARTIFICIAL_LOCAL_FIXTURE_NOT_PROVIDER_QUOTE',operationId:`mock-operation-${path}-${decimals}`,quoteId:`mock-quote-${path}-${decimals}`,issuedAt:clock,expiresAt:'2026-10-25T12:20:00.000Z',permissionVersion:POLICY,refundOwnerId:'mock-creator',allowedSuccessorId:'mock-successor',budgetUnits:(100n*q).toString(),maxCostUnits:(5n*q).toString(),maxDebitUnits:((path==='curve'?5n:12n)*q).toString(),minimumNetUnits:feePreview(feeModel(gross.toString())).netReserveUnits,feeModel:feeModel(gross.toString()),...patch};
 return reviewTerms(validated,terms,clock);
}
export function fixturePlan(path='curve',decimals=6,patch={}){const review=fixtureReview(path,decimals,patch);return preparePlan(review,{actorId:'mock-creator',nonce:`mock-consent-${path}-${decimals}`,reviewDigest:review.integrity,configurationDigest:review.validated.configurationDigest,acceptMockOnly:true},clock);}
