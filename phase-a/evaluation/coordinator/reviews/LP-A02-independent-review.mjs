import assert from 'node:assert/strict';
import http from 'node:http';
import {newSession,apply,view} from './phase-a/launchpad/ui/session.mjs';
import {startHarness} from './phase-a/launchpad/ui/server.mjs';
import {digest} from './phase-a/launchpad/local/primitives.mjs';
const act=(s,action,payload={})=>apply(s,{action,version:s.version,payload});
const intent=c=>({command:c.command,commandDigest:c.commandDigest});
function plan(){let s=act(act(newSession(),'validate'),'review');return act(s,'plan',{reviewDigest:s.review.integrity,configurationDigest:s.validated.configurationDigest,acceptMockOnly:true});}
let s=act(act(newSession(),'validate'),'review');
for(const p of [{reviewDigest:s.review.integrity,configurationDigest:s.validated.configurationDigest,acceptMockOnly:false},{reviewDigest:s.review.integrity,configurationDigest:'0'.repeat(64),acceptMockOnly:true},{reviewDigest:s.review.integrity,configurationDigest:s.validated.configurationDigest,acceptMockOnly:true,actorId:'mock-intruder'}]) assert.throws(()=>act(s,'plan',p));
s=plan();let original=structuredClone(s);const c=intent(view(s).commands.MOCK_CONFIRMED);
for(const change of [{...c,commandDigest:'0'.repeat(64)},{command:{...c.command,costUnits:'2'},commandDigest:digest({...c.command,costUnits:'2'})},{command:{...c.command,payload:{recipientId:'mock-other'}},commandDigest:digest({...c.command,payload:{recipientId:'mock-other'}})}]) assert.throws(()=>act(s,'step',change));
assert.deepEqual(s,original);
const unknown=intent(view(s).commands.MOCK_UNKNOWN);s=act(s,'step',unknown);const pending=structuredClone(s.state),cost=s.state.snapshot.reservedUnknownCostUnits;
s=act(s,'scenario',{expired:true,revoked:false});
s=act(s,'replay',unknown);assert.deepEqual(s.state,pending);
s=act(s,'scenario',{expired:true,revoked:true});assert.throws(()=>act(s,'replay',unknown),/CHANGED_OR_REVOKED_REPLAY_PERMISSION/);
const result=intent(view(s).recovery.MOCK_CONFIRMED),bad={...result.command,pendingCommandId:'mock-other'};
assert.throws(()=>act(s,'reconcile',{command:bad,commandDigest:digest(bad)}));
s=act(s,'reconcile',result);assert.equal(s.state.snapshot.spentCostUnits,cost);assert.equal(s.state.snapshot.reservedUnknownCostUnits,'0');assert.equal(view(s).commands.MOCK_CONFIRMED.enabled,false);assert.throws(()=>act(s,'step',intent(view(s).commands.MOCK_CONFIRMED)),/EXPIRED_CHANGED_OR_REVOKED/);
console.log('Independent consent/extra-field/command tamper, immutable denial, expired historical replay, revoked replay denial, correlated expired+revoked reconciliation and no fresh authority: PASS');
const h=await startHarness();
try {
 const headers={'X-Bark-Fixture-Token':h.token,'Content-Type':'application/json',Origin:h.origin};
 const get=()=>fetch(h.origin+'/api/session',{headers:{'X-Bark-Fixture-Token':h.token}}).then(r=>r.json());
 const before=await get();const body=JSON.stringify({action:'validate',version:before.version,payload:{}});
 const pair=await Promise.all([1,2].map(()=>fetch(h.origin+'/api/session',{method:'POST',headers,body})));
 assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);await Promise.all(pair.map(r=>r.text()));
 const after=await get();assert.equal(after.version,before.version+1);
 const raw=(path,extra={},method='GET',chunks=[])=>new Promise((ok,no)=>{const req=http.request(h.origin,{method,path,headers:{...headers,...extra}},res=>{let data='';res.on('data',b=>data+=b);res.on('end',()=>ok({status:res.statusCode,data}));});req.on('error',no);for(const c of chunks)req.write(c);req.end();});
 for(const [path,extra,status] of [['/api/session',{Host:'localhost:'+h.server.address().port},403],['/api/session',{'Sec-Fetch-Site':'cross-site'},403],['http://127.0.0.1:'+h.server.address().port+'/api/session',{},404],['/%61pi/session',{},404],['/app.js/../api/session',{},404],['//api/session',{},404],['/api/session#fragment',{},404]]) assert.equal((await raw(path,extra)).status,status);
 assert.equal((await raw('/app.js',{},'HEAD')).status,405);
 try{const over=await raw('/api/session',{'Transfer-Encoding':'chunked'},'POST',['x'.repeat(16000),'x'.repeat(16769)]);assert.equal(over.status,413);}catch(e){assert.equal(e.code,'ECONNRESET');}
 assert.deepEqual(await get(),after);
 console.log('Independent concurrent same-revision CAS (one200/one409), literalHost/cross-site/absolute+encoded+rawpaths/assetmethod/chunked bound controls and unchanged rejected state: PASS');
}finally{await h.close();}
assert.equal(h.server.listening,false);console.log('Temporary harness cleanup: PASS');
