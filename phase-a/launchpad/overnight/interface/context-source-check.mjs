/** Versioned P03 source/result binding, not a whole-repository or production review. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..'),dir='docs/bark/workstreams/2026-10-26-ps10/context-consumers',args=process.argv.slice(2);
assert.ok(args.length===0||(args.length===2&&args[0]==='--runtime-commit'));const rev=args[1]??null,sha=b=>createHash('sha256').update(b).digest('hex'),git=(r,p)=>execFileSync('git',['show',r+':'+p],{cwd:root}),load=p=>rev?git(rev,p):readFile(join(root,p));
const e=JSON.parse(await readFile(join(root,dir,'EVIDENCE.json'),'utf8'));for(const f of e.files)assert.equal(sha(await load(f.path)),f.sha256,f.path);for(const f of e.inherited){assert.equal(sha(git(f.revision,f.path)),f.sha256,f.path);assert.equal(sha(await load(f.path)),f.sha256,f.path+' inherited current bytes');}
const b=JSON.parse(await load(dir+'/evidence/BROWSER-RESULTS.json'));assert.equal(b.status,'PASS');assert.equal(b.checks.length,10);for(const t of Object.values(b.transport)){assert.equal(t.blocked.length,0);assert.equal(t.errors.length,0);assert.equal(t.consoleErrors.length,0);}assert.deepEqual(b.cleanup,{browsersClosed:true,serversClosed:true,tempJournalsRemoved:true});const n=String(await load(dir+'/evidence/NODE-RESULTS.txt'));assert.match(n,/# tests 19\n/);assert.match(n,/# fail 0\n/);
const first=e.files[0],bytes=await load(first.path);assert.throws(()=>assert.equal(sha(Buffer.concat([bytes,Buffer.from('\ncorrupt')])),first.sha256));const corrupt=structuredClone(b);corrupt.checks[0].status='FAIL';assert.throws(()=>assert.ok(corrupt.checks.every(c=>c.status==='PASS')));assert.ok(b.checks.every(c=>c.status==='PASS'));
console.log(JSON.stringify({status:'PASS',runtime:rev??'current worktree',scope:e.scope,files:e.files.length,inherited:e.inherited.length,negativeControls:2,nodeTests:19,browserChecks:10,independentAcceptance:'REQUIRED_NOT_CLAIMED'},null,2));
