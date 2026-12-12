/** Ephemeral loopback-only browser check. No hosted service, external profile or browser package. */
import http from 'node:http';import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {existsSync,readFileSync} from 'node:fs';import {resolve,sep,join} from 'node:path';import {tmpdir} from 'node:os';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';
import {candidates} from '../public/runtime/kernel.js';
const root=resolve('public');const artifacts=resolve('../docs/bark/phase-a/2026-10-25/previews');await mkdir(artifacts,{recursive:true});
const mime={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml'};
const server=http.createServer(async(req,res)=>{
  const path=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
  if(path!==root&&!path.startsWith(root+sep)){res.writeHead(403).end();return;}
  const file=path===root?join(root,'index.html'):path;
  try{const data=await readFile(file);res.writeHead(200,{'Content-Type':mime[file.split('.').at(-1)]||'application/octet-stream'});res.end(data);}catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;
const profile=await mkdtemp(join(tmpdir(),'bark-a-browser-'));
const chrome=spawn('/usr/bin/chromium',['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--no-first-run','--disable-default-apps','--disable-sync','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
let ws;const pending=new Map();let id=0;const exceptions=[];const shots=[];
try{
  for(let i=0;i<200&&!existsSync(join(profile,'DevToolsActivePort'));i++)await new Promise(r=>setTimeout(r,25));
  const debug=Number(readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);
  const targets=await(await fetch(`http://127.0.0.1:${debug}/json/list`)).json();ws=new WebSocket(targets.find(x=>x.type==='page').webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
  ws.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.method==='Runtime.exceptionThrown')exceptions.push(m.params.exceptionDetails.text);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(new Error(JSON.stringify(m.error))):p.resolve(m.result);}}});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));});
  const evaluate=async(expression)=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  await send('Page.enable');await send('Runtime.enable');await send('Page.navigate',{url:`http://127.0.0.1:${port}/`});
  for(let i=0;i<200;i++){if(await evaluate("document.readyState==='complete' && !!document.querySelector('#evidence details')"))break;await new Promise(r=>setTimeout(r,25));}
  assert.equal(await evaluate('document.querySelectorAll("#evidence details").length'),6);
  await evaluate("document.querySelector('#expired').checked=true; document.querySelector('#reserve').click()");
  assert.match(await evaluate("document.querySelector('#notice').textContent"),/Denied: Quote expired/);
  await evaluate("document.querySelector('#expired').checked=false; document.querySelector('#reserve').click();document.querySelector('#receipt').click();document.querySelector('#reserve').click()");
  assert.equal(await evaluate("document.querySelector('#outcome').textContent"),'SIMULATED:study-order');
  assert.match(await evaluate("document.querySelector('#balance').textContent"),/899\.990000/);
  await evaluate("document.querySelector('#mode').value='practice';document.querySelector('#mode').dispatchEvent(new Event('change'))");
  assert.match(await evaluate("document.querySelector('#balance').textContent"),/1,000\.000000/);
  await evaluate("window.originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new Error('quota-test')};document.querySelector('#reserve').click()");
  assert.match(await evaluate("document.querySelector('#notice').textContent"),/Denied: quota-test/);
  assert.equal(await evaluate("document.querySelector('#outcome').textContent"),'No test action submitted.');
  assert.match(await evaluate("document.querySelector('#balance').textContent"),/1,000\.000000/);
  await evaluate("Storage.prototype.setItem=window.originalSetItem;document.querySelector('#receipt').click()");
  assert.match(await evaluate("document.querySelector('#notice').textContent"),/Unknown fixture reservation/);
  await evaluate("Storage.prototype.setItem=function(){throw new Error('quota-test')};document.querySelector('#save').click();Storage.prototype.setItem=window.originalSetItem");
  assert.match(await evaluate("document.querySelector('#notice').textContent"),/Local layout storage is unavailable/);
  await evaluate("document.querySelector('#mode').value='demo';document.querySelector('#mode').dispatchEvent(new Event('change'))");
  assert.match(await evaluate("document.querySelector('#balance').textContent"),/899\.990000/);
  await evaluate("document.querySelector('#candidate').value='workspace';document.querySelector('#candidate').dispatchEvent(new Event('change'));document.querySelector('#save').click()");
  await send('Page.reload');
  for(let i=0;i<200;i++){if(await evaluate("document.readyState==='complete' && !!document.querySelector('#evidence details')"))break;await new Promise(r=>setTimeout(r,25));}
  assert.equal(await evaluate("document.querySelector('#candidate').value"),'workspace');
  await evaluate("document.querySelector('#candidate').value='modular';document.querySelector('#candidate').dispatchEvent(new Event('change'))");
  for(const device of [{name:'desktop',width:1360,height:900,mobile:false},{name:'mobile',width:390,height:844,mobile:true}]){
    await send('Emulation.setDeviceMetricsOverride',{...device,deviceScaleFactor:1});
    for(const candidate of candidates){
      await evaluate(`document.querySelector('#candidate').value=${JSON.stringify(candidate.id)};document.querySelector('#candidate').dispatchEvent(new Event('change'))`);
      const expected=device.mobile?candidate.mobile:candidate.desktop;
      assert.deepEqual(await evaluate("[...document.querySelectorAll('[data-panel]')].map(p=>p.dataset.panel)"),expected,`${candidate.id} DOM/visual order`);
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true,`${candidate.id} ${device.name} overflow`);
    }
    await evaluate("document.querySelector('#candidate').value='modular';document.querySelector('#candidate').dispatchEvent(new Event('change'))");
    for(const direction of ['orchard','gallery','moon']){
      await evaluate(`document.querySelector('[data-direction="${direction}"]').click(); Promise.all([...document.images].map(i=>i.decode()))`);
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true,`${device.name} overflow`);
      assert.equal(await evaluate("document.querySelector('[data-direction][aria-pressed=true]').dataset.direction"),direction);
      const metrics=await send('Page.getLayoutMetrics');const height=Math.ceil(metrics.cssContentSize.height);
      const screenshot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:device.width,height,scale:1}});
      const file=`${direction}-${device.name}.png`;await writeFile(join(artifacts,file),Buffer.from(screenshot.data,'base64'));shots.push({file,width:device.width,height});
    }
  }
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  assert.equal(await evaluate("getComputedStyle(document.documentElement).scrollBehavior"),'auto');
  await evaluate("localStorage.setItem('bark-phase-a:synthetic-only:v1:demo',JSON.stringify({version:1,account:{mode:'live'}}))");
  await send('Page.reload');
  for(let i=0;i<200;i++){if(await evaluate("document.readyState==='complete' && !!document.querySelector('#evidence details')"))break;await new Promise(r=>setTimeout(r,25));}
  assert.match(await evaluate("document.querySelector('#notice').textContent"),/Invalid local study state rejected/);
  const injection=await send('Page.addScriptToEvaluateOnNewDocument',{source:"Storage.prototype.getItem=function(){throw new Error('storage-disabled-test')}"});
  await send('Page.reload');
  for(let i=0;i<200;i++){if(await evaluate("document.readyState==='complete' && !!document.querySelector('#evidence details')"))break;await new Promise(r=>setTimeout(r,25));}
  assert.equal(await evaluate("document.querySelectorAll('#evidence details').length"),6);
  assert.match(await evaluate("document.querySelector('#notice').textContent"),/Invalid local study state rejected/);
  await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:injection.identifier});
  assert.deepEqual(exceptions,[]);
  const report={status:'passed',browser:await send('Browser.getVersion'),checks:['six inspectable evidence cards','expired quote denial','reservation/receipt/idempotency','mode persistence isolation','storage failure rejects action without hidden reservation','disabled startup/layout storage handled','saved layout restoration','three layout patterns with matching DOM/visual order and no overflow at both widths','three original directions at both widths','reduced motion','tampered live-state rejection','no uncaught page exception'],screenshots:shots,scope:'Synthetic responsive browser prototype only. No native-device, provider, performance or production qualification.'};
  await writeFile(join(artifacts,'BROWSER-CHECK.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}finally{
  ws?.close();chrome.kill('SIGTERM');await new Promise(r=>chrome.once('exit',r));await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true});
}
