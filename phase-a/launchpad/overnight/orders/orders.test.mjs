import test from 'node:test';
import assert from 'node:assert/strict';
import {newOrderBook,transition,inspect} from './index.mjs';
const initial=overrides=>newOrderBook({assetId:'mock-base',quoteAssetId:'mock-quote',priceScale:'1',baseUnits:'100',quoteUnits:'10000',now:'100',maxTickAge:'10',permission:{version:'1',expiresAt:'1000',revoked:false},...overrides});
const price=(direction='above',priceUnits='10')=>({type:'price',direction,priceUnits});
const order=(id,overrides={})=>({id,side:'sell',quantityUnits:'10',limitPriceUnits:'9',quoteBudgetUnits:'0',condition:price(),confirmation:'two-observations',expiresAt:null,permissionVersion:'1',groupId:null,...overrides});
const buy=(id,overrides={})=>order(id,{side:'buy',limitPriceUnits:'10',quoteBudgetUnits:'100',condition:price('below'),...overrides});
const tick=(sequence,overrides={})=>({id:`mock-tick-${sequence}`,sequence:String(sequence),chainUpdate:String(sequence),observedAt:String(100+sequence),now:String(100+sequence),priceUnits:'10',supplyUnits:'100',supplyBasis:'circulating',assetId:'mock-base',quoteAssetId:'mock-quote',...overrides});
function runner(state=initial()){let serial=0;return {get state(){return state;},get view(){return inspect(state);},send(action,payload,id=`mock-request-${++serial}`){const result=transition(state,{id,expectedVersion:state.version,action,payload});state=result.state;return result;}};}
function rejectWithoutMutation(r,action,payload,pattern){const before=JSON.stringify(r.state);assert.throws(()=>r.send(action,payload),pattern);assert.equal(JSON.stringify(r.state),before);}
const outcome=(intentId,receiptId,filledUnits,quoteUnits,status)=>({intentId,receiptId,filledUnits,quoteUnits,status});

