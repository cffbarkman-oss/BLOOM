/** Untrusted local v1 export review. No context selection, persistence or launch authority. */
import {validateAppearance} from './appearance.mjs';
export const MAX_IMPORT_BYTES=65536;
const need=(ok,m)=>{if(!ok)throw Error(m);};
function exact(v,fields){need(v&&Object.getPrototypeOf(v)===Object.prototype,'IMPORT_PLAIN_RECORD_REQUIRED');const d=Object.getOwnPropertyDescriptors(v),own=Reflect.ownKeys(v);need(own.length===fields.length&&own.every(k=>typeof k==='string'&&fields.includes(k)&&d[k].enumerable&&'value' in d[k]),'IMPORT_EXACT_EXPORT_FIELDS_REQUIRED');}
function context(c){exact(c,['path','economicDigest','permissionDigest']);need(['curve','direct'].includes(c.path)&&/^[a-f0-9]{64}$/.test(c.economicDigest)&&/^[a-f0-9]{64}$/.test(c.permissionDigest),'IMPORT_CONTEXT_FINGERPRINT_REQUIRED');return {path:c.path,economicDigest:c.economicDigest,permissionDigest:c.permissionDigest};}
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function inspectAppearanceExport(text,current){
 need(typeof text==='string'&&new TextEncoder().encode(text).byteLength<=MAX_IMPORT_BYTES,'IMPORT_LOCAL_FILE_LIMIT_64_KIB');let data;try{data=JSON.parse(text);}catch{throw Error('IMPORT_VALID_JSON_REQUIRED');}
 exact(data,['type','schemaVersion','appearance','readOnlyContext','network','signing','publication']);need(data.type==='BARK_APPEARANCE_EXPORT_NOT_LAUNCH_PLAN'&&data.schemaVersion===1,'IMPORT_SUPPORTED_APPEARANCE_V1_REQUIRED');need(data.network==='NONE'&&data.signing==='NONE'&&data.publication==='NONE','IMPORT_NO_NETWORK_SIGNING_OR_PUBLICATION');
 const expected=context(current.context),fileContext=context(data.readOnlyContext);need(equal(fileContext,expected),'IMPORT_CURRENT_CONTEXT_MISMATCH');const base=validateAppearance(current.appearance),candidate=validateAppearance(data.appearance);
 const changes=Object.keys(base).filter(key=>!equal(base[key],candidate[key])).map(field=>({field,before:structuredClone(base[field]),after:structuredClone(candidate[field])}));
 return {label:'UNTRUSTED_LOCAL_APPEARANCE_EXPORT_REVIEW_NOT_APPLIED',schemaVersion:1,context:expected,base,candidate,changes,sourceType:data.type,network:'NONE',signing:'NONE',publication:'NONE',persistence:'NOT_SAVED'};
}
export function assertCurrentImport(review,current){
 const expected=context(current.context),appearance=validateAppearance(current.appearance);need(equal(review.context,expected)&&equal(review.base,appearance),'IMPORT_REVIEW_SUPERSEDED_BY_EDIT_OR_CONTEXT');return validateAppearance(review.candidate);
}
