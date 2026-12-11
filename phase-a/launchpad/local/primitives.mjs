/** Small local-only primitives. Money parsing is the unchanged reviewed shared kernel. */
import {createHash} from 'node:crypto';
import {amount} from '../../src/kernel.ts';
export const units=amount;
export const POLICY='localMock.v1';
export const HISTORY='eff432bb89278ddcfc01cb616e953e6fca7ffe0c4c5e1106847074dae20f691c';
export function need(ok,reason){if(!ok)throw new Error(reason);}
export function keys(value,required,optional=[]){
 need(value&&Object.getPrototypeOf(value)===Object.prototype,'PLAIN_LOCAL_RECORD_REQUIRED');
 need(!Object.getOwnPropertySymbols(value).length&&Object.values(Object.getOwnPropertyDescriptors(value)).every(d=>Object.hasOwn(d,'value')),'DATA_FIELDS_ONLY');
 need(required.every(k=>Object.hasOwn(value,k))&&Object.keys(value).every(k=>required.includes(k)||optional.includes(k)),'EXACT_LOCAL_FIELDS_REQUIRED');return value;
}
export function id(value){need(typeof value==='string'&&/^mock-[a-z0-9][a-z0-9-]{0,62}$/.test(value),'FAKE_MOCK_ID_REQUIRED');return value;}
export function integer(value,min,max){need(Number.isSafeInteger(value)&&value>=min&&value<=max,'BOUNDED_INTEGER_REQUIRED');return value;}
export function utc(value){need(typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value,'CANONICAL_UTC_REQUIRED');return value;}
export function canonical(value){
 if(value===null||typeof value==='string'||typeof value==='boolean')return JSON.stringify(value);
 if(typeof value==='number'){need(Number.isSafeInteger(value),'JSON_SAFE_INTEGER_REQUIRED');return JSON.stringify(value);}
 if(Array.isArray(value)){need(!Object.getOwnPropertySymbols(value).length&&Object.keys(value).length===value.length&&Object.keys(value).every((k,i)=>k===String(i))&&Object.values(Object.getOwnPropertyDescriptors(value)).every(d=>Object.hasOwn(d,'value')),'DENSE_PLAIN_JSON_ARRAY_REQUIRED');return '['+value.map(canonical).join(',')+']';}
 keys(value,[],Object.keys(value));return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
}
export const digest=value=>createHash('sha256').update(canonical(value)).digest('hex');
export function freeze(value){if(value&&typeof value==='object'){for(const v of Object.values(value))freeze(v);Object.freeze(value);}return value;}
export function seal(body){need(!Object.hasOwn(body,'integrity'),'INTEGRITY_FIELD_RESERVED');const copy=structuredClone(body);return freeze({...copy,integrity:digest(copy)});}
export function verify(value){need(value&&typeof value==='object','SEALED_MOCK_RECORD_REQUIRED');keys(value,['integrity'],Object.keys(value).filter(k=>k!=='integrity'));need(typeof value.integrity==='string'&&/^[a-f0-9]{64}$/.test(value.integrity),'SEALED_MOCK_RECORD_REQUIRED');const {integrity,...body}=value;need(digest(body)===integrity,'MOCK_RECORD_TAMPERED');return body;}
export const scale=decimals=>10n**BigInt(integer(decimals,0,12));
export const plus=(a,b)=>(units(a)+units(b)).toString();
