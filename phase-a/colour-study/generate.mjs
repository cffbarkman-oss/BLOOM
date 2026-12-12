/** Colour literals/tokens only; original source remains read-only. No dependencies. */
import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const here=dirname(fileURLToPath(import.meta.url));const source=resolve(here,'../public');
const {palettes}=JSON.parse(await readFile(join(here,'tokens.json'),'utf8'));
const css=await readFile(join(source,'study.css'),'utf8');
const artRoles={'#233a2b':'sky','#b9f46c':'moon','#3c5c35':'hill','#162e24':'foreground','#d1ec91':'stars','#dce9bd':'body','#e9edcd':'face','#607a43':'ears','#c0d393':'muzzle','#162b21':'features','#a2db54':'collar'};
const uiRoles={'#101713':'bg','#18211c':'surface','#f0f0e6':'ink','#a1aea4':'muted','#b9f46c':'accent','#ffffff1d':'edge','#111b12':'on-accent','#b9f46c12':'accent-wash','#152016':'on-accent','#151718':'bg','#202426':'surface','#c0ff70':'accent','#141b1c':'bg','#1e2929':'surface','#b3e7ab':'accent'};
export const colourRules='\n/* Colour-only overrides for fixed inline SVG presentation colours. Mixed series is neutral. */\n.chart svg stop{stop-color:var(--chart-neutral)}.chart svg>g{stroke:var(--chart-grid)}.chart svg>path:last-child{stroke:var(--chart-neutral)}\n/* Intrinsic emoji pigment is paint-only: preserve glyph/font/geometry. */\n.wordmark span,footer b{filter:grayscale(1)}\n';
const only=process.argv.find(a=>a.startsWith('--only='))?.slice(7);
if(only)assert(palettes.some(p=>p.id===only),'Unknown palette');
for(const palette of palettes.filter(p=>!only||p.id===only)){
 const dest=join(here,'variants',palette.id);await mkdir(join(dest,'art'),{recursive:true});
 for(const file of ['index.html','study.js'])await cp(join(source,file),join(dest,file));
 const replaced=css.replace(/#[0-9a-f]{3,8}\b/gi,c=>{assert(uiRoles[c],`Unknown source CSS colour ${c}`);return palette.ui[uiRoles[c]];});
 const declarations=Object.entries(palette.ui).map(([k,v])=>`--${k}:${v}`).join(';');
 // Put token values after the unchanged CSS to override the source :root defaults.
 await writeFile(join(dest,'study.css'),replaced+`\n:root{${declarations}}`+colourRules);
 for(const name of ['orchard','gallery','moon']){
  const svg=await readFile(join(source,'art',name+'.svg'),'utf8');let n=0;
  const changed=svg.replace(/#[0-9a-f]{3,8}\b/gi,c=>palette.art[artRoles[c]]||Object.values(palette.art)[(n++)%Object.values(palette.art).length]);
  assert.equal(svg.replace(/#[0-9a-f]{3,8}\b/gi,'COLOR'),changed.replace(/#[0-9a-f]{3,8}\b/gi,'COLOR'));
  await writeFile(join(dest,'art',name+'.svg'),changed);
 }
}
console.log('Generated requested colour-only variants. HTML/JS copied byte-for-byte; CSS/SVG colour substitutions only.');
