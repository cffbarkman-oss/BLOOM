/** Synthetic discovery metadata. No indexing, scoring, live data or trading authority. */
import {keys,need,freeze} from '../../local/primitives.mjs';
const clone=value=>structuredClone(value);
export const defaultPreferences=()=>({markets:[],evidenceTypes:[],requirePrice:false,unknownHandling:'keep'});
export function preferences(input){
 keys(input,['markets','evidenceTypes','requirePrice','unknownHandling']);
 for(const [field,allowed] of [['markets',['curve','direct']],['evidenceTypes',['warning','speculative','missing']]]){
  const values=input[field];need(Array.isArray(values)&&Object.getPrototypeOf(values)===Array.prototype,'PLAIN_DISCOVERY_FILTER_ARRAY');
  const descriptors=Object.getOwnPropertyDescriptors(values),names=Reflect.ownKeys(values);
  need(names.length===values.length+1&&names.every(k=>k==='length'||typeof k==='string'&&/^(0|[1-9]\d*)$/.test(k))&&Object.keys(values).length===values.length&&Object.keys(values).every((k,i)=>k===String(i)&&Object.hasOwn(descriptors[k],'value')),'DENSE_DATA_ONLY_DISCOVERY_FILTER_ARRAY');
  need(values.length<=allowed.length&&values.every(x=>allowed.includes(x))&&new Set(values).size===values.length,'KNOWN_UNIQUE_DISCOVERY_FILTER_VALUES');
 }
 need(typeof input.requirePrice==='boolean'&&['keep','exclude'].includes(input.unknownHandling),'EXPLICIT_DISCOVERY_UNKNOWN_HANDLING');
 return clone(input);
}
const evidence={
 'mock-orchard':[{type:'missing',title:'Missing evidence',source:'Synthetic fixture catalogue',observedAt:'Study snapshot',detail:'Creator history is unavailable. This is not evidence of safety or misconduct.'},{type:'speculative',title:'Speculative risk',source:'Synthetic fixture catalogue',observedAt:'Study snapshot',detail:'A fictional early-stage token with market uncertainty; no return is predicted.'}],
 'mock-lantern':[{type:'warning',title:'Warning sign',source:'Synthetic warning scenario',observedAt:'Study snapshot',detail:'This fixture contains a documented concentration warning. It is not a claim about a real issuer.'},{type:'speculative',title:'Speculative risk',source:'Synthetic fixture catalogue',observedAt:'Study snapshot',detail:'Pool availability and a displayed price cannot guarantee execution or a return.'}],
 'mock-orchard-echo':[{type:'missing',title:'Missing evidence',source:'Synthetic incomplete-data scenario',observedAt:'Study snapshot',detail:'Price and project history are unavailable. A missing price is not zero value.'}]
};
export function catalogue(base){
 const list=base.map(p=>({...clone(p),network:'mock-solana',fixtureIdentity:p.id,marketType:p.id==='mock-orchard'?'curve':'direct',labels:clone(evidence[p.id]),tradableFixture:true}));
 list.push({id:'mock-orchard-echo',fixtureIdentity:'mock-orchard-echo',network:'mock-solana',name:'Orchard Echo',ticker:'ORCH',market:'Direct-funded pool',marketType:'direct',evidence:'Missing evidence',note:'Different synthetic identity, same ticker. Price and history are unavailable; no live lookup is connected.',priceQuoteUnits:null,labels:clone(evidence['mock-orchard-echo']),tradableFixture:false});
 return list;
}
export function exclusions(item,prefs){
 const reasons=[];
 if(prefs.markets.length&&!prefs.markets.includes(item.marketType))reasons.push('Creation path does not match the selected values.');
 if(prefs.evidenceTypes.length&&!item.labels.some(l=>prefs.evidenceTypes.includes(l.type)))reasons.push('No evidence label matches the selected types.');
 if(prefs.requirePrice&&item.priceQuoteUnits===null&&prefs.unknownHandling==='exclude')reasons.push('Price is unavailable; this optional rule excludes unknown price from the feed.');
 return reasons;
}
export function discoveryView(base,saved){
 const prefs=preferences(saved??defaultPreferences()),items=catalogue(base),excluded=items.map(p=>({id:p.id,reasons:exclusions(p,prefs)})).filter(p=>p.reasons.length);
 return {preferences:prefs,composition:'Match ALL active groups; ANY selected value within a group.',feedIds:items.filter(p=>!excluded.some(e=>e.id===p.id)).map(p=>p.id),excluded,activeGroupCount:Number(prefs.markets.length>0)+Number(prefs.evidenceTypes.length>0)+Number(prefs.requirePrice),coverage:'Three synthetic Bark-launched Solana fixtures only. No live index or other-network coverage.'};
}
export function exactProject(base,network,identity){return catalogue(base).find(p=>p.network===network&&p.fixtureIdentity===identity)??null;}
export const linkedWalletFixture=freeze({id:'mock-observed-wallet',label:'Fictional observed wallet',holdings:[{projectId:'mock-orchard',amountUnits:'10000000'},{projectId:'mock-orchard-echo',amountUnits:'5000000'}],note:'Fixed synthetic observation, separate from the trade-study account. No wallet is connected.'});
