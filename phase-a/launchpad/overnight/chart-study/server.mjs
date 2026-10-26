/** Temporary loopback-only static chart harness. Explicit existing bundle path; no installs or fetch. */
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,dirname,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const here=dirname(fileURLToPath(import.meta.url));
export const BUNDLE_SHA='e21cc5caa0226ef30bd8549c50b9ef926615f2a4ee6b4e486353477a55f598cf';
export async function startChartHarness({bundlePath}={}){
 if(typeof bundlePath!=='string'||!isAbsolute(bundlePath))throw Error('EXPLICIT_EXISTING_REVIEWED_BUNDLE_PATH_REQUIRED');
 let vendor;try{vendor=await readFile(bundlePath);}catch{throw Error('REVIEWED_BUNDLE_UNAVAILABLE_NO_AUTO_DOWNLOAD');}
 if(createHash('sha256').update(vendor).digest('hex')!==BUNDLE_SHA)throw Error('REVIEWED_BUNDLE_HASH_MISMATCH');
 const files=new Map([['/vendor.js',{data:vendor,type:'text/javascript'}]]),audit=[];
 for(const [url,file,type] of [['/','index.html','text/html'],['/app.js','app.js','text/javascript'],['/workspace','device-workspace.html','text/html'],['/workspace-v2','workspace-v2.html','text/html'],['/workspace-v2.js','workspace-v2.js','text/javascript'],['/workspace-v2.css','workspace-v2.css','text/css'],['/workspace-v2-storage.mjs','workspace-v2-storage.mjs','text/javascript'],['/device-workspace-v2.mjs','device-workspace-v2.mjs','text/javascript'],['/device-workspace.js','device-workspace.js','text/javascript'],['/device-workspace.mjs','device-workspace.mjs','text/javascript'],['/device-workspace.css','device-workspace.css','text/css'],['/pane.css','pane.css','text/css'],['/library.mjs','library.mjs','text/javascript'],['/library-ui.js','library-ui.js','text/javascript'],['/data.mjs','data.mjs','text/javascript'],['/presentation.mjs','presentation.mjs','text/javascript'],['/common-studies.mjs','common-studies.mjs','text/javascript'],['/style.css','style.css','text/css'],['/notices/LICENSE.txt','notices/LICENSE.txt','text/plain'],['/notices/NOTICE.txt','notices/NOTICE.txt','text/plain']])files.set(url,{data:await readFile(resolve(here,file)),type});
 const panePaths=['a','b','c','d','e','f','g','h'].map(id=>'/pane-'+id);
 for(const path of panePaths){const entry=files.get('/');files.set(path,{...entry,data:Buffer.from(entry.data.toString().replace('</head>','<link rel="stylesheet" href="/pane.css"></head>'))});}
 let origin,closed=false;
 const server=http.createServer((req,res)=>{
  const row={method:req.method,path:req.url,status:null};audit.push(row);
  function send(status,body,type='text/plain'){row.status=status;res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':`default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-src ${['/workspace','/workspace-v2'].includes(req.url)?"'self'":"'none'"}; frame-ancestors ${panePaths.includes(req.url)?"'self'":"'none'"}; object-src 'none'`,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(body);}
  if(req.headers.host!==origin.slice(7))return send(403,'LITERAL_LOOPBACK_HOST_REQUIRED');
  if((req.headers.origin&&req.headers.origin!==origin)||req.headers['sec-fetch-site']==='cross-site'||req.headers.cookie||req.headers.authorization)return send(403,'EXTERNAL_CONTEXT_OR_CREDENTIALS_DENIED');
  if(req.method!=='GET')return send(405,'READ_ONLY_HARNESS');
  if(req.url==='/favicon.ico')return send(204,'');
  const file=files.get(req.url);if(!file)return send(404,'PATH_NOT_ALLOWED');send(200,file.data,file.type);
 });
 server.requestTimeout=5000;server.headersTimeout=5000;
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});origin='http://127.0.0.1:'+server.address().port;
 return {origin,audit,bundleHash:BUNDLE_SHA,close:async()=>{if(closed)return;closed=true;server.closeAllConnections();await new Promise(ok=>server.close(ok));}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const args=process.argv.slice(2);if(args.length!==2||args[0]!=='--bundle')throw Error('USAGE: --bundle /absolute/path/to/already-reviewed-standalone.js');const h=await startChartHarness({bundlePath:args[1]});console.log('SYNTHETIC CHART STUDY '+h.origin);const timeout=setTimeout(()=>h.close(),15*60*1000);const close=async()=>{clearTimeout(timeout);await h.close();};process.once('SIGINT',close);process.once('SIGTERM',close);}
