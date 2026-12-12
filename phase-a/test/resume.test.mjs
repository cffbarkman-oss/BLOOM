import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {spawnSync} from 'node:child_process';
test('interrupted process restores one reservation and one receipt without a second economic debit',()=>{
  const dir=mkdtempSync(join(tmpdir(),'bark-phase-a-'));const file=join(dir,'checkpoint.json');
  try{
    const first=spawnSync(process.execPath,['tools/resume-step.mjs','interrupt',file],{encoding:'utf8'});assert.equal(first.status,75,first.stderr);
    const pending=JSON.parse(readFileSync(file,'utf8'));assert.equal(pending.entries[0].status,'reserved');
    for(let i=0;i<2;i++){
      const result=spawnSync(process.execPath,['tools/resume-step.mjs','resume',file],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
    }
    const restored=JSON.parse(readFileSync(file,'utf8'));assert.equal(restored.entries.length,1);assert.equal(restored.entries[0].receipt,'SIMULATED:resume-case');assert.equal(restored.account.settled,'1000000000');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
