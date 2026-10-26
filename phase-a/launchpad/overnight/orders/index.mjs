/** Pure, manual-input synthetic order rehearsal. No timers, feeds, fees, signing or transport. */
import {keys,id,units,need,digest,seal,verify} from '../../local/primitives.mjs';
const add=(a,b)=>(units(a)+units(b)).toString();
const sub=(a,b)=>{need(units(a)>=units(b),'MOCK_NEGATIVE_BALANCE');return (units(a)-units(b)).toString();};
const min=(...xs)=>xs.map(units).reduce((a,b)=>a<b?a:b).toString();
const positive=value=>{need(units(value)>0n,'POSITIVE_MOCK_UNITS_REQUIRED');return value;};
const enumOf=(value,choices)=>need(choices.includes(value),'MOCK_ENUM_INVALID');
function plainJSON(value){
 let nodes=0;
 function visit(v,depth){
  need(++nodes<=100000&&depth<=40,'MOCK_JSON_COMPLEXITY');
  if(v===null||typeof v==='string'||typeof v==='boolean')return;
  if(typeof v==='number'){need(Number.isSafeInteger(v)&&!Object.is(v,-0),'MOCK_JSON_INTEGER');return;}
  need(v&&typeof v==='object','MOCK_JSON_DATA_ONLY');
  const descriptors=Object.getOwnPropertyDescriptors(v),own=Reflect.ownKeys(v);
  if(Array.isArray(v)){
   need(Object.getPrototypeOf(v)===Array.prototype&&own.length===v.length+1&&own.every(k=>typeof k==='string'&&(k==='length'||/^(0|[1-9][0-9]*)$/.test(k))),'MOCK_PLAIN_ARRAY');
   for(let i=0;i<v.length;i++){const d=descriptors[String(i)];need(d&&d.enumerable&&Object.hasOwn(d,'value'),'MOCK_PLAIN_ARRAY');visit(d.value,depth+1);}
  }else{
   need(Object.getPrototypeOf(v)===Object.prototype,'MOCK_PLAIN_OBJECT');
   for(const k of own){const d=descriptors[k];need(typeof k==='string'&&d.enumerable&&Object.hasOwn(d,'value'),'MOCK_JSON_DATA_ONLY');visit(d.value,depth+1);}
  }
 }
 visit(value,0);
}

