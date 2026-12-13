// CH03-SUBSECOND narrow browser check: node subsecond-browser-check.mjs <verified-bundle-path>
// Asserts the disclosed source resolution, the refusal state for a sub-minute interval, and that no rendered
// candle/volume/marker time has a sub-second or non-source-aligned component. Needs /usr/bin/chromium like browser-check.mjs.
import assert from 'node:assert/strict';
import {browser} from '../../ui/browser.mjs';
import {startChartHarness} from './server.mjs';
const bundlePath=process.argv[2];let h,b;
try{
 h=await startChartHarness({bundlePath});
 b=await browser(h.origin);await b.viewport(1440,1050);await b.send('Page.navigate',{url:h.origin+'/'});await b.wait('window.chartStudy?.ready');await b.settle();await b.evaluate('chartStudy.whenSettled()');
 const snapshot=()=>b.evaluate('chartStudy.snapshot()');
 const choose=async(id,value)=>{await b.evaluate(`(()=>{const e=document.getElementById(${JSON.stringify(id)});if(![...e.options].some(o=>o.value===${JSON.stringify(value)})){const o=document.createElement('option');o.value=${JSON.stringify(value)};o.textContent='injected';e.append(o);}e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);await b.evaluate('chartStudy.whenSettled()');await b.settle();};
 const aligned=(s,n)=>{for(const row of [...s.candles,...s.volumeBars,...s.renderedMarkers]){assert.ok(Number.isInteger(row.time),'no sub-second time: '+row.time);assert.equal(row.time%(n*60),0,'bucket aligned: '+row.time);}};
 let s=await snapshot();assert.equal(s.sourceResolutionSeconds,60);assert.deepEqual(s.intervalResolution,{sourceResolutionSeconds:60,requested:1,applied:1,refused:false,reason:null});aligned(s,1);
 assert.equal(await b.evaluate('document.getElementById("interval-resolution-status").hidden'),true);
 assert.match(await b.evaluate('document.getElementById("summary").textContent'),/1-minute source data, no finer history/);assert.match(await b.evaluate('document.getElementById("summary").textContent'),/synthetic/);
 for(const n of [5,15]){await choose('interval',String(n));s=await snapshot();assert.deepEqual(s.intervalResolution,{sourceResolutionSeconds:60,requested:n,applied:n,refused:false,reason:null});assert.equal(s.interval,n);aligned(s,n);}
 // Programmatic request for a sub-minute interval (control value injected, as restored/scripted state could): refused, previous interval and rows kept, nothing interpolated.
 const rows=s.rows,candles=JSON.stringify(s.candles);
 for(const bad of ['0.5','0.0166667','0']){await choose('interval',bad);s=await snapshot();assert.equal(s.intervalResolution.refused,true);assert.equal(s.intervalResolution.reason,'INTERVAL_FINER_THAN_SOURCE');assert.equal(s.intervalResolution.applied,15);assert.equal(s.interval,15);assert.equal(s.rows,rows);assert.equal(JSON.stringify(s.candles),candles);aligned(s,15);
  assert.equal(await b.evaluate('document.getElementById("interval-resolution-status").hidden'),false);assert.match(await b.evaluate('document.getElementById("interval-resolution-status").textContent'),/unavailable at this resolution/);assert.equal(await b.evaluate('document.getElementById("interval").value'),'15');}
 await choose('interval','1');s=await snapshot();assert.equal(s.intervalResolution.refused,false);assert.equal(s.rows,120);assert.equal(await b.evaluate('document.getElementById("interval-resolution-status").hidden'),true);aligned(s,1);
 console.log('CH03-SUBSECOND browser check passed');
}finally{await b?.close();await h?.close?.();}
