/** Offline-tested control primitives. No model calls; cancellation intent precedes its effect. */
import {open,readFile} from 'node:fs/promises';import {execFileSync} from 'node:child_process';
export function transportSummary(error){const text=typeof error==='string'?error:String(error?.message??''),status=/\b(?:status|HTTP)\s+(\d{3})\b/i.exec(text)?.[1],url=/(?:wss?|https?):\/\/[^\s,]+/.exec(text)?.[0];let host=null,port=null;if(url){try{const u=new URL(url);host=u.hostname==='chatgpt.com'?u.hostname:'UNRECOGNIZED_HOST_REDACTED';port=u.port?Number(u.port):['https:','wss:'].includes(u.protocol)?443:80;}catch{}}
const category=/CONNECT/i.test(text)&&status==='403'?'CONNECT_DENIED':status==='401'?'AUTHENTICATION_DENIED':status==='403'?'ACCESS_DENIED':/reconnect|connection failed|error sending request/i.test(text)?'TRANSPORT_RECONNECT':'UNCLASSIFIED_STREAM_ERROR';return {category,status:status?Number(status):null,host,port};}
export async function appendProgress(path,record){const file=await open(path,'a',0o600);try{await file.writeFile(JSON.stringify({observedUtc:new Date().toISOString(),...record})+'\n');await file.sync();}finally{await file.close();}}
export function safeEvent(event){const record={type:event.type};for(const k of ['thread_id','turn_id'])if(typeof event[k]==='string')record[k]=event[k];if(event.item){record.itemType=event.item.type;if(typeof event.item.id==='string')record.itemId=event.item.id;}if(event.type==='error'||event.type==='turn.failed')record.transport=transportSummary(event.error?.message??event.message);if(event.usage)record.usage=Object.fromEntries(Object.entries(event.usage).filter(([k,v])=>/tokens$/.test(k)&&Number.isSafeInteger(v)&&v>=0).sort(([a],[b])=>a.localeCompare(b)));return record;}
export function attemptControl({journal,attempt,abort,progressPath}){
let sequence=0,terminalKind=null,closed=false,cancelled=false,equivalent=0,lastFailure=null,tail=Promise.resolve(),conflicted=false,finalResult=null;
const stateEvents=new Map(),serial=fn=>{const result=tail.then(fn);tail=result.catch(()=>{});return result;},current=()=>journal.call('inspect',[attempt]);
const recordState=async(kind,event)=>{const row=await current();sequence=Math.max(sequence,row.last_seq+1);return journal.call('observe',[attempt,row.revision,journal.generation],{event:attempt+':control:'+sequence,sequence:sequence++,kind,session:event.thread_id??null,turn:event.turn_id??null,usage:event.usage?Object.fromEntries(['input_tokens','cached_input_tokens','output_tokens'].map(k=>[k,event.usage[k]??0])):null});};
const cancelNow=async reason=>{if(cancelled)return {duplicate:true};const row=await current();if(row.state==='cancel_requested')throw Error('CANCEL_ALREADY_PENDING_RECONCILE_BEFORE_SIGNAL');await journal.call('cancel',[attempt,row.revision,journal.generation]);cancelled=true;try{await appendProgress(progressPath,{type:'cancel_requested',reason,sqlIntentBeforeAbort:true});}finally{abort();}return {duplicate:false};};
return {requestCancel:reason=>serial(()=>cancelNow(reason)),observe:event=>serial(async()=>{
try{
if(closed){conflicted=true;throw Error('EVENT_AFTER_CLOSED_STREAM');}
const projection=safeEvent(event);await appendProgress(progressPath,projection);
if(['thread.started','turn.started','turn.completed','turn.failed'].includes(event.type)){
 const key=event.type,body=JSON.stringify(projection);if(stateEvents.has(key)){if(stateEvents.get(key)!==body)throw Error('CONFLICTING_STATE_EVENT');return {status:'DUPLICATE_STATE_EVENT',projection};}stateEvents.set(key,body);
 if(terminalKind!==null)throw Error('CONTRADICTORY_TERMINAL_SEQUENCE');
}
if(event.type==='thread.started'||event.type==='turn.started')await recordState('started',event);
if(event.type==='turn.completed'){await recordState('completed',event);terminalKind='completed';return {status:'COMPLETION_PENDING_STREAM_CLOSURE',projection};}
if(event.type==='turn.failed'){await recordState('failed',event);terminalKind='failed';return {status:'TURN_FAILED',projection};}
if(event.type==='error'){
 const signature=JSON.stringify(projection.transport);equivalent=signature===lastFailure?equivalent+1:1;lastFailure=signature;
 if(terminalKind!==null)conflicted=true;
 if(['CONNECT_DENIED','AUTHENTICATION_DENIED','ACCESS_DENIED'].includes(projection.transport.category)||equivalent>=2){await cancelNow(projection.transport.category);return {status:'CANCEL_REQUESTED_NOT_TERMINAL',projection};}
}
return {status:'OBSERVED',projection};
}catch(error){conflicted=true;if(closed){const row=await current();await journal.call('mark_uncertain',[attempt,row.revision,journal.generation,'TERMINAL_EVIDENCE_REQUIRED']);finalResult={status:'UNVERIFIED_REQUIRES_RECONCILIATION',exitCode:1};}throw error;}
}),finish:({streamError=false}={})=>serial(async()=>{
if(finalResult)return finalResult;
closed=true;
if(!terminalKind||conflicted||cancelled||streamError){const row=await current();await journal.call('mark_uncertain',[attempt,row.revision,journal.generation,'STREAM_WITHOUT_VERIFIED_TERMINAL']);await appendProgress(progressPath,{type:'stream_unverified',cancelRequested:cancelled});return finalResult={status:'UNVERIFIED_REQUIRES_RECONCILIATION',exitCode:1};}
if(terminalKind==='completed'){const row=await current();await journal.call('close_stream',[attempt,row.revision,journal.generation,row.session,row.turn]);}
return finalResult={status:terminalKind==='failed'?'TURN_FAILED':'TURN_COMPLETED',exitCode:terminalKind==='failed'?1:0};
}),get terminal(){return closed&&!conflicted&&!cancelled&&terminalKind!==null;}};
}
export async function processIdentity(pid){if(!Number.isSafeInteger(pid)||pid<1)throw Error('KNOWN_POSITIVE_PID_REQUIRED');try{const text=await readFile(`/proc/${pid}/stat`,'utf8'),fields=text.slice(text.lastIndexOf(')')+2).split(' ');return {pid,comm:(await readFile(`/proc/${pid}/comm`,'utf8')).trim(),startTicks:Number(fields[19]),state:fields[0]};}catch(e){if(e.code==='ENOENT')return {pid,absent:true};throw e;}}
export async function processTree(pid,max=64){const identities=[],queue=[pid],seen=new Set();while(queue.length){const n=queue.shift();if(seen.has(n))continue;if(seen.size>=max)throw Error('PROCESS_TREE_BOUND_UNKNOWN');seen.add(n);const identity=await processIdentity(n);identities.push(identity);if(identity.absent)continue;let child;try{child=execFileSync('/usr/bin/ps',['--ppid',String(n),'-o','pid='],{encoding:'utf8'});}catch(e){if(e.status===1)continue;throw e;}queue.push(...child.trim().split(/\s+/).filter(Boolean).map(Number));}return identities;}
export async function verifyTerminated(known){const results=[];for(const original of known){try{const now=await processIdentity(original.pid),same=!now.absent&&now.startTicks===original.startTicks;results.push({pid:original.pid,terminal:now.absent||!same||['Z','X'].includes(now.state),identityReused:!now.absent&&!same,commChanged:same&&now.comm!==original.comm,state:now.state??null});}catch{results.push({pid:original.pid,terminal:false,state:'UNKNOWN'});}}return {allTerminated:results.length>0&&results.every(x=>x.terminal),processes:results};}

