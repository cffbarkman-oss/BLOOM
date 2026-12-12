/** Exact-candidate independent native input check. Temporary loopback/browser only. */
import assert from 'node:assert/strict';import {resolve,join} from 'node:path';import {pathToFileURL} from 'node:url';
const root=resolve(process.argv[2]),load=p=>import(pathToFileURL(join(root,p)));
const {browser}=await load('phase-a/launchpad/ui/browser.mjs'),{startChartHarness}=await load('phase-a/launchpad/overnight/chart-study/server.mjs');
const same=(a,z)=>Math.abs(a.from-z.from)<1e-6&&Math.abs(a.to-z.to)<1e-6;let b,h;
try{
 h=await startChartHarness({bundlePath:process.argv[3]});b=await browser(h.origin);await b.viewport(1440,1000);await b.send('Page.navigate',{url:h.origin+'/'});await b.wait('window.chartStudy?.ready');
 const ev=s=>b.evaluate(s),settle=async()=>{await ev('chartStudy.whenSettled()');await b.settle();};await settle();
 await ev('document.getElementById("zoom-in").focus();window.nativeInputs=[];document.addEventListener("click",e=>nativeInputs.push({kind:"click",trusted:e.isTrusted,id:e.target.id}),true);document.getElementById("chart").addEventListener("wheel",e=>nativeInputs.push({kind:"wheel",trusted:e.isTrusted}),{capture:true,passive:true});');
 for(let i=0;i<2;i++){await b.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});await settle();}
 await ev('document.getElementById("views-name").value="Native window";document.getElementById("views-save").click();');await settle();
 const saved=await ev('chartCurrentViews.read().windows'),labelBefore=await ev('document.getElementById("views-current").textContent');assert.match(labelBefore,/matches saved snapshot/);
 await ev('document.getElementById("views-load").click();document.getElementById("chart").scrollIntoView({block:"center"});');await b.settle();
 const point=await ev('(()=>{const r=document.getElementById("chart").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');
 await b.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:point.x,y:point.y,deltaX:80,deltaY:0});await settle();
 const afterWheel=await ev('chartCurrentViews.read().windows'),labelAfter=await ev('document.getElementById("views-current").textContent'),pendingAfter=await ev('chartCurrentViews.snapshot()'),confirmDisabled=await ev('document.getElementById("views-confirm").disabled'),inputs=await ev('nativeInputs');
 assert.ok(inputs.filter(e=>e.kind==='click'&&e.id==='zoom-in'&&e.trusted).length===2);assert.ok(inputs.some(e=>e.kind==='wheel'&&e.trusted));assert.ok(!same(saved,afterWheel));
 await ev('document.getElementById("views-confirm").click()');await settle();const afterConfirm=await ev('chartCurrentViews.read().windows');
 console.log(JSON.stringify({candidate:'714e1e0426f4db1c1e43c198b924a14b61977bfa',saved,labelBefore,afterWheel,labelAfter,pendingAfter,confirmDisabled,afterConfirm,inputs,wronglyClaimsMatch:/matches saved snapshot/.test(labelAfter),staleReviewReplacedNewerWindow:same(saved,afterConfirm),browserErrors:b.errors,externalBlocked:b.blocked},null,2));
 assert.doesNotMatch(labelAfter,/matches saved snapshot/,'Actual native pan must update the full-view match label');
 assert.equal(confirmDisabled,true,'Native viewport edit must prevent confirmation of the old review');
 assert.ok(same(afterWheel,afterConfirm),'Old open review must not replace newer native viewport input');
}finally{if(b)await b.close();if(h)await h.close();}
