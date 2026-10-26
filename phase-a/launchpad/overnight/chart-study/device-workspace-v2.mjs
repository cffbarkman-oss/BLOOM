/** Pure presentation-workspace codec. No runtime import, storage, rendering or action engine. */
import {validatePresentation,PRESENTATION_BYTES,V4_PRESENTATION_BYTES} from './presentation.mjs';
import {validateWorkspace,seedWorkspace} from './device-workspace.mjs';
export const WORKSPACE_V2_SCHEMA='LOCAL_CHART_DEVICE_WORKSPACE_V2';
export const DESKTOP_PANE_IDS=Object.freeze(['a','b','c','d','e','f','g','h']);
export const DESKTOP_COUNTS=Object.freeze([1,2,4,8]);
// Eight retained desktop presentations plus the existing two independent mobile slots.
// Revisions/identity/count/field punctuation fit well inside the fixed 4,096-byte envelope.
export const LEGACY_WORKSPACE_V2_BYTES=V4_PRESENTATION_BYTES*10+4096;
export const WORKSPACE_V2_BYTES=PRESENTATION_BYTES*10+4096;
const rawLimit=value=>[...Object.values(value.desktop.panes),...Object.values(value.mobile.panes)].some(p=>p.version===5)?WORKSPACE_V2_BYTES:LEGACY_WORKSPACE_V2_BYTES;
const bytes=text=>new TextEncoder().encode(text).length;
const fail=code=>{throw Error(code);};
function record(value,fields){
 if(!value||Object.getPrototypeOf(value)!==Object.prototype)fail('EXACT_WORKSPACE_V2_FIELDS_REQUIRED');
 const descriptors=Object.getOwnPropertyDescriptors(value),keys=Reflect.ownKeys(value);
 if(keys.length!==fields.length||fields.some(key=>!Object.hasOwn(value,key))||keys.some(key=>typeof key!=='string'||!descriptors[key].enumerable||!Object.hasOwn(descriptors[key],'value')))fail('EXACT_WORKSPACE_V2_FIELDS_REQUIRED');
}
function desktopProfile(value,bounds){
 record(value,['count','active','panes']);
 if(!DESKTOP_COUNTS.includes(value.count))fail('WORKSPACE_V2_DESKTOP_COUNT_REQUIRED');
 if(!DESKTOP_PANE_IDS.slice(0,value.count).includes(value.active))fail('WORKSPACE_V2_VISIBLE_DESKTOP_FOCUS_REQUIRED');
 record(value.panes,DESKTOP_PANE_IDS);
 const panes={};for(const id of DESKTOP_PANE_IDS)panes[id]=validatePresentation(value.panes[id],bounds);
 return {count:value.count,active:value.active,panes};
}
function mobileProfile(value,bounds){
 record(value,['active','panes']);if(!['a','b'].includes(value.active))fail('WORKSPACE_V2_MOBILE_FOCUS_REQUIRED');
 record(value.panes,['a','b']);
 return {active:value.active,panes:{a:validatePresentation(value.panes.a,bounds),b:validatePresentation(value.panes.b,bounds)}};
}
/** Always returns detached, normalized data. Every desktop slot remains present at every count. */
export function validateWorkspaceV2(value,bounds){
 record(value,['schema','revision','desktop','mobile']);
 if(value.schema!==WORKSPACE_V2_SCHEMA||!Number.isSafeInteger(value.revision)||value.revision<0)fail('SUPPORTED_WORKSPACE_V2_REQUIRED');
 const result={schema:WORKSPACE_V2_SCHEMA,revision:value.revision,desktop:desktopProfile(value.desktop,bounds),mobile:mobileProfile(value.mobile,bounds)};
 if(bytes(JSON.stringify(value))>rawLimit(value)||bytes(JSON.stringify(result))>WORKSPACE_V2_BYTES)fail('WORKSPACE_V2_BYTE_LIMIT');
 return result;
}
/** V2 only: old V1 text must go through its unchanged parser, then explicit conversion. */
export function parseWorkspaceV2(text,bounds){
 if(typeof text!=='string'||text.length>WORKSPACE_V2_BYTES||bytes(text)>WORKSPACE_V2_BYTES)fail('WORKSPACE_V2_BYTE_LIMIT');
 let value;try{value=JSON.parse(text);}catch{fail('WORKSPACE_V2_JSON_REQUIRED');}
 const result=validateWorkspaceV2(value,bounds);if(bytes(text)>rawLimit(value))fail('WORKSPACE_V2_BYTE_LIMIT');return result;
}
export function serializeWorkspaceV2(value,bounds){return JSON.stringify(validateWorkspaceV2(value,bounds));}
/** No guessed seed or bytes/key mutation. Old desktop A/B and mobile remain authoritative. */
export function convertWorkspaceV1(value,additionalPaneSeed,bounds){
 const old=validateWorkspace(value,bounds),seed=validatePresentation(additionalPaneSeed,bounds),panes={a:old.desktop.panes.a,b:old.desktop.panes.b};
 for(const id of DESKTOP_PANE_IDS.slice(2))panes[id]=seed;
 return validateWorkspaceV2({schema:WORKSPACE_V2_SCHEMA,revision:old.revision,desktop:{count:2,active:old.desktop.active,panes},mobile:old.mobile},bounds);
}
/** Consistent with the old seedWorkspace: one explicit seed, independently cloned slots. */
export function seedWorkspaceV2(presentation,bounds){return convertWorkspaceV1(seedWorkspace(presentation,bounds),presentation,bounds);}
