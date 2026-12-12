/** Regression for N10 identity preservation while scrolling in-page sections. */
import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {browser} from '../../ui/browser.mjs';import {startHarness} from './server.mjs';
const directory=await mkdtemp(join(tmpdir(),'bark-discovery-route-'));let h,b;const checks=[];
try{
 h=await startHarness({directory});b=await browser(h.origin);await b.viewport(390,844);
 for(const network of ['mock-solana','unsupported'])for(const target of ['discovery-controls','project-context','wallet-context']){
  const hash='#project=mock-orchard-echo&network='+network;
  await b.send('Page.navigate',{url:h.origin+'/'+hash});await b.wait(`window.studyProbe?.ready&&document.querySelector('#project-context')?.textContent.includes(${JSON.stringify(network==='mock-solana'?'Orchard Echo':'Identity unavailable')})`);
  await b.evaluate(`document.querySelector('a[href="#${target}"]').click()`);
  assert.equal(await b.evaluate('location.hash'),hash);assert.equal(await b.evaluate('document.activeElement.id'),target);
  await b.evaluate('window.routeReloadMarker=true');await b.send('Page.reload');await b.wait('window.routeReloadMarker!==true&&window.studyProbe?.ready');
  assert.equal(await b.evaluate('location.hash'),hash);
  assert.ok(await b.evaluate(`document.querySelector('#project-context').textContent.includes(${JSON.stringify(network==='mock-solana'?'Orchard Echo':'Identity unavailable')})`));
  assert.equal(await b.evaluate('Boolean(document.querySelector("#trade-form"))'),false);
  checks.push({network,section:target,status:'PASS',meaning:'Scroll/focus preserves exact identity; reload never enables a different tradable fixture'});
 }
 assert.equal(b.errors.length,0);assert.equal(b.consoleErrors.length,0);assert.equal(b.blocked.length,0);
 console.log(JSON.stringify({status:'PASS',scope:'N10_SECTION_ROUTE_REGRESSION',checks},null,2));
}finally{await b?.close();await h?.close();await rm(directory,{recursive:true,force:true});}
