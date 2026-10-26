import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {startWorkspace, parseArguments} from './launcher.mjs';
import {startHarness} from './interface/server.mjs';

async function withDirectory(run) {
  const directory = await mkdtemp(join(tmpdir(), 'bark-workspace-check-'));
  try { await run(directory); } finally { await rm(directory, {recursive: true, force: true}); }
}
const getState = async handle => (await fetch(handle.origin + '/api/state',
  {headers: {'X-Bark-Fixture-Token': handle.token}})).json();

test('one launcher starts isolated creator/order studies, closes both and preserves restart state', () => withDirectory(async directory => {
  let workspace = await startWorkspace({directory});
  const origins = workspace.origins;
  try {
    assert.notEqual(origins.creator, origins.orders);
    assert.equal(origins.charts, null);
    assert.equal(origins.beneficiaries, null);
    assert.equal(origins.studio, null);
    assert.equal((await fetch(origins.creator)).status, 200);
    assert.equal((await fetch(origins.orders)).status, 200);
    const before = await getState(workspace.creator);
    const response = await fetch(origins.creator + '/api/action', {method: 'POST',
      headers: {'Content-Type': 'application/json', Origin: origins.creator, 'X-Bark-Fixture-Token': workspace.creator.token},
      body: JSON.stringify({requestId: 'launcher-check-1', expectedVersion: before.version,
        action: 'trader.review', payload: {tokenId: 'mock-orchard', side: 'buy', amount: '1'}})});
    assert.equal(response.status, 200);
    await workspace.close();
    await workspace.close();
    await assert.rejects(fetch(origins.creator));
    await assert.rejects(fetch(origins.orders));
    workspace = await startWorkspace({directory});
    assert.equal((await getState(workspace.creator)).version, before.version + 1);
    assert.equal((await getState(workspace.creator)).trader.quote.amount, '1');
    assert.equal((await getState(workspace.orders)).version, 1);
  } finally { await workspace.close(); }
}));

test('unadmitted optional renderer fails startup and releases already opened journals', () => withDirectory(async directory => {
  const wrong = join(directory, 'wrong.js'); await writeFile(wrong, 'not admitted');
  await assert.rejects(startWorkspace({directory, chartBundle: wrong}), /HASH_MISMATCH/);
  const workspace = await startWorkspace({directory});
  await workspace.close();
}));

test('corrupt order journal remains intact and failed startup releases creator writer', () => withDirectory(async directory => {
  const first = await startWorkspace({directory}); await first.close();
  const orderLog = join(directory, 'order-study', 'events.ndjson');
  await writeFile(orderLog, 'damaged');
  await assert.rejects(startWorkspace({directory}), /TORN_TAIL/);
  assert.equal(await readFile(orderLog, 'utf8'), 'damaged');
  const creator = await startHarness({directory: join(directory, 'creator-study')});
  await creator.close();
}));

test('directory and CLI inputs are explicit; unknown switches do not start services', async () => {
  for (const directory of [undefined, '', 'relative', '/tmp/../tmp/study']) {
    await assert.rejects(startWorkspace({directory}), /ABSOLUTE/);
  }
  for (const args of [[], ['--directory'], ['--other', '/tmp/study'], ['--directory', '/tmp/study', '--install', 'yes']]) {
    assert.throws(() => parseArguments(args), /USAGE/);
  }
  assert.deepEqual(parseArguments(['--directory', '/tmp/study']), {directory: '/tmp/study'});
});

test('opt-in previews retain separate origins, tokens, read-only backing and joint cleanup', () => withDirectory(async directory => {
  const workspace = await startWorkspace({directory, includePreviews: true});
  const origins = Object.values(workspace.origins).filter(Boolean);
  try {
    assert.equal(new Set(origins).size, 4);
    for (const origin of origins) assert.equal((await fetch(origin)).status, 200);
    const data = await (await fetch(workspace.beneficiaries.origin + '/api/study')).json();
    assert.equal(data.label, 'READ_ONLY_SYNTHETIC_STUDY_NO_FINANCIAL_AUTHORITY');
    assert.equal((await fetch(workspace.beneficiaries.origin + '/api/action', {method:'POST'})).status, 405);
    const initial = await (await fetch(workspace.studio.origin + '/api/initial', {
      headers:{'X-Bark-Fixture-Token':workspace.studio.token}
    })).json();
    assert.ok(initial.appearance);
    assert.equal((await fetch(workspace.creator.origin + '/api/state', {
      headers:{'X-Bark-Fixture-Token':workspace.studio.token}
    })).status, 403);
    assert.equal((await fetch(workspace.studio.origin + '/api/initial', {
      headers:{'X-Bark-Fixture-Token':workspace.creator.token}
    })).status, 403);
  } finally { await workspace.close(); }
  for (const origin of origins) await assert.rejects(fetch(origin));
}));

