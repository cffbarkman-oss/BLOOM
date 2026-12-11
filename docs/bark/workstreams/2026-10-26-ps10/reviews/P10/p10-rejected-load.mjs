/** Independent representability/atomic-rejection probe, no product writes outside disposable origin. */
import assert from 'node:assert/strict';import {resolve,join} from 'node:path';import {pathToFileURL} from 'node:url';
const root=resolve(process.argv[2]),load=p=>import(pathToFileURL(join(root,p))),{browser}=await load('phase-a/launchpad/ui/browser.mjs'),{startChartHarness}=await load('phase-a/launchpad/overnight/chart-study/server.mjs');let b,h;
const cases=[];
try{h=await startChartHarness({bundlePath:process.argv[3]});b=await browser(h.origin);await b.viewport(1440,1000);
 for(const spec of [{interval:1,scale:'log',rsi:true,macd:true},{interval:15,scale:'normal',rsi:true,macd:true},{interval:5,scale:'log',rsi:false,macd:false}]){
  await b.send('Page.navigate',{url:h.origin+'/'});await b.wait('window.chartStudy?.ready');const ev=s=>b.evaluate(s),settle=async()=>{await ev('chartStudy.whenSettled()');await b.settle();};await settle();
  await ev('document.getElementById("views-name").value="Boundary";document.getElementById("views-save").click();');await settle();
  const before=await ev('({presentation:chartStudy.snapshot().presentation,range:chartStudy.snapshot().range})');
  const proposed=await ev(`(()=>{const key=chartCurrentViews.key,s=JSON.parse(localStorage.getItem(key)),v=s.entries[0].view,w=chartStudy.snapshot().plotGeometry[0].paneWidth;Object.assign(v.content.controls,${JSON.stringify(spec)});v.windows={kind:'logical',interval:${spec.interval},from:0,to:w*2-1};s.revision++;s.entries[0].version++;localStorage.setItem(key,JSON.stringify(s));document.getElementById('views-refresh').click();document.querySelector('#views-list button').click();document.getElementById('views-load').click();return v;})()`);
  await ev('document.getElementById("views-confirm").click();');await settle();
  const after=await ev('({presentation:chartStudy.snapshot().presentation,range:chartStudy.snapshot().range,status:document.getElementById("views-status").textContent})');
  const rejected=/rejected/.test(after.status),unchanged=JSON.stringify(before.presentation)===JSON.stringify(after.presentation)&&Math.abs(before.range.from-after.range.from)<1e-6&&Math.abs(before.range.to-after.range.to)<1e-6;
  cases.push({spec,proposedWindow:proposed.windows,before,after,rejected,unchanged});
 }
 console.log(JSON.stringify({cases,errors:b.errors,externalBlocked:b.blocked},null,2));
 for(const c of cases)if(c.rejected)assert.equal(c.unchanged,true,'Rejected load must retain prior chart controls, drawings and horizontal range');
}finally{if(b)await b.close();if(h)await h.close();}
