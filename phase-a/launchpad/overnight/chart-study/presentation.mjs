/** Owned chart-annotation state only. No prices/data/orders are mutated. */
const fail=code=>{throw Error(code);};
const clone=value=>structuredClone(value);
// Preserve accepted v1/v2 capacities. v3 adds two false flags: bollinger (18) + macd (13) =31 bytes.
export const LEGACY_PRESENTATION_BYTES=65536;
export const V2_PRESENTATION_BYTES=LEGACY_PRESENTATION_BYTES+24;
export const V3_PRESENTATION_BYTES=V2_PRESENTATION_BYTES+31;
// A required false lock field adds 15 bytes per row, at the existing 1,000-row bound.
export const V4_PRESENTATION_BYTES=V3_PRESENTATION_BYTES+15*1000;
// v5 adds only ,"priceView":"candles" (22 UTF-8 bytes); ohlc is shorter.
export const PRICE_VIEW_BYTES=22;
export const PRESENTATION_BYTES=V4_PRESENTATION_BYTES+PRICE_VIEW_BYTES;
const bytes=value=>new TextEncoder().encode(value).length;
function record(value,fields){if(!value||Object.getPrototypeOf(value)!==Object.prototype||Reflect.ownKeys(value).length!==fields.length||fields.some(k=>!Object.hasOwn(value,k))||Object.values(Object.getOwnPropertyDescriptors(value)).some(d=>!d.enumerable||!Object.hasOwn(d,'value')))fail('EXACT_PRESENTATION_FIELDS_REQUIRED');}
function array(value){if(!Array.isArray(value)||Object.getPrototypeOf(value)!==Array.prototype||Reflect.ownKeys(value).length!==value.length+1||Object.keys(value).length!==value.length||Object.keys(value).some((k,i)=>k!==String(i)||!Object.hasOwn(Object.getOwnPropertyDescriptor(value,k),'value')))fail('PLAIN_DENSE_PRESENTATION_ARRAY_REQUIRED');if(value.length>1000)fail('LOCAL_PRESENTATION_SIZE_LIMIT');}
export function anchor(value,bounds){record(value,['time','priceUnits']);if(!Number.isSafeInteger(value.time)||value.time<bounds.start||value.time>bounds.end)fail('ANCHOR_TIME_OUTSIDE_SYNTHETIC_HISTORY');if(!Number.isSafeInteger(value.priceUnits)||value.priceUnits<=0)fail('POSITIVE_EXACT_ANCHOR_PRICE_REQUIRED');return clone(value);}
export function drawing(value,bounds,legacy=false){
 record(value,legacy?['id','type','anchors','text','tone','hidden']:['id','type','anchors','text','tone','hidden','locked']);if(!legacy&&typeof value.locked!=='boolean')fail('EXPLICIT_DRAWING_EDIT_LOCK_REQUIRED');if(typeof value.id!=='string'||!/^drawing-[1-9]\d{0,8}$/.test(value.id))fail('KNOWN_DRAWING_ID_REQUIRED');if(!['horizontal','trend','text'].includes(value.type)||!['accent','neutral'].includes(value.tone)||typeof value.hidden!=='boolean')fail('SUPPORTED_DRAWING_TYPE_STYLE_REQUIRED');
 array(value.anchors);if(value.anchors.length!==(value.type==='trend'?2:1))fail('EXACT_DRAWING_ANCHORS_REQUIRED');const anchors=value.anchors.map(v=>anchor(v,bounds));if(value.type==='trend'&&anchors[0].time===anchors[1].time)fail('TREND_REQUIRES_DISTINCT_TIME_ANCHORS');
 if(typeof value.text!=='string'||value.text.length>120||(value.type==='text'&&!value.text.trim())||(value.type!=='text'&&value.text!==''))fail('BOUNDED_DRAWING_TEXT_REQUIRED');return {...clone(value),anchors,locked:legacy?false:value.locked};
}
export const newDrawings=()=>({version:1,nextId:1,selectedId:null,drawings:[],undo:[],redo:[]});
const snapshot=s=>({nextId:s.nextId,selectedId:s.selectedId,drawings:clone(s.drawings)});
function changed(s,next){return {...next,version:s.version+1,undo:[...s.undo,snapshot(s)],redo:[]};}
export function changeDrawing(state,action,payload,bounds){
 if(!payload||Object.getPrototypeOf(payload)!==Object.prototype||Object.values(Object.getOwnPropertyDescriptors(payload)).some(d=>!d.enumerable||!Object.hasOwn(d,'value')))fail('PLAIN_DRAWING_ACTION_REQUIRED');const s=clone(state);if(action==='select'){record(payload,['id']);if(payload.id!==null&&!s.drawings.some(d=>d.id===payload.id))fail('DRAWING_NOT_FOUND');s.selectedId=payload.id;s.version++;return s;}
 if(action==='create'){if(s.drawings.length>=1000)fail('LOCAL_PRESENTATION_SIZE_LIMIT');record(payload,['type','anchors','text','tone']);const value=drawing({...payload,id:'drawing-'+s.nextId,hidden:false,locked:false},bounds);s.drawings.push(value);s.selectedId=value.id;s.nextId++;return changed(state,s);}
 if(action==='undo'||action==='redo'){record(payload,[]);const from=action==='undo'?'undo':'redo',to=action==='undo'?'redo':'undo';if(!s[from].length)fail('NO_DRAWING_HISTORY');const previous=s[from].pop();s[to].push(snapshot(s));return {...s,...previous,version:s.version+1};}
 const index=s.drawings.findIndex(d=>d.id===payload.id);if(index<0)fail('DRAWING_NOT_FOUND');
 if((action==='delete'||action==='edit')&&s.drawings[index].locked)fail('DRAWING_EDITS_LOCKED');
 if(action==='lock'){record(payload,['id','locked']);if(typeof payload.locked!=='boolean')fail('EXPLICIT_DRAWING_EDIT_LOCK_REQUIRED');s.drawings[index].locked=payload.locked;s.selectedId=payload.id;}
 else if(action==='delete'){record(payload,['id']);s.drawings.splice(index,1);s.selectedId=null;}
 else if(action==='visibility'){record(payload,['id','hidden']);if(typeof payload.hidden!=='boolean')fail('EXPLICIT_DRAWING_VISIBILITY_REQUIRED');s.drawings[index].hidden=payload.hidden;}
 else if(action==='edit'){record(payload,['id','type','anchors','text','tone']);s.drawings[index]=drawing({...payload,hidden:s.drawings[index].hidden,locked:s.drawings[index].locked??false},bounds);s.selectedId=payload.id;}
 else fail('UNKNOWN_DRAWING_ACTION');return changed(state,s);
}
// Duplicate is admitted only if the complete current presentation still fits.
export function duplicateDrawing(state,id,controls,bounds){
 const s=clone(state),source=s.drawings.find(d=>d.id===id);if(!source)fail('DRAWING_NOT_FOUND');if(s.drawings.length>=1000)fail('LOCAL_PRESENTATION_SIZE_LIMIT');
 const value=drawing({...source,id:'drawing-'+s.nextId},bounds);s.drawings.push(value);s.selectedId=value.id;s.nextId++;presentation(controls,s.drawings,bounds);return changed(state,s);
}
export function validatePresentation(value,bounds){
 record(value,['mode','version','controls','drawings']);if(value.mode!=='LOCAL_SYNTHETIC_CHART_PRESENTATION'||![1,2,3,4,5].includes(value.version))fail('UNSUPPORTED_PRESENTATION_VERSION');
 const base=['interval','scale','sma','roc','showAnnotations'],v2=[...base,'ema','rsi'],v3Fields=[...v2,'bollinger','macd'];record(value.controls,value.version===1?base:value.version===2?v2:value.version<5?v3Fields:[...v3Fields,'priceView']);
 const c={...value.controls,...(value.version===1?{ema:false,rsi:false}:{}),...(value.version<3?{bollinger:false,macd:false}:{}),...(value.version<5?{priceView:'candles'}:{})};if(!['candles','ohlc'].includes(c.priceView)||![1,5,15].includes(c.interval)||!['normal','log'].includes(c.scale)||[c.sma,c.roc,c.showAnnotations,c.ema,c.rsi,c.bollinger,c.macd].some(v=>typeof v!=='boolean'))fail('UNSUPPORTED_PRESENTATION_CONTROL');
 array(value.drawings);const drawings=value.drawings.map(d=>drawing(d,bounds,value.version<4));if(new Set(drawings.map(d=>d.id)).size!==drawings.length)fail('DUPLICATE_DRAWING_ID');const result={mode:value.mode,version:5,controls:clone(c),drawings};
 const {priceView,...v4Controls}=result.controls,v4={...result,version:4,controls:v4Controls};
 const unlocked=drawings.map(({locked,...d})=>d),v3={...v4,version:3,drawings:unlocked};
 const {bollinger,macd,...oldControls}=v4Controls,{ema,rsi,...legacyControls}=oldControls,old={...v3,version:2,controls:oldControls},legacy={...v3,version:1,controls:legacyControls};
 if(bytes(JSON.stringify(legacy))>LEGACY_PRESENTATION_BYTES||bytes(JSON.stringify(old))>V2_PRESENTATION_BYTES||bytes(JSON.stringify(v3))>V3_PRESENTATION_BYTES||bytes(JSON.stringify(v4))>V3_PRESENTATION_BYTES+15*drawings.length||bytes(JSON.stringify(result))>V3_PRESENTATION_BYTES+15*drawings.length+PRICE_VIEW_BYTES)fail('LOCAL_PRESENTATION_SIZE_LIMIT');return result;
}
export function presentation(controls,drawings,bounds){
 const version=Object.hasOwn(controls,'priceView')?5:Object.hasOwn(controls,'bollinger')||Object.hasOwn(controls,'macd')?3:Object.hasOwn(controls,'ema')||Object.hasOwn(controls,'rsi')?2:1;
 const c=validatePresentation({mode:'LOCAL_SYNTHETIC_CHART_PRESENTATION',version,controls,drawings:[]},bounds).controls;array(drawings);
 return validatePresentation({mode:'LOCAL_SYNTHETIC_CHART_PRESENTATION',version:5,controls:c,drawings:drawings.map(d=>drawing(d,bounds,!Object.hasOwn(d,'locked')))},bounds);
}
export function parsePresentation(text,bounds){if(typeof text!=='string'||bytes(text)>PRESENTATION_BYTES)fail('LOCAL_PRESENTATION_SIZE_LIMIT');let data;try{data=JSON.parse(text);}catch{fail('PRESENTATION_VALID_JSON_REQUIRED');}if(data?.version===1&&bytes(text)>LEGACY_PRESENTATION_BYTES||data?.version===2&&bytes(text)>V2_PRESENTATION_BYTES||data?.version===3&&bytes(text)>V3_PRESENTATION_BYTES||data?.version===4&&Array.isArray(data.drawings)&&bytes(text)>V3_PRESENTATION_BYTES+15*data.drawings.length||data?.version===5&&Array.isArray(data.drawings)&&bytes(text)>V3_PRESENTATION_BYTES+15*data.drawings.length+PRICE_VIEW_BYTES)fail('LOCAL_PRESENTATION_SIZE_LIMIT');return validatePresentation(data,bounds);}
export function restoreDrawings(value,bounds){const p=validatePresentation(value,bounds),nextId=p.drawings.reduce((n,d)=>Math.max(n,Number(d.id.slice(8))+1),1);return {...newDrawings(),drawings:clone(p.drawings),nextId};}
export function logicalAtTime(time,bars,interval){if(!Number.isFinite(time)||!bars.length||![1,5,15].includes(interval))return null;if(time<=bars[0].time)return (time-bars[0].time)/(interval*60);for(let i=0;i<bars.length-1;i++)if(time<=bars[i+1].time)return i+(time-bars[i].time)/(bars[i+1].time-bars[i].time);return bars.length-1+(time-bars.at(-1).time)/(interval*60);}
export function timeAtLogical(logical,bars,interval,bounds){if(!Number.isFinite(logical)||!bars.length)return null;const i=Math.floor(logical);let raw;if(i<0)raw=bars[0].time+logical*interval*60;else if(i>=bars.length-1)raw=bars.at(-1).time+(logical-(bars.length-1))*interval*60;else raw=bars[i].time+(logical-i)*(bars[i+1].time-bars[i].time);const time=Math.round(raw);return time>=bounds.start&&time<=bounds.end?time:null;}

// Admitted renderer 5.2.1 maps integer indexes only and rounds its inverse.
// Interpolate adjacent supported coordinates to preserve canonical sub-bar time.
export function coordinateAtLogical(logical,coordinateForIndex){if(!Number.isFinite(logical))return null;const i=Math.floor(logical),a=coordinateForIndex(i),b=coordinateForIndex(i+1);return Number.isFinite(a)&&Number.isFinite(b)?a+(logical-i)*(b-a):null;}
export function logicalAtCoordinate(x,coordinateForIndex){const a=coordinateForIndex(0),b=coordinateForIndex(1);return Number.isFinite(x)&&Number.isFinite(a)&&Number.isFinite(b)&&a!==b?(x-a)/(b-a):null;}

export function formatPriceUnits(value){if(!Number.isSafeInteger(value)||value<=0)fail('POSITIVE_EXACT_ANCHOR_PRICE_REQUIRED');const units=BigInt(value);return (units/10000n).toString()+'.'+(units%10000n).toString().padStart(4,'0');}
