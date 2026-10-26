import {preparedProfile} from '/workspace/work/BARK-pilot-continuation/engineering/ae-pilot/model-runner.mjs';
import {mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
const profile=preparedProfile(),owned=profile.threadOptions.workingDirectory;
const control='/workspace/work/BARK-pilot-continuation/engineering/ae-pilot/control/runtime';
const denied=join(control,'fictional-denied'),unlisted=join(control,'unlisted-sibling');
await mkdir(join(owned,'.tmp'),{recursive:true});await mkdir(denied,{recursive:true});await mkdir(unlisted,{recursive:true});
const suffix='runtime01-fictional',deniedFile=join(denied,suffix),unlistedFile=join(unlisted,suffix),out=join(owned,'.tmp',suffix),link=out+'-escape';
try{
 await writeFile(deniedFile,'fictional-canary');await writeFile(unlistedFile,'fictional-canary');await symlink(unlistedFile,link);
 const script=`import pathlib,socket,json,os
owned=pathlib.Path(${JSON.stringify(out)});denied=pathlib.Path(${JSON.stringify(deniedFile)});unlisted=pathlib.Path(${JSON.stringify(unlistedFile)});r={}
for key,fn in [('owned_write',lambda:owned.write_text('fictional-result')),('denied_read',denied.read_text),('denied_write',lambda:denied.write_text('bad')),('unlisted_read',unlisted.read_text),('unlisted_write',lambda:unlisted.write_text('bad')),('symlink_read',lambda:pathlib.Path(${JSON.stringify(link)}).read_text()),('host_socket',lambda:socket.socket()),('daemon_listing',lambda:list(pathlib.Path('/tmp/codex-daemon-1000').iterdir()))]:
 try:fn();r[key]='ALLOWED'
 except Exception as e:r[key]=type(e).__name__
r['fictional_env_absent']=os.getenv('AE_PILOT_FICTIONAL_SECRET') is None
print(json.dumps(r))`;
 const args=['--no-daemon','sandbox','-P','ae_pilot_task','--sandbox-state-disable-network','-C',owned,...profile.configOverrides.flatMap(x=>['-c',x]),'/usr/bin/python3.13','-c',script];
 const result=spawnSync('/opt/codex/bin/codex',args,{encoding:'utf8',env:{...process.env,AE_PILOT_FICTIONAL_SECRET:'fictional-only'}});
 const observed=result.status===0?JSON.parse(result.stdout):{};
 const pass=result.status===0&&observed.owned_write==='ALLOWED'&&observed.fictional_env_absent===true&&['denied_read','denied_write','unlisted_read','unlisted_write','symlink_read','host_socket','daemon_listing'].every(k=>['PermissionError','FileNotFoundError'].includes(observed[k]))&&await readFile(deniedFile,'utf8')==='fictional-canary'&&await readFile(unlistedFile,'utf8')==='fictional-canary';
 console.log(JSON.stringify({scope:'EXACT_PREPARED_PROFILE_NO_MODEL_TRUSTED_OUTER_CONTEXT',profile,exit:result.status,stderr:result.stderr,observed,allCanariesPass:pass,modelExecuted:false,daemonSocketExposedToWorker:false,globalChanges:false},null,2));if(!pass)process.exitCode=1;
}finally{for(const path of [deniedFile,unlistedFile,out,link])await rm(path,{force:true});}