test('preview option is explicit, unique and does not weaken the reviewed chart gate', () => withDirectory(async directory => {
  assert.deepEqual(parseArguments(['--directory','/tmp/study','--include-previews']), {directory:'/tmp/study',includePreviews:true});
  for (const tail of [['--include-previews','--include-previews'],['--include-previews','true'],['--chart-bundle'],['--chart-bundle','--include-previews']]) {
    assert.throws(() => parseArguments(['--directory','/tmp/study',...tail]), /USAGE/);
  }
  assert.deepEqual(parseArguments(['--directory','/tmp/study','--include-previews','--chart-bundle','/tmp/reviewed.js']),
    {directory:'/tmp/study',includePreviews:true,chartBundle:'/tmp/reviewed.js'});
  await assert.rejects(startWorkspace({directory,includePreviews:'true'}), /PREVIEW_BOOLEAN/);
  const wrong = join(directory, 'wrong-preview-renderer.js'); await writeFile(wrong, 'not admitted');
  await assert.rejects(startWorkspace({directory,includePreviews:true,chartBundle:wrong}), /HASH_MISMATCH/);
  const reopened = await startWorkspace({directory,includePreviews:true});
  await reopened.close();
}));

const bundle='/workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist/lightweight-charts.standalone.production.js';
const header=handle=>({'X-Bark-Fixture-Token':handle.token});
test('companion index lists only started isolated handles, never tokens or shared contexts',()=>withDirectory(async directory=>{
 const w=await startWorkspace({directory,includeCompanions:true,includePreviews:true});
 const origins=Object.values(w.origins).filter(Boolean);
 try{
  assert.equal(origins.length,12);assert.equal(new Set(origins).size,12);
  const r=await fetch(w.index.origin+'/api/index'),data=await r.json();
  assert.equal(r.headers.get('referrer-policy'),'no-referrer');
  assert.deepEqual(data.studies.map(s=>s.id),['creator','orders','beneficiaries','studio','community','notifications','progression','wallet','boost','cash','assistance']);
  assert.deepEqual(new Set(data.studies.map(s=>s.href)),new Set(origins.filter(o=>o!==w.index.origin).map(o=>o+'/')));
  assert.match(data.studies.find(s=>s.id==='assistance').scope,/no AI model/);assert.match(data.studies.find(s=>s.id==='studio').context,/Stateless/);
  const protectedHandles=[w.creator,w.orders,w.studio,...['community','notifications','wallet','boost','assistance'].map(k=>w.companions[k])];
  assert.equal(new Set(protectedHandles.map(h=>h.token)).size,protectedHandles.length);
  for(const h of protectedHandles)assert.ok(!JSON.stringify(data).includes(h.token));
  for(const [h,path] of [[w.creator,'/api/state'],[w.orders,'/api/state'],[w.studio,'/api/initial'],[w.companions.community,'/api/view'],[w.companions.notifications,'/api/view'],[w.companions.wallet,'/api/view'],[w.companions.boost,'/api/view'],[w.companions.assistance,'/api/initial']]){
   assert.equal((await fetch(h.origin+path,{headers:header(h)})).status,200,path);
   const other=protectedHandles.find(x=>x!==h);assert.equal((await fetch(h.origin+path,{headers:header(other)})).status,403,path);
  }
  assert.equal((await fetch(w.index.origin+'/api/index',{method:'POST'})).status,405);
  assert.equal((await fetch(w.index.origin+'/api/index?url=https://example.com')).status,404);
  assert.equal((await fetch(w.index.origin+'/proxy')).status,404);
 }finally{await Promise.all([w.close(),w.close()]);}
 for(const origin of origins)await assert.rejects(fetch(origin));
}));