/** Adapter observation deadlines, not work allowances or proof a quiet model failed.
 * Connection-error window15s; unobserved stream idle5min, matching installed
 * provider timeout magnitudes without changing the built-in provider config.
 */
export function diagnosticPolicy({control,now=()=>Date.now(),connectionWindowMs=15000,idleMs=300000}){if(!Number.isSafeInteger(connectionWindowMs)||connectionWindowMs<1||!Number.isSafeInteger(idleMs)||idleMs<connectionWindowMs)throw Error('VALID_OPERATIONAL_DEADLINES_REQUIRED');let last=now(),connectionFailureAt=null,stopped=false;return {event(event){last=now();if(event.type==='error'){const category=transportSummary(event.message??event.error?.message).category;if(category==='TRANSPORT_RECONNECT'&&connectionFailureAt===null)connectionFailureAt=last;}else if(event.type==='item.started'||event.type==='item.updated'||event.type==='item.completed')connectionFailureAt=null;},async tick(){if(stopped||control.terminal)return null;const t=now(),reason=connectionFailureAt!==null&&t-connectionFailureAt>=connectionWindowMs?'CONNECTION_RETRY_WINDOW_EXCEEDED':t-last>=idleMs?'SDK_STREAM_IDLE_UNVERIFIED':null;if(reason){stopped=true;await control.requestCancel(reason);}return reason;},stop(){stopped=true;},definition:{connectionWindowMs,idleMs,scope:'OBSERVED_STREAM_DIAGNOSTICS_NOT_MODEL_WORK_DURATION',unknownOutcomeRequiresReconciliation:true}};}
/** Positive same-session stopped evidence is required; missing/unknown state never authorizes recovery. */
export async function requireRecoveryEvidence({session,receipt,identities,inspect=verifyTerminated}){if(!receipt||receipt.session!==session||receipt.turnTerminal!=='turn_aborted'||receipt.rootCancelIntent!=='df7d500f819815e52ac8a8188c42a177c15e370c'||!Array.isArray(identities)||identities.length<1)throw Error('EXACT_STOPPED_SESSION_EVIDENCE_REQUIRED');const state=await inspect(identities);if(!state.allTerminated)throw Error('KNOWN_WORKER_TERMINATION_NOT_VERIFIED');return {session,processesTerminated:true,turnTerminal:receipt.turnTerminal};}
/** Shared event-loop binding. SDK stream failure stays unverified; never automatic retry. */
export async function consumeControlledStream({events,control,onEvent=()=>{}}){let error=null;try{for await(const event of events){const result=await control.observe(event);await onEvent(result);}}catch(e){error=transportSummary(e);}const terminal=await control.finish({streamError:error!==null});return {...terminal,error};}
