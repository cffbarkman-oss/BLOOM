// node test reporter: one line per finished test file
export default async function* r(source){ const t={}; 
 for await (const e of source){ const f=e.data?.file; 
  if((e.type==='test:pass'||e.type==='test:fail')&&e.data.nesting===0&&f){ t[f]??={n:0,ms:0,fail:0}; t[f].n++; t[f].ms+=e.data.details?.duration_ms??0; if(e.type==='test:fail')t[f].fail++; }
  if(e.type==='test:summary'&&f){ yield JSON.stringify({file:f,wall:e.data.duration_ms,counts:e.data.counts,...t[f]})+'\n'; } } }
