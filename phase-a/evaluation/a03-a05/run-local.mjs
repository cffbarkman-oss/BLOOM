/** Bounded local CI equivalent. It does not enable or run hosted CI. */
import {spawnSync} from 'node:child_process';
import {writeFile,readFile} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const here=dirname(fileURLToPath(import.meta.url));
const root=process.env.BARK_SOURCE_ROOT?resolve(process.env.BARK_SOURCE_ROOT):resolve(here,'../../..');
const compiler=process.env.BARK_TYPESCRIPT_COMPILER||join(root,'phase-a/node_modules/typescript/bin/tsc');
const commands=[
  [process.execPath,[compiler,'-p',join(root,'phase-a/tsconfig.json')]],
  ['python3',[join(root,'phase-a/tools/handoff_check.py')]],
  ['python3',[join(root,'phase-a/tools/verify_sources.py')]],
  [process.execPath,['--test',...['kernel','policies','resume'].map(x=>join(root,`phase-a/test/${x}.test.mjs`))]],
  [process.execPath,[join(here,'evaluate.mjs')]],
  ['python3',[join(here,'provenance-negative.py')]],
  [process.execPath,[join(here,'browser-evaluate.mjs')]],
];
const started=new Date().toISOString();const results=[];
for(const [command,args] of commands){
  const begin=performance.now();
  const result=spawnSync(command,args,{cwd:join(root,'phase-a'),env:{...process.env,BARK_SOURCE_ROOT:root,BARK_TYPESCRIPT_COMPILER:compiler},encoding:'utf8',timeout:120000,maxBuffer:5e6});
  const stdout=result.stdout||'',stderr=result.stderr||'';
  const row={command:[command,...args].join(' '),cwd:join(root,'phase-a'),exit:result.status,error:result.error?.message||null,elapsed_ms:performance.now()-begin,stdout_sha256:createHash('sha256').update(stdout).digest('hex'),stdout,stderr};
  results.push(row);console.log(`${result.status===0?'PASS':'FAIL'} ${args.at(-1)}`);
  if(result.status!==0)break;
}
const report={started,finished:new Date().toISOString(),status:results.length===commands.length&&results.every(x=>x.exit===0)?'passed':'failed',results,source_commit:spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim(),source_kernel_sha256:createHash('sha256').update(await readFile(join(root,'phase-a/src/kernel.ts'))).digest('hex'),boundary:'Local bounded checks only. Production acceptance rows, qualification suites, coverage sampling, hosted CI and native/device/security/performance certification are not run or satisfied by this report.',new_spend_usd:0};
await writeFile(join(here,'LOCAL-CI-EVIDENCE.json'),JSON.stringify(report,null,2)+'\n');
if(report.status!=='passed')process.exitCode=1;
