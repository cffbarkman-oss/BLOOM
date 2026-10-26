import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=resolve(new URL('../../../..',import.meta.url).pathname);
const load=p=>import(pathToFileURL(join(root,p)).href);
const {browser}=await load('phase-a/launchpad/ui/browser.mjs');
const cases=[['interface','startHarness','window.studyProbe?.ready']];
const probe=()=>{
 const rgba=s=>{const v=s.match(/[\d.]+/g)?.map(Number);return v?.length>=3?[...v.slice(0,3),v[3]??1]:null;};
 const blend=(a,b)=>a.slice(0,3).map((x,i)=>x*a[3]+b[i]*(1-a[3]));
 const lum=c=>c.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);
 const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT),checked=[],skipped=[];
 for(let n; n=walker.nextNode();){const e=n.parentElement,text=n.textContent.trim();if(!text||!e||e.closest('script,style,button:disabled,[hidden]'))continue;const rect=document.createRange();rect.selectNodeContents(n);if(![...rect.getClientRects()].some(r=>r.width>0&&r.height>0))continue;
  const chain=[];for(let a=e;a;a=a.parentElement)chain.unshift(a);if(chain.some(a=>Number(getComputedStyle(a).opacity)!==1||getComputedStyle(a).backgroundImage!=='none')){skipped.push({text:text.slice(0,90),reason:'opacity or background-image requires separate paint analysis'});continue;}
  let bg=[255,255,255];for(const a of chain){const c=rgba(getComputedStyle(a).backgroundColor);if(c)bg=blend(c,bg);}
  const cs=getComputedStyle(e),fg=rgba(cs.color);if(!fg)continue;const foreground=blend(fg,bg),ratio=contrast(foreground,bg),large=parseFloat(cs.fontSize)>=24||(parseFloat(cs.fontSize)>=18.667&&Number(cs.fontWeight)>=700),threshold=large?3:4.5;
  checked.push({text:text.slice(0,90),element:e.tagName.toLowerCase(),class:e.className,foreground:cs.color,background:bg.map(x=>+x.toFixed(3)),fontSize:cs.fontSize,fontWeight:cs.fontWeight,ratio:+ratio.toFixed(4),threshold,pass:ratio>=threshold});
 }return {checked:checked.length,failures:checked.filter(x=>!x.pass),skipped,scope:'Computed visible DOM text over solid ancestor backgrounds only; no certification, form-control placeholders, canvas text, images or translucent group paint analysis.'};
};
const results=[];
for(const [folder,start,ready]of cases){let h,b;const directory=await mkdtemp(join(tmpdir(),'bark-contrast-'));try{const m=await load('phase-a/launchpad/overnight/'+folder+'/server.mjs');h=await m[start]({directory});b=await browser(h.origin);await b.send('Page.navigate',{url:h.origin});await b.wait(ready);
 const record=async state=>results.push({folder,state,...await b.evaluate('('+probe.toString()+')()'),externalRequests:[...b.blocked],errors:[...b.errors],consoleErrors:[...b.consoleErrors]});
 await record('initial');
 if(process.argv.includes('--interface-states')){
  for(const lane of ['explore','activity','positions']){await b.evaluate(`studyProbe.lane(${JSON.stringify(lane)})`);await record(lane+'-initial');}
  await b.evaluate('studyProbe.lane("studio");document.querySelector("#creator-form").requestSubmit();');await b.evaluate('studyProbe.whenSettled()');
  await b.evaluate('document.getElementById("creator-review").click()');await b.evaluate('studyProbe.whenSettled()');await record('creator-reviewed');
  await b.evaluate('document.getElementById("creator-consent").click();document.getElementById("creator-plan").click()');await b.evaluate('studyProbe.whenSettled()');await record('creator-planned');
  await b.evaluate('document.getElementById("appearance-open").click()');await record('appearance-dialog-unreviewed');
  const {exportAppearance}=await load('phase-a/launchpad/overnight/creator-studio/model.mjs'),{defaultAppearance}=await load('phase-a/launchpad/overnight/creator-studio/appearance.mjs'),file=join(directory,'appearance.json');await writeFile(file,JSON.stringify(exportAppearance({path:'curve',appearance:{...defaultAppearance(),displayName:'Synthetic reviewed appearance'}})));const doc=await b.send('DOM.getDocument'),input=await b.send('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#appearance-file'});await b.send('DOM.setFileInputFiles',{nodeId:input.nodeId,files:[file]});await b.wait('appearanceProbe.ready');await b.evaluate('studyProbe.whenSettled()');await record('appearance-reviewed-display');

 }
}finally{await b?.close();await h?.close();await rm(directory,{recursive:true,force:true});}}
const result={type:'N32_REUSED_ROOT_RENDERED_TEXT_CONTRAST_PROBE',faint:'#96919b',results};assert.ok(results.every(r=>r.failures.length===0),'Rendered contrast failures remain');if(process.argv.includes('--capture'))await writeFile(join(root,'phase-a/launchpad/overnight/interface/CREATOR-APPEARANCE-CONTRAST-CHECKS.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
