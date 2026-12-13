/** Allowlisted export consumer, not another notification or privacy model. */
import {notificationProjection} from './projection.mjs';
import {equalActionJson} from '../interface/action-response.mjs';
export const OWN_EXPORT_ACTORS=Object.freeze(['mock-reader','mock-source','mock-visitor']);
export const OWN_EXPORT_NOTES=Object.freeze([
 'FICTIONAL local own-view export only. Actor selection is a test selector, not authentication.',
 'Only the current validated recipient-safe projection is included. Redacted and corrected history stays explicit; no raw events, other actors, catalogue, diagnostics, token or journal is included.',
 'Queued, suppressed, delivered and read are notification simulation states, not transaction, funding or payment outcomes.',
 'No real external delivery occurred. Earlier simulated output or a previously downloaded copy cannot be recalled by later settings.',
 'This read does not mark anything read, deliver, save preferences, acknowledge an unresolved action, submit a case or grant access.',
 'Not a complete account export, deletion/retention service, privacy/security qualification or production feature.'
]);
export function ownNotificationExport(input,actorId,minimumVersion=0){
 if(!OWN_EXPORT_ACTORS.includes(actorId))throw Error('OWN_NOTIFICATION_EXPORT_ACTOR_REQUIRED');
 if(!Number.isSafeInteger(minimumVersion)||minimumVersion<0)throw Error('OWN_NOTIFICATION_EXPORT_VERSION_REQUIRED');
 equalActionJson(input,input); // Unchanged shared guard rejects non-JSON/accessors before projection access.
 const view=notificationProjection(input,actorId,minimumVersion);
 return {type:'BARK_FICTIONAL_OWN_NOTIFICATION_EXPORT',schemaVersion:1,scope:'CURRENT_VALIDATED_OWN_VIEW_ONLY',actorId:view.actorId,projectionVersion:view.version,preferences:structuredClone(view.preferences),sourceDisclosure:structuredClone(view.source),notifications:structuredClone(view.records),accessibleUnread:view.unread,notes:[...OWN_EXPORT_NOTES],network:'NONE',delivery:'LOCAL_SIMULATION_ONLY',authority:'NONE'};
}
export function sameOwnNotificationExport(a,b){return equalActionJson(a,b);}
