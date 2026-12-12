/** Thin adapter: only the existing actor-safe projection enters the shared action contract. */
import {walletProjection} from './projection.mjs';
import {verifyActionResponse} from '../interface/action-response.mjs';
export async function verifyWalletActionResponse(request,data,status,expectedActor,minimumVersion=0){
 if(request.actorId!==expectedActor||!data||Object.getPrototypeOf(data)!==Object.prototype||Reflect.ownKeys(data).some(k=>!['view','duplicate','actionAck','error'].includes(k)||!Object.getOwnPropertyDescriptor(data,k).enumerable||!Object.hasOwn(Object.getOwnPropertyDescriptor(data,k),'value')))throw Error('WALLET_ACTION_CONTEXT_MISMATCH');
 const safe=walletProjection(data.view,expectedActor,minimumVersion),verified=await verifyActionResponse(request,{...safe,duplicate:data.duplicate,actionAck:data.actionAck,...(Object.hasOwn(data,'error')?{error:data.error}:{})},status,minimumVersion);
 return {...verified,candidate:walletProjection(verified.snapshot,expectedActor,minimumVersion)};
}
