/** Explicit local integration entrypoint; never enables hosted CI or installs tools. */
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile,readdir} from 'node:fs/promises';
import {resolve,dirname,isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {verifyAssembly} from './source-check.mjs';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../../..'),hash=b=>createHash('sha256').update(b).digest('hex');
const args=process.argv.slice(2),options={};
for(let i=0;i<args.length;i+=2){assert.ok(['--commit','--output','--chart-bundle','--boundary'].includes(args[i])&&!Object.hasOwn(options,args[i])&&typeof args[i+1]==='string','EXPLICIT_UNIQUE_OPTIONS_REQUIRED');options[args[i]]=args[i+1];}
assert.match(options['--commit']??'',/^[a-f0-9]{40}$/,'EXACT_INTEGRATED_COMMIT_REQUIRED');
assert.ok(isAbsolute(options['--output']??'')&&isAbsolute(options['--chart-bundle']??''),'EXPLICIT_ABSOLUTE_OUTPUT_AND_EXISTING_BUNDLE_REQUIRED');
const boundary=options['--boundary']??'runtime';assert.ok(['runtime','project','viewport','community','studio-entry','views-proposals','price-view','order-support','workspace-yield','notification-export'].includes(boundary),'EXPLICIT_KNOWN_CHANGED_BOUNDARY_REQUIRED');
const commit=options['--commit'],output=options['--output'];await mkdir(output,{recursive:true});assert.equal((await readdir(output)).length,0,'EMPTY_NEW_EVIDENCE_DIRECTORY_REQUIRED');
const result={status:'RUNNING',integratedCodeCommit:commit,observedHead:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),startedUtc:new Date().toISOString(),nodeVersion:process.version,changedBoundary:boundary,scope:'Selected runtime/source and changed front-door integration; not full product, hosted CI, native or production qualification',sourcePins:[],stages:[],hostedCi:{existingWorkflow:'.github/workflows/quality.yml',execution:'NOT_VERIFIED_BY_THIS_LOCAL_RUN',settingsChanged:false},effectiveModelSpeedCost:null};
try{
 const vendor=await readFile(options['--chart-bundle']);result.externalInputs={chartBundle:{path:options['--chart-bundle'],bytes:vendor.length,sha256:hash(vendor),admission:'Existing chart harness enforces its pinned bundle hash; no package download or install'}};
 assert.equal(execFileSync('git',['cat-file','-t',commit],{cwd:root,encoding:'utf8'}).trim(),'commit');
 const integrity=await verifyAssembly(),manifestPath='phase-a/launchpad/overnight/workspace-index/'+integrity.manifest,manifest=JSON.parse(await readFile(resolve(root,manifestPath)));
 const paths=new Set([manifestPath,...['runtime','chartSources','responseSources','contextSources','companionSources'].flatMap(key=>(manifest[key]??[]).map(row=>row.path)),...['source-check.mjs','verify-integrated.mjs','integration-browser-check.mjs','project-integration-browser-check.mjs','community-integration-browser-check.mjs','studio-entry-integration-browser-check.mjs','saved-view-integration-browser-check.mjs','beneficiary-proposal-integration-browser-check.mjs','order-support-integration-browser-check.mjs','workspace-yield-integration-browser-check.mjs','notification-export-integration-browser-check.mjs','browser.mjs','server.mjs','index.test.mjs'].map(file=>'phase-a/launchpad/overnight/workspace-index/'+file),'phase-a/launchpad/overnight/launcher.mjs','phase-a/launchpad/overnight/launcher.test.mjs']);
 for(const path of [...paths].sort()){
  assert.ok(typeof path==='string'&&!isAbsolute(path)&&!path.split('/').includes('..')&&path.startsWith('phase-a/launchpad/'),'EXPLICIT_LOCAL_SOURCE_PATH_REQUIRED');
  const current=await readFile(resolve(root,path)),frozen=execFileSync('git',['show',commit+':'+path],{cwd:root,stdio:['ignore','pipe','pipe']});
  assert.equal(hash(current),hash(frozen),'CHECKED_CODE_DIFFERS_FROM_INTEGRATED_COMMIT '+path);result.sourcePins.push({path,sha256:hash(current)});
 }
 result.sourceIntegrity={manifest:integrity.manifest,entrypoints:integrity.runtimeFiles,chartSources:integrity.chartSources.length,responseSources:integrity.responseSources.length,contextSources:integrity.contextSources.length,companionSources:integrity.companionSources.length};
 const browserScript=boundary==='studio-entry'?'studio-entry-integration-browser-check.mjs':boundary==='community'?'community-integration-browser-check.mjs':['project','viewport'].includes(boundary)?'project-integration-browser-check.mjs':'integration-browser-check.mjs';
 const stages=[['node',['--test','phase-a/launchpad/overnight/launcher.test.mjs','phase-a/launchpad/overnight/workspace-index/index.test.mjs']],['browser',['phase-a/launchpad/overnight/workspace-index/'+browserScript,'--output',join(output,'browser'),'--chart-bundle',options['--chart-bundle'],...(boundary==='viewport'?['--viewport-retention','on']:[]),...(['community','studio-entry'].includes(boundary)?['--runtime-commit',commit]:[])]]];
 if(boundary==='views-proposals')stages.splice(1,1,...[['saved-view','saved-view-integration-browser-check.mjs'],['beneficiary-proposal','beneficiary-proposal-integration-browser-check.mjs']].map(([name,script])=>[name,['phase-a/launchpad/overnight/workspace-index/'+script,'--output',join(output,name),'--runtime-commit',commit,'--chart-bundle',options['--chart-bundle']]]));
 if(boundary==='price-view')stages.splice(1,1,['price-view',['phase-a/launchpad/overnight/workspace-index/saved-view-integration-browser-check.mjs','--output',join(output,'price-view'),'--runtime-commit',commit,'--chart-bundle',options['--chart-bundle'],'--price-view','ohlc']]);
 if(boundary==='order-support')stages.splice(1,1,['order-support',['phase-a/launchpad/overnight/workspace-index/order-support-integration-browser-check.mjs','--output',join(output,'order-support'),'--runtime-commit',commit,'--chart-bundle',options['--chart-bundle']]]);
 if(boundary==='workspace-yield')stages.splice(1,1,['workspace-yield',['phase-a/launchpad/overnight/workspace-index/workspace-yield-integration-browser-check.mjs','--output',join(output,'workspace-yield'),'--runtime-commit',commit,'--chart-bundle',options['--chart-bundle']]]);
 if(boundary==='notification-export')stages.splice(1,1,['notification-export',['phase-a/launchpad/overnight/workspace-index/notification-export-integration-browser-check.mjs','--output',join(output,'notification-export'),'--runtime-commit',commit,'--chart-bundle',options['--chart-bundle']]]);
 for(const [name,argv]of stages){
  const startedUtc=new Date().toISOString(),run=spawnSync(process.execPath,argv,{cwd:root,encoding:'utf8',maxBuffer:16*1024*1024});
  await writeFile(join(output,name+'-stdout.txt'),run.stdout??'');await writeFile(join(output,name+'-stderr.txt'),run.stderr??'');
  result.stages.push({name,command:[process.execPath,...argv],startedUtc,finishedUtc:new Date().toISOString(),exitCode:run.status,stdoutSha256:hash(run.stdout??''),stderrSha256:hash(run.stderr??'')});
  if(run.error)throw run.error;assert.equal(run.status,0,'INTEGRATION_STAGE_FAILED '+name);
 }
 for(const row of result.sourcePins)assert.equal(hash(await readFile(resolve(root,row.path))),row.sha256,'CHECKED_SOURCE_CHANGED_DURING_RUN '+row.path);
 result.status='PASS_LOCAL_INTEGRATION_NOT_INDEPENDENT_ACCEPTANCE';
}catch(error){result.status='FAIL';result.error=error.message;process.exitCode=1;}
finally{result.finishedUtc=new Date().toISOString();await writeFile(join(output,'CHECKS.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({status:result.status,integratedCodeCommit:commit,result:join(output,'CHECKS.json'),stages:result.stages.map(x=>({name:x.name,exitCode:x.exitCode})),error:result.error},null,2));}
