/** Temporary synthetic preview service. No persistent state or publication endpoint. */
import http from 'node:http';import {randomBytes,timingSafeEqual} from 'node:crypto';import {readFile} from 'node:fs/promises';import {resolve,dirname} from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import {initialPreview,preview,exportAppearance} from './model.mjs';
const here=dirname(fileURLToPath(import.meta.url));
export async function startStudioHarness(){
 const token=randomBytes(24).toString('hex'),files=new Map(),audit=[];let origin,closed=false;
 for(const [url,file,type] of [['/','index.html','text/html'],['/app.js','app.js','text/javascript'],['/appearance.mjs','appearance.mjs','text/javascript'],['/style.css','style.css','text/css'],['/orchard.svg','../../../workspace-study/src/orchard.svg','image/svg+xml']])files.set(url,{bytes:await readFile(resolve(here,file)),type});
 const server=http.createServer(async(req,res)=>{
  const row={method:req.method,path:req.url,status:null};audit.push(row);const send=(status,value,type='application/json')=>{row.status=status;res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(type==='application/json'?JSON.stringify(value):value);};
  try{
   if(req.headers.host!==origin.slice(7))return send(403,{error:'LITERAL_LOOPBACK_REQUIRED'});
   if((req.headers.origin&&req.headers.origin!==origin)||req.headers['sec-fetch-site']==='cross-site'||req.headers.cookie||req.headers.authorization)return send(403,{error:'EXTERNAL_CONTEXT_OR_CREDENTIALS_DENIED'});
   if(files.has(req.url)){if(req.method!=='GET')return send(405,{error:'METHOD_NOT_ALLOWED'});const f=files.get(req.url);return send(200,req.url==='/'?f.bytes.toString().replace('__REQUEST_TOKEN__',token):f.bytes,f.type);}
   if(req.url==='/favicon.ico')return send(204,'','text/plain');
   if(!['/api/initial','/api/preview','/api/export'].includes(req.url))return send(404,{error:'PATH_NOT_ALLOWED'});
   const supplied=req.headers['x-bark-fixture-token'];if(typeof supplied!=='string'||supplied.length!==token.length||!timingSafeEqual(Buffer.from(supplied),Buffer.from(token)))return send(403,{error:'FIXTURE_TOKEN_REQUIRED'});
   if(req.url==='/api/initial')return req.method==='GET'?send(200,initialPreview()):send(405,{error:'METHOD_NOT_ALLOWED'});
   if(req.method!=='POST'||req.headers.origin!==origin)return send(403,{error:'EXPLICIT_LOCAL_POST_REQUIRED'});
   if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON_ONLY'});
   if(req.headers['content-length']&&(!/^\d+$/.test(req.headers['content-length'])||Number(req.headers['content-length'])>16384)){req.resume();return send(413,{error:'BOUNDED_PREVIEW_BODY'});}
   const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>16384){send(413,{error:'BOUNDED_PREVIEW_BODY'});req.destroy();return;}chunks.push(chunk);}let input;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return send(400,{error:'VALID_JSON_REQUIRED'});}
   try{return send(200,req.url==='/api/preview'?preview(input):exportAppearance(input));}catch(error){return send(409,{error:error.message});}
  }catch{if(!res.headersSent)send(400,{error:'LOCAL_PREVIEW_REJECTED'});else res.destroy();}
 });
 server.requestTimeout=5000;server.headersTimeout=5000;await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});origin='http://127.0.0.1:'+server.address().port;
 return {origin,token,audit,close:async()=>{if(closed)return;closed=true;server.closeAllConnections();await new Promise(ok=>server.close(ok));}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const h=await startStudioHarness();console.log('SYNTHETIC CREATOR PREVIEW '+h.origin);const timer=setTimeout(()=>h.close(),15*60*1000);const close=async()=>{clearTimeout(timer);await h.close();};process.once('SIGINT',close);process.once('SIGTERM',close);}
