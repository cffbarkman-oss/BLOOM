/** Existing root computed-text contrast math, with full samples retained for before/after evidence. */
export const contrastProbe=()=>{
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
 }return {samples:checked,checked:checked.length,failures:checked.filter(x=>!x.pass),skipped,scope:'Computed visible DOM text over solid ancestor backgrounds only; no certification, form-control placeholders, canvas text, images or translucent group paint analysis.'};
};
