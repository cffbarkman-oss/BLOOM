import assert from 'node:assert/strict';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=resolve(process.argv[2]),load=p=>import(pathToFileURL(join(root,p)).href);
const {startChartHarness}=await load('phase-a/launchpad/overnight/chart-study/server.mjs');
const {browser}=await load('phase-a/launchpad/ui/browser.mjs');
let h,b;const checks=[];
try {
 h=await startChartHarness({bundlePath:process.argv[3]});b=await browser(h.origin);
 await b.send('Page.navigate',{url:h.origin});await b.wait('window.chartStudy?.ready');
 const ev=s=>b.evaluate(s),click=id=>ev(`document.getElementById(${JSON.stringify(id)}).click()`);
 const state=()=>ev('({p:chartStudy.snapshot().presentation,label:document.getElementById("library-current").textContent})');
 async function write(type,index,extra={}) {await ev(`(async()=>{const {libraryStore}=await import('/library.mjs'),s=chartStudy.snapshot(),store=libraryStore(localStorage,{start:s.candles[0].time,end:s.candles.at(-1).time}),r=store.read(),e=r.library.entries[${index}];store.write({type:${JSON.stringify(type)},expectedRevision:r.library.revision,...(e?{id:e.id,expectedEntry:JSON.stringify(e)}:{}),...${JSON.stringify(extra)}},r.text)})()`);}
 await ev('document.getElementById("library-name").value="A"');await click('library-save');const initial=await state();
 await write('replace',0,{presentation:initial.p});await click('library-refresh');
 assert.deepEqual((await state()).p,initial.p);assert.doesNotMatch((await state()).label,/matches saved snapshot/);checks.push('Version-only acknowledged replacement retires old association');
 await click('library-load');await click('library-confirm');await ev('chartStudy.whenSettled()');assert.match((await state()).label,/matches saved snapshot: A/);
 await write('save',99,{name:'B',presentation:initial.p});await click('library-refresh');assert.match((await state()).label,/matches saved snapshot: A/);checks.push('Unrelated entry creation does not retire still-exact association');
 await write('rename',1,{name:'B renamed'});await click('library-refresh');assert.match((await state()).label,/matches saved snapshot: A/);checks.push('Unrelated entry rename retains exact association');
 await click('library-load');await write('rename',0,{name:'A elsewhere'});await click('library-confirm');assert.match(await ev('document.getElementById("library-status").textContent'),/saved entry changed/);assert.deepEqual((await state()).p,initial.p);checks.push('Pending explicit load refuses newer saved entry without changing chart');
 await click('library-refresh');assert.doesNotMatch((await state()).label,/matches saved snapshot/);const raw=await ev('localStorage.getItem("bark.local-chart.named-presentations.v1")');
 await ev('localStorage.setItem("bark.local-chart.named-presentations.v1","{}")');await click('library-refresh');assert.deepEqual((await state()).p,initial.p);assert.equal(await ev('localStorage.getItem("bark.local-chart.named-presentations.v1")'),'{}');
 await ev(`localStorage.setItem('bark.local-chart.named-presentations.v1',${JSON.stringify(raw)})`);await click('library-refresh');assert.doesNotMatch((await state()).label,/matches saved snapshot/);checks.push('Corrupt read retains chart and bytes; recovery never re-associates automatically');
 assert.deepEqual(b.errors,[]);assert.deepEqual(b.consoleErrors,[]);assert.deepEqual(b.blocked,[]);
 console.log(JSON.stringify({root,checks,errors:0,externalRequests:0,production:false},null,2));
} finally {await b?.close();await h?.close();}