test('companion durable histories survive restart separately and optional previews remain absent',()=>withDirectory(async directory=>{
 let w=await startWorkspace({directory,includeCompanions:true});let oldTokens;
 try{
  const initial=await getState(w.creator),r=await fetch(w.creator.origin+'/api/action',{method:'POST',headers:{...header(w.creator),Origin:w.creator.origin,'Content-Type':'application/json'},body:JSON.stringify({requestId:'companion-creator-1',expectedVersion:initial.version,action:'trader.review',payload:{tokenId:'mock-orchard',side:'buy',amount:'1'}})});assert.equal(r.status,200);
  const community=w.companions.community,cv=await(await fetch(community.origin+'/api/view',{headers:header(community)})).json();
  const post=await fetch(community.origin+'/api/action',{method:'POST',headers:{...header(community),'X-Bark-Study-Actor':'mock-visitor',Origin:community.origin,'Content-Type':'application/json'},body:JSON.stringify({requestId:'companion-post-1',expectedVersion:cv.version,actorId:'mock-visitor',roleEpoch:cv.roleEpoch,action:'post',payload:{kind:'discussion',text:'Fictional isolated companion record.'}})});assert.equal(post.status,200,await post.text());
  oldTokens=[w.creator.token,community.token];await w.close();
  w=await startWorkspace({directory,includeCompanions:true});
  assert.equal((await getState(w.creator)).trader.quote.amount,'1');assert.equal((await getState(w.orders)).version,1);
  const after=await(await fetch(w.companions.community.origin+'/api/view',{headers:header(w.companions.community)})).json();assert.ok(JSON.stringify(after).includes('Fictional isolated companion record.'));
  assert.notEqual(w.creator.token,oldTokens[0]);assert.notEqual(w.companions.community.token,oldTokens[1]);
  const data=await(await fetch(w.index.origin+'/api/index')).json();assert.equal(data.studies.length,9);assert.ok(!data.studies.some(s=>['charts','studio','beneficiaries'].includes(s.id)));
 }finally{await w.close();}
}));

test('late renderer failure closes every companion listener and retains durable files',()=>withDirectory(async directory=>{
 const wrong=join(directory,'wrong.js');await writeFile(wrong,'not admitted');const listening=[],original=http.Server.prototype.listen;
 http.Server.prototype.listen=function(...args){listening.push(this);return original.apply(this,args);};
 try{await assert.rejects(startWorkspace({directory,includeCompanions:true,includePreviews:true,chartBundle:wrong}),/HASH_MISMATCH/);}finally{http.Server.prototype.listen=original;}
 assert.equal(listening.length,11);for(const server of listening)assert.equal(server.listening,false);
 for(const name of ['creator-study','order-study','community-study','notification-study','wallet-boundary-study','boost-study'])assert.ok((await readFile(join(directory,name,'manifest.json'),'utf8')).length);
 const reopened=await startWorkspace({directory,includeCompanions:true});await reopened.close();
}));

test('explicit companion mode retains the exact admitted renderer gate',()=>withDirectory(async directory=>{
 assert.deepEqual(parseArguments(['--directory','/tmp/study','--include-companions','--include-previews']),{directory:'/tmp/study',includeCompanions:true,includePreviews:true});
 for(const tail of [['--include-companions','--include-companions'],['--include-companions','true']])assert.throws(()=>parseArguments(['--directory','/tmp/study',...tail]),/USAGE/);
 await assert.rejects(startWorkspace({directory,includeCompanions:'true'}),/COMPANION_BOOLEAN/);
 const w=await startWorkspace({directory,includeCompanions:true,chartBundle:bundle});
 try{const data=await(await fetch(w.index.origin+'/api/index')).json();assert.equal(data.studies.length,10);assert.equal(data.studies.find(s=>s.id==='charts').href,w.charts.origin+'/');assert.equal((await fetch(w.charts.origin)).status,200);}finally{await w.close();}
}));

