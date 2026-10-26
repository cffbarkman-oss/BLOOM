import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve,dirname} from 'node:path';import {pathToFileURL,fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';
import {openJournal} from '../journal/index.mjs';import {startHarness} from './server.mjs';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../../..');
test('real prior N02 journal with pending trade replays unchanged and saves discovery preferences',async()=>{
 const prior='16b7db28fa4d37d01100e917f4a19ab93e75e2bb',modelPath='phase-a/launchpad/overnight/interface/model.mjs';
 let source=execFileSync('git',['show',prior+':'+modelPath],{cwd:root,encoding:'utf8'});
 source=source.replace(/from '([^']+)'/g,(_,name)=>`from '${pathToFileURL(resolve(here,name)).href}'`);
 const legacy=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const directory=await mkdtemp(join(tmpdir(),'bark-discovery-replay-'));let j,h;
 try{
  j=await openJournal({directory,initialState:legacy.newAppState(),reduce:legacy.reduceApp});let state=j.getState();
  for(const [requestId,action,payload] of [['old-review','trader.review',{tokenId:'mock-orchard',side:'buy',amount:'10'}]])state=(await j.dispatch({requestId,expectedVersion:state.version,action,payload})).state;
  state=(await j.dispatch({requestId:'old-submit',expectedVersion:state.version,action:'trader.submit',payload:{quoteDigest:state.trader.quote.integrity,confirm:true}})).state;
  state=(await j.dispatch({requestId:'old-unknown',expectedVersion:state.version,action:'trader.unknown',payload:{}})).state;
  const before=JSON.stringify({creator:state.creator,trader:state.trader});await j.close();j=null;
  h=await startHarness({directory});let current=await(await fetch(h.origin+'/api/state',{headers:{'X-Bark-Fixture-Token':h.token}})).json();assert.equal(current.trader.pending.status,'OUTCOME_UNKNOWN');
  const response=await fetch(h.origin+'/api/action',{method:'POST',headers:{Origin:h.origin,'X-Bark-Fixture-Token':h.token,'Content-Type':'application/json'},body:JSON.stringify({requestId:'new-filters',expectedVersion:current.version,action:'discovery.preferences',payload:{markets:['direct'],evidenceTypes:['warning'],requirePrice:true,unknownHandling:'exclude'}})});assert.equal(response.status,200);
  assert.equal(JSON.stringify({creator:h.journal.getState().creator,trader:h.journal.getState().trader}),before);await h.close();h=await startHarness({directory});current=await(await fetch(h.origin+'/api/state',{headers:{'X-Bark-Fixture-Token':h.token}})).json();assert.deepEqual(current.discovery.preferences.markets,['direct']);assert.equal(current.trader.pending.status,'OUTCOME_UNKNOWN');assert.equal(JSON.stringify({creator:h.journal.getState().creator,trader:h.journal.getState().trader}),before);
 }finally{await j?.close();await h?.close();await rm(directory,{recursive:true,force:true});}
});
