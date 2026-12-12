/** Bounded native CDP renderer and baseline-relative invariance audit. No dependency installs. */
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,writeFile,mkdir,mkdtemp,rm,readdir} from 'node:fs/promises';
import {existsSync,readFileSync} from 'node:fs';
import {dirname,resolve,join,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const here=dirname(fileURLToPath(import.meta.url)),repo=resolve(here,'../..');
const output=join(repo,'docs/bark/phase-a/2026-10-25/colour-previews');
const {palettes}=JSON.parse(await readFile(join(here,'tokens.json'),'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const strip=s=>s.replace(/#[0-9a-f]{3,8}\b/gi,'COLOR');
const baseline='12867b9';const preserved=[];const sourceChecks=[];
for(const dir of ['phase-a/public','docs/bark/phase-a/2026-10-25/previews']){
 const files=spawnSync('git',['ls-tree','-r','--name-only',baseline,'--',dir],{cwd:repo,encoding:'utf8'});assert.equal(files.status,0);
 for(const file of files.stdout.trim().split('\n').filter(Boolean)){
  const old=spawnSync('git',['show',`${baseline}:${file}`],{cwd:repo,maxBuffer:8e6});assert.equal(old.status,0);
  const current=await readFile(join(repo,file));assert.equal(sha(current),sha(old.stdout),file+' original changed');
  preserved.push({file,sha256:sha(current)});
 }
}
const preservationCheckpoint='b725f78b7864a54f9d5f728276408e7011b8077e';
const preservedFirstTwo=[];
for(const palette of palettes.slice(0,2)){
 const prefix='phase-a/colour-study/variants/'+palette.id+'/';
 const files=spawnSync('git',['ls-tree','-r','--name-only',preservationCheckpoint,'--',prefix],{cwd:repo,encoding:'utf8'});assert.equal(files.status,0);
 for(const file of [...files.stdout.trim().split('\n').filter(Boolean),...['desktop','mobile'].map(v=>'docs/bark/phase-a/2026-10-25/colour-previews/'+palette.id+'-'+v+'.png')]){
  const old=spawnSync('git',['show',preservationCheckpoint+':'+file],{cwd:repo,maxBuffer:8e6});assert.equal(old.status,0);assert.equal(sha(await readFile(join(repo,file))),sha(old.stdout),file+' must remain frozen');preservedFirstTwo.push({file,sha256:sha(old.stdout)});
 }
}
const css=await readFile(join(repo,'phase-a/public/study.css'),'utf8');
for(const palette of palettes){
 const root=join(here,'variants',palette.id);
 for(const file of ['index.html','study.js'])assert.equal(sha(await readFile(join(root,file))),sha(await readFile(join(repo,'phase-a/public',file))));
 const generated=await readFile(join(root,'study.css'),'utf8');assert.equal(strip(generated.slice(0,css.length)),strip(css));
 // All added declarations must be custom colour tokens or the three inline-SVG colour overrides.
 const tail=generated.slice(css.length);assert.match(tail,/^\n:root\{(?:--[a-z-]+:#[a-f0-9]{6,8};?)+\}/);
 assert.equal(tail.slice(tail.indexOf('/*')), '/* Colour-only overrides for fixed inline SVG presentation colours. Mixed series is neutral. */\n.chart svg stop{stop-color:var(--chart-neutral)}.chart svg>g{stroke:var(--chart-grid)}.chart svg>path:last-child{stroke:var(--chart-neutral)}\n/* Intrinsic emoji pigment is paint-only: preserve glyph/font/geometry. */\n.wordmark span,footer b{filter:grayscale(1)}\n');
 for(const name of ['orchard','gallery','moon'])assert.equal(strip(await readFile(join(root,'art',name+'.svg'),'utf8')),strip(await readFile(join(repo,'phase-a/public/art',name+'.svg'),'utf8')));
 sourceChecks.push({palette:palette.id,html_js:'byte-identical',css:'original declarations identical after stripping hex colours; appended colour tokens, three SVG colour-only overrides and explicit emoji grayscale paint filter',svg:'all three SVG files identical after stripping fill/stroke hex colours'});
}
// The comparison pages are routed without changing source HTML or JS; runtime routes share the reviewed local compilation.
const server=http.createServer(async(req,res)=>{
 let path;const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
 if(pathname.startsWith('/baseline/'))path=join(repo,'phase-a/public',pathname.slice(10));
 else if(pathname.startsWith('/variants/'))path=join(here,pathname.slice(1));
 else if(pathname.startsWith('/previews/'))path=join(output,pathname.slice(10));
 if(pathname.includes('/runtime/'))path=join(here,'runtime',pathname.split('/runtime/')[1]);
 if(!path||(!path.startsWith(repo+sep))){res.writeHead(403).end();return;}
 if(pathname.endsWith('/'))path=join(path,'index.html');
 try{const data=await readFile(path);res.writeHead(200,{'Content-Type':({html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png'})[path.split('.').at(-1)]||'application/octet-stream'});res.end(data);}catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;
const profile=await mkdtemp(join(tmpdir(),'bark-colours-'));
const chrome=spawn('/usr/bin/chromium',['--headless','--hide-scrollbars','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--no-first-run','--disable-default-apps','--disable-sync','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
let ws;let nextId=0;const pending=new Map(),requests=[],errors=[];const checks=[];const screenshots=[];
// Compare every non-colour computed property, every element box, DOM text, SVG geometry and pseudoelement geometry.
const snapshotExpression=`(()=>{
 const excluded=new Set(['color','background-color','border-block-end-color','border-block-start-color','border-bottom-color','border-inline-end-color','border-inline-start-color','border-left-color','border-right-color','border-top-color','outline-color','column-rule-color','text-decoration-color','text-emphasis-color','-webkit-text-fill-color','-webkit-text-stroke-color','caret-color','accent-color','fill','stroke','stop-color','flood-color','lighting-color']);
 const elements=[...document.querySelectorAll('*')];
 const snap=(el,pseudo)=>{const c=getComputedStyle(el,pseudo),rect=el.getBoundingClientRect();return {tag:el.tagName,pseudo,box:[rect.x,rect.y,rect.width,rect.height],properties:Object.fromEntries([...c].filter(k=>!k.startsWith('--')&&!k.endsWith('-color')&&!excluded.has(k)).map(k=>[k,k==='filter'&&el.matches('.wordmark span,footer b')&&c.getPropertyValue(k)==='grayscale(1)'?'none':c.getPropertyValue(k)]))};};
 const walker=document.createTreeWalker(document,NodeFilter.SHOW_TEXT);let node;const text=[];while(node=walker.nextNode())text.push(node.textContent);
 return {text,elements:elements.map(el=>snap(el,null)),pseudo:elements.flatMap(el=>['::before','::after'].map(p=>snap(el,p))),svg:[...document.querySelectorAll('svg *')].map(el=>({tag:el.tagName,attrs:Object.fromEntries([...el.attributes].filter(a=>!['fill','stroke','stop-color'].includes(a.name)).map(a=>[a.name,a.value]))})),overflow:document.documentElement.scrollWidth>innerWidth};
})()`;
const greenExpression=`(()=>{
 const violations=[];let audited=0;const colours=new Set();
 const green=(v)=>{const m=v.match(/^rgba?\\(([^)]+)\\)/);if(!m)return false;const a=m[1].split(/[, /]+/).map(Number);if(a.length>3&&a[3]===0)return false;let [r,g,b]=a.map(x=>x/255);const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;if(d<.015)return false;let h=max===r?((g-b)/d)%6:max===g?(b-r)/d+2:(r-g)/d+4;h=(h*60+360)%360;return h>=70&&h<=170;};
 const props=['color','background-color','border-top-color','border-right-color','border-bottom-color','border-left-color','outline-color','text-decoration-color','fill','stroke','stop-color'];
 const audit=(el,label)=>{for(const p of props){const v=getComputedStyle(el).getPropertyValue(p);audited++;colours.add(v);if(green(v))violations.push({element:label,property:p,value:v});}};
 [...document.querySelectorAll('*')].forEach((el,i)=>audit(el,el.tagName+':'+i));
 const svg=new DOMParser().parseFromString(window.artSource,'image/svg+xml');const host=document.createElement('div');host.style.display='none';host.append(document.importNode(svg.documentElement,true));document.body.append(host);[...host.querySelectorAll('*')].forEach((el,i)=>audit(el,'art:'+el.tagName+':'+i));host.remove();
 return {audited,uniqueColours:colours.size,violations,allowlist:[],note:'No gain values or separately marked positive-only segments exist; financial-positive token is reserved and unused. Green hue range 70–170 degrees, chroma > .015, nontransparent.'};
})()`;
try{
 for(let i=0;i<240&&!existsSync(join(profile,'DevToolsActivePort'));i++)await new Promise(r=>setTimeout(r,25));
 const debug=Number(readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);
 const targets=await(await fetch(`http://127.0.0.1:${debug}/json/list`)).json();ws=new WebSocket(targets.find(x=>x.type==='page').webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.method==='Network.requestWillBeSent')requests.push(m.params.request.url);if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}}});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++nextId,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method));},12000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 const ready=async()=>{for(let i=0;i<200;i++){if(await evaluate("document.readyState==='complete'&&document.querySelectorAll('#evidence details').length===6")){await evaluate("Promise.all([...document.images].map(i=>i.decode())).then(()=>document.fonts.ready).then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))");return;}await new Promise(r=>setTimeout(r,25));}throw Error('Not ready');};
 const shot=async(file,width)=>{const metrics=await send('Page.getLayoutMetrics');const height=Math.ceil(metrics.cssContentSize.height);const r=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height,scale:1}});const b=Buffer.from(r.data,'base64');if(file){const frozen=preservedFirstTwo.find(p=>p.file.endsWith('/'+file));if(frozen)assert.equal(sha(b),frozen.sha256,'Frozen preview rerender differs: '+file);else await writeFile(join(output,file),b);}return {file,width,height,sha256:sha(b)};};
 await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
 for(const view of [{name:'desktop',width:1360,height:900,mobile:false},{name:'mobile',width:390,height:844,mobile:true}]){
  await send('Emulation.setDeviceMetricsOverride',{width:view.width,height:view.height,mobile:view.mobile,deviceScaleFactor:1});
  await send('Page.navigate',{url:`http://127.0.0.1:${port}/baseline/`});await ready();await evaluate('localStorage.clear()');await send('Page.reload');await ready();await shot(null,view.width);await ready();
  const original=await evaluate(snapshotExpression);assert.equal(original.overflow,false);
  // A deliberate spacing mutation must be detected, then restored, before comparing colours.
  await evaluate("document.querySelector('h1').style.marginTop='80px'");const mutated=await evaluate(snapshotExpression);assert.notDeepEqual(mutated,original);await evaluate("document.querySelector('h1').style.removeProperty('margin-top')");assert.equal(sha(JSON.stringify(await evaluate(snapshotExpression))),sha(JSON.stringify(original)),'spacing negative control restoration');
  const baseArt=await readFile(join(repo,'phase-a/public/art/orchard.svg'),'utf8');
  const baseShot=await shot(null,view.width);
  for(const palette of palettes){
   await send('Page.navigate',{url:`http://127.0.0.1:${port}/variants/${palette.id}/`});await ready();await shot(null,view.width);await ready();
   const result=await evaluate(snapshotExpression); if(sha(JSON.stringify(result))!==sha(JSON.stringify(original))){const diffs=[];const walk=(a,b,p='')=>{if(diffs.length>15)return;if(typeof a!=='object'||a===null||b===null){if(a!==b)diffs.push({path:p,actual:a,expected:b});return;}for(const k of Object.keys(a))walk(a[k],b[k],p+'.'+k);};walk(result,original);console.log(JSON.stringify(diffs,null,2));}assert.equal(sha(JSON.stringify(result)),sha(JSON.stringify(original)),`${palette.id}/${view.name}: non-colour style/geometry/content differs`);
   const art=await readFile(join(here,'variants',palette.id,'art/orchard.svg'),'utf8');await evaluate(`window.artSource=${JSON.stringify(art)}`);
   const green=await evaluate(greenExpression);assert.deepEqual(green.violations,[],`${palette.id} decorative green`);
   const file=`${palette.id}-${view.name}.png`;const capture=await shot(file,view.width);assert.notEqual(capture.sha256,baseShot.sha256,'palette must change pixels');screenshots.push(capture);
   checks.push({palette:palette.id,viewport:view.name,baseline:'/baseline/ Night Orchard, fresh default demo/modular fixture',nonColourComputedProperties:'exact match on every DOM element and ::before/::after, with only the explicit mark grayscale colour-filter normalization',elements:original.elements.length,pseudoElements:original.pseudo.length,textNodes:original.text.length,svgNodes:original.svg.length,boxes:'all x/y/width/height exact match',externalArtGeometry:strip(art)===strip(baseArt),greenAudit:green,spacingNegativeControl:'h1 margin-top 80px detected; restoration exact',overflow:false,emojiColourHandling:'Only .wordmark span and footer b permit filter grayscale(1), normalized to baseline none solely as paint-only colour change; every box and all other non-colour properties still compare exactly.'});
   console.log('Validated/rendered '+file+' '+capture.width+'x'+capture.height);
  }
 }
 assert.deepEqual(errors,[]);assert(requests.every(u=>u.startsWith(`http://127.0.0.1:${port}/`)));
 const cards=palettes.map(p=>`<section><h2>${p.name}</h2><p>${p.note}</p><div class="pair"><a href="${p.id}-desktop.png"><img src="${p.id}-desktop.png" alt="${p.name} desktop full-page preview"></a><a href="${p.id}-mobile.png"><img src="${p.id}-mobile.png" alt="${p.name} mobile full-page preview"></a></div><p><a href="${p.id}-desktop.png">Full desktop</a> · <a href="${p.id}-mobile.png">Full mobile</a></p></section>`).join('');
 const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bark · Night Orchard colour comparison</title><style>*{box-sizing:border-box}body{margin:0;padding:28px;background:#e9e6e1;color:#242735;font:14px/1.5 Arial,sans-serif}h1{font:32px Georgia,serif;margin:0}header{max-width:1400px;margin:auto auto 24px}header p{max-width:1000px}main{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;max-width:1400px;margin:auto}section{background:#f9f7f2;border:1px solid #bfc2ca;border-radius:12px;padding:15px;min-width:0}h2{font:23px Georgia,serif;margin:0}section>p{font-size:11px;min-height:48px}.pair{display:grid;grid-template-columns:2.5fr 1fr;gap:10px;align-items:start}.pair img{display:block;width:100%;height:auto;border:1px solid #aaa}.pair a{display:block}a{color:#405b7f}footer{max-width:1400px;margin:20px auto 0;font-size:11px}@media(max-width:800px){main{grid-template-columns:1fr}}@media(min-width:1000px){body{width:1500px}}</style><header><h1>Night Orchard · Three colour studies</h1><p>Night Orchard selected. Final palette pending owner review. Exact source fonts, layout, spacing, content and illustration geometry retained at desktop 1360px and mobile 390px. Open each image for its full-resolution preview.</p><p>Obsidian &amp; Champagne is the luxury recommendation. Paper Moon retains its original dark hierarchy with ivory ink and a pastel slate-blue accent replacing sage/green. Green is reserved for financial gains; the unchanged mixed chart is neutral. Artwork refinement and denser/device-specific control changes come later.</p></header><main>${cards}</main><footer>Private synthetic fixture · No live integration, wallet or execution · Colour-only study · <a href="CHECKS.json">Measured invariance evidence</a> · <a href="../A04-COLOUR-REVIEW.md">Review notes</a></footer></html>`;
 await writeFile(join(output,'index.html'),html);
 await send('Emulation.setDeviceMetricsOverride',{width:1500,height:1000,mobile:false,deviceScaleFactor:1});await send('Page.navigate',{url:`http://127.0.0.1:${port}/previews/index.html`});
 for(let i=0;i<200;i++){if(await evaluate("document.readyState==='complete'&&document.images.length===6&&[...document.images].every(i=>i.complete&&i.naturalWidth>0)"))break;await new Promise(r=>setTimeout(r,25));}
 await evaluate('Promise.all([...document.images].map(i=>i.decode())).then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
 await shot(null,1500);const contact=await shot('comparison.png',1500);
 const pixelAudit=await evaluate(`(()=>{return [...document.images].map(img=>{const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let greenPixels=0;const samples=[];for(let i=0;i<data.length;i+=4){let [r,g,b]=[data[i]/255,data[i+1]/255,data[i+2]/255];const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;if(d<.015||data[i+3]===0)continue;let h=max===r?((g-b)/d)%6:max===g?(b-r)/d+2:(r-g)/d+4;h=(h*60+360)%360;if(h>=70&&h<=170){greenPixels++;if(samples.length<10)samples.push({x:(i/4)%canvas.width,y:Math.floor(i/4/canvas.width),rgb:[data[i],data[i+1],data[i+2]],h,chroma:d});}}return {file:img.getAttribute('src'),pixels:canvas.width*canvas.height,greenPixels,samples};});})()`);
 if(pixelAudit.some(p=>p.greenPixels))console.log(JSON.stringify(pixelAudit));for(const result of pixelAudit)assert.equal(result.greenPixels,0,result.file+' contains rendered green');
 const report={status:'passed',recordedAt:new Date().toISOString(),baselineCommit:baseline,browser:await send('Browser.getVersion'),requestedDispatch:{model:'gpt-6.1-sol',reasoningEffort:'high',mechanism:'supported collaboration override selected by coordinator',Fast:'not requested'},effectiveExecution:{model:'unobservable',reasoningEffort:'unobservable',Fast:'unobservable',cost:'No paid provider/API calls or new spending; inference billing unobservable'},sourceChecks,preserved,preservationCheckpoint,preservedFirstTwo,paperMoonEvidence:palettes[2].paletteEvidence,checks,screenshots,renderedPngGreenAudit:pixelAudit,comparison:contact,requests:{total:requests.length,external:0},uncaughtErrors:errors,limitations:['Same installed Chromium and session only; no cross-platform or native-device qualification.','Hidden scrollbars matched on baseline/variants; full-page screenshot primed before measurement because capture can change reported height.','All non-colour computed properties, including typography and spacing, compare to the ORIGINAL Night Orchard at both viewports.','Original illustration alt text mentions green; retained byte-identical for the content invariant. External viewer explains recolouring.','No explicit positive financial values exist; the single mixed rising/falling chart path remains neutral and financial-positive is reserved unused.','Green audit has an empty semantic allowlist for this fixed fixture.','No final palette selection, accessibility certification, artwork refinement, control redesign or production acceptance claim.']};
 await writeFile(join(output,'CHECKS.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({status:report.status,screenshots,comparison:contact,originalFilesPreserved:preserved.length},null,2));
}finally{
 ws?.close();chrome.kill('SIGTERM');await Promise.race([new Promise(r=>chrome.once('exit',r)),new Promise(r=>setTimeout(r,2000))]);if(chrome.exitCode===null)chrome.kill('SIGKILL');server.closeAllConnections();await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