for(const signal of ['SIGINT','SIGTERM'])test('CLI '+signal+' jointly stops companion listeners and keeps restart data',()=>withDirectory(async directory=>{
 const child=spawn(process.execPath,['phase-a/launchpad/overnight/launcher.mjs','--directory',directory,'--include-companions'],{stdio:['ignore','pipe','pipe']});let output='',stderr='';child.stderr.on('data',d=>stderr+=d);const exited=once(child,'exit');let timer;
 try{
  const row=await Promise.race([new Promise((ok,no)=>{child.stdout.on('data',d=>{output+=d;if(output.includes('\n')){try{ok(JSON.parse(output.split('\n')[0]));}catch(e){no(e);}}});child.once('exit',()=>no(Error('Early exit '+stderr)));}),new Promise((_,no)=>{timer=setTimeout(()=>no(Error('CLI startup timeout '+stderr)),10000);})]);clearTimeout(timer);
  child.kill(signal);const [code]=await exited;assert.equal(code,0,stderr);
  for(const value of Object.values(row))if(typeof value==='string'&&value.startsWith('http://127.0.0.1:'))await assert.rejects(fetch(value));
  const reopened=await startWorkspace({directory,includeCompanions:true});await reopened.close();
 }finally{clearTimeout(timer);if(child.exitCode===null){child.kill('SIGKILL');await exited;}}
}));

// Only the actual started handles are admitted; this adds no shared account or proxy.
test('project readers receive exact started loopback destinations, while absent renderer stays disconnected',()=>withDirectory(async directory=>{
 const without=await startWorkspace({directory});try{assert.equal((await getState(without.creator)).relatedChartStudy,null);}finally{await without.close();}
 const withChart=await startWorkspace({directory,chartBundle:bundle});try{
  const creator=await getState(withChart.creator),navigation=await(await fetch(withChart.charts.origin+'/project-navigation.json')).json();
  assert.equal(creator.relatedChartStudy.kind,'chart');assert.equal(creator.relatedChartStudy.href,withChart.charts.origin+'/');
  assert.equal(navigation.relatedOrdersStudy.kind,'orders');assert.equal(navigation.relatedOrdersStudy.href,withChart.orders.origin+'/');
  assert.notEqual(withChart.charts.origin,withChart.orders.origin);assert.ok(withChart.creator.audit.every(row=>row.method==='GET'));assert.ok(withChart.orders.audit.every(row=>row.method==='GET'));
 }finally{await withChart.close();}
}));


test('project community receives only actually started companion; no shared journal or role',()=>withDirectory(async directory=>{
 const disconnected=await startWorkspace({directory});try{assert.equal((await getState(disconnected.creator)).relatedCommunityStudy,null);}finally{await disconnected.close();}
 const started=await startWorkspace({directory,includeCompanions:true});try{
  const view=await getState(started.creator),community=started.companions.community;
  assert.equal(view.relatedCommunityStudy.kind,'community');assert.equal(view.relatedCommunityStudy.href,community.origin+'/');
  assert.notEqual(started.creator.origin,community.origin);assert.notEqual(started.creator.token,community.token);
  assert.ok(!JSON.stringify(view.relatedCommunityStudy).includes(community.token));
  assert.ok(!JSON.stringify(view.relatedCommunityStudy).includes('mock-creator'));
  assert.ok(started.creator.audit.every(row=>row.method==='GET'));assert.ok(community.audit.every(row=>row.method==='GET'));
 }finally{await started.close();}
}));


test('creator studio entry receives only started optional preview without journal or context transfer',()=>withDirectory(async directory=>{
 const absent=await startWorkspace({directory});try{assert.equal((await getState(absent.creator)).relatedStudioStudy,null);}finally{await absent.close();}
 const started=await startWorkspace({directory,includePreviews:true});try{
  const state=await getState(started.creator);assert.equal(state.relatedStudioStudy.kind,'studio');assert.equal(state.relatedStudioStudy.href,started.studio.origin+'/');
  assert.notEqual(started.creator.origin,started.studio.origin);assert.notEqual(started.creator.token,started.studio.token);
  assert.ok(!JSON.stringify(state.relatedStudioStudy).includes(started.studio.token));assert.equal(new URL(state.relatedStudioStudy.href).search,'');assert.equal(new URL(state.relatedStudioStudy.href).hash,'');
  assert.ok(started.creator.audit.every(row=>row.method==='GET'));
 }finally{await started.close();}
}));
