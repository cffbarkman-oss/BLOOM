/** Hermetic no-auth/no-network fixture namespace. NOT qualified model authentication. */
import {realpath,stat,writeFile,mkdir,readFile} from 'node:fs/promises';import {join,dirname} from 'node:path';import {createHash} from 'node:crypto';
const quote=v=>"'"+v.replaceAll("'","'\\''")+"'",known=new WeakMap(),sha=b=>createHash('sha256').update(b).digest('hex');
export async function fixtureBoundary(directory){const task=await realpath(directory),s=await stat(task);if(!s.isDirectory())throw Error('ISOLATED_FIXTURE_DIRECTORY_REQUIRED');const control=join(dirname(task),'controller-only');await mkdir(control,{mode:0o700});const wrapper=join(control,'fixture-boundary.sh'),hostPidPath=join(control,'boundary-host.pid'),args=['--unshare-all','--new-session','--die-with-parent','--ro-bind','/usr','/usr','--ro-bind','/lib','/lib','--ro-bind','/lib64','/lib64','--proc','/proc','--dev','/dev','--tmpfs','/tmp','--dir','/runtime','--ro-bind',process.execPath,'/runtime/node','--bind',task,'/task','--chdir','/task','--clearenv','--setenv','PATH','/usr/bin:/bin','--setenv','HOME','/tmp','/runtime/node','/task/fixture-worker.mjs'];
const script=`#!/bin/sh
printf '%s\\n' "$$" > ${quote(hostPidPath)}
exec /usr/bin/bwrap ${args.map(quote).join(' ')} "$@"
`;await writeFile(wrapper,script,{flag:'wx',mode:0o700});const capability=Object.freeze({executable:wrapper,hostPidPath,auth:'NONE_FIXTURE_ONLY',network:'UNSHARED',visibleTask:'/task'});known.set(capability,{hash:sha(script),path:wrapper});return capability;}
export async function assertFixtureBoundary(boundary){const registered=known.get(boundary);if(!registered||registered.path!==boundary.executable)throw Error('FIXTURE_BOUNDARY_REQUIRED');if(sha(await readFile(registered.path))!==registered.hash)throw Error('FIXTURE_BOUNDARY_CHANGED');}
