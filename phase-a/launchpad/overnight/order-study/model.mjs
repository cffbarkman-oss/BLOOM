/** Review/consent adapter for the independently tested manual synthetic order book. */
import {newOrderBook,transition,inspect} from '../orders/index.mjs';
import {keys,need,units,digest} from '../../local/primitives.mjs';
const PRICE_SCALE=100n;
const initial=()=>newOrderBook({assetId:'mock-base',quoteAssetId:'mock-quote',priceScale:'100',baseUnits:'100',quoteUnits:'10000',now:'100',maxTickAge:'10',permission:{version:'1',expiresAt:'1000',revoked:false}});
export const newAppState=()=>({schema:'manual-order-study.v1',version:1,book:initial(),review:null,lastResult:null});
function integer(text){need(typeof text==='string'&&/^[1-9]\d{0,5}$/.test(text),'ENTER_POSITIVE_WHOLE_SYNTHETIC_UNITS');return text;}
function price(text){need(typeof text==='string'&&/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(text),'ENTER_SYNTHETIC_PRICE_WITH_UP_TO_TWO_DECIMALS');const [a,b='']=text.split('.');const v=BigInt(a)*PRICE_SCALE+BigInt(b.padEnd(2,'0'));need(v>0n,'POSITIVE_SYNTHETIC_PRICE_REQUIRED');return v.toString();}
function plan(state,p){
 keys(p,['preset','quantity','referencePrice','confirmation','siblingPolicy']);need(['limit','limit-sell','ladder','sell-ladder','percentage','market-cap','bracket'].includes(p.preset),'UNKNOWN_STUDY_PRESET');
 const q=integer(p.quantity),ref=price(p.referencePrice);need(['two-observations','explicit-fast-single'].includes(p.confirmation),'EXPLICIT_CONFIRMATION_MODE_REQUIRED');need(['first-fill','complete-fill'].includes(p.siblingPolicy),'EXPLICIT_SIBLING_POLICY_REQUIRED');
 const s=state.book,prefix='mock-order-'+state.version,ops=[];
 const order=(name,side,limit,condition,groupId=null)=>({id:prefix+'-'+name,side,quantityUnits:q,limitPriceUnits:limit,quoteBudgetUnits:side==='buy'?((BigInt(q)*BigInt(limit)+99n)/100n).toString():'0',condition,confirmation:p.confirmation,expiresAt:null,permissionVersion:s.permission.version,groupId});
 const condition=(direction,priceUnits)=>({type:'price',direction,priceUnits});
 if(p.preset==='limit-sell')ops.push({action:'add-order',payload:order('limit','sell',ref,condition('above',ref))});
 if(p.preset==='sell-ladder'){const high=(BigInt(ref)*11n/10n).toString();ops.push({action:'add-ladder',payload:{orders:[order('level-1','sell',ref,condition('above',ref)),order('level-2','sell',high,condition('above',high))]}});}
 if(p.preset==='limit')ops.push({action:'add-order',payload:order('limit','buy',ref,condition('below',ref))});
 if(p.preset==='ladder'){
  const low=(BigInt(ref)*9n/10n).toString();need(BigInt(low)>0n,'REFERENCE_TOO_SMALL');ops.push({action:'add-ladder',payload:{orders:[order('level-1','buy',ref,condition('below',ref)),order('level-2','buy',low,condition('below',low))]}});
 }
 if(p.preset==='percentage'){
  const cs=bps=>({type:'percentage',direction:'below',referencePriceUnits:ref,referenceObservedAt:s.now,changeBps:bps});const low=(BigInt(ref)*9n/10n).toString(),lower=(BigInt(ref)*8n/10n).toString();need(BigInt(lower)>0n,'REFERENCE_TOO_SMALL');ops.push({action:'add-ladder',payload:{orders:[order('minus-10','buy',low,cs('1000')),order('minus-20','buy',lower,cs('2000'))]}});
 }
 if(p.preset==='market-cap')ops.push({action:'add-order',payload:order('cap','buy',ref,{type:'market-cap',direction:'below',marketCapUnits:((BigInt(ref)*100n)/100n).toString(),supplyBasis:'circulating'})});
 if(p.preset==='bracket'){
  const groupId='mock-group-'+state.version,parent=order('entry','buy',ref,condition('below',ref)),take=(BigInt(ref)*12n/10n).toString(),stop=(BigInt(ref)*8n/10n).toString();need(BigInt(stop)>0n,'REFERENCE_TOO_SMALL');
  ops.push({action:'add-order',payload:parent},{action:'add-group',payload:{id:groupId,parentOrderId:parent.id,cancelSiblingsOn:p.siblingPolicy}},{action:'add-ladder',payload:{orders:[order('take','sell',take,condition('above',take),groupId),order('stop','sell',stop,condition('below',stop),groupId)]}});
 }
 const body={preset:p.preset,sourceIntegrity:s.integrity,referencePriceUnits:ref,quantityUnits:q,confirmation:p.confirmation,siblingPolicy:p.siblingPolicy,operations:ops};return {...body,integrity:digest(body)};
}
export function reduceApp(state,request){
 keys(request,['action','version','payload']);need(state.schema==='manual-order-study.v1'&&request.version===state.version,'STALE_ORDER_STUDY_REVISION');let n=structuredClone(state),serial=0;
 const execute=(action,payload)=>{const result=transition(n.book,{id:'mock-study-'+state.version+'-'+(++serial),expectedVersion:n.book.version,action,payload});n.book=result.state;n.lastResult=result.result;};
 if(request.action==='review'){n.review=plan(state,request.payload);n.lastResult={kind:'review-only-no-orders-created'};}
 else if(request.action==='arm'){
  keys(request.payload,['reviewDigest','confirm']);if(state.review){const {integrity,...body}=state.review;need(digest(body)===integrity,'REVIEW_CONTENT_CHANGED');}need(request.payload.confirm===true&&state.review&&request.payload.reviewDigest===state.review.integrity&&state.review.sourceIntegrity===state.book.integrity,'EXACT_CURRENT_REVIEW_REQUIRED');
  for(const op of state.review.operations)execute(op.action,op.payload);n.review=null;
 }else if(request.action==='tick'){
  keys(request.payload,['price','supplyBasis','stale']);need(typeof request.payload.stale==='boolean','EXPLICIT_STALE_FLAG');const v=inspect(state.book),sequence=(BigInt(v.lastTick?.sequence??'0')+1n).toString(),now=(BigInt(v.now)+1n).toString();
  execute('tick',{id:'mock-tick-'+sequence,sequence,chainUpdate:sequence,observedAt:request.payload.stale?(BigInt(now)-11n).toString():now,now,priceUnits:price(request.payload.price),supplyUnits:'100',supplyBasis:request.payload.supplyBasis,assetId:'mock-base',quoteAssetId:'mock-quote'});n.review=null;
 }else if(request.action==='replay-tick'){keys(request.payload,[]);need(state.book.lastTick,'NO_TICK_TO_REPLAY');execute('tick',state.book.lastTick);n.review=null;}
 else if(request.action==='outcome'){
  keys(request.payload,['intentId','filledUnits','quoteUnits','status']);execute('outcome',{...request.payload,receiptId:'mock-receipt-'+state.version});n.review=null;
 }else if(request.action==='cancel'){keys(request.payload,['orderId']);execute('cancel',request.payload);n.review=null;}
 else if(request.action==='confirm-cancel'){keys(request.payload,['orderId']);execute('confirm-cancel',{...request.payload,receiptId:'mock-cancel-'+state.version});n.review=null;}
 else if(request.action==='revoke'){keys(request.payload,[]);execute('permission',{version:(BigInt(state.book.permission.version)+1n).toString(),expiresAt:state.book.permission.expiresAt,revoked:true});n.review=null;}
 else throw Error('UNKNOWN_ORDER_STUDY_ACTION');
 n.version++;return n;
}
function presentationContext(state,book){
 const eligible=o=>!['filled','canceled','expired'].includes(o.status),sum=list=>list.reduce((n,x)=>n+BigInt(x),0n).toString();
 const buys=book.orders.filter(o=>eligible(o)&&o.side==='buy'),standaloneSells=book.orders.filter(o=>eligible(o)&&o.side==='sell'&&o.groupId===null),parents=new Set();
 const linked=book.groups.filter(g=>{if(parents.has(g.parentOrderId))return false;parents.add(g.parentOrderId);return true;}).map(g=>{
  const groups=book.groups.filter(x=>x.parentOrderId===g.parentOrderId).map(x=>x.id),pending=book.intents.filter(i=>!i.resolved&&book.orders.some(o=>o.id===i.orderId&&groups.includes(o.groupId)));
  const reserved=sum(pending.map(i=>(BigInt(i.quantityUnits)-BigInt(i.filledUnits)).toString()));
  const capacity=BigInt(g.availableUnits)+BigInt(reserved),requested=BigInt(sum(book.orders.filter(o=>groups.includes(o.groupId)&&eligible(o)).map(o=>o.remainingUnits)));
  return {parentOrderId:g.parentOrderId,unreservedUnits:g.availableUnits,reservedUnits:reserved,remainingParentCapacityUnits:capacity.toString(),remainingSharedUnits:(capacity<requested?capacity:requested).toString()};
 });
 const exposure={contingentBuyBaseUnits:sum(buys.map(o=>o.remainingUnits)),contingentBuyQuoteUnits:sum(buys.map(o=>(BigInt(o.quoteBudgetUnits)-BigInt(o.quoteFilledUnits)).toString())),standaloneSellBaseUnits:sum(standaloneSells.map(o=>o.remainingUnits)),linked,semantics:'Unfilled authorized quantities include cancellation-pending exposure. Contingent orders are not already reserved or executed holdings.'};
 const source=book.lastTick?{status:'QUALIFIED_MANUAL_FIXTURE',observedAt:book.lastTick.observedAt,now:book.now,sequence:book.lastTick.sequence,supplyBasis:book.lastTick.supplyBasis,supplyUnits:book.lastTick.supplyUnits,priceUnits:book.lastTick.priceUnits}:{status:'UNKNOWN_NO_OBSERVATION',observedAt:null,now:book.now,sequence:null,supplyBasis:null,supplyUnits:null,priceUnits:null};
 const legs=state.review?state.review.operations.flatMap(op=>op.action==='add-order'?[op.payload]:op.action==='add-ladder'?op.payload.orders:[]).map(o=>({...structuredClone(o),referenceObservedAt:o.condition.type==='percentage'?o.condition.referenceObservedAt:null,supplyBasis:o.condition.type==='market-cap'?o.condition.supplyBasis:null,permissionExpiresAt:state.book.permission.expiresAt,permissionRevoked:state.book.permission.revoked,costStatus:'UNAVAILABLE_NOT_ZERO'})):[];
 return {exposure,source,legs,costStatus:'UNAVAILABLE_NOT_ZERO'};
}
export function present(state){const book=inspect(state.book);return {schema:state.schema,version:state.version,book,context:presentationContext(state,book),permission:structuredClone(state.book.permission),review:structuredClone(state.review),lastResult:structuredClone(state.lastResult),mode:'MANUAL_SYNTHETIC_ORDER_STUDY',network:'none',signing:'NONE'};}
