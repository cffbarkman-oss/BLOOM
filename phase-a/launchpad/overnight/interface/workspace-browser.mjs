/** Existing admitted native CDP pattern, narrowed to the two runtime-validated study origins. */
import {spawn} from 'node:child_process';import {mkdtemp,readFile,rm} from 'node:fs/promises';import {existsSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import assert from 'node:assert/strict';
import {studyNavigation} from './study-navigation.mjs';
export async function workspaceBrowser(origins){
 const origin=studyNavigation({kind:'creator',origin:origins.creator},'creator').href.slice(0,-1);
 const other=studyNavigation({kind:'orders',origin:origins.orders},'orders').href.slice(0,-1);
 const allowed=[origin,other];
 const temp=await mkdtemp(join(tmpdir(),'bark-launchpad-ui-')),profile=join(temp,'profile'),pending=new Map(),requests=[],blocked=[],errors=[],consoleErrors=[],logEntries=[];let chrome,ws,id=0;
 async function close(){for(const p of pending.values())clearTimeout(p.timer);pending.clear();ws?.close();if(chrome){chrome.kill('SIGTERM');await Promise.race([new Promise(r=>chrome.once('exit',r)),new Promise(r=>setTimeout(r,2000))]);if(chrome.exitCode===null)chrome.kill('SIGKILL');}await rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:50});}
 try{
 chrome=spawn('/usr/bin/chromium',['--headless','--hide-scrollbars','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--no-first-run','--disable-default-apps','--disable-sync','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
 for(let n=0;n<240&&!existsSync(join(profile,'DevToolsActivePort'));n++)await new Promise(r=>setTimeout(r,25));const debug=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);const targets=await(await fetch('http://127.0.0.1:'+debug+'/json/list')).json();ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true});});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id,timer=setTimeout(()=>{pending.delete(key);reject(Error('CDP timeout '+method));},12000);pending.set(key,{resolve,reject,timer});ws.send(JSON.stringify({id:key,method,params}));});
 ws.addEventListener('message',async event=>{const m=JSON.parse(event.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}}if(m.method==='Log.entryAdded')logEntries.push(m.params.entry);if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')consoleErrors.push(m.params.args);if(m.method==='Network.requestWillBeSent')requests.push(m.params.request.url);if(m.method==='Fetch.requestPaused'){const {requestId,request}=m.params;try{if(!allowed.some(candidate=>request.url.startsWith(candidate+'/'))){blocked.push(request.url);await send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});}else await send('Fetch.continueRequest',{requestId});}catch(error){errors.push({cdpInterception:error.message});}}});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});assert.ok(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let n=0;n<240;n++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,25));}throw Error('Condition not met: '+expression);};
 const settle=()=>evaluate("document.fonts.ready.then(()=>Promise.all([...document.images].map(i=>i.decode()))).then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))");
 const viewport=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,mobile:width<760,deviceScaleFactor:1});
 await send('Page.enable');await send('Runtime.enable');await send('Log.enable');await send('Network.enable');await send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 return {send,evaluate,wait,settle,viewport,requests,blocked,errors,consoleErrors,logEntries,close};
 }catch(error){await close();throw error;}
}
