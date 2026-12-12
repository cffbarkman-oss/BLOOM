/** Explicit tested-assembly integrity, separate from immutable baseline provenance. */
import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';import {dirname,resolve} from 'node:path';import {fileURLToPath} from 'node:url';
export const baseline='ff8d1e87328d19c33966bf71e37720de9fbcdbba';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..'),prefixes=['phase-a/launchpad/overnight/interface','phase-a/launchpad/overnight/order-study','phase-a/launchpad/overnight/creator-studio','phase-a/launchpad/overnight/orders','phase-a/launchpad/overnight/journal','phase-a/launchpad/local','phase-a/launchpad/ui'];
// Explicit shared files outside the surface folders, confirmed from their direct imports/serving maps.
export const requiredSharedFiles=Object.freeze([
 {path:'phase-a/src/kernel.ts',reason:'Runtime amount import from phase-a/launchpad/local/primitives.mjs; kernel has no further project imports.'},
 {path:'phase-a/workspace-study/src/orchard.svg',reason:'Local asset served by the interface/creator-studio harness maps; no remote asset loading.'}
].map(Object.freeze));
export const sourceBytes=(commit,path)=>execFileSync('git',['show',commit+':'+path],{cwd:root});const sha=b=>createHash('sha256').update(b).digest('hex');
export async function verifyRuntime({commit=baseline,read=readFile}={}){
 assert.match(commit,/^[a-f0-9]{40}$/,'EXPLICIT_FULL_RUNTIME_COMMIT_REQUIRED');
 const surfacePaths=execFileSync('git',['ls-tree','-r','--name-only',commit,'--',...prefixes],{cwd:root,encoding:'utf8'}).trim().split('\n').filter(path=>prefixes.some(p=>path.startsWith(p+'/')&&!path.slice(p.length+1).includes('/'))&&/\.(?:mjs|js|html|css|svg)$/.test(path)&&(!/(?:check|test|browser)/.test(path.split('/').at(-1))||path==='phase-a/launchpad/ui/browser.mjs'));
 const paths=[...new Set([...surfacePaths,...requiredSharedFiles.map(f=>f.path)])].sort();
 assert.ok(paths.length>20);const files=[];
 for(const path of paths){const declared=sha(sourceBytes(commit,path)),actual=sha(await read(resolve(root,path)));assert.equal(actual,declared,'TESTED_RUNTIME_DIFFERS_FROM_EXPLICIT_COMMIT '+path);files.push({path,sha256:actual});}
 const verifierPath='phase-a/launchpad/overnight/mobile-check/runtime.mjs',verifierHash=sha(await readFile(fileURLToPath(import.meta.url))),verifierCandidate=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
 return {runtimeCommit:commit,baseline,baselineRuntime:commit===baseline,verifier:{path:verifierPath,sha256:verifierHash,candidateCommit:verifierCandidate,matchesCandidate:sha(sourceBytes(verifierCandidate,verifierPath))===verifierHash},inventory:{version:2,method:'Named surface files plus explicitly reviewed direct shared dependencies; not an automatic module-closure scanner',requiredSharedFiles},files,claim:'Integrity of the enumerated tested-assembly files at the selected commit; not whole-repository, deployed, security or independent acceptance'};
}
