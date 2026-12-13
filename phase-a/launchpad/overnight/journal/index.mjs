/** Bounded single-writer local MOCK journal. Hashes detect corruption, not malicious-OS forgery. */
import {constants as F} from 'node:fs';
import {mkdir,lstat,realpath,open,unlink,rename} from 'node:fs/promises';
import {resolve,parse,join,isAbsolute} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const MAX_RECORD=1024*1024, MAX_LOG=16*1024*1024, MAX_DEPTH=40, MAX_NODES=100000;
const fail=code=>{throw new Error(code);};
const hash=value=>createHash('sha256').update(value).digest('hex');
function encode(value){
 let nodes=0;
 function visit(v,depth){
  if(++nodes>MAX_NODES||depth>MAX_DEPTH)fail('JOURNAL_JSON_LIMIT');
  if(v===null||typeof v==='boolean')return JSON.stringify(v);
  if(typeof v==='number'){if(!Number.isFinite(v)||Object.is(v,-0))fail('JOURNAL_JSON_NUMBER');return JSON.stringify(v);}
  if(typeof v==='string')return JSON.stringify(v);
  if(typeof v!=='object')fail('JOURNAL_JSON_VALUE');
  if(Array.isArray(v)){
   const descriptors=Object.getOwnPropertyDescriptors(v),ownKeys=Reflect.ownKeys(v);
   if(Object.getPrototypeOf(v)!==Array.prototype||ownKeys.length!==v.length+1||ownKeys.some(key=>typeof key!=='string'||(key!=='length'&&!/^(0|[1-9][0-9]*)$/.test(key))))fail('JOURNAL_JSON_ARRAY');
   const items=[];
   for(let i=0;i<v.length;i++){
    const d=descriptors[String(i)];
    if(!d||!d.enumerable||!('value' in d))fail('JOURNAL_JSON_ARRAY');
    items.push(visit(d.value,depth+1));
   }
   return '['+items.join(',')+']';
  }
  if(Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null)fail('JOURNAL_JSON_OBJECT');
  const descriptors=Object.getOwnPropertyDescriptors(v), keys=Reflect.ownKeys(v);
  if(keys.some(k=>typeof k!=='string'||!descriptors[k].enumerable||!('value' in descriptors[k])))fail('JOURNAL_JSON_PROPERTY');
  return '{'+keys.sort().map(k=>JSON.stringify(k)+':'+visit(descriptors[k].value,depth+1)).join(',')+'}';
 }
 const out=visit(value,0);if(Buffer.byteLength(out)>MAX_RECORD)fail('JOURNAL_RECORD_LIMIT');return out;
}
const copy=value=>JSON.parse(encode(value));
function keys(value,expected,code){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join('|')!==expected.sort().join('|'))fail(code);}
function stateCheck(state){if(!state||Array.isArray(state)||!Number.isSafeInteger(state.version)||state.version<0)fail('JOURNAL_STATE_VERSION');encode(state);}
function requestCheck(value){
 keys(value,['requestId','expectedVersion','action','payload'],'JOURNAL_REQUEST_FIELDS');
 if(typeof value.requestId!=='string'||!/^[-A-Za-z0-9_.:]{1,128}$/.test(value.requestId))fail('JOURNAL_REQUEST_ID');
 if(!Number.isSafeInteger(value.expectedVersion)||value.expectedVersion<0||value.expectedVersion>=Number.MAX_SAFE_INTEGER)fail('JOURNAL_REQUEST_VERSION');
 if(typeof value.action!=='string'||!/^[-A-Za-z0-9_.:]{1,80}$/.test(value.action))fail('JOURNAL_ACTION');
 return copy(value);
}
async function safeDirectory(directory){
 if(typeof directory!=='string'||!isAbsolute(directory)||resolve(directory)!==directory)fail('JOURNAL_ABSOLUTE_DIRECTORY_REQUIRED');
 const root=parse(directory).root;let part=root;
 for(const name of directory.slice(root.length).split('/').filter(Boolean)){
  part=join(part,name);try{await mkdir(part,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  const st=await lstat(part);if(st.isSymbolicLink()||!st.isDirectory())fail('JOURNAL_DIRECTORY_UNSAFE');
 }
 if(await realpath(directory)!==directory)fail('JOURNAL_DIRECTORY_UNSAFE');
 return await lstat(directory);
}
async function syncDirectory(directory){const fd=await open(directory,F.O_RDONLY|F.O_DIRECTORY|F.O_NOFOLLOW);try{await fd.sync();}finally{await fd.close();}}
async function readFileNoFollow(path,limit){
 const fd=await open(path,F.O_RDONLY|F.O_NOFOLLOW);try{const st=await fd.stat();if(!st.isFile()||st.size>limit||st.nlink!==1)fail('JOURNAL_FILE_UNSAFE');return {data:await fd.readFile(),stat:st};}finally{await fd.close();}
}
async function acquire(directory){
 const path=join(directory,'writer.lock'),nonce=randomUUID();let recovered=false;
 for(let attempt=0;attempt<3;attempt++){
  let fd;
  try{fd=await open(path,F.O_WRONLY|F.O_CREAT|F.O_EXCL|F.O_NOFOLLOW,0o600);}
  catch(error){
   if(error.code!=='EEXIST')throw error;
   // Serialize stale-lock removal. A crashed recovery guard blocks explicitly;
   // never delete a new writer's replacement lock based on an old observation.
   const guardPath=join(directory,'recovery.lock');let guard;
   try{guard=await open(guardPath,F.O_WRONLY|F.O_CREAT|F.O_EXCL|F.O_NOFOLLOW,0o600);}
   catch(e){if(e.code==='EEXIST')fail('JOURNAL_RECOVERY_GUARD_PRESENT');throw e;}
   try{
    await guard.writeFile(encode({pid:process.pid,nonce}));await guard.sync();await syncDirectory(directory);
    let saved;try{saved=await readFileNoFollow(path,1024);}catch(e){if(e.code==='ENOENT')continue;throw e;}
    let lock;try{lock=JSON.parse(saved.data.toString('utf8'));}catch{fail('JOURNAL_LOCK_INVALID');}
    keys(lock,['pid','nonce'],'JOURNAL_LOCK_INVALID');
    if(!Number.isSafeInteger(lock.pid)||lock.pid<=0||typeof lock.nonce!=='string')fail('JOURNAL_LOCK_INVALID');
    try{process.kill(lock.pid,0);fail('JOURNAL_WRITER_ACTIVE');}catch(e){if(e.code!=='ESRCH')throw e;}
    const current=await lstat(path);if(current.dev!==saved.stat.dev||current.ino!==saved.stat.ino)continue;
    await unlink(path);await syncDirectory(directory);recovered=true;
   }finally{await guard.close();await unlink(guardPath);await syncDirectory(directory);}
   continue;
  }
  try{await fd.writeFile(encode({pid:process.pid,nonce}));await fd.sync();}finally{await fd.close();}
  await syncDirectory(directory);
  const identity=await lstat(path);
  return {recovered,release:async()=>{
   const now=await readFileNoFollow(path,1024);
   if(now.stat.dev!==identity.dev||now.stat.ino!==identity.ino||now.data.toString()!==encode({pid:process.pid,nonce}))fail('JOURNAL_LOCK_CHANGED');
   await unlink(path);await syncDirectory(directory);
  }};
 }
 fail('JOURNAL_LOCK_RACE');
}
const seal=value=>({...value,hash:hash(encode(value))});
function parseLine(line){
 let value;try{value=JSON.parse(line);}catch{fail('JOURNAL_RECORD_INVALID');}
 if(encode(value)!==line)fail('JOURNAL_RECORD_NONCANONICAL');
 const {hash:claimed,...body}=value;if(typeof claimed!=='string'||hash(encode(body))!==claimed)fail('JOURNAL_RECORD_HASH');
 return value;
}
async function writeAll(fd,buffer,position){let done=0;while(done<buffer.length){const {bytesWritten}=await fd.write(buffer,done,buffer.length-done,position+done);if(bytesWritten===0)fail('JOURNAL_WRITE_STALLED');done+=bytesWritten;}}
async function atomicManifest(directory,value){
 const destination=join(directory,'manifest.json'),temporary=join(directory,'.manifest-'+randomUUID()+'.tmp');let file;
 try{file=await open(temporary,F.O_WRONLY|F.O_CREAT|F.O_EXCL|F.O_NOFOLLOW,0o600);await file.writeFile(encode(value));await file.sync();await file.close();file=null;await rename(temporary,destination);await syncDirectory(directory);}
 finally{await file?.close();try{await unlink(temporary);}catch(e){if(e.code!=='ENOENT')throw e;}}
}
async function exists(path){try{await lstat(path);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}


export async function openJournal({directory,initialState,reduce}){
 if(typeof reduce!=='function')fail('JOURNAL_REDUCER_REQUIRED');stateCheck(initialState);const initial=copy(initialState);
 const dirIdentity=await safeDirectory(directory),lock=await acquire(directory),path=join(directory,'events.ndjson'),manifestPath=join(directory,'manifest.json');let fd;
 try{
  const logExists=await exists(path),manifestExists=await exists(manifestPath);
  if(logExists!==manifestExists)fail(logExists?'JOURNAL_MANIFEST_MISSING':'JOURNAL_ACKNOWLEDGED_LOG_MISSING');
  const created=!logExists;
  fd=await open(path,F.O_RDWR|F.O_NOFOLLOW|(created?F.O_CREAT|F.O_EXCL:0),0o600);
  let stat=await fd.stat();if(!stat.isFile()||stat.nlink!==1||stat.size>MAX_LOG)fail('JOURNAL_FILE_UNSAFE');
  const header=seal({kind:'header',schema:1,initialState:initial});
  if(created){await writeAll(fd,Buffer.from(encode(header)+'\n'),0);await fd.sync();await syncDirectory(directory);await atomicManifest(directory,{schema:1,initialHash:header.hash,sequence:0,headHash:header.hash});stat=await fd.stat();}
  let manifestText=(await readFileNoFollow(manifestPath,1024)).data.toString('utf8'),manifest;
  try{manifest=JSON.parse(manifestText);}catch{fail('JOURNAL_MANIFEST_INVALID');}
  keys(manifest,['schema','initialHash','sequence','headHash'],'JOURNAL_MANIFEST_INVALID');
  if(manifest.initialHash!==header.hash)fail('JOURNAL_INITIAL_STATE_MISMATCH');
  if(manifest.schema!==1||!Number.isSafeInteger(manifest.sequence)||manifest.sequence<0||typeof manifest.headHash!=='string'||encode(manifest)!==manifestText)fail('JOURNAL_MANIFEST_INVALID');
  const raw=await fd.readFile();if(raw.length===0)fail('JOURNAL_EMPTY_LOG');if(raw.at(-1)!==10)fail('JOURNAL_TORN_TAIL');
  const lines=raw.toString('utf8').slice(0,-1).split('\n');let state=initial,previous,sequence=0;const records=[],requests=new Map();
  for(const [i,line] of lines.entries()){
   if(Buffer.byteLength(line)>MAX_RECORD)fail('JOURNAL_RECORD_LIMIT');const record=parseLine(line);
   if(i===0){if(encode(record)!==encode(header))fail('JOURNAL_INITIAL_STATE_MISMATCH');previous=record.hash;continue;}
   keys(record,['kind','schema','sequence','previous','request','state','hash'],'JOURNAL_RECORD_FIELDS');
   if(record.kind!=='transition'||record.schema!==1||record.sequence!==sequence+1||record.previous!==previous)fail('JOURNAL_RECORD_CHAIN');
   const request=requestCheck(record.request);if(request.expectedVersion!==state.version||requests.has(request.requestId))fail('JOURNAL_RECORD_SEQUENCE');
   let next;try{next=await reduce(copy(state),{action:request.action,version:request.expectedVersion,payload:copy(request.payload)});}catch{fail('JOURNAL_REPLAY_REJECTED');}
   stateCheck(next);if(next.version!==state.version+1||encode(next)!==encode(record.state))fail('JOURNAL_REPLAY_MISMATCH');
   state=copy(next);sequence++;previous=record.hash;records.push(record);requests.set(request.requestId,record);
  }
  if(manifest.sequence>sequence)fail('JOURNAL_ACKNOWLEDGED_RECORD_MISSING');
  if(manifest.headHash!==(manifest.sequence===0?header.hash:records[manifest.sequence-1].hash))fail('JOURNAL_ACKNOWLEDGED_HEAD_MISMATCH');
  const recoveredUnacknowledgedRecords=sequence-manifest.sequence;
  if(recoveredUnacknowledgedRecords){manifest={schema:1,initialHash:header.hash,sequence,headHash:previous};await atomicManifest(directory,manifest);manifestText=encode(manifest);}
  let length=raw.length,storageHash=hash(raw),tail=Promise.resolve(),closing=false,closed=false,poisoned=false,closingPromise;
  const available=()=>{if(poisoned)fail('JOURNAL_WRITE_UNCERTAIN');if(closing||closed)fail('JOURNAL_CLOSED');};
  async function unchanged(){
   const dir=await lstat(directory),name=await lstat(path),current=await fd.stat();
   if(await realpath(directory)!==directory||dir.dev!==dirIdentity.dev||dir.ino!==dirIdentity.ino||dir.isSymbolicLink()||name.isSymbolicLink()||name.dev!==current.dev||name.ino!==current.ino||current.nlink!==1||current.size!==length)fail('JOURNAL_STORAGE_CHANGED');
   const bytes=Buffer.alloc(length);let read=0;while(read<length){const result=await fd.read(bytes,read,length-read,read);if(result.bytesRead===0)fail('JOURNAL_STORAGE_CHANGED');read+=result.bytesRead;}
   if(hash(bytes)!==storageHash||(await readFileNoFollow(manifestPath,1024)).data.toString('utf8')!==manifestText)fail('JOURNAL_STORAGE_CHANGED');return bytes;
  }
  return {
   recovery:Object.freeze({staleWriterLockRecovered:lock.recovered,tornTailDiscarded:false,recoveredUnacknowledgedRecords}),
   getState(){available();return copy(state);},
   exportRecords(){available();return copy(records);},
   dispatch(input){
    let request;try{available();request=requestCheck(input);}catch(error){return Promise.reject(error);}
    const operation=tail.then(async()=>{
     if(poisoned)fail('JOURNAL_WRITE_UNCERTAIN');
     const earlier=requests.get(request.requestId);
     if(earlier){if(encode(earlier.request)!==encode(request))fail('JOURNAL_REQUEST_ID_CONFLICT');try{await unchanged();}catch(error){poisoned=true;throw new Error('JOURNAL_WRITE_UNCERTAIN',{cause:error});}return {state:copy(state),resultState:copy(earlier.state),duplicate:true};}
     if(request.expectedVersion!==state.version)fail('JOURNAL_STALE_VERSION');
     const next=await reduce(copy(state),{action:request.action,version:request.expectedVersion,payload:copy(request.payload)});stateCheck(next);if(next.version!==state.version+1)fail('JOURNAL_STATE_SEQUENCE');
     const record=seal({kind:'transition',schema:1,sequence:sequence+1,previous,request,state:copy(next)}),buffer=Buffer.from(encode(record)+'\n');
     if(length+buffer.length>MAX_LOG)fail('JOURNAL_LOG_LIMIT');
     let prior;try{prior=await unchanged();await writeAll(fd,buffer,length);await fd.sync();manifest={schema:1,initialHash:header.hash,sequence:sequence+1,headHash:record.hash};await atomicManifest(directory,manifest);manifestText=encode(manifest);}catch(error){poisoned=true;throw new Error('JOURNAL_WRITE_UNCERTAIN',{cause:error});}
     storageHash=hash(Buffer.concat([prior,buffer]));length+=buffer.length;state=copy(next);sequence++;previous=record.hash;records.push(record);requests.set(request.requestId,record);
     return {state:copy(state),resultState:copy(state),duplicate:false};
    });
    tail=operation.catch(()=>{});return operation;
   },
   close(){if(closingPromise)return closingPromise;closing=true;closingPromise=(async()=>{await tail;closed=true;try{await fd.close();}finally{await lock.release();}})();return closingPromise;}
  };
 }catch(error){try{await fd?.close();}finally{await lock.release();}throw error;}
}