test('two qualified observations require a chain update and emit only synthetic intent',()=>{
 const r=runner();r.send('add-order',order('mock-sell'));assert.deepEqual(r.send('tick',tick(1)).result.intents,[]);assert.deepEqual(r.send('tick',tick(2,{chainUpdate:'1'})).result.intents,[]);const made=r.send('tick',tick(3)).result.intents;assert.equal(made.length,1);assert.equal(r.view.reservedBaseUnits,'10');assert.equal(r.view.intents[0].nonbroadcastable,true);assert.equal(r.view.baseUnits,'100');
});
test('nonqualifying observation resets confirmation',()=>{
 const r=runner();r.send('add-order',order('mock-sell'));r.send('tick',tick(1));r.send('tick',tick(2,{priceUnits:'9'}));assert.equal(r.send('tick',tick(3)).result.intents.length,0);assert.equal(r.send('tick',tick(4)).result.intents.length,1);
});
test('explicit fast mode uses one qualified tick; default source is not silently changed',()=>{
 const r=runner();r.send('add-order',order('mock-sell',{confirmation:'explicit-fast-single'}));assert.equal(r.send('tick',tick(1)).result.intents.length,1);
});
test('percentage reference survives observations and requires exact threshold',()=>{
 const r=runner();const condition={type:'percentage',direction:'above',referencePriceUnits:'100',referenceObservedAt:'90',changeBps:'1000'};r.send('add-order',order('mock-sell',{condition,confirmation:'explicit-fast-single'}));r.send('tick',tick(1,{priceUnits:'109'}));assert.equal(r.view.intents.length,0);r.send('tick',tick(2,{priceUnits:'110'}));assert.equal(r.view.intents.length,1);assert.deepEqual(r.view.orders[0].condition,condition);
});
test('market cap uses selected supply basis and integer cross multiplication',()=>{
 const r=runner(initial({priceScale:'100'}));r.send('add-order',order('mock-sell',{condition:{type:'market-cap',direction:'above',marketCapUnits:'10',supplyBasis:'circulating'},confirmation:'explicit-fast-single'}));r.send('tick',tick(1,{priceUnits:'10',supplyUnits:'100',supplyBasis:'fully-diluted'}));assert.equal(r.view.intents.length,0);r.send('tick',tick(2,{priceUnits:'10',supplyUnits:'99'}));assert.equal(r.view.intents.length,0);r.send('tick',tick(3,{priceUnits:'10',supplyUnits:'100'}));assert.equal(r.view.intents.length,1);
});
test('stale, future, reordered and mismatched ticks reject without mutation',()=>{
 const r=runner();r.send('tick',tick(1));for(const t of [tick(2,{observedAt:'90'}),tick(2,{observedAt:'110'}),tick(2,{chainUpdate:'0'}),tick(2,{assetId:'mock-other'}),tick(0)])rejectWithoutMutation(r,'tick',t,/MOCK_/);
});
test('tick ID and sequence collisions cannot count twice',()=>{
 const r=runner();r.send('add-order',order('mock-sell'));r.send('tick',tick(1));assert.equal(r.send('tick',tick(1)).result.kind,'tick-replayed');assert.equal(r.view.intents.length,0);rejectWithoutMutation(r,'tick',tick(1,{priceUnits:'11'}),/TICK_ID_CONFLICT/);rejectWithoutMutation(r,'tick',tick(1,{id:'mock-new'}),/TICK_SEQUENCE_CONFLICT/);r.send('tick',tick(2));assert.equal(r.view.intents.length,1);assert.equal(r.send('tick',tick(1)).result.intents.length,0);
});
test('request retries are idempotent and never rewind newer state',()=>{
 const r=runner();const request={id:'mock-same',expectedVersion:r.state.version,action:'add-order',payload:order('mock-sell')};r.send('add-order',request.payload,request.id);r.send('tick',tick(1));const before=JSON.stringify(r.state);const dup=transition(r.state,request);assert.equal(dup.duplicate,true);assert.equal(JSON.stringify(dup.state),before);assert.throws(()=>transition(r.state,{...request,payload:order('mock-other')}),/REQUEST_ID_CONFLICT/);assert.throws(()=>transition(r.state,{...request,id:'mock-stale'}),/STALE_BOOK_VERSION/);
});
test('ladder creation is atomic when one leg is invalid',()=>{
 const r=runner();rejectWithoutMutation(r,'add-ladder',{orders:[order('mock-one'),order('mock-two',{quantityUnits:'0'})]},/POSITIVE/);assert.equal(r.view.orders.length,0);r.send('add-ladder',{orders:[order('mock-one'),order('mock-two',{condition:price('above','11')})]});r.send('tick',tick(1));r.send('tick',tick(2));assert.equal(r.view.intents.length,1);
});
test('sell reservations cannot exceed confirmed holdings across ladder legs',()=>{
 const r=runner(initial({baseUnits:'15'}));r.send('add-ladder',{orders:[order('mock-one',{confirmation:'explicit-fast-single'}),order('mock-two',{confirmation:'explicit-fast-single'})]});r.send('tick',tick(1));assert.deepEqual(r.view.intents.map(i=>i.quantityUnits),['10','5']);assert.equal(r.view.reservedBaseUnits,'15');
});
test('buy budget reservations block unfunded second order without fabricating fill',()=>{
 const r=runner(initial({quoteUnits:'150'}));r.send('add-ladder',{orders:[buy('mock-one',{confirmation:'explicit-fast-single'}),buy('mock-two',{confirmation:'explicit-fast-single'})]});r.send('tick',tick(1));assert.equal(r.view.intents.length,1);assert.equal(r.view.orders[1].blockedReason,'insufficient-unreserved-quote');assert.equal(r.view.baseUnits,'100');
});
test('partial fill and cancellation preserve filled quantity and reservation until resolved',()=>{
 const r=runner();r.send('add-order',order('mock-sell',{confirmation:'explicit-fast-single'}));r.send('tick',tick(1));r.send('outcome',outcome('mock-intent-1','mock-part','4','40','partial'));assert.equal(r.view.baseUnits,'96');assert.equal(r.view.reservedBaseUnits,'6');r.send('cancel',{orderId:'mock-sell'});rejectWithoutMutation(r,'confirm-cancel',{orderId:'mock-sell',receiptId:'mock-cancel'},/NOT_RECONCILED/);r.send('outcome',outcome('mock-intent-1','mock-cancel','5','50','canceled'));assert.equal(r.view.baseUnits,'95');assert.equal(r.view.orders[0].remainingUnits,'5');assert.equal(r.view.orders[0].status,'canceled');assert.equal(r.view.reservedBaseUnits,'0');
});
test('unknown reserves quantity and rejects oversell while allowing later reconciliation',()=>{
 const r=runner(initial({baseUnits:'10'}));r.send('add-ladder',{orders:[order('mock-one',{confirmation:'explicit-fast-single'}),order('mock-two',{confirmation:'explicit-fast-single'})]});r.send('tick',tick(1));r.send('outcome',outcome('mock-intent-1','mock-unknown','0','0','unknown'));r.send('tick',tick(2));assert.equal(r.view.intents.length,1);assert.equal(r.view.reservedBaseUnits,'10');r.send('outcome',outcome('mock-intent-1','mock-failed','0','0','failed'));r.send('tick',tick(3));assert.equal(r.view.intents.length,2);assert.equal(r.view.reservedBaseUnits,'10');
});
test('cumulative receipt replay cannot double fill and changed receipt is rejected',()=>{
 const r=runner();r.send('add-order',order('mock-sell',{confirmation:'explicit-fast-single'}));r.send('tick',tick(1));const first=outcome('mock-intent-1','mock-part','3','30','partial');r.send('outcome',first);r.send('outcome',outcome('mock-intent-1','mock-final','10','100','confirmed'));assert.equal(r.send('outcome',first).result.kind,'receipt-replayed');assert.equal(r.view.baseUnits,'90');rejectWithoutMutation(r,'outcome',{...first,quoteUnits:'31'},/RECEIPT_ID_CONFLICT/);rejectWithoutMutation(r,'outcome',outcome('mock-intent-1','mock-late','10','100','confirmed'),/ALREADY_RESOLVED/);
});
test('each incremental fill honors price rather than hiding bad execution in average',()=>{
 const r=runner();r.send('add-order',buy('mock-buy',{confirmation:'explicit-fast-single'}));r.send('tick',tick(1));r.send('outcome',outcome('mock-intent-1','mock-cheap','5','25','partial'));rejectWithoutMutation(r,'outcome',outcome('mock-intent-1','mock-bad','10','100','confirmed'),/OUTSIDE_LIMIT/);r.send('outcome',outcome('mock-intent-1','mock-good','10','75','confirmed'));assert.equal(r.view.quoteUnits,'9925');
});
test('invalid cumulative outcomes cannot release or spend reservation',()=>{
 const r=runner();r.send('add-order',order('mock-sell',{confirmation:'explicit-fast-single'}));r.send('tick',tick(1));r.send('outcome',outcome('mock-intent-1','mock-part','4','40','partial'));for(const o of [outcome('mock-intent-1','mock-one','3','30','confirmed'),outcome('mock-intent-1','mock-two','11','110','confirmed'),outcome('mock-intent-1','mock-three','4','41','confirmed'),outcome('mock-intent-1','mock-four','10','100','partial')])rejectWithoutMutation(r,'outcome',o,/MOCK_/);assert.equal(r.view.reservedBaseUnits,'6');
});
test('expiry requests cancellation of uncertain intent without releasing it',()=>{
 const r=runner();r.send('add-order',order('mock-sell',{confirmation:'explicit-fast-single',expiresAt:'103'}));r.send('tick',tick(1));r.send('outcome',outcome('mock-intent-1','mock-unknown','0','0','unknown'));r.send('tick',tick(3));assert.equal(r.view.orders[0].status,'cancel_requested');assert.equal(r.view.reservedBaseUnits,'10');r.send('outcome',outcome('mock-intent-1','mock-resolved','2','20','canceled'));assert.equal(r.view.orders[0].remainingUnits,'8');assert.equal(r.view.reservedBaseUnits,'0');
});
test('revocation blocks new triggers but does not block old outcome reconciliation',()=>{
 const r=runner();r.send('add-order',order('mock-sell',{confirmation:'explicit-fast-single'}));r.send('tick',tick(1));r.send('permission',{version:'2',expiresAt:'1000',revoked:true});r.send('outcome',outcome('mock-intent-1','mock-part','2','20','confirmed'));r.send('tick',tick(2));assert.equal(r.view.intents.length,1);assert.equal(r.view.orders[0].blockedReason,'permission-unavailable');
});
function bracket(policy='first-fill'){
 const r=runner(initial({baseUnits:'0'}));r.send('add-order',buy('mock-parent',{confirmation:'explicit-fast-single'}));r.send('add-group',{id:'mock-bracket',parentOrderId:'mock-parent',cancelSiblingsOn:policy});r.send('add-ladder',{orders:[order('mock-take',{quantityUnits:'10',limitPriceUnits:'9',confirmation:'explicit-fast-single',groupId:'mock-bracket'}),order('mock-stop',{quantityUnits:'10',limitPriceUnits:'9',confirmation:'explicit-fast-single',groupId:'mock-bracket',condition:price('below')})]});return r;
}
test('children cannot trigger before confirmed parent fill; partial parent bounds group exposure',()=>{
 const r=bracket();r.send('tick',tick(1));assert.equal(r.view.intents.length,1);r.send('outcome',outcome('mock-intent-1','mock-parent-part','4','40','partial'));r.send('tick',tick(2));assert.equal(r.view.intents.length,2);assert.equal(r.view.intents[1].quantityUnits,'4');assert.equal(r.view.reservedBaseUnits,'4');assert.equal(r.view.groups[0].availableUnits,'0');
});
test('linked partial fill requests sibling cancellation without pretending cancellation settled',()=>{
 const r=bracket();r.send('tick',tick(1));r.send('outcome',outcome('mock-intent-1','mock-parent-done','10','100','confirmed'));r.send('tick',tick(2));r.send('outcome',outcome('mock-intent-2','mock-exit-part','3','30','partial'));assert.equal(r.view.orders.find(o=>o.id==='mock-stop').status,'cancel_requested');assert.equal(r.view.reservedBaseUnits,'7');r.send('outcome',outcome('mock-intent-2','mock-exit-done','10','100','confirmed'));assert.equal(r.view.baseUnits,'0');assert.equal(r.view.groups[0].availableUnits,'0');
});
test('explicit complete-fill sibling policy is separate from first-fill policy',()=>{
 const r=bracket('complete-fill');r.send('tick',tick(1));r.send('outcome',outcome('mock-intent-1','mock-parent-done','10','100','confirmed'));r.send('tick',tick(2));r.send('outcome',outcome('mock-intent-2','mock-part','3','30','partial'));assert.equal(r.view.orders.find(o=>o.id==='mock-stop').status,'open');r.send('outcome',outcome('mock-intent-2','mock-done','10','100','confirmed'));assert.equal(r.view.orders.find(o=>o.id==='mock-stop').status,'cancel_requested');
});
test('group shared exposure rejects fill beyond parent-confirmed limit',()=>{
 const r=bracket();r.send('tick',tick(1));r.send('outcome',outcome('mock-intent-1','mock-parent-part','5','50','partial'));r.send('tick',tick(2));rejectWithoutMutation(r,'outcome',outcome('mock-intent-2','mock-too-much','6','60','confirmed'),/CUMULATIVE/);assert.equal(r.view.reservedBaseUnits,'5');
});
test('bad input, supplied book tamper and mutation attempts do not change sealed source',()=>{
 const r=runner();rejectWithoutMutation(r,'add-order',order('mock-one',{quantityUnits:'01'}),/Exact/);rejectWithoutMutation(r,'add-order',order('mock-two',{condition:{type:'percentage',direction:'below',referencePriceUnits:'10',referenceObservedAt:'101',changeBps:'1'}}),/REFERENCE/);const tampered=structuredClone(r.state);tampered.baseUnits='1000000';assert.throws(()=>transition(tampered,{id:'mock-bad',expectedVersion:1,action:'tick',payload:tick(1)}),/TAMPERED/);assert.throws(()=>{r.state.baseUnits='1000';},TypeError);
});
test('deterministic partial-fill sequences conserve exact assets over 100 varied quantities',()=>{
 for(let quantity=1;quantity<=100;quantity++){
  const r=runner(initial({baseUnits:String(quantity),quoteUnits:'0'}));r.send('add-order',order('mock-sell',{quantityUnits:String(quantity),confirmation:'explicit-fast-single'}));r.send('tick',tick(1));let filled=0;
  while(filled<quantity){filled=Math.min(quantity,filled+1+(filled%7));r.send('outcome',outcome('mock-intent-1',`mock-receipt-${filled}`,String(filled),String(filled*10),filled===quantity?'confirmed':'partial'));assert.equal(BigInt(r.view.baseUnits)+BigInt(filled),BigInt(quantity));assert.equal(BigInt(r.view.quoteUnits),BigInt(filled*10));assert.equal(BigInt(r.view.reservedBaseUnits),BigInt(quantity-filled));}
  assert.equal(r.view.orders[0].status,'filled');
 }
});