function conditionCheck(c,now){
 need(c&&typeof c==='object','MOCK_CONDITION_REQUIRED');
 if(c.type==='price'){keys(c,['type','direction','priceUnits']);positive(c.priceUnits);}
 else if(c.type==='percentage'){keys(c,['type','direction','referencePriceUnits','referenceObservedAt','changeBps']);positive(c.referencePriceUnits);units(c.referenceObservedAt);units(c.changeBps);need(units(c.referenceObservedAt)<=units(now),'MOCK_REFERENCE_FROM_FUTURE');if(c.direction==='below')need(units(c.changeBps)<=10000n,'MOCK_NEGATIVE_PRICE_THRESHOLD');}
 else if(c.type==='market-cap'){keys(c,['type','direction','marketCapUnits','supplyBasis']);positive(c.marketCapUnits);enumOf(c.supplyBasis,['circulating','fully-diluted']);}
 else throw Error('MOCK_CONDITION_UNKNOWN');
 enumOf(c.direction,['above','below']);
}
function triggered(c,tick,scale){
 let left,right;
 if(c.type==='price'){left=units(tick.priceUnits);right=units(c.priceUnits);}
 else if(c.type==='percentage'){left=units(tick.priceUnits)*10000n;right=units(c.referencePriceUnits)*(c.direction==='above'?10000n+units(c.changeBps):10000n-units(c.changeBps));}
 else{if(tick.supplyBasis!==c.supplyBasis)return false;left=units(tick.priceUnits)*units(tick.supplyUnits);right=units(c.marketCapUnits)*units(scale);}
 return c.direction==='above'?left>=right:left<=right;
}
export function newOrderBook(input){
 plainJSON(input);keys(input,['assetId','quoteAssetId','priceScale','baseUnits','quoteUnits','now','maxTickAge','permission']);
 id(input.assetId);id(input.quoteAssetId);need(input.assetId!==input.quoteAssetId,'DISTINCT_MOCK_ASSETS_REQUIRED');positive(input.priceScale);units(input.baseUnits);units(input.quoteUnits);units(input.now);units(input.maxTickAge);permissionCheck(input.permission);
 return seal({mode:'OFFLINE_SYNTHETIC_ORDERS',version:1,assetId:input.assetId,quoteAssetId:input.quoteAssetId,priceScale:input.priceScale,initialBase:input.baseUnits,initialQuote:input.quoteUnits,baseUnits:input.baseUnits,quoteUnits:input.quoteUnits,now:input.now,maxTickAge:input.maxTickAge,permission:input.permission,orders:[],groups:[],intents:[],lastTick:null,ticks:[],requests:[]});
}
function permissionCheck(p){keys(p,['version','expiresAt','revoked']);positive(p.version);units(p.expiresAt);need(typeof p.revoked==='boolean','MOCK_REVOCATION_REQUIRED');}
const active=i=>!i.resolved;
const activeIntent=(s,o)=>s.intents.find(i=>i.orderId===o.id&&active(i));
const order=(s,key)=>{const found=s.orders.find(o=>o.id===key);need(found,'MOCK_ORDER_UNKNOWN');return found;};
const group=(s,key)=>{const found=s.groups.find(g=>g.id===key);need(found,'MOCK_GROUP_UNKNOWN');return found;};
function reserved(s,side){return s.intents.filter(i=>active(i)&&order(s,i.orderId).side===side).reduce((sum,i)=>sum+units(side==='sell'?sub(i.quantityUnits,i.filledUnits):sub(i.quoteBudgetUnits,i.quoteUnits)),0n);}
function groupCapacity(s,g){const parent=order(s,g.parentOrderId),related=new Set(s.groups.filter(x=>x.parentOrderId===g.parentOrderId).map(x=>x.id));let used=0n;for(const o of s.orders.filter(o=>related.has(o.groupId))){used+=units(o.filledUnits);const pending=activeIntent(s,o);if(pending)used+=units(sub(pending.quantityUnits,pending.filledUnits));}need(units(parent.filledUnits)>=used,'MOCK_GROUP_EXPOSURE_EXCEEDED');return (units(parent.filledUnits)-used).toString();}
function check(s){
 need(s.mode==='OFFLINE_SYNTHETIC_ORDERS'&&Number.isSafeInteger(s.version)&&s.version>0,'MOCK_BOOK_INVALID');
 need(reserved(s,'sell')<=units(s.baseUnits)&&reserved(s,'buy')<=units(s.quoteUnits),'MOCK_RESERVATION_EXCEEDED');
 let base=units(s.initialBase),quote=units(s.initialQuote);
 for(const o of s.orders){need(units(o.remainingUnits)+units(o.filledUnits)===units(o.quantityUnits),'MOCK_QUANTITY_NOT_CONSERVED');if(o.side==='buy'){base+=units(o.filledUnits);quote-=units(o.quoteFilledUnits);}else{base-=units(o.filledUnits);quote+=units(o.quoteFilledUnits);}}
 need(base===units(s.baseUnits)&&quote===units(s.quoteUnits)&&base>=0n&&quote>=0n,'MOCK_ASSETS_NOT_CONSERVED');
 for(const g of s.groups)groupCapacity(s,g);
}
function addOrder(s,p){
 keys(p,['id','side','quantityUnits','limitPriceUnits','quoteBudgetUnits','condition','confirmation','expiresAt','permissionVersion','groupId']);
 id(p.id);need(!s.orders.some(o=>o.id===p.id),'MOCK_ORDER_ID_REUSED');enumOf(p.side,['buy','sell']);positive(p.quantityUnits);positive(p.limitPriceUnits);units(p.quoteBudgetUnits);positive(p.permissionVersion);
 need(p.permissionVersion===s.permission.version&&!s.permission.revoked&&units(s.now)<units(s.permission.expiresAt),'MOCK_PERMISSION_NOT_CURRENT');
 enumOf(p.confirmation,['two-observations','explicit-fast-single']);conditionCheck(p.condition,s.now);
 if(p.expiresAt!==null){units(p.expiresAt);need(units(p.expiresAt)>units(s.now),'MOCK_ORDER_ALREADY_EXPIRED');}
 if(p.side==='buy')need(units(p.quoteBudgetUnits)*units(s.priceScale)>=units(p.quantityUnits)*units(p.limitPriceUnits),'MOCK_BUY_BUDGET_BELOW_LIMIT');else need(p.quoteBudgetUnits==='0','MOCK_SELL_QUOTE_BUDGET_NOT_ZERO');
 if(p.groupId!==null){id(p.groupId);group(s,p.groupId);need(p.side==='sell','MOCK_BRACKET_EXIT_MUST_SELL');}
 s.orders.push({...p,remainingUnits:p.quantityUnits,filledUnits:'0',quoteFilledUnits:'0',status:'open',confirmationState:null,blockedReason:null});
 return {kind:'order-added',orderId:p.id,reservationPolicy:'contingent-until-trigger'};
}
function tick(s,p){
 keys(p,['id','sequence','chainUpdate','observedAt','now','priceUnits','supplyUnits','supplyBasis','assetId','quoteAssetId']);
 id(p.id);units(p.sequence);units(p.chainUpdate);units(p.observedAt);units(p.now);positive(p.priceUnits);units(p.supplyUnits);enumOf(p.supplyBasis,['circulating','fully-diluted']);
 need(p.assetId===s.assetId&&p.quoteAssetId===s.quoteAssetId,'MOCK_TICK_ASSET_MISMATCH');
 const known=s.ticks.find(t=>t.id===p.id);if(known){need(known.digest===digest(p),'MOCK_TICK_ID_CONFLICT');return {kind:'tick-replayed',intents:[]};}
 if(s.lastTick&&p.sequence===s.lastTick.sequence)throw Error('MOCK_TICK_SEQUENCE_CONFLICT');
 need(units(p.now)>=units(s.now)&&units(p.observedAt)<=units(p.now)&&units(p.now)-units(p.observedAt)<=units(s.maxTickAge),'MOCK_TICK_STALE');
 if(s.lastTick)need(units(p.sequence)>units(s.lastTick.sequence)&&units(p.chainUpdate)>=units(s.lastTick.chainUpdate)&&units(p.observedAt)>units(s.lastTick.observedAt),'MOCK_TICK_OUT_OF_ORDER');
 s.now=p.now;s.lastTick=p;s.ticks.push({id:p.id,digest:digest(p)});const made=[];
 for(const o of s.orders){
  if(o.status==='filled'||o.status==='canceled'||o.status==='expired'||o.status==='cancel_requested')continue;
  if(o.expiresAt!==null&&units(s.now)>=units(o.expiresAt)){o.status=activeIntent(s,o)?'cancel_requested':'expired';continue;}
  if(activeIntent(s,o))continue;
  o.blockedReason=null;
  if(s.permission.revoked||o.permissionVersion!==s.permission.version||units(s.now)>=units(s.permission.expiresAt)){o.blockedReason='permission-unavailable';o.confirmationState=null;continue;}
  if(!triggered(o.condition,p,s.priceScale)){o.confirmationState=null;continue;}
  const previous=o.confirmationState;o.confirmationState={firstChainUpdate:previous?.firstChainUpdate??p.chainUpdate,count:(previous?.count??0)+1};
  if(o.confirmation==='two-observations'&&(!previous||units(p.chainUpdate)<=units(previous.firstChainUpdate)))continue;
  let quantity=o.remainingUnits,quoteBudget='0';
  if(o.side==='sell'){
   const available=(units(s.baseUnits)-reserved(s,'sell')).toString();quantity=min(quantity,available);
   if(o.groupId!==null)quantity=min(quantity,groupCapacity(s,group(s,o.groupId)));
   if(quantity==='0'){o.blockedReason='no-unreserved-confirmed-base';continue;}
  }else{
   quoteBudget=sub(o.quoteBudgetUnits,o.quoteFilledUnits);
   if(units(quoteBudget)>units(s.quoteUnits)-reserved(s,'buy')){o.blockedReason='insufficient-unreserved-quote';continue;}
  }
  const intent={id:`mock-intent-${s.intents.length+1}`,orderId:o.id,quantityUnits:quantity,quoteBudgetUnits:quoteBudget,filledUnits:'0',quoteUnits:'0',status:'pending',resolved:false,receipts:[],tickId:p.id,nonbroadcastable:true};
  s.intents.push(intent);o.status='triggered';o.confirmationState=null;made.push(intent.id);
 }
 return {kind:'tick-observed',intents:made};
}
function outcome(s,p){
 keys(p,['intentId','receiptId','filledUnits','quoteUnits','status']);id(p.intentId);id(p.receiptId);units(p.filledUnits);units(p.quoteUnits);enumOf(p.status,['partial','confirmed','failed','unknown','canceled']);
 const i=s.intents.find(i=>i.id===p.intentId);need(i,'MOCK_INTENT_UNKNOWN');const o=order(s,i.orderId);
 const any=s.intents.flatMap(i=>i.receipts).find(r=>r.id===p.receiptId);
 if(any){need(any.digest===digest(p),'MOCK_RECEIPT_ID_CONFLICT');return {kind:'receipt-replayed',intentId:i.id};}
 need(!i.resolved,'MOCK_INTENT_ALREADY_RESOLVED');need(units(p.filledUnits)>=units(i.filledUnits)&&units(p.filledUnits)<=units(i.quantityUnits)&&units(p.quoteUnits)>=units(i.quoteUnits),'MOCK_CUMULATIVE_OUTCOME_INVALID');
 if(p.status==='partial')need(units(p.filledUnits)<units(i.quantityUnits),'MOCK_PARTIAL_MUST_HAVE_REMAINDER');
 const baseDelta=sub(p.filledUnits,i.filledUnits),quoteDelta=sub(p.quoteUnits,i.quoteUnits);
 need((baseDelta==='0')===(quoteDelta==='0'),'MOCK_FILL_AND_QUOTE_DELTA_REQUIRED');
 if(baseDelta!=='0'){
  const left=units(quoteDelta)*units(s.priceScale),right=units(baseDelta)*units(o.limitPriceUnits);
  need(o.side==='buy'?left<=right:left>=right,'MOCK_FILL_OUTSIDE_LIMIT');
 }
 if(o.side==='buy'){
  need(units(p.quoteUnits)<=units(i.quoteBudgetUnits),'MOCK_INTENT_BUDGET_EXCEEDED');s.baseUnits=add(s.baseUnits,baseDelta);s.quoteUnits=sub(s.quoteUnits,quoteDelta);
 }else{s.baseUnits=sub(s.baseUnits,baseDelta);s.quoteUnits=add(s.quoteUnits,quoteDelta);}
 o.filledUnits=add(o.filledUnits,baseDelta);o.remainingUnits=sub(o.remainingUnits,baseDelta);o.quoteFilledUnits=add(o.quoteFilledUnits,quoteDelta);i.filledUnits=p.filledUnits;i.quoteUnits=p.quoteUnits;i.status=p.status;i.receipts.push({id:p.receiptId,digest:digest(p)});
 if(p.status==='confirmed'||p.status==='failed'||p.status==='canceled'){i.resolved=true;o.status=o.remainingUnits==='0'?'filled':o.status==='cancel_requested'||p.status==='canceled'?'canceled':'open';}
 if(p.status==='partial'||p.status==='unknown')o.status=o.status==='cancel_requested'?'cancel_requested':'triggered';
 if(o.groupId!==null&&baseDelta!=='0'){
  const g=group(s,o.groupId),cancel=g.cancelSiblingsOn==='first-fill'||(g.cancelSiblingsOn==='complete-fill'&&o.remainingUnits==='0');
  if(cancel)for(const sibling of s.orders.filter(x=>x.groupId===g.id&&x.id!==o.id&&!['filled','canceled','expired'].includes(x.status)))sibling.status='cancel_requested';
 }
 return {kind:'outcome-recorded',intentId:i.id,resolved:i.resolved};
}
export function transition(book,request){
 plainJSON(book);plainJSON(request);const original=verify(book);check(original);keys(request,['id','expectedVersion','action','payload']);id(request.id);need(Number.isSafeInteger(request.expectedVersion)&&request.expectedVersion>0,'MOCK_EXPECTED_VERSION');
 const fingerprint=digest(request),old=original.requests.find(r=>r.id===request.id);
 if(old){need(old.digest===fingerprint,'MOCK_REQUEST_ID_CONFLICT');return {state:book,result:old.result,duplicate:true};}
 need(request.expectedVersion===original.version,'MOCK_STALE_BOOK_VERSION');const s=structuredClone(original),p=request.payload;let result;
 if(request.action==='add-order')result=addOrder(s,p);
 else if(request.action==='add-ladder'){keys(p,['orders']);need(Array.isArray(p.orders)&&p.orders.length>0,'MOCK_LADDER_EMPTY');result={kind:'ladder-added',orders:p.orders.map(x=>addOrder(s,x).orderId)};}
 else if(request.action==='add-group'){
  keys(p,['id','parentOrderId','cancelSiblingsOn']);id(p.id);id(p.parentOrderId);need(!s.groups.some(g=>g.id===p.id),'MOCK_GROUP_ID_REUSED');need(order(s,p.parentOrderId).side==='buy','MOCK_BRACKET_PARENT_MUST_BUY');enumOf(p.cancelSiblingsOn,['first-fill','complete-fill']);s.groups.push(p);result={kind:'group-added',groupId:p.id,simulationPolicy:p.cancelSiblingsOn};
 }else if(request.action==='tick')result=tick(s,p);
 else if(request.action==='outcome')result=outcome(s,p);
 else if(request.action==='cancel'){
  keys(p,['orderId']);const o=order(s,p.orderId);need(!['filled','canceled','expired'].includes(o.status),'MOCK_ORDER_TERMINAL');o.status='cancel_requested';o.confirmationState=null;result={kind:'cancel-requested',orderId:o.id,requiresReconciliation:Boolean(activeIntent(s,o))};
 }else if(request.action==='confirm-cancel'){
  keys(p,['orderId','receiptId']);id(p.receiptId);const o=order(s,p.orderId);need(o.status==='cancel_requested'&&!activeIntent(s,o),'MOCK_CANCEL_OUTCOME_NOT_RECONCILED');o.status='canceled';result={kind:'cancel-confirmed',orderId:o.id};
 }else if(request.action==='permission'){
  permissionCheck(p);need(units(p.version)>units(s.permission.version),'MOCK_PERMISSION_VERSION_NOT_FRESH');s.permission=p;for(const o of s.orders)o.confirmationState=null;result={kind:'permission-replaced',newOrdersUseVersion:p.version};
 }else throw Error('MOCK_ACTION_UNKNOWN');
 s.version++;check(s);s.requests.push({id:request.id,digest:fingerprint,result});return {state:seal(s),result,duplicate:false};
}
export function inspect(book){plainJSON(book);const s=verify(book);check(s);return structuredClone({mode:s.mode,version:s.version,baseUnits:s.baseUnits,quoteUnits:s.quoteUnits,reservedBaseUnits:reserved(s,'sell').toString(),reservedQuoteUnits:reserved(s,'buy').toString(),orders:s.orders,intents:s.intents,groups:s.groups.map(g=>({...g,availableUnits:groupCapacity(s,g)})),now:s.now,lastTick:s.lastTick});}
