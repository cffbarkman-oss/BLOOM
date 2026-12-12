/** Read-only literal-loopback scenario display. No claim API or financial storage. */
import http from 'node:http';import {readFile} from 'node:fs/promises';import {resolve,dirname} from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';
import {scenarioCards,presentCard,acceptedModelSummary} from './model.mjs';
const here=dirname(fileURLToPath(import.meta.url)),RESULT_SHA='a9960347148b03a820f4164a2d5d3ca6bc18aa8867c848f8ccd84edcae9e2882';
export async function startBeneficiaryHarness(){
 const bytes=await readFile(resolve(here,'../../entitlement/RESULTS.json'));if(createHash('sha256').update(bytes).digest('hex')!==RESULT_SHA)throw Error('ACCEPTED_ENTITLEMENT_RESULT_CHANGED');
 const data={label:'READ_ONLY_SYNTHETIC_STUDY_NO_FINANCIAL_AUTHORITY',scenarios:scenarioCards().map(c=>presentCard(c.id)),acceptedModel:acceptedModelSummary(JSON.parse(bytes)),source:{path:'phase-a/launchpad/entitlement/RESULTS.json',sha256:RESULT_SHA},traceability:JSON.parse(await readFile(resolve(here,'TRACEABILITY.json'),'utf8'))};
 const files=new Map();for(const [url,file,type] of [['/','index.html','text/html'],['/app.js','app.js','text/javascript'],['/proposal-form.mjs','proposal-form.mjs','text/javascript'],['/style.css','style.css','text/css']])files.set(url,{bytes:await readFile(resolve(here,file)),type});
 let origin,closed=false;const audit=[];const server=http.createServer((req,res)=>{
  const row={method:req.method,path:req.url,status:null};audit.push(row);const send=(status,body,type='text/plain')=>{row.status=status;res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(body);};
  if(req.headers.host!==origin.slice(7))return send(403,'LITERAL_LOOPBACK_HOST_REQUIRED');
  if((req.headers.origin&&req.headers.origin!==origin)||req.headers['sec-fetch-site']==='cross-site'||req.headers.cookie||req.headers.authorization)return send(403,'EXTERNAL_CONTEXT_OR_CREDENTIALS_DENIED');
  if(req.method!=='GET')return send(405,'READ_ONLY_STUDY_NO_FINANCIAL_ACTIONS');
  if(req.url==='/api/study')return send(200,JSON.stringify(data),'application/json');if(req.url==='/favicon.ico')return send(204,'');const file=files.get(req.url);if(!file)return send(404,'PATH_NOT_ALLOWED');send(200,file.bytes,file.type);
 });
 server.requestTimeout=5000;server.headersTimeout=5000;await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});origin='http://127.0.0.1:'+server.address().port;
 return {origin,audit,close:async()=>{if(closed)return;closed=true;server.closeAllConnections();await new Promise(ok=>server.close(ok));}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const h=await startBeneficiaryHarness();console.log('READ-ONLY SYNTHETIC BENEFICIARY STUDY '+h.origin);const timer=setTimeout(()=>h.close(),15*60*1000);const close=async()=>{clearTimeout(timer);await h.close();};process.once('SIGINT',close);process.once('SIGTERM',close);}
