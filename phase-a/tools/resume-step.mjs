import {readFileSync,writeFileSync} from 'node:fs';
import {initial,reserve,resume,simulateReceipt} from '../public/runtime/kernel.js';
const [action,path]=process.argv.slice(2);
if(!path)throw new Error('Explicit isolated test record path required');
if(action==='interrupt'){
  const s=initial(); const i={id:'resume-case',actor:s.account.owner,account:s.account.id,mode:s.account.mode,amount:'100000000',fee:'10000',quoteExpires:'2026-10-25T12:01:00.000Z',policyVersion:1};
  writeFileSync(path,JSON.stringify(reserve(s,i,'2026-10-25T12:00:00.000Z')));
  process.exit(75); // Deliberately interrupted after reservation, before receipt.
}else if(action==='resume'){
  const s=resume(readFileSync(path,'utf8'));
  writeFileSync(path,JSON.stringify(simulateReceipt(s,'resume-case')));
}else throw new Error('Unknown exercise step');