test('nested accessor and custom array behavior reject before request hashing',()=>{
 const r=runner();let touched=false;const malicious=[order('mock-one')];Object.defineProperty(malicious,'map',{value:()=>{touched=true;return [];}});
 rejectWithoutMutation(r,'add-ladder',{orders:malicious},/PLAIN_ARRAY/);
 const getter={};Object.defineProperty(getter,'orders',{enumerable:true,get(){touched=true;return [];}});
 rejectWithoutMutation(r,'add-ladder',getter,/JSON_DATA_ONLY/);assert.equal(touched,false);
});

test('late sibling fill after cancel request stays within shared confirmed-parent exposure',()=>{
 const r=runner(initial({baseUnits:'0'}));r.send('add-order',buy('mock-parent',{confirmation:'explicit-fast-single'}));r.send('add-group',{id:'mock-bracket',parentOrderId:'mock-parent',cancelSiblingsOn:'first-fill'});
 r.send('add-ladder',{orders:[order('mock-one',{quantityUnits:'4',confirmation:'explicit-fast-single',groupId:'mock-bracket'}),order('mock-two',{quantityUnits:'6',confirmation:'explicit-fast-single',groupId:'mock-bracket'})]});
 r.send('tick',tick(1));r.send('outcome',outcome('mock-intent-1','mock-parent-filled','10','100','confirmed'));r.send('tick',tick(2));assert.equal(r.view.reservedBaseUnits,'10');assert.equal(r.view.intents.length,3);
 r.send('outcome',outcome('mock-intent-2','mock-first-fill','4','40','confirmed'));assert.equal(r.view.orders.find(o=>o.id==='mock-two').status,'cancel_requested');rejectWithoutMutation(r,'confirm-cancel',{orderId:'mock-two',receiptId:'mock-cancel'},/NOT_RECONCILED/);
 r.send('outcome',outcome('mock-intent-3','mock-late-fill','6','60','confirmed'));assert.equal(r.view.baseUnits,'0');assert.equal(r.view.groups[0].availableUnits,'0');assert.equal(r.view.reservedBaseUnits,'0');
});


