/** One finite capture of unchanged reviewed Bark code; never starts an application. */
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=new URL('../../../',import.meta.url),here=new URL('./',import.meta.url);
const proposal=JSON.parse(readFileSync(new URL('REUSE-PROPOSAL.json',here),'utf8'));
const closure=['phase-a/launchpad/local/contract.mjs','phase-a/launchpad/local/primitives.mjs','phase-a/launchpad/local/boundary.mjs','phase-a/src/kernel.ts'];
const sourceHashes=[];
for(const path of closure){
 const expected=proposal.source_evidence.find(x=>x.path===path);
 const actual=createHash('sha256').update(readFileSync(new URL(path,root))).digest('hex');
 if(!expected||actual!==expected.sha256)throw new Error('Pinned Bark source changed: '+path);
 sourceHashes.push({path,sha256:actual});
}
const {feePreview}=await import(new URL('phase-a/launchpad/local/contract.mjs',root));
const inputBytes=readFileSync(new URL('PREVIEW-INPUTS.json',here));
const inputSource=JSON.parse(readFileSync(new URL('CAPTURE-INPUT-SOURCE.json',here),'utf8'));
if(createHash('sha256').update(inputBytes).digest('hex')!==inputSource.sha256)throw new Error('Explicit capture inputs changed');
const fixtures=JSON.parse(inputBytes).inputs.map(({id,input})=>({id,input,preview:feePreview(input)}));
const result={meaning:'Frozen trusted Bark display-only preview; FLOOR is fixture semantics, not selected production rounding or authorization',node_version:process.version,sourceHashes,fixtures};
const bytes=JSON.stringify(result,null,2)+'\n';
if(!process.argv.includes('--write'))throw new Error('Explicit --write required for this one-time capture');
writeFileSync(new URL('FEE-PREVIEW-FIXTURES.json',here),bytes);
console.log(JSON.stringify({fixtures:fixtures.length,node_version:process.version,sourceHashes,sha256:createHash('sha256').update(bytes).digest('hex')}));
