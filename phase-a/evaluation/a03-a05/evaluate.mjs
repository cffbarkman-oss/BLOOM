/** Dependency-free adversarial and timing probes. Synthetic slice only. */
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';

const here=dirname(fileURLToPath(import.meta.url));
const root=process.env.BARK_SOURCE_ROOT ? resolve(process.env.BARK_SOURCE_ROOT) : resolve(here,'../../..');
const compiler=process.env.BARK_TYPESCRIPT_COMPILER || resolve(root,'phase-a/node_modules/typescript/bin/tsc');
const temporary=await mkdtemp(join(tmpdir(),'bark-a03-a05-'));
const checks=[];const started=new Date().toISOString();
const check=(name,fn)=>{try{fn();checks.push({name,status:'passed'});}catch(error){checks.push({name,status:'failed',error:String(error)});}};
try{
  const build=spawnSync(process.execPath,[compiler,'-p',join(root,'phase-a/tsconfig.json'),'--outDir',temporary],{encoding:'utf8'});
  assert.equal(build.status,0,build.stdout+build.stderr);
  await writeFile(join(temporary,'package.json'),'{"type":"module"}\n');
  const k=await import(pathToFileURL(join(temporary,'kernel.js')));
  const now='2026-10-25T12:00:00.000Z';
  const draft=(s,id,amount,fee='0')=>({id,actor:s.account.owner,account:s.account.id,mode:s.account.mode,amount:String(amount),fee:String(fee),quoteExpires:'2026-10-25T12:01:00.000Z',policyVersion:1});
  let seed=0x5eed2026;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
  check('300 seeded multi-entry traces preserve exact conservation and replay identity',()=>{
    for(const mode of ['demo','practice','event_paper'])for(let trace=0;trace<100;trace++){
      let state=k.initial(mode);let model=1000000000n;
      for(let n=0;n<12;n++){
        const principal=BigInt(random()%50000000+1),fee=BigInt(random()%10001);
        const intent=draft(state,`t${trace}_${n}`,principal,fee);const before=JSON.stringify(state);
        const next=k.reserve(state,intent,now);assert.equal(JSON.stringify(state),before);
        model-=principal+fee;assert.equal(k.spendable(next),model);
        state=k.resume(JSON.stringify(next));
        if(n%2===0)state=k.simulateReceipt(state,intent.id);
        assert.deepEqual(k.reserve(state,intent,'2030-01-01T00:00:00.000Z'),state);
        assert.equal(k.spendable(state),model);
      }
      assert.equal(new Set(state.entries.map(x=>x.intent.id)).size,12);
    }
  });
  check('all same-id economic and authority changes reject without mutation',()=>{
    const s=k.initial();const intent=draft(s,'original',10,1);const reserved=k.reserve(s,intent,now);const before=JSON.stringify(reserved);
    for(const patch of [{amount:'11'},{fee:'2'},{actor:'other'},{account:'practice:test-account'},{mode:'practice'},{quoteExpires:'2026-10-25T12:02:00.000Z'},{policyVersion:2}]){
      assert.throws(()=>k.reserve(reserved,{...intent,...patch},now));assert.equal(JSON.stringify(reserved),before);
    }
  });
  check('cross-mode transplant, oversized costs, malformed values and corrupted journals reject',()=>{
    for(const mode of ['demo','practice','event_paper']){
      const s=k.initial(mode);const i=draft(s,'one',1);const reserved=k.reserve(s,i,now);
      for(const other of ['demo','practice','event_paper'].filter(x=>x!==mode)){
        const corrupt=structuredClone(reserved);corrupt.account=k.initial(other).account;assert.throws(()=>k.resume(JSON.stringify(corrupt)));
      }
      for(const value of ['-0','00','1.0','1e3',' 1','1 ','NaN','Infinity','9'.repeat(79),null,{},true])assert.throws(()=>k.reserve(s,{...i,amount:value},now));
      for(const cost of [{amount:'1000000000',fee:'1'},{amount:'1',fee:'1000000000'}])assert.throws(()=>k.reserve(s,{...i,...cost},now));
      for(const mutation of [x=>x.entries[0].intent.id='bad:id',x=>x.entries[0].intent.fee='-1',x=>x.entries[0].intent.extra='ignored?',x=>x.entries[0].receipt='SIMULATED:one',x=>x.entries[0].status='live',x=>x.policyVersion=0,x=>x.account.settled='01']){
        const corrupt=structuredClone(reserved);mutation(corrupt);assert.throws(()=>k.resume(JSON.stringify(corrupt)));
      }
    }
  });
  check('nonexistent calendar dates reject rather than normalize into a later quote',()=>{
    const s=k.initial();const intent=draft(s,'invalid-calendar',1);
    assert.throws(()=>k.reserve(s,{...intent,quoteExpires:'2027-02-30T12:01:00.000Z'},'2027-02-28T12:00:00.000Z'));
    assert.throws(()=>k.resume(JSON.stringify({...s,entries:[{intent:{...intent,quoteExpires:'2027-02-30T12:01:00.000Z'},status:'reserved',receipt:null}]})));
    for(const invalid of ['2026-10-25T24:00:00.000Z','2027-02-29T12:00:00.000Z','2026-10-25'])assert.throws(()=>k.reserve(s,{...intent,quoteExpires:'2028-03-01T12:00:00.000Z'},invalid));
    assert.equal(k.reserve(s,{...intent,quoteExpires:'2028-02-29T12:01:00.000Z'},'2028-02-29T12:00:00.000Z').entries.length,1);
  });
  const times=[];
  for(let run=0;run<35;run++){
    let s=k.initial();const start=performance.now();
    for(let n=0;n<100;n++)s=k.simulateReceipt(k.reserve(s,draft(s,`bench${n}`,1),now),`bench${n}`);
    k.resume(JSON.stringify(s));times.push(performance.now()-start);
  }
  const measured=times.slice(5).sort((a,b)=>a-b);
  const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
  const report={started,finished:new Date().toISOString(),status:checks.every(x=>x.status==='passed')?'passed':'failed',base_commit:spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim(),kernel_sha256:sha(await readFile(join(root,'phase-a/src/kernel.ts'))),checks,timing:{unit:'milliseconds per 100 reserve+receipt operations and one JSON resume',warmup_runs_discarded:5,measured_runs:30,p50:measured[14],p95:measured[28],min:measured[0],max:measured.at(-1),fixture_entries:100,qualification:'Single Node process on shared cloud host; no production latency budget, comparative framework ranking, device or load acceptance.'},runtime:{node:process.version,model:'unobservable',effort:'unobservable',fast:'unobservable'},new_spend_usd:0};
  await writeFile(join(here,'KERNEL-EVIDENCE.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));if(report.status!=='passed')process.exitCode=1;
}finally{await rm(temporary,{recursive:true,force:true});}
