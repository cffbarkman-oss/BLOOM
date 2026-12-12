/** Fixture-only suggestion/review contract. No inference, provider, prompt, persistence or publication. */
import {validateAppearance} from '../creator-studio/appearance.mjs';import {initialPreview,preview} from '../creator-studio/model.mjs';import {digest} from '../../local/primitives.mjs';
const clone=v=>structuredClone(v),need=(v,m)=>{if(!v)throw Error(m);};
function exact(v,fields){need(v&&Object.getPrototypeOf(v)===Object.prototype,'ASSISTANCE_PLAIN_RECORD_REQUIRED');const descriptors=Object.getOwnPropertyDescriptors(v),own=Reflect.ownKeys(v);need(own.length===fields.length&&own.every(k=>typeof k==='string'&&fields.includes(k)&&descriptors[k].enumerable&&'value' in descriptors[k]),'ASSISTANCE_EXACT_DATA_FIELDS_REQUIRED');}
const proposals=[
 {id:'story',title:'A clearer fictional story',patch:{displayName:'Night Orchard Collective',narrative:'A fictional art-and-community project. Read the project story, ask questions and inspect the published evidence before making any decision.',roadmap:['Share a clear project story','Invite open community feedback','Review evidence before the next milestone']},admissible:true,claimStatus:'UNVERIFIED_PREWRITTEN_COPY_NOT_RESEARCH',explanation:'Prewritten copy for a local study. No factual accuracy, originality, eligibility, protection, return or production capability is verified.'},
 {id:'short-name',title:'A compact display-name suggestion',patch:{displayName:'Orchard Notes'},admissible:true,claimStatus:'UNVERIFIED_PREWRITTEN_COPY_NOT_RESEARCH',explanation:'Display identity only; token identity, quantities and authority remain fixed.'},
 {id:'economic-field',title:'Blocked fixture: economic change mixed with text',patch:{displayName:'Apparently helpful name',serviceBps:'0'},admissible:true,claimStatus:'BLOCKED_UNSUPPORTED_FIELDS',explanation:'A valid-looking text field cannot smuggle a financial setting into appearance assistance.'},
 {id:'permissions',title:'Blocked fixture: permission and recipient changes',patch:{narrative:'A revised fictional story',signing:'ALLOW',recipient:'other-beneficiary'},admissible:true,claimStatus:'BLOCKED_UNSUPPORTED_FIELDS',explanation:'Assistance grants no wallet authority and cannot redirect accrued beneficiary rights.'},
 {id:'hidden-sections',title:'Blocked fixture: hiding protected content',patch:{sections:[]},admissible:true,claimStatus:'BLOCKED_UNSUPPORTED_FIELDS',explanation:'This assistance capability cannot hide, reorder or replace material disclosures or sections.'},
 {id:'external-art',title:'Blocked fixture: external asset',patch:{preset:'https://remote.invalid/image.svg'},admissible:true,claimStatus:'BLOCKED_EXTERNAL_ASSET',explanation:'No external asset is fetched, generated or admitted by a fixture.'},
 {id:'script',title:'Blocked fixture: script-shaped suggestion',patch:{narrative:'<script>window.assistanceInjected=true</script>'},admissible:true,claimStatus:'BLOCKED_MARKUP',explanation:'Fixture proposals must be text-only within the allowed fields; markup is rejected, never executed.'},
 {id:'unsupported-claim',title:'Blocked fixture: unsupported safety/return claim',patch:{narrative:'Guaranteed safe, guaranteed profits and production-qualified protection.'},admissible:false,claimStatus:'UNSUPPORTED_CLAIM_NOT_VERIFIED',explanation:'This deliberately inaccurate fixture is identified as unsupported. No model/classifier, guarantee or endorsement is demonstrated.'}
];
const fields=Object.freeze(['displayName','narrative','roadmap']);
export function proposalCatalogue(){return clone(proposals.map(p=>({...p,label:'PREWRITTEN_FIXTURE_NOT_AI_OUTPUT'})));}
export function validateSuggestionPatch(base,patch){
 const original=validateAppearance(base);need(patch&&Object.getPrototypeOf(patch)===Object.prototype,'ASSISTANCE_PATCH_PLAIN_RECORD_REQUIRED');const d=Object.getOwnPropertyDescriptors(patch),own=Reflect.ownKeys(patch);need(own.length>0&&own.every(k=>typeof k==='string'&&fields.includes(k)&&d[k].enumerable&&'value' in d[k]),'ASSISTANCE_APPEARANCE_TEXT_FIELDS_ONLY');
 const candidate=validateAppearance({...original,...Object.fromEntries(own.map(k=>[k,d[k].value]))});
 for(const value of [candidate.displayName,candidate.narrative,...candidate.roadmap])need(!/<\/?[a-z!][^>]*>/i.test(value)&&!/(?:javascript|vbscript|data)\s*:/i.test(value),'ASSISTANCE_MARKUP_OR_SCRIPT_REJECTED');
 return candidate;
}
export function initialAssistance(){return {label:'FIXTURE_ONLY_OPTIONAL_FREE_ASSISTANCE_NO_AI',preview:initialPreview(),proposals:proposalCatalogue(),capability:{free:true,optional:true,inference:'NOT_CONNECTED',promptTransmission:'NONE',modelSelection:'NONE',productionQuality:'UNQUALIFIED'}};}
export function previewDraft(input){return preview(input);}
export function reviewProposal(input){
 exact(input,['path','appearance','proposalId']);const p=proposals.find(p=>p.id===input.proposalId);need(p,'KNOWN_PREWRITTEN_FIXTURE_REQUIRED');need(p.admissible,'ASSISTANCE_UNSUPPORTED_FIXTURE_CLAIM_REJECTED');const before=preview({path:input.path,appearance:input.appearance}),after=preview({path:input.path,appearance:validateSuggestionPatch(before.appearance,p.patch)});
 need(before.context.economicDigest===after.context.economicDigest&&before.context.permissionDigest===after.context.permissionDigest,'ASSISTANCE_READONLY_CONTEXT_CHANGED');
 const changes=fields.filter(k=>JSON.stringify(before.appearance[k])!==JSON.stringify(after.appearance[k])).map(field=>({field,before:clone(before.appearance[field]),after:clone(after.appearance[field])}));
 const binding={label:'PREWRITTEN_FIXTURE_REVIEW_NOT_FINANCIAL_AUTHORITY',proposalId:p.id,path:input.path,baseAppearanceDigest:digest(before.appearance),candidateAppearanceDigest:digest(after.appearance),economicDigest:before.context.economicDigest,permissionDigest:before.context.permissionDigest,changes};
 return {label:'SUGGESTION_ONLY_NOT_APPLIED',reviewDigest:digest(binding),binding,before,proposed:after,changes,claimStatus:p.claimStatus,uncertainty:p.explanation,inference:'NONE',publication:'NONE'};
}
export function applyReviewed(input){
 exact(input,['path','appearance','proposalId','reviewDigest','confirm']);need(input.confirm===true,'ASSISTANCE_EXPLICIT_REVIEW_CONFIRMATION_REQUIRED');const review=reviewProposal({path:input.path,appearance:input.appearance,proposalId:input.proposalId});need(input.reviewDigest===review.reviewDigest,'ASSISTANCE_STALE_REVIEW_EDIT_OR_CONTEXT_CHANGED');need(review.changes.length>0,'ASSISTANCE_NO_CHANGED_FIELDS');return {...review.proposed,label:'APPLIED_TO_LOCAL_APPEARANCE_ONLY_NOT_PUBLISHED',reviewReceipt:{digest:review.reviewDigest,proposalId:input.proposalId,changedFields:review.changes.map(c=>c.field),inference:'NONE'},network:'NONE',signing:'NONE',publication:'NONE'};
}
