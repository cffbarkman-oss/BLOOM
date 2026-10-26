import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';import {resolve,dirname} from 'node:path';import {indexProjection,startWorkspaceIndex} from './server.mjs';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../../..'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
test('source receipt retains original Git bytes and actual reused harness runtime hashes',async()=>{
 const receipt=JSON.parse(await readFile(resolve(here,'REUSE-RECORD.json')));
 for(const row of receipt.sources){const original=execFileSync('git',['show',receipt.base+':'+row.path],{cwd:root});assert.equal(sha(original),row.sha256,row.path+' original');assert.notEqual(sha(Buffer.concat([original,Buffer.from('altered')])),row.sha256,'corruption control');if(row.path.endsWith('/server.mjs'))assert.equal(sha(await readFile(resolve(root,row.path))),row.sha256,row.path+' active runtime');}
});
test('index accepts only known distinct plain literal-loopback handles, no extra secrets or callbacks',()=>{
 const good=[{kind:'creator',origin:'http://127.0.0.1:12345'}];assert.equal(indexProjection(good).studies[0].id,'creator');
 for(const handles of [[],[{kind:'not-started',origin:good[0].origin}],[{...good[0],token:'secret'}],[{...good[0],origin:'https://example.com'}],[{...good[0],origin:'http://localhost:12345'}],[{...good[0],origin:'http://127.0.0.1:12345/?token=x'}],[{...good[0],origin:'http://user@127.0.0.1:12345'}],[good[0],{kind:'orders',origin:good[0].origin}],[good[0],{...good[0],origin:'http://127.0.0.1:23456'}]])assert.throws(()=>indexProjection(handles));
 let called=false;const row={origin:good[0].origin};Object.defineProperty(row,'kind',{enumerable:true,get(){called=true;return 'creator';}});assert.throws(()=>indexProjection([row]));assert.equal(called,false);
 const array=[good[0]];Object.defineProperty(array,'map',{get(){called=true;}});assert.throws(()=>indexProjection(array));assert.equal(called,false);const symbols=[good[0]];symbols[Symbol('extra')]=true;assert.throws(()=>indexProjection(symbols));
 const view=indexProjection(good);view.studies[0].title='modified';assert.notEqual(indexProjection(good).studies[0].title,'modified');assert.equal(view.studies.length,1);
});
test('navigation server exposes only its read-only local projection with no proxy or credentials',async()=>{
 const h=await startWorkspaceIndex([{kind:'orders',origin:'http://127.0.0.1:12345'}]);try{
  for(const [path,options,status] of [['/api/index',{},200],['/api/index',{method:'POST'},405],['/api/index?url=http://outside.example',{},404],['/proxy',{},404],['/api/index',{headers:{Origin:'https://outside.example'}},403],['/api/index',{headers:{Cookie:'token=secret'}},403],['/api/index',{headers:{Authorization:'Bearer secret'}},403]])assert.equal((await fetch(h.origin+path,options)).status,status);
  const html=await(await fetch(h.origin)).text();assert.ok(!/<iframe(?:\s|>)/.test(html));assert.match(html,/read-only|Read-only/);
 }finally{await h.close();await h.close();}
});