test('multiple groups share one confirmed parent exposure even with unrelated holdings',()=>{
 const r=runner();r.send('add-order',buy('mock-parent',{confirmation:'explicit-fast-single'}));
 for(const id of ['mock-g1','mock-g2'])r.send('add-group',{id,parentOrderId:'mock-parent',cancelSiblingsOn:'first-fill'});
 r.send('add-ladder',{orders:[order('mock-one',{groupId:'mock-g1',confirmation:'explicit-fast-single'}),order('mock-two',{groupId:'mock-g2',confirmation:'explicit-fast-single'})]});
 r.send('tick',tick(1));r.send('outcome',outcome('mock-intent-1','mock-parent-fill','10','100','confirmed'));r.send('tick',tick(2));
 assert.equal(r.view.baseUnits,'110');assert.equal(r.view.reservedBaseUnits,'10');assert.equal(r.view.intents.length,2);assert.equal(r.view.orders.find(o=>o.id==='mock-two').blockedReason,'no-unreserved-confirmed-base');assert.ok(r.view.groups.every(g=>g.availableUnits==='0'));
 r.send('outcome',outcome('mock-intent-2','mock-first-exit','10','100','confirmed'));r.send('tick',tick(3));assert.equal(r.view.baseUnits,'100');assert.equal(r.view.intents.length,2);assert.equal(r.view.reservedBaseUnits,'0');
});
test('new group cannot reuse parent fills already closed by an earlier group',()=>{
 const r=runner();r.send('add-order',buy('mock-parent',{confirmation:'explicit-fast-single'}));r.send('add-group',{id:'mock-g1',parentOrderId:'mock-parent',cancelSiblingsOn:'complete-fill'});r.send('add-order',order('mock-one',{groupId:'mock-g1',confirmation:'explicit-fast-single'}));r.send('tick',tick(1));r.send('outcome',outcome('mock-intent-1','mock-parent-fill','10','100','confirmed'));r.send('tick',tick(2));r.send('outcome',outcome('mock-intent-2','mock-exit','10','100','confirmed'));
 r.send('add-group',{id:'mock-g2',parentOrderId:'mock-parent',cancelSiblingsOn:'first-fill'});r.send('add-order',order('mock-two',{groupId:'mock-g2',confirmation:'explicit-fast-single'}));r.send('tick',tick(3));assert.equal(r.view.baseUnits,'100');assert.equal(r.view.reservedBaseUnits,'0');assert.equal(r.view.intents.length,2);assert.ok(r.view.groups.every(g=>g.availableUnits==='0'));
});


test('inspect returns detached nested data from a JSON-restored valid book',()=>{
 const r=runner();r.send('add-order',order('mock-sell',{confirmation:'explicit-fast-single'}));r.send('tick',tick(1));
 const restored=JSON.parse(JSON.stringify(r.state)),before=JSON.stringify(restored),view=inspect(restored);
 view.orders[0].limitPriceUnits='999';view.intents[0].receipts.push({id:'mock-fake',digest:'fake'});view.lastTick.priceUnits='999';view.orders.push({id:'mock-extra'});
 assert.equal(JSON.stringify(restored),before);assert.equal(inspect(restored).orders[0].limitPriceUnits,'9');assert.equal(inspect(restored).intents[0].receipts.length,0);assert.equal(inspect(restored).lastTick.priceUnits,'10');
});
