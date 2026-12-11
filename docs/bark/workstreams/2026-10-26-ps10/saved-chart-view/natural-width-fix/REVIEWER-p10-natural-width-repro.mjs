/** Save through the UI, then reload unchanged bytes at a nearby real viewport width. */
import assert from 'node:assert/strict';import {resolve,join} from 'node:path';import {pathToFileURL} from 'node:url';import {execFileSync} from 'node:child_process';
const root=resolve(process.argv[2]),load=p=>import(pathToFileURL(join(root,p))),{browser}=await load('phase-a/launchpad/ui/browser.mjs'),{startChartHarness}=await load('phase-a/launchpad/overnight/chart-study/server.mjs');let h,b;
const same=(a,z)=>Math.abs(a.from-z.from)<1e-6&&Math.abs(a.to-z.to)<1e-6,rows=[];
try{
 h=await startChartHarness({bundlePath:process.argv[3]});b=await browser(h.origin);await b.viewport(1452,1000);await b.send('Page.navigate',{url:h.origin+'/'});await b.wait('window.chartStudy?.ready');
 const ev=s=>b.evaluate(s),settle=async()=>{await ev('chartStudy.whenSettled()');await b.settle();};await settle();
 await ev('document.getElementById("scale").value="log";document.getElementById("scale").dispatchEvent(new Event("change"));document.getElementById("rsi").checked=true;document.getElementById("rsi").dispatchEvent(new Event("change"));document.getElementById("macd").checked=true;document.getElementById("macd").dispatchEvent(new Event("change"));window.trustedZooms=[];document.getElementById("zoom-out").addEventListener("click",e=>trustedZooms.push(e.isTrusted));');await settle();
 for(let i=0;i<18;i++){
  await ev('document.getElementById("zoom-out").focus();');await b.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});await settle();
 }
 await ev('document.getElementById("views-name").value="Wide native window";document.getElementById("views-save").click();');await settle();
 const saved=await ev('chartCurrentViews.read()'),raw=await ev('localStorage.getItem(chartCurrentViews.key)'),zooms=await ev('trustedZooms');assert.equal(zooms.length,18);assert.ok(zooms.every(Boolean));
 for(const width of [1452,1440]){
  await b.viewport(width,1000);await b.send('Page.reload');await b.wait('window.chartStudy?.ready');await settle();
  const before=await ev('({presentation:chartStudy.snapshot().presentation,range:chartStudy.snapshot().range})');assert.equal(await ev('localStorage.getItem(chartCurrentViews.key)'),raw);
  await ev('document.querySelector("#views-list button").click();document.getElementById("views-load").click();document.getElementById("views-confirm").click();');await settle();
  const after=await ev('({presentation:chartStudy.snapshot().presentation,range:chartStudy.snapshot().range,status:document.getElementById("views-status").textContent,matchLabel:document.getElementById("views-current").textContent})');assert.equal(await ev('localStorage.getItem(chartCurrentViews.key)'),raw);
  rows.push({width,before,after,savedWindow:saved.windows,exact:same(after.range,saved.windows),rejected:/rejected/.test(after.status),retained:JSON.stringify(before.presentation)===JSON.stringify(after.presentation)&&same(before.range,after.range)});
 }
 console.log(JSON.stringify({candidate:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),savedFromNormalUI:true,savedControls:saved.content.controls,nativeKeyboardZoomOuts:zooms.length,unchangedSavedBytes:true,rows,errors:b.errors,externalBlocked:b.blocked},null,2));
 for(const r of rows)assert.ok(r.exact||(r.rejected&&r.retained),'A reviewed current view must restore exactly, or reject without changing the prior chart');
}finally{if(b)await b.close();if(h)await h.close();}
