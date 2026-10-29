import {spawn} from 'node:child_process';import {createInterface} from 'node:readline';import {writeFile} from 'node:fs/promises';
import {cliReferenceEnvironment} from '/workspace/work/BARK-pilot-continuation/engineering/ae-pilot/native-profile.mjs';
import {preparedProfile} from '/workspace/work/BARK-pilot-continuation/engineering/ae-pilot/model-runner.mjs';
const profile=preparedProfile(),args=['--no-daemon','-C',profile.threadOptions.workingDirectory,'app-server','--listen','stdio://',...profile.configOverrides.flatMap(x=>['-c',x])];
const child=spawn('/opt/codex/bin/codex',args,{env:cliReferenceEnvironment(),stdio:['pipe','pipe','pipe']});
const pending=new Map(),lines=createInterface({input:child.stdout});let seq=0,discardedStderrBytes=0,unexpectedServerRequests=0;
child.stderr.on('data',b=>{discardedStderrBytes+=b.length;});
const classify=text=>['401','403','unauthorized','refresh','expired','invalid','sign in','synthetic','managed','failed','not supported','not allowed'].filter(x=>String(text??'').toLowerCase().includes(x));
lines.on('line',line=>{let body;try{body=JSON.parse(line);}catch{return;}const p=pending.get(body.id);if(p&&!body.method){pending.delete(body.id);p.resolve(body);return;}if(body.method&&body.id!==undefined){unexpectedServerRequests++;child.stdin.write(JSON.stringify({id:body.id,error:{code:-32601,message:'Diagnostic client does not supply tokens or approvals'}})+'\n');}});
child.on('exit',()=>{for(const p of pending.values())p.reject(Error('PRIVATE_ACCOUNT_SERVER_EXITED'));pending.clear();});
async function rpc(method,params){const id=++seq;return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{pending.delete(id);reject(Error('BOUNDED_ACCOUNT_DIAGNOSTIC_TIMEOUT'));},15000);pending.set(id,{resolve:b=>{clearTimeout(timeout);resolve(b);},reject:e=>{clearTimeout(timeout);reject(e);}});child.stdin.write(JSON.stringify({id,method,params})+'\n');});}
function project(response){if(response.error){const text=response.error.message??'';return {rpcErrorCode:response.error.code,messageClassifiers:classify(text),safeRequestId:typeof response.error.data?.request_id==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(response.error.data.request_id)?response.error.data.request_id:null};}const value=response.result;return {accountPresent:!!value?.account,accountType:['chatgpt','apiKey','amazonBedrock'].includes(value?.account?.type)?value.account.type:null,requiresOpenaiAuth:value?.requiresOpenaiAuth??null,rawAccountEmailPlanTokensOrRoutingRecorded:false};}
const receipt={scope:'ONE_SUPPORTED_EXISTING_ACCOUNT_PROACTIVE_REFRESH_NO_MODEL',installedRuntime:'0.159.2',source:'Installed GetAccountParams schema and https://learn.chatgpt.com/docs/app-server#1-check-auth-state',startedUtc:new Date().toISOString(),sharedDaemonUsed:false,loginLogoutOrTokenInputPerformed:false,credentialFilesReadOrCopiedByAgent:false,globalConfigChanged:false,workerProfileChanged:false,rollback:'Close only private stdio diagnostic process; no custom authentication/routing/profile changes to undo. Credential lifecycle remains inside supported CLI; no credential backups or token rollback attempted.'};
try{
 const init=await rpc('initialize',{clientInfo:{name:'bark_pilot_auth_diagnostic',version:'1'},capabilities:{experimentalApi:false}});if(init.error)throw Error('PRIVATE_SERVER_INITIALIZATION_REJECTED');
 child.stdin.write(JSON.stringify({method:'initialized',params:{}})+'\n');
 const before=await rpc('account/read',{refreshToken:false});receipt.before=project(before);
 if(receipt.before.accountType!=='chatgpt'||receipt.before.requiresOpenaiAuth!==true)throw Error('EXISTING_MANAGED_CHATGPT_ACCOUNT_NOT_ESTABLISHED');
 const after=await rpc('account/read',{refreshToken:true});receipt.proactiveRefresh=project(after);receipt.refreshRequestCount=1;
 receipt.result=after.error?'SUPPORTED_REFRESH_REJECTED':'ACCOUNT_READ_RETURNED_NOT_PROOF_OF_INFERENCE_AUTH';
}catch(error){receipt.result='DIAGNOSTIC_STOPPED';receipt.safeError=error.message;}
finally{
 child.stdin.end();await new Promise(resolve=>{if(child.exitCode!==null)return resolve();const timer=setTimeout(()=>{child.kill('SIGTERM');},1000);child.once('exit',()=>{clearTimeout(timer);resolve();});});lines.close();
 receipt.finishedUtc=new Date().toISOString();receipt.privateProcessExit=child.exitCode;receipt.privateProcessSignal=child.signalCode;receipt.discardedStderrBytes=discardedStderrBytes;receipt.unexpectedServerRequests=unexpectedServerRequests;
 await writeFile('/workspace/work/bark-preflight/AUTH-SUPPORTED-REFRESH-RESULT.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt,null,2));
}
