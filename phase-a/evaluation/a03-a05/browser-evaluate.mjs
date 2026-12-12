/** Local synthetic security/visual repeatability probes; no additional browser dependency. */
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {existsSync,readFileSync} from 'node:fs';
import {resolve,join,dirname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const here=dirname(fileURLToPath(import.meta.url));
const repo=process.env.BARK_SOURCE_ROOT?resolve(process.env.BARK_SOURCE_ROOT):resolve(here,'../../..');
const root=join(repo,'phase-a/public');
const sha=b=>createHash('sha256').update(b).digest('hex');
const checks=[];const violations=[];let blockedRequests=0;const requests=[];
const server=http.createServer(async(req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/blocked-probe'){blockedRequests++;res.end('unexpected');return;}
  let path;try{path=resolve(root,'.'+decodeURIComponent(pathname));}catch{res.writeHead(400).end();return;}
  if(path!==root&&!path.startsWith(root+sep)){res.writeHead(403).end();return;}
  if(path===root)path=join(root,'index.html');
  try{const data=await readFile(path);const mime={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml'};res.writeHead(200,{'Content-Type':mime[path.split('.').at(-1)]||'application/octet-stream'});res.end(data);}catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const port=server.address().port;const profile=await mkdtemp(join(tmpdir(),'bark-a03-browser-'));
const chrome=spawn('/usr/bin/chromium',['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--no-first-run','--disable-default-apps','--disable-sync','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
let ws;let nextId=0;const pending=new Map();
try{
  for(let i=0;i<200&&!existsSync(join(profile,'DevToolsActivePort'));i++)await new Promise(r=>setTimeout(r,25));
  const debug=Number(readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);
  const targets=await(await fetch(`http://127.0.0.1:${debug}/json/list`)).json();
  ws=new WebSocket(targets.find(x=>x.type==='page').webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
  ws.addEventListener('message',event=>{
    const m=JSON.parse(event.data);
    if(m.method==='Network.requestWillBeSent')requests.push(m.params.request.url);
    if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}}
  });
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++nextId;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},10000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  const ready=async()=>{for(let i=0;i<200;i++){if(await evaluate("document.readyState==='complete'&&document.querySelectorAll('#evidence details').length===6"))return;await new Promise(r=>setTimeout(r,25));}throw Error('Page did not become ready');};
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
  await send('Page.navigate',{url:`http://127.0.0.1:${port}/`});await ready();
  await evaluate("window.cspEvents=[];document.addEventListener('securitypolicyviolation',e=>cspEvents.push(e.violatedDirective));window.inlineProbe=0;const probe=document.createElement('script');probe.textContent='window.inlineProbe=1';document.body.append(probe);fetch('/blocked-probe').catch(()=>null)");
  await new Promise(r=>setTimeout(r,80));
  assert.equal(await evaluate('window.inlineProbe'),0);assert.equal(blockedRequests,0);
  violations.push(...await evaluate('window.cspEvents'));
  assert(violations.some(x=>x.startsWith('script-src')));assert(violations.includes('connect-src'));
  checks.push({name:'browser CSP blocks injected inline script and same-origin fetch before server dispatch',status:'passed'});
  await evaluate("localStorage.setItem('bark-phase-a:synthetic-only:v1:layout','<img src=x onerror=window.layoutInjection=1>')");
  await send('Page.reload');await ready();
  assert.equal(await evaluate("document.querySelector('#candidate').value"),'modular');assert.equal(await evaluate('window.layoutInjection||0'),0);
  checks.push({name:'unrecognized persisted layout is ignored and not interpreted as markup',status:'passed'});
  const pairs=[];
  const stable=()=>evaluate("Promise.all([...document.images].map(x=>x.decode())).then(()=>document.fonts.ready).then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))");
  const screenshot=async()=>{const metrics=await send('Page.getLayoutMetrics');const width=await evaluate('innerWidth');const height=Math.ceil(metrics.cssContentSize.height);const capture=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height,scale:1}});return Buffer.from(capture.data,'base64');};
  for(const viewport of [{name:'desktop',width:1360,height:900,mobile:false},{name:'mobile',width:390,height:844,mobile:true}]){
    await send('Emulation.setDeviceMetricsOverride',{...viewport,deviceScaleFactor:1});
    for(const direction of ['orchard','gallery','moon']){
      await evaluate(`document.querySelector('[data-direction="${direction}"]').click()`);await stable();
      // Allow compositor settlement after viewport/art changes; this is a frozen-page
      // repeatability check, not a first-paint measurement.
      await new Promise(r=>setTimeout(r,150));
      // Headless full-page capture can itself change content height (observed +8px).
      // Prime once, retain the dimensions, then test stable captures rather than
      // claiming first-capture parity with the historical owner previews.
      const priming=await screenshot();await stable();
      const first=await screenshot();await stable();const second=await screenshot();
      assert.equal(sha(first),sha(second),`${direction}/${viewport.name} same-session pixels differ`);
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
      await evaluate("document.querySelector('h1').style.opacity='0.5'");await stable();await screenshot();await stable();const altered=await screenshot();
      assert.notEqual(sha(first),sha(altered),'visual negative control not detected');
      await evaluate("document.querySelector('h1').style.removeProperty('opacity')");await stable();await screenshot();await stable();
      assert.equal(sha(first),sha(await screenshot()),'visual restoration changed pixels');
      pairs.push({direction,viewport:viewport.name,width:viewport.width,priming_height:priming.readUInt32BE(20),stable_height:first.readUInt32BE(20),baseline_sha256:sha(first),repeat_sha256:sha(second),mutation_sha256:sha(altered),negative_control:'h1 opacity 0.5 detected; original pixels restored'});
    }
  }
  checks.push({name:'six desktop/mobile direction renders reproduce exact pixels; each detects and restores deliberate CSS mutation',status:'passed'});
  const preserved=[];
  for(const direction of ['orchard','gallery','moon'])for(const view of ['desktop','mobile']){
    const relative=`docs/bark/phase-a/2026-10-25/previews/${direction}-${view}.png`;
    const original=spawnSync('git',['show',`01bb17c35157db3ecf5f5447fc977f98572bd710:${relative}`],{cwd:repo,maxBuffer:5e6});assert.equal(original.status,0);
    const bytes=await readFile(join(repo,relative));assert.equal(sha(bytes),sha(original.stdout));
    preserved.push({file:relative,sha256:sha(bytes),width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)});
  }
  checks.push({name:'six owner-review previews remain byte-identical to reviewed 01bb17c',status:'passed'});
  assert.equal(requests.filter(x=>!x.startsWith(`http://127.0.0.1:${port}/`)).length,0);
  checks.push({name:'observed application request targets remain loopback-only',status:'passed'});
  const report={recorded_at:new Date().toISOString(),status:'passed',browser:await send('Browser.getVersion'),checks,csp_violations:violations,render_repeatability:pairs,preserved_previews:preserved,scope:'Same-browser same-session synthetic regression after one priming full-page capture, with negative controls. Initial capture changed desktop content height by 8px in this harness; no historical screenshot or first-paint parity claim. Not cross-platform visual parity, accessibility certification, authenticated security, production performance or release acceptance. CDP probes deliberately test page policy; Chromium --no-sandbox is a constrained cloud-test limitation.'};
  await writeFile(join(here,'BROWSER-EVIDENCE.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}finally{
  for(const item of pending.values())clearTimeout(item.timer);
  ws?.close();chrome.kill('SIGTERM');if(chrome.exitCode===null)await new Promise(r=>chrome.once('exit',r));
  await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true});
}
