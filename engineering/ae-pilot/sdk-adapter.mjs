/** Thin official SDK event adapter. Model dispatch intentionally blocked pending boundary audit. */
import {join,dirname} from 'node:path';import {attemptControl,consumeControlledStream} from './model-control.mjs';
import {Codex} from '@openai/codex-sdk';import {assertFixtureBoundary} from './isolation.mjs';
export const modelReadiness=Object.freeze({status:'BLOCKED',reason:'HOST_TRANSPORT_PERMISSION_PENDING_CONNECT_403_CHATGPT_COM_443',runtime:'0.159.2',sdk:'0.159.2',model:null,effort:null,speed:null,billing:'Existing ChatGPT CLI category observed; no inference performed'});
export async function runModelAttempt(){throw Error(modelReadiness.reason);}
/** Only a synthetic transport fixture may be run by this increment. Not a real task success. */
export async function runFixtureAttempt({journal,attempt,boundary,resumeSession=null,signal,onEvent=()=>{}}){
await assertFixtureBoundary(boundary);
const codex=new Codex({codexPathOverride:boundary.executable,env:{PATH:'/usr/bin:/bin'}}),options={workingDirectory:'/task',sandboxMode:'read-only',approvalPolicy:'never',networkAccessEnabled:false,webSearchMode:'disabled',skipGitRepoCheck:true},thread=resumeSession?codex.resumeThread(resumeSession,options):codex.startThread(options);
let row=await journal.call('inspect',[attempt]);if(row.state!=='dispatch_pending')throw Error('EXPLICIT_DISPATCH_PENDING_REQUIRED');await journal.call('sending',[attempt,row.revision,journal.generation]);
const abort=new AbortController(),control=attemptControl({journal,attempt,abort:()=>abort.abort(),progressPath:join(dirname(boundary.executable),'fixture-progress.ndjson')});
let terminal;
try{const run=await thread.runStreamed('EXPLICIT SYNTHETIC SDK TRANSPORT FIXTURE; NO MODEL CALL',{signal:signal?AbortSignal.any([signal,abort.signal]):abort.signal});async function* observed(){for await(const event of run.events){onEvent(event);yield event;}}terminal=await consumeControlledStream({events:observed(),control});}
catch{terminal=await control.finish({streamError:true});}
row=await journal.call('inspect',[attempt]);
const result={scope:'SYNTHETIC_TRANSPORT_ONLY',session:row.session,turn:row.turn,state:row,modelUsage:null,fixtureUsage:true};
if(terminal.status==='UNVERIFIED_REQUIRES_RECONCILIATION')return {...result,error:signal?.aborted?'CANCEL_REQUESTED_NOT_YET_TERMINALLY_VERIFIED':terminal.error?.category??terminal.status,requiresReconciliation:true};
return result;
}
