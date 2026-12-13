/** Temporary literal-loopback test harness, not an application service. */
import http from 'node:http';import {randomBytes,timingSafeEqual,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';import {fileURLToPath,pathToFileURL} from 'node:url';import {resolve,dirname} from 'node:path';
import {newSession,apply,view} from './session.mjs';
const here=dirname(fileURLToPath(import.meta.url));
export async function startHarness(){
 const evidence=JSON.parse(await readFile(resolve(here,'EVIDENCE.json'),'utf8'));for(const source of evidence.sources.filter(s=>s.role==='core'))if(createHash('sha256').update(await readFile(resolve(here,'../../..',source.path))).digest('hex')!==source.sha256)throw Error('PINNED_CORE_SOURCE_CHANGED');if(createHash('sha256').update(await readFile(resolve(here,'../../src/kernel.ts'))).digest('hex')!=='4830b32d834780b4861470d1ff2ca9670b43521829ddd15c4ee27a4eca2b309a')throw Error('PINNED_KERNEL_CHANGED');
 let session=newSession();const token=randomBytes(24).toString('hex'),audit=[];let origin;
 const csp="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";
 const files=new Map();for(const [url,file,type] of [['/','index.html','text/html'],['/app.js','app.js','text/javascript'],['/style.css','style.css','text/css'],['/orchard.svg','../../workspace-study/src/orchard.svg','image/svg+xml']])files.set(url,{data:await readFile(resolve(here,file)),type});
 files.set('/favicon.ico',files.get('/orchard.svg'));
 const server=http.createServer(async(req,res)=>{
  const entry={method:req.method,path:req.url,status:null};audit.push(entry);
  const send=(status,value,type='application/json')=>{entry.status=status;res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(type==='application/json'?JSON.stringify(value):value);};
  try{
   if(req.headers.host!==origin.slice(7))return send(403,{error:'LITERAL_LOOPBACK_HOST_REQUIRED'});
   if(req.url?.includes('?')||(!files.has(req.url)&&req.url!=='/api/session'))return send(404,{error:'PATH_NOT_ALLOWED'});
   if(req.headers.origin&&req.headers.origin!==origin)return send(403,{error:'ORIGIN_NOT_ALLOWED'});
   if(req.headers['sec-fetch-site']==='cross-site')return send(403,{error:'CROSS_SITE_DENIED'});
   if(req.headers.cookie||req.headers.authorization)return send(403,{error:'NO_CREDENTIALS'});
   if(files.has(req.url)){if(req.method!=='GET')return send(405,{error:'METHOD_NOT_ALLOWED'});const f=files.get(req.url);return send(200,req.url==='/'?f.data.toString().replace('__REQUEST_TOKEN__',token):f.data,f.type);}
   const supplied=req.headers['x-bark-fixture-token'];if(typeof supplied!=='string'||supplied.length!==token.length||!timingSafeEqual(Buffer.from(supplied),Buffer.from(token)))return send(403,{error:'FIXTURE_REQUEST_TOKEN_REQUIRED'});
   if(req.method==='GET')return send(200,view(session));
   if(req.method!=='POST')return send(405,{error:'METHOD_NOT_ALLOWED'});
   if(req.headers.origin!==origin)return send(403,{error:'EXPLICIT_LOCAL_ORIGIN_REQUIRED'});
   if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON_ONLY'});
   if(req.headers['content-length']&&(!/^\d+$/.test(req.headers['content-length'])||Number(req.headers['content-length'])>32768)){req.resume();return send(413,{error:'BOUNDED_JSON_BODY_REQUIRED'});}
   let bytes=0;const chunks=[];for await(const chunk of req){bytes+=chunk.length;if(bytes>32768){send(413,{error:'BOUNDED_JSON_BODY_REQUIRED'});req.destroy();return;}chunks.push(chunk);}
   let request;try{request=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return send(400,{error:'VALID_JSON_REQUIRED'});}
   try{session=apply(session,request);}catch(error){return send(409,{error:error.message,version:session.version});}
   return send(200,view(session));
  }catch(error){if(!res.headersSent)send(400,{error:'LOCAL_TRANSPORT_REJECTED'});else res.destroy();}
 });
 server.requestTimeout=5000;server.headersTimeout=5000;server.maxRequestsPerSocket=100;
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});origin='http://127.0.0.1:'+server.address().port;
 return {origin,token,audit,server,addFile:(path,data,type)=>{if(!/^\/[a-z0-9.-]+$/.test(path)||files.has(path)||path==='/api/session')throw Error('OWNED_STATIC_PREVIEW_PATH_ONLY');files.set(path,{data,type});},close:async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const h=await startHarness();console.log('Temporary SYNTHETIC UI: '+h.origin+' (no funds/network/provider)');const timer=setTimeout(()=>h.close(),15*60*1000);const close=async()=>{clearTimeout(timer);await h.close();};process.once('SIGTERM',close);process.once('SIGINT',close);}
