import {buildOrderSupportDraft,supportRequest,projectOrderEvidence} from './support-evidence.mjs';
import {redactDiscrepancy} from '../interface/support-draft.mjs';
/** Local mock harness with durable synthetic state. Never a production service. */
import http from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {openJournal} from '../journal/index.mjs';
import {newAppState,reduceApp,present} from './model.mjs';
import {studyNavigation} from '../interface/study-navigation.mjs';
import {equalActionJson,createActionAck} from '../interface/action-response.mjs';
import {digest} from '../../local/primitives.mjs';
import {orderContextRoute} from './context-route.mjs';
const here=dirname(fileURLToPath(import.meta.url));
export async function startHarness({directory}={}){
 const temporary=!directory;if(temporary)directory=await mkdtemp(join(tmpdir(),'bark-order-study-'));
 let journal;try{journal=await openJournal({directory,initialState:newAppState(),reduce:reduceApp});}catch(error){if(temporary)await rm(directory,{recursive:true,force:true});throw error;}
 const token=randomBytes(24).toString('hex'),audit=[];let origin,navigation=null;const files=new Map();
 try{for(const [url,file,type] of [['/','index.html','text/html'],['/app.js','app.js','text/javascript'],['/support-evidence.mjs','support-evidence.mjs','text/javascript'],['/support-ui.js','support-ui.js','text/javascript'],['/context-card.mjs','context-card.mjs','text/javascript'],['/context-style.css','context-style.css','text/css'],['/context-route.mjs','context-route.mjs','text/javascript'],['/context-contract/index.mjs','../context-contract/index.mjs','text/javascript'],['/context-contract/facts.mjs','../context-contract/facts.mjs','text/javascript'],['/chart-study/data.mjs','../chart-study/data.mjs','text/javascript'],['/interface/action-response.mjs','../interface/action-response.mjs','text/javascript'],['/action-response.mjs','../interface/action-response.mjs','text/javascript'],['/style.css','style.css','text/css'],['/orchard.svg','../../../workspace-study/src/orchard.svg','image/svg+xml']])files.set(url,{data:await readFile(resolve(here,file)),type});
 files.set('/favicon.ico',files.get('/orchard.svg'));}catch(error){await journal.close();if(temporary)await rm(directory,{recursive:true,force:true});throw error;}
 const csp="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";
 const view=()=>({...present(journal.getState()),journal:{durable:true,recovery:journal.recovery??null},navigation});
 const actionAck=(request,body,status,acceptedVersion=null,duplicate=false,error=null)=>createActionAck(request,body,status,acceptedVersion,duplicate,error,digest);
 const server=http.createServer(async(req,res)=>{
  const entry={method:req.method,path:req.url,status:null};audit.push(entry);
  const send=(status,data,type='application/json')=>{entry.status=status;res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(type==='application/json'?JSON.stringify(data):data);};
  try{
   if(req.headers.host!==origin.slice(7))return send(403,{error:'LITERAL_LOOPBACK_HOST_REQUIRED'});
   if(req.headers.origin&&req.headers.origin!==origin)return send(403,{error:'ORIGIN_NOT_ALLOWED'});
   if(req.headers['sec-fetch-site']==='cross-site'||req.headers.cookie||req.headers.authorization)return send(403,{error:'EXTERNAL_CONTEXT_OR_CREDENTIALS_DENIED'});
   if(req.url.startsWith('/?')){if(req.method!=='GET')return send(405,{error:'METHOD_NOT_ALLOWED'});try{orderContextRoute(req.url);return send(200,files.get('/').data.toString().replace('__REQUEST_TOKEN__',token),'text/html');}catch{return send(400,'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Context selector unavailable</title><link rel="stylesheet" href="/style.css"></head><body><main class="layout"><section class="card"><h1>Context selector rejected</h1><p>The selected context is malformed or unsupported in this format. No project was substituted and the existing journal was not changed.</p><a href="/">Open the existing manual book and recovery</a></section></main></body></html>','text/html');}}
   if(files.has(req.url)){if(req.method!=='GET')return send(405,{error:'METHOD_NOT_ALLOWED'});const f=files.get(req.url);return send(200,req.url==='/'?f.data.toString().replace('__REQUEST_TOKEN__',token):f.data,f.type);}
   if(!['/api/state','/api/action','/api/export','/api/support-preview','/api/support-export'].includes(req.url))return send(404,{error:'PATH_NOT_ALLOWED'});
   const supplied=req.headers['x-bark-fixture-token'];if(typeof supplied!=='string'||supplied.length!==token.length||!timingSafeEqual(Buffer.from(supplied),Buffer.from(token)))return send(403,{error:'FIXTURE_REQUEST_TOKEN_REQUIRED'});
   if(req.url==='/api/state'&&req.method==='GET')return send(200,view());
   if(req.url==='/api/export'&&req.method==='GET')return send(200,{label:'SYNTHETIC_ORDER_JOURNAL_NO_SECRETS',state:journal.getState(),records:journal.exportRecords()});
   if(!['/api/action','/api/support-preview','/api/support-export'].includes(req.url)||req.method!=='POST')return send(405,{error:'METHOD_NOT_ALLOWED'});
   if(req.headers.origin!==origin)return send(403,{error:'EXPLICIT_LOCAL_ORIGIN_REQUIRED'});
   if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON_ONLY'});
   if(req.headers['content-length']&&(!/^\d+$/.test(req.headers['content-length'])||Number(req.headers['content-length'])>32768)){req.resume();return send(413,{error:'BOUNDED_JSON_BODY_REQUIRED'});}
   let bytes=0;const chunks=[];for await(const chunk of req){bytes+=chunk.length;if(bytes>32768){send(413,{error:'BOUNDED_JSON_BODY_REQUIRED'});req.destroy();return;}chunks.push(chunk);}
   let request;try{request=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return send(400,{error:'VALID_JSON_REQUIRED'});}
   if(req.url==='/api/support-preview'||req.url==='/api/support-export'){
    try{supportRequest(request);if(req.url==='/api/support-export'&&request.expectedEvidenceDigest===null)throw Error('ORDER_SUPPORT_REVIEW_REQUIRED');const state=journal.getState();if(state.book.assetId!=='mock-base'||state.book.quoteAssetId!=='mock-quote'||state.book.priceScale!=='100')throw Error('ORDER_SUPPORT_SOURCE');const draft=await buildOrderSupportDraft(present(state),request,redactDiscrepancy(request.discrepancy));if(!equalActionJson(projectOrderEvidence(present(journal.getState()),request.selection),draft.evidence))throw Error('ORDER_SUPPORT_EVIDENCE_CHANGED');return send(200,draft);}catch(error){return send(error.message.startsWith('JOURNAL_')?503:409,{error:error.message.startsWith('ORDER_SUPPORT_')?error.message:'ORDER_SUPPORT_UNAVAILABLE'});}
   }
   try{const result=await journal.dispatch(request),body=view();return send(200,{...body,duplicate:result.duplicate,actionAck:actionAck(request,body,'ACCEPTED',result.resultState.version,result.duplicate)});}catch(error){if(['JOURNAL_WRITE_UNCERTAIN','JOURNAL_CLOSED'].includes(error.message))return send(503,{error:error.message});const body=view();let rejection=null;try{rejection=actionAck(request,body,'REJECTED',null,false,error.message);}catch{}return send(409,{...body,error:error.message,duplicate:false,...(rejection?{actionAck:rejection}:{})});}
  }catch{if(!res.headersSent)send(503,{error:'LOCAL_JOURNAL_UNAVAILABLE_NO_REPLACEMENT_CREATED'});else res.destroy();}
 });
 server.requestTimeout=5000;server.headersTimeout=5000;server.maxRequestsPerSocket=100;
 try{await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});}catch(error){await journal.close();if(temporary)await rm(directory,{recursive:true,force:true});throw error;}
 origin='http://127.0.0.1:'+server.address().port;let closed=false;
 return {origin,token,audit,directory,server,journal,setNavigation:input=>{navigation=studyNavigation(input,'creator');},close:async()=>{if(closed)return;closed=true;server.closeAllConnections();await new Promise(r=>server.close(r));await journal.close();if(temporary)await rm(directory,{recursive:true,force:true});}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const args=process.argv.slice(2);if(args.length!==2||args[0]!=='--directory')throw Error('EXPLICIT_LOCAL_DIRECTORY_REQUIRED: --directory /path/to/empty-or-existing-synthetic-study');const h=await startHarness({directory:resolve(args[1])});console.log('SYNTHETIC ORDER STUDY '+h.origin);const timer=setTimeout(()=>h.close(),60*60*1000);const close=async()=>{clearTimeout(timer);await h.close();};process.once('SIGINT',close);process.once('SIGTERM',close);}
