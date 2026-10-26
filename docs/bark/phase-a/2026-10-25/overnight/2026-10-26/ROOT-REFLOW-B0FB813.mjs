import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=new URL('../../../../../..',import.meta.url).pathname.replace(/\/$/,'');
const load=path=>import(pathToFileURL(root+'/'+path).href);
const {browser}=await load('phase-a/launchpad/ui/browser.mjs');
const rows=[
 ['creator-trader','interface','startHarness','window.studyProbe?.ready',['studio','explore','activity','positions']],
 ['orders','order-study','startHarness','window.orderStudy?.ready',[]],
 ['beneficiary','beneficiary-study','startBeneficiaryHarness','window.beneficiaryStudy?.ready',[]],
 ['appearance','creator-studio','startStudioHarness','window.studioProbe?.ready',[]],
 ['community','community-study','startCommunityHarness','window.communityProbe?.ready',[]],
 ['progression','progression-study','startProgressionHarness','window.progressionProbe?.ready',[]],
 ['chart','chart-study','startChartHarness','window.chartStudy?.ready',[]],
 ['notifications','notification-study','startNotificationHarness','window.notificationStudy?.ready',[]],
 ['wallet','wallet-boundary-study','startWalletHarness','window.walletBoundaryStudy?.ready',[]],
 ['boost','boost-study','startBoostHarness','window.boostProbe?.ready',[]],
 ['statement','cash-statement-study','startStatementHarness','window.statementProbe?.ready',[]],
 ['assistance','creation-assistance-study','startAssistanceHarness','window.assistanceProbe?.ready',[]]
];
const sourceHead=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const output=[];
for(const [name,folder,start,ready,lanes] of rows){
 const directory=await mkdtemp(join(tmpdir(),'bark-reflow-'));let h,b;
 try{
  const module=await load('phase-a/launchpad/overnight/'+folder+'/server.mjs');
  h=await module[start]({directory,bundlePath:'/workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist/lightweight-charts.standalone.production.js'});
  b=await browser(h.origin);await b.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await b.viewport(320,900);await b.send('Page.navigate',{url:h.origin});await b.wait(ready);await b.settle();
  for(const lane of lanes.length?lanes:[null]){
   if(lane){await b.evaluate(`document.querySelector('[data-lane="${lane}"]').click()`);await b.settle();}
   const size=await b.evaluate('({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,body:document.body.scrollWidth,reduce:matchMedia("(prefers-reduced-motion: reduce)").matches})');
   await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
   const focus=await b.evaluate('({tag:document.activeElement.tagName,id:document.activeElement.id})');
   const row={name,lane,...size,focus,status:size.scroll<=size.client+1&&focus.tag!=='BODY'?'PASS':'CHECK'};
   if(row.status!=='PASS'){const shot=await b.send('Page.captureScreenshot',{format:'png'});const path='/tmp/bark-current-reflow-'+name+(lane?'-'+lane:'')+'.png';await writeFile(path,Buffer.from(shot.data,'base64'));row.capture=path;}
   output.push(row);
  }
  output.push({name,errors:b.errors.length,consoleErrors:b.consoleErrors.length,externalRequests:b.blocked.filter(u=>/^https?:/.test(u)).length,localDataUrls:b.blocked.filter(u=>u.startsWith('data:')).length});
 }finally{await b?.close();await h?.close();await rm(directory,{recursive:true,force:true});}
}
console.log(JSON.stringify({sourceHead,viewport:[320,900],scope:'Runtime at recorded source head: twelve default surfaces and four workspace lanes; reduced-motion request,320px reflow and basicTab focus only, not complete accessibility/native/participant acceptance',rows:output},null,2));
if(output.some(r=>r.status==='CHECK'||r.errors||r.consoleErrors||r.externalRequests))process.exitCode=1;
