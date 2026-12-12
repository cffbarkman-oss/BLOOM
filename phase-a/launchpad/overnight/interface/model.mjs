/** Offline application state. Provider states and prices below are visibly synthetic. */
import {newSession, apply as creatorApply, view as creatorView} from '../../ui/session.mjs';
import {feePreview} from '../../local/contract.mjs';
import {feeModel} from '../../local/fixtures.mjs';
import {digest, need, keys, units} from '../../local/primitives.mjs';
import {catalogue,discoveryView,preferences,linkedWalletFixture} from './discovery.mjs';
import {presetTransition,presetView} from './presets.mjs';
import {activityView} from './activity.mjs';
import {positionsView} from './positions.mjs';
import {appearanceHandoffView,attachAppearanceHandoff} from './appearance-handoff.mjs';
import {watchlistTransition,watchlistView} from './watchlist.mjs';

export const SCALE=1000000n;
export const projects=Object.freeze([
 {id:'mock-orchard',name:'Night Orchard',ticker:'ORCH',market:'Scripted curve',evidence:'Missing evidence',note:'Synthetic project. No safety assessment or live market data.',priceQuoteUnits:'2000000'},
 {id:'mock-lantern',name:'Lantern Studio',ticker:'LANT',market:'Direct-funded pool',evidence:'Documented warning',note:'Fictional concentration warning for this local study. Not a real issuer.',priceQuoteUnits:'500000'}
]);
const clone=value=>structuredClone(value);
const initialTrader=()=>({balances:{quote:'500000000','mock-orchard':'10000000','mock-lantern':'20000000'},clock:0,quote:null,pending:null,receipts:[],events:[]});
export const newAppState=()=>({version:1,study:1,creator:newSession(),trader:initialTrader(),archives:[]});
function decimal(text){need(typeof text==='string'&&/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/.test(text),'ENTER_A_POSITIVE_AMOUNT_WITH_UP_TO_6_DECIMALS');const [a,b='']=text.split('.');const n=BigInt(a)*SCALE+BigInt(b.padEnd(6,'0'));need(n>0n,'POSITIVE_AMOUNT_REQUIRED');return n;}
const project=id=>{const p=projects.find(p=>p.id===id);need(p,'UNKNOWN_SYNTHETIC_PROJECT');return p;};
function makeQuote(t,p){
 keys(p,['tokenId','side','amount']);need(['buy','sell'].includes(p.side),'BUY_OR_SELL_REQUIRED');const asset=project(p.tokenId),amount=decimal(p.amount),price=units(asset.priceQuoteUnits);
 const gross=p.side==='buy'?amount:amount*price/SCALE;need(gross>0n,'AMOUNT_TOO_SMALL_FOR_THIS_SYNTHETIC_PRICE');const fees=feePreview({...feeModel(gross.toString()),cashbackServicePercent:'5'});
 const base=p.side==='buy'?units(fees.netReserveUnits)*SCALE/price:amount;
 need(base>0n,'AMOUNT_TOO_SMALL_FOR_THIS_SYNTHETIC_PRICE');
 const cost=p.side==='buy'?base*price/SCALE+units(fees.totalFeeUnits):amount;
 const received=p.side==='buy'?base:units(fees.netReserveUnits);
 need(cost<=units(t.balances[p.side==='buy'?'quote':asset.id]),'INSUFFICIENT_SYNTHETIC_BALANCE');
 const body={kind:'SYNTHETIC_TRADE_REVIEW',tokenId:asset.id,side:p.side,amount:p.amount,grossQuoteUnits:gross.toString(),baseUnits:base.toString(),debitUnits:cost.toString(),receivedUnits:received.toString(),returnedQuoteDustUnits:p.side==='buy'?(gross-cost).toString():'0',fee:fees,priceQuoteUnits:price.toString(),createdClock:t.clock,expiryClock:t.clock+2,nonce:t.events.length,network:'none',signing:'NONE',permission:'THIS_SYNTHETIC_TRADE_ONLY',source:'SCRIPTED_FIXED_PRICE_NOT_MARKET_DATA',feeBasis:'SYNTHETIC_GROSS_QUOTE_AMOUNT_NOT_AN_EXECUTABLE_PROVIDER_QUOTE'};
 return {...body,integrity:digest(body)};
}
function reduceTrader(t,action,p){
 const n=clone(t);let event;
 if(action==='review'){
  need(!t.pending,'RECONCILE_PENDING_TRADE_BEFORE_ANOTHER_ATTEMPT');n.quote=makeQuote(t,p);event={kind:'REVIEW',quote:n.quote.integrity};
 }else if(action==='submit'){
  keys(p,['quoteDigest','confirm']);need(p.confirm===true&&t.quote&&p.quoteDigest===t.quote.integrity,'EXACT_SYNTHETIC_REVIEW_CONFIRMATION_REQUIRED');need(!t.pending,'RECONCILE_PENDING_TRADE_BEFORE_ANOTHER_ATTEMPT');need(t.clock<t.quote.expiryClock,'SYNTHETIC_QUOTE_EXPIRED_REVIEW_AGAIN');
  const q=t.quote;need(units(q.debitUnits)<=units(t.balances[q.side==='buy'?'quote':q.tokenId]),'INSUFFICIENT_SYNTHETIC_BALANCE');
  n.pending={id:'mock-trade-'+t.events.length,quote:clone(q),status:'SUBMITTED',submittedClock:t.clock};n.quote=null;event={kind:'SUBMITTED',id:n.pending.id};
 }else if(action==='unknown'){
  keys(p,[]);need(t.pending,'NO_PENDING_SYNTHETIC_TRADE');n.pending.status='OUTCOME_UNKNOWN';event={kind:'OUTCOME_UNKNOWN',id:t.pending.id};
 }else if(action==='resolve'){
  keys(p,['outcome']);need(['confirmed','failed'].includes(p.outcome)&&t.pending,'EXPLICIT_PENDING_OUTCOME_REQUIRED');const pending=t.pending,q=pending.quote;
  if(p.outcome==='confirmed'){
   const debit=q.side==='buy'?'quote':q.tokenId,credit=q.side==='buy'?q.tokenId:'quote';need(units(t.balances[debit])>=units(q.debitUnits),'SYNTHETIC_BALANCE_INVARIANT');
   n.balances[debit]=(units(n.balances[debit])-units(q.debitUnits)).toString();n.balances[credit]=(units(n.balances[credit])+units(q.receivedUnits)).toString();
  }
  const receipt={id:pending.id,status:p.outcome==='confirmed'?'SIMULATED_CONFIRMED':'SIMULATED_FAILED',quote:q,appliedClock:t.clock,actualDebitUnits:p.outcome==='confirmed'?q.debitUnits:'0',actualReceivedUnits:p.outcome==='confirmed'?q.receivedUnits:'0',realTransaction:false};
  n.receipts.push(receipt);n.pending=null;event={kind:receipt.status,id:receipt.id};
 }else if(action==='expire'){
  keys(p,[]);n.clock+=2;event={kind:'FIXTURE_CLOCK_ADVANCED',clock:n.clock};
 }else throw Error('UNKNOWN_TRADER_ACTION');
 n.events.push(event);return n;
}
export function reduceApp(state,request){
 keys(request,['action','version','payload']);need(request.version===state.version,'STALE_APPLICATION_REVISION_REFRESH_REQUIRED');need(typeof request.action==='string','ACTION_REQUIRED');
 const n=clone(state);
 if(request.action.startsWith('watchlist.'))n.watchlist=watchlistTransition(state.watchlist,request.action.slice(10),request.payload,catalogue(projects));
 else if(request.action==='appearance.attach')n.creatorAppearance=attachAppearanceHandoff(state,request.payload);
 else if(request.action.startsWith('creator.')){
  need(request.action!=='creator.reset','USE_ARCHIVE_ACTION_TO_PRESERVE_CURRENT_STUDY');
  n.creator=creatorApply(state.creator,{action:request.action.slice(8),version:state.creator.version,payload:request.payload});
 }else if(request.action.startsWith('trader.'))n.trader=reduceTrader(state.trader,request.action.slice(7),request.payload);
 else if(request.action.startsWith('discovery.preset.')){const result=presetTransition(state.discoveryPresets,request.action.slice('discovery.preset.'.length),request.payload);n.discoveryPresets=result.saved;if(result.preferences)n.discovery={preferences:result.preferences};}
 else if(request.action==='discovery.preferences'){n.discovery={preferences:preferences(request.payload)};}
 else if(request.action==='archive'){
  keys(request.payload,['confirm']);need(request.payload.confirm===true,'EXPLICIT_ARCHIVE_CONFIRMATION_REQUIRED');need(!state.creator.state?.snapshot.pending&&!state.trader.pending,'RECONCILE_PENDING_OUTCOMES_BEFORE_ARCHIVE');need(state.archives.length<20,'LOCAL_STUDY_ARCHIVE_LIMIT_EXPORT_BEFORE_NEW_STUDY');
  n.archives.push({study:state.study,creator:clone(state.creator),trader:clone(state.trader),unresolved:Boolean(state.creator.state?.snapshot.pending||state.trader.pending)});
  if(state.creatorAppearance){n.archives.at(-1).creatorAppearance=clone(state.creatorAppearance);delete n.creatorAppearance;}
  n.study++;n.creator=newSession();n.trader=initialTrader();
 }else throw Error('UNKNOWN_APPLICATION_ACTION');
 n.version=state.version+1;return n;
}
export function present(state){
 const watched=watchlistView(state.watchlist,catalogue(projects));
 const trader=clone(state.trader);trader.available=clone(trader.balances);
 if(trader.pending){const q=trader.pending.quote,k=q.side==='buy'?'quote':q.tokenId;trader.available[k]=(units(trader.available[k])-units(q.debitUnits)).toString();}
 return {version:state.version,study:state.study,watchlist:{...watched,integrity:digest(watched.state)},activity:activityView(state),positions:positionsView(state,projects),appearanceHandoff:appearanceHandoffView(state),creator:creatorView(state.creator),trader,projects:catalogue(projects),discovery:{...discoveryView(projects,state.discovery?.preferences),presets:presetView(state.discoveryPresets,state.discovery?.preferences)},linkedWallet:clone(linkedWalletFixture),archives:state.archives.map(a=>({study:a.study,unresolved:a.unresolved,creatorStage:a.creator.state?.snapshot.stage??'DRAFT',trades:a.trader.receipts.length})),simulation:true,network:'none',signing:'NONE'};
}
