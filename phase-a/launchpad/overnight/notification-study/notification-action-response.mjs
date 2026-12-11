/** Thin nested safe-projection adapter for the unchanged shared local action protocol. */
import {actionFingerprint,verifyActionResponse} from '../interface/action-response.mjs';
import {notificationProjection} from './projection.mjs';
export async function verifyNotificationResponse(request,input,httpStatus,minimumVersion){
 await actionFingerprint(input); // Reject accessors/non-JSON before inspecting nested fields.
 const data=structuredClone(input),required=['view','duplicate','actionAck'],allowed=[...required,'error'];
 if(!data||Array.isArray(data)||required.some(k=>!Object.hasOwn(data,k))||Object.keys(data).some(k=>!allowed.includes(k)))throw Error('NOTIFICATION_ACTION_ENVELOPE_REQUIRED');
 const projection=notificationProjection(data.view,request.actorId,minimumVersion);
 const flat={...projection,duplicate:data.duplicate,actionAck:data.actionAck,...(Object.hasOwn(data,'error')?{error:data.error}:{})};
 const verified=await verifyActionResponse(request,flat,httpStatus,minimumVersion);
 return {...verified,snapshot:projection};
}
