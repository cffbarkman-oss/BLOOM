import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
const root=new URL('../../../../../..',import.meta.url).pathname.replace(/\/$/,'');
const load=p=>import(pathToFileURL(join(root,p)).href),{browser}=await load('phase-a/launchpad/ui/browser.mjs');
const sourceHead=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const cases=[
 ['interface','startHarness','window.studyProbe?.ready',['studio','explore','activity','positions']],
 ['order-study','startHarness','window.orderStudy?.ready',[]],
 ['beneficiary-study','startBeneficiaryHarness','window.beneficiaryStudy?.ready',[]],
 ['creator-studio','startStudioHarness','window.studioProbe?.ready',[]],
 ['community-study','startCommunityHarness','window.communityProbe?.ready',[]],
 ['progression-study','startProgressionHarness','window.progressionProbe?.ready',[]],
 ['chart-study','startChartHarness','window.chartStudy?.ready',[]],
 ['notification-study','startNotificationHarness','window.notificationStudy?.ready',[]],
 ['wallet-boundary-study','startWalletHarness','window.walletBoundaryStudy?.ready',[]],
 ['boost-study','startBoostHarness','window.boostProbe?.ready',[]],
 ['cash-statement-study','startStatementHarness','window.statementProbe?.ready',[]],
 ['creation-assistance-study','startAssistanceHarness','window.assistanceProbe?.ready',[]],
 ['case-study','startCaseHarness','window.caseStudyProbe?.ready',[]]
];
const roles=new Set(['button','link','textbox','searchbox','combobox','checkbox','radio','slider','spinbutton','switch']),rows=[];
for(const [folder,start,ready,lanes]of cases){let h,b;const directory=await mkdtemp(join(tmpdir(),'bark-ax-'));try{
 const module=await load('phase-a/launchpad/overnight/'+folder+'/server.mjs');h=await module[start]({directory,bundlePath:'/workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist/lightweight-charts.standalone.production.js'});b=await browser(h.origin);await b.viewport(320,900);await b.send('Page.navigate',{url:h.origin});await b.wait(ready);
 for(const lane of lanes.length?lanes:[null]){if(lane)await b.evaluate(`studyProbe.lane(${JSON.stringify(lane)})`);const ax=await b.send('Accessibility.getFullAXTree'),controls=ax.nodes.filter(n=>!n.ignored&&roles.has(n.role?.value)).map(n=>({role:n.role.value,name:n.name?.value??'',disabled:n.properties?.some(p=>p.name==='disabled'&&p.value?.value===true)??false}));const document=await b.evaluate('({lang:document.documentElement.lang,title:document.title,main:document.querySelectorAll("main,[role=main]").length})');rows.push({folder,lane,...document,controls,unnamed:controls.filter(n=>!n.name.trim())});}
 rows.push({folder,errors:b.errors.length,consoleErrors:b.consoleErrors.length,externalRequests:b.blocked.filter(u=>/^https?:/.test(u)).length});
}finally{await b?.close();await h?.close();await rm(directory,{recursive:true,force:true});}}
const failed=rows.some(r=>r.unnamed?.length||('lang'in r&&!r.lang)||('main'in r&&!r.main)||r.errors||r.consoleErrors||r.externalRequests);
console.log(JSON.stringify({sourceHead,controlRoles:[...roles],status:failed?'FINDING':'PASS',scope:'Names for listed button/link/form-control roles, document language and main landmark in thirteen default local surfaces/sixteen states. Not all interactive roles/states or complete accessibility/human assistive-user acceptance.',rows},null,2));
if(failed)process.exitCode=1;
