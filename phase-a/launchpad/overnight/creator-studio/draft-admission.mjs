/** New-write admission only. Original reducer/validation/replay and exact request bytes are retained. */
import {openJournal} from '../journal/index.mjs';import {initialDraftStorage,reduceDraftStorage} from './draft-storage.mjs';import {validateAppearance} from './appearance.mjs';
const need=(v,m)=>{if(!v)throw Error(m);};
function exact(v,fields){need(v&&Object.getPrototypeOf(v)===Object.prototype,'DRAFT_PLAIN_RECORD_REQUIRED');const d=Object.getOwnPropertyDescriptors(v),own=Reflect.ownKeys(v);need(own.length===fields.length&&own.every(k=>typeof k==='string'&&fields.includes(k)&&d[k].enumerable&&'value'in d[k]),'DRAFT_EXACT_DATA_FIELDS_REQUIRED');}
const path=v=>{need(v==='curve'||v==='direct','DRAFT_KNOWN_CONTEXT_REQUIRED');return v;};
export async function openAdmittedDraftStorage(directory){
 const journal=await openJournal({directory,initialState:initialDraftStorage(),reduce:reduceDraftStorage});
 const knownIds=new Set(journal.exportRecords().map(r=>r.request.requestId));
 const view=()=>({enabled:true,...journal.getState(),recovery:journal.recovery});
 return {view,load:request=>{exact(request,['path','expectedDraftVersion']);const key=path(request.path),state=journal.getState(),saved=state.drafts[key];need(saved,'DRAFT_NO_SAVED_APPEARANCE');need(request.expectedDraftVersion===saved.revision,'DRAFT_LOAD_SAVED_REVISION_CHANGED');return {path:key,saved,storage:{enabled:true,...state,recovery:journal.recovery}};},
  save:async request=>{
   exact(request,['requestId','expectedVersion','path','expectedDraftVersion','appearance']);const key=path(request.path);
   if(!knownIds.has(request.requestId)){
    // Do not replace the actual request with normalized data: legacy idempotency binds its original bytes.
    const normalized=validateAppearance(request.appearance);let roundTrip;
    try{roundTrip=validateAppearance(normalized);}catch{throw Error('DRAFT_NEW_APPEARANCE_NOT_ROUNDTRIPPABLE');}
    need(JSON.stringify(roundTrip)===JSON.stringify(normalized),'DRAFT_NEW_APPEARANCE_NOT_ROUNDTRIPPABLE');
   }
   const result=await journal.dispatch({requestId:request.requestId,expectedVersion:request.expectedVersion,action:'save',payload:{path:key,expectedDraftVersion:request.expectedDraftVersion,appearance:request.appearance}});
   knownIds.add(request.requestId);
   return {duplicate:result.duplicate,acknowledged:{path:key,revision:result.resultState.drafts[key].revision},storage:{enabled:true,...result.state,recovery:journal.recovery}};
  },close:()=>journal.close()};
}
