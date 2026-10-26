/** Review candidate only. No executable entry point, journal creation or scheduler.
 * The coordinator must verify transfer/ownership/review before supplying admission.
 * Admission is a trusted caller contract, not authentication of receipts.
 */
import {resolve,relative,isAbsolute} from 'node:path';
import {attemptControl,consumeControlledStream,diagnosticPolicy,appendProgress,requireRecoveryEvidence} from './model-control.mjs';
import {preparedProfile} from './model-runner.mjs';
import {cliReferenceEnvironment} from './native-profile.mjs';

async function officialSdk(options){const {Codex}=await import('@openai/codex-sdk');return new Codex(options);}
const blocked=async()=>{throw Error('VERIFIED_TRANSFER_EXCLUSIVE_OWNERSHIP_AND_EXACT_REVIEW_REQUIRED');};
export async function invokeNative({journal,attempt,mode,prompt,wrapper,progressPath,
  admit=blocked,recovery=null,signal,onEvent=()=>{},createSdk=officialSdk}){
  if(!['start','resume'].includes(mode)||typeof prompt!=='string'||!prompt.trim())throw Error('EXPLICIT_NATIVE_MODE_AND_TASK_PROMPT_REQUIRED');
  const profile=preparedProfile(),owned=profile.threadOptions.workingDirectory;
  for(const path of [wrapper,progressPath]){
    if(typeof path!=='string'||!isAbsolute(path))throw Error('ABSOLUTE_CONTROLLER_PATH_REQUIRED');
    const rel=relative(owned,resolve(path));
    if(!rel||(!rel.startsWith('..'+ '/')&&rel!=='..'&&!isAbsolute(rel)))throw Error('CONTROLLER_PATH_OUTSIDE_TASK_REQUIRED');
  }
  // No SDK construction, journal mutation or request before external admission.
  // Caller verifies wrapper bytes, source pins and controller-owned nonsymlink paths.
  await admit({attempt,mode,journal,profile,wrapper,progressPath});
  if(signal?.aborted)throw Error('CANCELLED_BEFORE_DELIVERY');
  let row=await journal.call('inspect',[attempt]);
  if(mode==='resume'){
    if(!row?.session||row.state!=='reconciling'||!recovery?.portableSessionVerified)throw Error('PORTABLE_SAME_SESSION_RECOVERY_NOT_VERIFIED');
    await requireRecoveryEvidence({session:row.session,receipt:recovery.receipt,identities:recovery.identities});
  }else if(row?.state!=='dispatch_pending'||row.session)throw Error('EXPLICIT_NEW_DISPATCH_PENDING_REQUIRED');
  const session=row.session;
  const abort=new AbortController(),control=attemptControl({journal,attempt,abort:()=>abort.abort(),progressPath});
  const policy=diagnosticPolicy({control});
  let timer=null,tick=Promise.resolve(),cancel=Promise.resolve(),asyncFailure=false,delivering=false,cancellationRequested=false;
  const requestCancel=()=>{if(cancellationRequested)return;cancellationRequested=true;cancel=cancel.then(()=>control.requestCancel('COORDINATOR_CANCEL'));cancel.catch(()=>{asyncFailure=true;});};
  const noHandoff=async()=>{
    requestCancel();await cancel;
    await appendProgress(progressPath,{type:'native_not_dispatched',reason:'COORDINATOR_CANCEL_BEFORE_HANDOFF',sdkInvoked:false});
    const current=await journal.call('inspect',[attempt]);
    return {status:'NOT_DISPATCHED_CANCEL_REQUESTED',exitCode:1,sdkInvoked:false,state:current.state,session:current.session,turn:current.turn,requiresReconciliation:true};
  };
  try{
    signal?.addEventListener('abort',requestCancel,{once:true});
    if(signal?.aborted)return await noHandoff();
    const sdk=await createSdk({codexPathOverride:wrapper,env:cliReferenceEnvironment(),configOverrides:profile.configOverrides});
    if(signal?.aborted||abort.signal.aborted)return await noHandoff();
    const thread=mode==='resume'?sdk.resumeThread(session,profile.threadOptions):sdk.startThread(profile.threadOptions);
    if(signal?.aborted||abort.signal.aborted)return await noHandoff();
    if(mode==='start')await journal.call('sending',[attempt,row.revision,journal.generation]);
    else await journal.call('resume_intent',[attempt,row.revision,journal.generation,recovery.payload]);
    delivering=true;
    // Cancellation may arrive during the awaited durable delivery transition.
    // No await separates this guard from the SDK handoff below.
    if(signal?.aborted||abort.signal.aborted)return await noHandoff();
    // Deadline failures never trigger a retry or directly signal a worker.
    timer=setInterval(()=>{tick=tick.then(()=>policy.tick());tick.catch(()=>{asyncFailure=true;});},1000);
    const run=await thread.runStreamed(prompt,{signal:abort.signal});
    async function* events(){for await(const event of run.events){policy.event(event);yield event;}}
    let terminal=await consumeControlledStream({events:events(),control,onEvent});
    clearInterval(timer);timer=null;policy.stop();await tick;await cancel;
    if(asyncFailure){const current=await journal.call('inspect',[attempt]);await journal.call('mark_uncertain',[attempt,current.revision,journal.generation,'TERMINAL_EVIDENCE_REQUIRED']);terminal={status:'UNVERIFIED_REQUIRES_RECONCILIATION',exitCode:1};}
    row=await journal.call('inspect',[attempt]);
    if(terminal.status==='TURN_COMPLETED'&&row.state!=='checks')terminal={status:'UNVERIFIED_REQUIRES_RECONCILIATION',exitCode:1};
    if(mode==='resume'&&terminal.status==='TURN_COMPLETED')await journal.call('resume_receipt',[attempt,row.revision,journal.generation,session]);
    return {scope:'NATIVE_INVOCATION_UNACCEPTED',...terminal,session:row.session,turn:row.turn,state:row.state,
      requiresReconciliation:terminal.status==='UNVERIFIED_REQUIRES_RECONCILIATION'||asyncFailure};
  }catch(error){
    if(!delivering)throw error;
    await appendProgress(progressPath,{type:'native_invocation_failed',requiresReconciliation:true});
    await cancel;
    await control.finish({streamError:true});
    const current=await journal.call('inspect',[attempt]);
    await journal.call('mark_uncertain',[attempt,current.revision,journal.generation,'TERMINAL_EVIDENCE_REQUIRED']);
    return {status:'UNVERIFIED_REQUIRES_RECONCILIATION',exitCode:1,requiresReconciliation:true};
  }finally{
    if(timer)clearInterval(timer);policy.stop();signal?.removeEventListener('abort',requestCancel);
    await tick.catch(()=>{});await cancel.catch(()=>{});
  }
}
