/** Compile generated entry/enter browser strings, never evaluate DOM or run a browser. */
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../../../..'),path='phase-a/launchpad/overnight/workspace-index/workspace-yield-integration-browser-check.mjs',original='4c7fc1bc99a997c6eb925870fe82d2e2a9fa27d7',old=execFileSync('git',['show',original+':'+path],{cwd:root,encoding:'utf8'}),current=await readFile(resolve(root,path),'utf8'),sha=s=>createHash('sha256').update(s).digest('hex');
function fn(source,name,next){const a=source.indexOf('async function '+name+'('),z=source.indexOf('async function '+next+'(',a);assert.ok(a>=0&&z>a);return source.slice(a,z);}
async function check(source){
 const rows=[],calls=[],charts='http://127.0.0.1:31415',index='http://127.0.0.1:31416',ev=async expression=>{
  new vm.Script(expression,{filename:'generated-evaluate-'+rows.length+'.js'});rows.push({kind:'evaluate',expression});
  if(expression==='chartStudy.snapshot()')return {projectBinding:null};if(expression==='chartRuntimeV2.snapshot()')return {state:null};if(expression==='location.href')return charts+'/workspace-v2';if(expression.startsWith('document.querySelector('))return expression.includes('.workspace-entry')?charts+'/workspace-v2':charts+'/';return undefined;
 };
 const b={wait:async expression=>{new vm.Script(expression,{filename:'generated-wait-'+rows.length+'.js'});rows.push({kind:'wait',expression});}},context={assert,URL,ev,b,w:{index:{origin:index},charts:{origin:charts}},navigate:async url=>calls.push({kind:'navigate',url}),key:async(...args)=>calls.push({kind:'native-key-stub',args}),result:{journeys:[]},width:1440};
 const script='(async()=>{'+fn(source,'enter','select')+fn(source,'entry','source')+'return await entry();})()';await new vm.Script(script).runInNewContext(context);
 assert.equal(rows.filter(r=>r.kind==='wait').length,3);assert.equal(rows.filter(r=>r.kind==='evaluate').length,8);assert.equal(calls.filter(r=>r.kind==='native-key-stub').length,2);assert.equal(context.result.journeys.length,1);assert.equal(context.result.journeys[0].workspaceHref,charts+'/workspace-v2');return rows;
}
await assert.rejects(check(old),{name:'SyntaxError'});const rows=await check(current);console.log(JSON.stringify({status:'PASS_GENERATED_ENTRY_EXPRESSIONS_ONLY',original,oldDriverSha256:sha(old),currentDriverSha256:sha(current),oldEntryRejectsSyntaxError:true,generatedExpressions:rows,evaluateCount:8,waitCount:3,browserRun:false,runtimeEdit:false,limits:'Mocked transport returns fixture href/readiness only; vm.Script parses generated JS without executing browser expressions. Does not certify browser journey or selector availability.'},null,2));
