import assert from 'node:assert/strict';import {startHarness} from './server.mjs';import {browser} from './browser.mjs';let h,b;
try{h=await startHarness();b=await browser(h.origin);await b.viewport(390,844);await b.send('Page.navigate',{url:h.origin+'/'});await b.wait('window.launchProbe?.ready');await b.settle();
 const status=()=>b.evaluate('launchProbe.renderStatus()');
 const one=()=>b.evaluate('new Promise(resolve=>savedRAF(t=>{const callback=heldFrames.shift();if(!callback)throw Error("NO_HELD_FRAME");callback(t);resolve(true)}))');
 await b.evaluate("window.savedRAF=requestAnimationFrame;window.heldFrames=[];window.requestAnimationFrame=callback=>{heldFrames.push(callback);return heldFrames.length};document.querySelector('#validate').click();true");
 await b.wait('launchProbe.snapshot().version===2');let a=await status();assert.equal(a.interactions,1);assert.equal(a.completedVersion,1);assert.equal(a.settled,false);
 await b.evaluate('window.barrierReleased=false;window.barrierWait=launchProbe.whenSettled().then(()=>barrierReleased=true);true');
 await one();assert.equal(await b.evaluate('barrierReleased'),false);await one();
 await b.wait('launchProbe.snapshot().version===3');let between=await status();assert.equal(between.interactions,1);assert.equal(between.completedVersion,2);assert.equal(between.settled,false);assert.equal(await b.evaluate('barrierReleased'),false);
 await one();assert.equal(await b.evaluate('barrierReleased'),false);await one();await b.wait('barrierReleased');const done=await status();assert.equal(done.interactions,0);assert.equal(done.completedVersion,3);assert.equal(done.settled,true);assert.equal(await b.evaluate('document.activeElement.id'),'view-title');
 console.log(JSON.stringify({compoundSave:a,compoundValidate:between,compoundComplete:done}));
 // Both generations are scheduled before either focus callback is released.
 await b.evaluate("window.oldTab=launchProbe.tab('draft');window.currentTab=launchProbe.tab('review');document.querySelector('#reset').focus();true");
 const generations=await status();assert.equal(generations.settled,false);await one();assert.equal(await b.evaluate('document.activeElement.id'),'reset');await one();assert.equal(await b.evaluate('document.activeElement.id'),'view-title');await one();assert.equal((await status()).settled,false);await one();assert.equal((await status()).settled,true);await b.evaluate('Promise.all([oldTab,currentTab])');
 await b.evaluate('window.requestAnimationFrame=savedRAF;true');assert.deepEqual(b.blocked,[]);assert.deepEqual(b.errors,[]);assert.deepEqual(b.consoleErrors,[]);console.log('Independent compound barrier spans both HTTP/render completions; stale focus generation cannot move focus or settle latest render: PASS');
}finally{await b?.close();await h?.close();}
