/** Temporary fictional notification harness. Only actor-scoped safe projections leave the server. */
import http from 'node:http';import {readFile,mkdtemp,rm} from 'node:fs/promises';import {randomBytes,timingSafeEqual} from 'node:crypto';import {join,resolve,dirname} from 'node:path';import {tmpdir} from 'node:os';import {fileURLToPath,pathToFileURL} from 'node:url';import {openJournal} from '../journal/index.mjs';import {keys} from '../../local/primitives.mjs';import {initialNotifications,reduceNotifications,notificationView} from './model.mjs';
const here=dirname(fileURLToPath(import.meta.url));
export async function startNotificationHarness({directory}={}){
 const temporary=!directory;if(temporary)directory=await mkdtemp(join(tmpdir(),'bark-notification-study-'));let journal;
 try{journal=await openJournal({directory,initialState:initialNotifications(),reduce:reduceNotifications});}catch(e){if(temporary)await rm(directory,{recursive:true,force:true});throw e;}
 const token=randomBytes(24).toString('hex'),files=new Map(),audit=[];let origin,closed=false;
 try{for(const [url,file,type] of [['/','index.html','text/html'],['/app.js','app.js','text/javascript'],['/projection.mjs','projection.mjs','text/javascript'],['/style.css','style.css','text/css']])files.set(url,{bytes:await readFile(resolve(here,file)),type});}catch(e){await journal.close();if(temporary)await rm(directory,{recursive:true,force:true});throw e;}
 const server=http.createServer(async(req,res)=>{
  const row={method:req.method,path:req.url,status:null};audit.push(row);const send=(status,value,type='application/json')=>{row.status=status;res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(type==='application/json'?JSON.stringify(value):value);};
  try{
   if(req.headers.host!==origin.slice(7))return send(403,{error:'LITERAL_LOOPBACK_REQUIRED'});
   if((req.headers.origin&&req.headers.origin!==origin)||req.headers['sec-fetch-site']==='cross-site'||req.headers.cookie||req.headers.authorization)return send(403,{error:'EXTERNAL_CONTEXT_OR_CREDENTIALS_DENIED'});
   if(files.has(req.url)){if(req.method!=='GET')return send(405,{error:'METHOD_NOT_ALLOWED'});const f=files.get(req.url);return send(200,req.url==='/'?f.bytes.toString().replace('__REQUEST_TOKEN__',token):f.bytes,f.type);}
   if(req.url==='/favicon.ico')return send(204,'','text/plain');if(!['/api/view','/api/action'].includes(req.url))return send(404,{error:'PATH_NOT_ALLOWED'});
   const supplied=req.headers['x-bark-fixture-token'];if(typeof supplied!=='string'||supplied.length!==token.length||!timingSafeEqual(Buffer.from(supplied),Buffer.from(token)))return send(403,{error:'FIXTURE_TOKEN_REQUIRED'});
   const selected=req.headers['x-bark-study-actor']??'mock-reader';let publicProjection;try{publicProjection=notificationView(journal.getState(),selected);}catch{return send(403,{error:'KNOWN_FIXTURE_ACTOR_REQUIRED'});}
   if(req.url==='/api/view'&&req.method==='GET')return send(200,publicProjection);

   if(req.url!=='/api/action'||req.method!=='POST'||req.headers.origin!==origin)return send(405,{error:'EXPLICIT_LOCAL_ACTION_REQUIRED'});
   if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON_ONLY'});if(req.headers['content-length']&&(!/^\d+$/.test(req.headers['content-length'])||Number(req.headers['content-length'])>16384)){req.resume();return send(413,{error:'BOUNDED_SYNTHETIC_BODY'});}
   const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>16384){send(413,{error:'BOUNDED_SYNTHETIC_BODY'});req.destroy();return;}chunks.push(chunk);}let input;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return send(400,{error:'VALID_JSON_REQUIRED'});}
   try{keys(input,['requestId','expectedVersion','actorId','action','payload']);if(input.actorId!==selected)return send(403,{error:'ACTOR_CONTEXT_MISMATCH'});const result=await journal.dispatch({requestId:input.requestId,expectedVersion:input.expectedVersion,action:input.action,payload:{actorId:input.actorId,data:input.payload}});return send(200,{view:notificationView(journal.getState(),selected),duplicate:result.duplicate});}catch(error){return send(409,{error:error.message,view:notificationView(journal.getState(),selected)});}
  }catch{if(!res.headersSent)send(503,{error:'LOCAL_JOURNAL_UNAVAILABLE_NO_REPLACEMENT_CREATED'});else res.destroy();}
 });
 server.requestTimeout=5000;server.headersTimeout=5000;try{await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});}catch(e){await journal.close();if(temporary)await rm(directory,{recursive:true,force:true});throw e;}origin='http://127.0.0.1:'+server.address().port;
 return {origin,token,audit,directory,close:async()=>{if(closed)return;closed=true;server.closeAllConnections();await new Promise(ok=>server.close(ok));await journal.close();if(temporary)await rm(directory,{recursive:true,force:true});}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const args=process.argv.slice(2);if(args.length!==2||args[0]!=='--directory')throw Error('EXPLICIT_SYNTHETIC_DIRECTORY_REQUIRED: --directory /path/to/local-study');const h=await startNotificationHarness({directory:resolve(args[1])});console.log('LOCAL FICTIONAL NOTIFICATION STUDY '+h.origin);const timer=setTimeout(()=>h.close(),30*60*1000);const close=async()=>{clearTimeout(timer);await h.close();};process.once('SIGINT',close);process.once('SIGTERM',close);}
