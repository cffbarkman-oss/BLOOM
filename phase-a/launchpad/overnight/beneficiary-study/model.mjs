/** Read-only synthetic scenario cards. This is a display adapter, not a claims/accounting engine. */
import {units,digest,keys} from '../../local/primitives.mjs';
const asset={chain:'mock-solana',mint:'mock-quote',program:'mock-spl',decimals:6,label:'MOCK-Q'};
const row=(overrides={})=>({id:'mock-creator',kind:'creator',name:'Demo creator',asset,version:'mock-beneficiary-v1',eligibility:{state:'scenario-qualified',evidence:'mock-creator-role-card'},accrued:'5000000',owed:'5000000',available:'3000000',pending:'0',unfunded:'2000000',paid:'0',pendingState:'none',source:'mock-earned-fee-card-1',...overrides});
const event=(id,label,detail,source='mock-earned-fee-card-1')=>({id,label,detail,source});
const cards=[
 {id:'owed',title:'Owed and available',description:'Five synthetic units remain owed. Three have available backing; two are not backed. They are parts of five, not an extra three.',rows:[row()],events:[event('mock-earned-1','Entitlement recorded','5 MOCK-Q accrued; no payment.'),event('mock-backing-1','Backing shown','3 MOCK-Q available; 2 unavailable.')],versions:[]},
 {id:'pending',title:'Three units pending',description:'The same five units remain owed. The three backed units are reserved for an unresolved synthetic payment and are no longer available.',rows:[row({available:'0',pending:'3000000',pendingState:'submitted'})],events:[event('mock-earned-1','Entitlement recorded','5 MOCK-Q accrued; no payment.'),event('mock-pending-1','Synthetic claim pending','3 MOCK-Q reserved. Not paid.')],versions:[]},
 {id:'unknown',title:'Outcome unknown',description:'The synthetic payment outcome is unknown. Five remain owed, three stay reserved and two remain unfunded. No automatic retry is implied.',rows:[row({available:'0',pending:'3000000',pendingState:'unknown'})],events:[event('mock-unknown-1','Outcome unknown','3 MOCK-Q remain reserved; no confirmed payment.'),event('mock-unknown-1','Outcome unknown','3 MOCK-Q remain reserved; no confirmed payment.')],versions:[]},
 {id:'paid',title:'Three units confirmed paid',description:'A confirmed synthetic payment reduces the five-unit obligation by three. Two remain owed and unfunded.',rows:[row({owed:'2000000',available:'0',paid:'3000000'})],events:[event('mock-paid-1','Synthetic payment confirmed','3 MOCK-Q paid to the same recorded beneficiary. 2 remain owed.')],versions:[]},
 {id:'prospective',title:'Prospective split, preserved rights',description:'A first 100-unit creator-share allocation uses 60/40. A future 100 uses 50/50. Previously accrued rights remain: 110 for holders and 90 for charity. Backing is not provided by this card.',rows:[
 row({id:'mock-holder',kind:'holder',name:'Demo holder beneficiaries',asset:{...asset,mint:'mock-split-unit',decimals:0,label:'MOCK-RIGHTS'},version:'mock-split-v1 + mock-split-v2',eligibility:{state:'unknown',evidence:'No holder snapshot supplied'},accrued:'110',owed:'110',available:null,pending:null,unfunded:null,source:'mock-split-card'}),
 row({id:'mock-charity',kind:'charity',name:'Demo charity beneficiary',asset:{...asset,mint:'mock-split-unit',decimals:0,label:'MOCK-RIGHTS'},version:'mock-split-v1 + mock-split-v2',eligibility:{state:'unknown',evidence:'No production charity verification supplied'},accrued:'90',owed:'90',available:null,pending:null,unfunded:null,source:'mock-split-card'})
 ],events:[event('mock-split-earned-1','Earlier 100-unit accrual','60 holder / 40 charity under v1.','mock-split-card'),event('mock-split-earned-2','Future 100-unit accrual','50 holder / 50 charity under v2. Earlier accrued rights retain v1.','mock-split-card')],versions:[{id:'mock-split-v1',effective:'Synthetic event 1 only',total:'100',holder:'60',charity:'40'},{id:'mock-split-v2',effective:'Future synthetic event 2 only',total:'100',holder:'50',charity:'50'}]},
 {id:'eligibility',title:'Eligibility evidence unknown',description:'This card records a fictional holder obligation and backing, but supplies no holder eligibility snapshot. Available backing does not establish a claim permission.',rows:[row({id:'mock-holder',kind:'holder',name:'Demo holder beneficiary',eligibility:{state:'unknown',evidence:'No qualified holder snapshot or recipient proof'}})],events:[event('mock-eligibility-1','Evidence missing','Eligibility remains UNKNOWN; this view cannot approve a claim.')],versions:[]},
 {id:'correction',title:'Correction with original record',description:'The original four-unit record remains visible. A linked one-unit correction makes five accrued and owed. It does not create a second five-unit entitlement.',rows:[row({source:'mock-correction-1'})],events:[{...event('mock-original-1','Original record retained','4 MOCK-Q originally recorded.','mock-original-1'),correctionOf:null},{...event('mock-correction-1','Linked correction','+1 MOCK-Q correction; current total 5.','mock-correction-1'),correctionOf:'mock-original-1'}],versions:[]}
];
const clone=value=>structuredClone(value);
export function uniqueEvents(events){
 const found=new Map();
 for(const e of events){const prior=found.get(e.id);if(prior&&digest(prior)!==digest(e))throw Error('DISPLAY_EVENT_ID_CONFLICT');if(!prior)found.set(e.id,e);}
 return clone([...found.values()]);
}
export function validateCard(card){
 const seen=new Set();let knownAsset;
 for(const r of card.rows){
  if(seen.has(r.id))throw Error('DUPLICATE_BENEFICIARY_ROW');seen.add(r.id);
  keys(r.asset,['chain','mint','program','decimals','label']);if(!Number.isSafeInteger(r.asset.decimals)||r.asset.decimals<0||r.asset.decimals>12)throw Error('DISPLAY_ASSET_DECIMALS_INVALID');if(!r.asset.chain.startsWith('mock-')||!r.asset.mint.startsWith('mock-')||!r.asset.program.startsWith('mock-'))throw Error('SYNTHETIC_ASSET_REQUIRED');
  const identity=digest(r.asset);if(knownAsset&&identity!==knownAsset)throw Error('NO_MIXED_ASSET_DISPLAY_TOTAL');knownAsset=identity;
  if(units(r.accrued)!==units(r.owed)+units(r.paid))throw Error('DISPLAY_ACCRUED_NOT_CONSERVED');
  const known=[r.available,r.pending,r.unfunded].every(x=>x!==null);
  const knownBacking=[r.available,r.pending,r.unfunded].filter(x=>x!==null).reduce((sum,x)=>sum+units(x),0n);
  if(knownBacking>units(r.owed))throw Error('DISPLAY_OWED_PARTS_NOT_CONSERVED');
  if(known&&units(r.owed)!==units(r.available)+units(r.pending)+units(r.unfunded))throw Error('DISPLAY_OWED_PARTS_NOT_CONSERVED');
  for(const x of [r.available,r.pending,r.unfunded])if(x!==null)units(x);
  if(!['none','submitted','unknown'].includes(r.pendingState)||!['scenario-qualified','unknown'].includes(r.eligibility.state))throw Error('DISPLAY_EVIDENCE_STATE_INVALID');
 }
 const unique=uniqueEvents(card.events);
 for(const e of unique)if(e.correctionOf&&!unique.some(x=>x.id===e.correctionOf))throw Error('CORRECTION_ORIGINAL_REQUIRED');
 return card;
}
export function scenarioCards(){return cards.map(c=>clone(validateCard(c)));}
export function presentCard(id){
 const card=scenarioCards().find(c=>c.id===id);if(!card)throw Error('UNKNOWN_STUDY_SCENARIO');
 const total=field=>card.rows.some(r=>r[field]===null)?null:card.rows.reduce((sum,r)=>sum+units(r[field]),0n).toString();
 return {...card,events:uniqueEvents(card.events),totals:Object.fromEntries(['accrued','owed','available','pending','unfunded','paid'].map(f=>[f,total(f)])),asset:card.rows[0].asset};
}
export function acceptedModelSummary(results){
 const vector=results.fit_native_5percent,unknown=results.supplied_receipt_lifecycle.unknown_funding;
 return {label:'Accepted supplied-receipt model only — not real funding or payment',creatorEntitlement:vector.accrued['mock-creator'],recordedNativePaid:vector.native_paid,conditionalTopup:vector.creator_topup,cashback:vector.accrued['mock-cashback'],referral:vector.accrued['mock-referral'],unknownFundingOwed:unknown.owed_remaining,unknownFundingPaid:unknown.paid,asset:results.fee_asset_contexts.buy_QuoteToken.asset,physicalAuthentication:false,productionQualification:false};
}
