from pathlib import Path
import json,hashlib
b=Path('docs/bark/engineering/2026-10-27-cp-c02');out=b/'direct-export';src=json.load(open(out/'CP-C02-SOURCE.json'));old=json.load(open(b/'TASK.json'));allowed=src['editable_files'];task=dict(old);task.update(revision=2,attempt_id='CP-C02-local-direct-r2-01',lease_generation=2,approval='CP-C02-DIRECT-01 + OWNER-MANUAL-HANDOFF + owner scope update',role='Sole local Claude implementation author',implementation_mode='Direct task-local edits/tests/local commits in exported isolated workspace',source_snapshot_kind=src['snapshot_kind'],source_base_commit=src['source_base_commit'],local_branch='cp-c02/local-direct-r2',provider_session=None,previous_attempt={'id':'CP-C02-text-patch-r1-01','state':'terminal_failed','processTerminal':True,'duration_ms':179449,'patch':'No verified successful patch','duplicate_retry':'Atomic FileExistsError; no duplicate execution','evidence_basis':'Owner/PROMPTS terminal report; original local record retained, not byte-verified by cloud'},allowed_files=allowed,allowed_new_test='cp-c02-tests/roadmap-feedback.test.mjs',allowed_scratch='.cp-c02-output/**',git_permission='Local commits only; no remote, push, merge, hooks/global settings or GPG changes',tools='Task-local read/edit/create/delete and focused test/build/local Git where the local executor enforces this lease; no global bypass',auth='Existing local Claude CLI2.1.220/claude.ai Pro, no credentials in this export',dispatch_state='RESERVED_LOCAL_DIRECT_STAGING',future_implementation_authorized='This exact task only; no unreserved successor',reviewer='phase_a_routed_review')
for key in ['session_id','dispatch_sha256','working_apply_tree','base_branch']:task.pop(key,None)
manifest={'source_base_commit':src['source_base_commit'],'snapshot_kind':src['snapshot_kind'],'files':[{k:r[k] for k in ['path','sha256','bytes','role']} for r in src['files']],'editable_files':allowed,'allowed_new_test':task['allowed_new_test']};generated={}
task.update(provider_filesystem='Isolated exported workspace only; local executor must enforce task-local read/write/shell/network boundaries before author start. Snapshot/file modes alone are not a sandbox.',forbidden='All paths outside isolated workspace; all manifested readonly dependencies/coordinator tests/metadata; other owners, credentials/AstraSol/CONTROL, push/merge/global configuration, installs and external financial/network execution. Local Git metadata writes only for ordinary task commits; no hooks/remotes.',network_tools='Owned loopback preview/tests only; existing trusted Claude inference auth stays with local host; no public/provider/chain research calls',source_export_sha256=hashlib.sha256((out/'CP-C02-SOURCE.json').read_bytes()).hexdigest(),source_manifest_sha256=hashlib.sha256((json.dumps(manifest,indent=2)+'\n').encode()).hexdigest())
generated['CP-C02-LOCAL-TASK.json']=json.dumps(task,indent=2)+'\n';generated['CP-C02-BASE-MANIFEST.json']=json.dumps(manifest,indent=2)+'\n'
generated['.gitignore']='.cp-c02-output/\n.cp-c02-empty-hooks/\n'
generated['cp-c02-tests/export-smoke.test.mjs']='''import test from 'node:test';import assert from 'node:assert/strict';import {startStudioHarness} from '../phase-a/launchpad/overnight/creator-studio/server.mjs';
test('self-contained loopback studio serves its assets and preserves existing count validation on both paths',async()=>{const h=await startStudioHarness();try{for(const path of ['/','/app.js','/style.css','/orchard.svg','/draft-ui.js','/import-ui.js','/assistance-ui.js','/legacy-inspection-ui.js'])assert.equal((await fetch(h.origin+path)).status,200);const initial=await(await fetch(h.origin+'/api/initial',{headers:{'X-Bark-Fixture-Token':h.token}})).json();for(const path of ['curve','direct']){const headers={'Content-Type':'application/json','X-Bark-Fixture-Token':h.token,Origin:h.origin};const valid=await fetch(h.origin+'/api/preview',{method:'POST',headers,body:JSON.stringify({path,appearance:initial.appearance})});assert.equal(valid.status,200);const appearance=structuredClone(initial.appearance);appearance.roadmap=['One','Two','Three','Four','Five'];const invalid=await fetch(h.origin+'/api/preview',{method:'POST',headers,body:JSON.stringify({path,appearance})});assert.equal(invalid.status,409);assert.equal((await invalid.json()).error,'APPEARANCE_ROADMAP_LIMIT');}assert.equal((await fetch(h.origin+'/publish')).status,404);}finally{await h.close();}});
'''
generated['VERIFY-EXPORT.py']='''import json,hashlib,sys
from pathlib import Path
root=Path(__file__).resolve().parent;d=json.load(open(root/'CP-C02-BASE-MANIFEST.json'));changed=[]
for row in d['files']:
 p=root/row['path'];p.resolve().relative_to(root)
 assert p.is_file() and not p.is_symlink(), 'MISSING_OR_SYMLINK '+row['path']
 h=hashlib.sha256(p.read_bytes()).hexdigest()
 if h!=row['sha256']:
  assert '--baseline' not in sys.argv and row['path'] in d['editable_files'], 'READONLY_OR_BASE_CHANGED '+row['path']
  changed.append(row['path'])
print(json.dumps({'source_base_commit':d['source_base_commit'],'verified_files':len(d['files']),'allowed_changed_files':changed}))
'''
generated['README-LOCAL.md']='''# CP-C02 direct local source export

This is an exact selected-file snapshot from upstream c7fcea1a2210b26b8f56c03d08885982f81b7ae9, not a full Git clone/history. The new local Git commit has a different SHA. CP-C02-BASE-MANIFEST.json is the upstream provenance; verify it before editing. No credentials, global settings, other projects, node_modules or historical runtime records are included. Source integrity receipt and owned SVG are required runtime dependencies.

PROMPTS creates a new isolated directory/repository, verifies task-local permissions/environment and records actual path, branch and Claude session. Snapshot/file modes are not an OS sandbox. This export supplies source, not permission to bypass host controls. No other CP-C02 writer may start; the earlier text-only attempt is terminal and retained separately.

Claude owns ONLY the two editable files and optional cp-c02-tests/roadmap-feedback.test.mjs. Other source and coordinator tests are read-only. Scratch is .cp-c02-output/. Local commits are permitted, no remotes/push/merge/global Git or hook changes. Do not install packages or alter dependency/kernel/validator/server/style files.

Use existing Node with native erasable TypeScript import support. This export is verified with Node24.19.0, with no package installs. If the local Node cannot import the unchanged .ts kernel, report that runtime dependency; do not install or rewrite it.

Commands from this directory:

    python3 VERIFY-EXPORT.py --baseline
    node --input-type=module --check < phase-a/launchpad/overnight/creator-studio/app.js
    node --test cp-c02-tests/export-smoke.test.mjs
    node --test phase-a/launchpad/overnight/creator-studio/model.test.mjs

After changes also run python3 VERIFY-EXPORT.py. The model test is an existing eight-case appearance safety regression, not a new financial qualification campaign. No npm build/install is needed. Optional local preview:

    node phase-a/launchpad/overnight/creator-studio/server.mjs

It prints a temporary loopback URL and closes after15minutes; no source, funding or publication action follows. Stop the owned process after inspection. Existing Mac browser may inspect this loopback only under the local task profile; no existing logged-in browser/account access is authorized. Native/physical/screen-reader/WCAG acceptance is not inferred.

The Linux Chromium-based Working check is cloud-only and will run on the frozen returned patch. Do not change the shared browser helper, install Chromium or claim that local HTTP tests prove DOM/ARIA/focus behavior.

Deliver a local commit; run git status --short --untracked-files=all, git diff --name-status cp-c02-export-base HEAD and git diff --binary cp-c02-export-base HEAD. Return the FULL diff (not a path-filtered diff hiding unrelated edits), commit SHA, source manifest, command/exit results, actual Claude session/model/usage and limitations. Include untracked-file status and any failures. No tokens or auth files. Working alone checks paths/applies/reviews/integrates into the full upstream repository. Do not choose another task.
'''
prompt='''You are the sole local Claude implementation author for CP-C02, revision2, lease generation2. WORKING owns the canonical queue, integration and acceptance. The owner approved manual task/result handoff and this task-local coding lease. The earlier text-only attempt is terminal; never resume/replay it.

First read CP-C02-LOCAL-TASK.json, CP-C02-BASE-MANIFEST.json and README-LOCAL.md. Confirm actual workspace/branch, manifest verification, task-local permission scope and actual session/model in your receipt. If another writer exists, the export is inconsistent, required runtime is missing or host boundaries are not enforced, report the precise blocker. No global bypass, credentials, unrelated paths/accounts or external network.

Implement the selected real studio roadmap-count error feedback using the existing validator/hooks. You may autonomously read the exported dependencies, edit the TWO task files, create/edit/delete the one task-owned test and scratch, run focused commands and make local commits. Do not ask for routine in-scope approvals. Do not modify readonly dependencies, task/manifest/coordinator tests or Git hooks/remotes; do not install or expand scope. Keep both creator paths, last valid preview, export gates, drafts/import/assistance and fixed economic/permission context intact. Preserve keyboard focus, current-request epochs and safe plain-text accessible feedback. Follow every acceptance criterion in the task file.

Run the listed local syntax/HTTP/appearance regression checks and your focused test if added; fix your own findings. Clearly separate actual results from unavailable browser/native verification. Finish with actual session/model/usage, commit SHA, full name-status/full patch relative to cp-c02-export-base, readonly manifest check, commands/exit codes, failures/limitations and no invented metrics. Return these to WORKING through the owner/PROMPTS. Do not push, merge, deploy, assign successors or accept yourself.
'''
generated['CP-C02-INITIALIZATION.txt']=prompt
files=list(src['files'])+[{'path':p,'role':'coordinator-read-only','sha256':hashlib.sha256(v.encode()).hexdigest(),'bytes':len(v.encode()),'utf8':v,'source_commit':'GENERATED_CP_C02_DIRECT_R2_OVERLAY'} for p,v in generated.items()];payload={'schema':1,'task':'CP-C02','revision':2,'lease_generation':2,'source_base_commit':src['source_base_commit'],'snapshot_kind':src['snapshot_kind'],'files':files,'local_branch':'cp-c02/local-direct-r2','baseline_tag':'cp-c02-export-base','source_manifest_file':'CP-C02-BASE-MANIFEST.json','no_external_packages':True,'cloud_checks':'Working Linux/Chromium verification after returned frozen patch; no local Chromium install authorized'};raw=(json.dumps(payload,indent=2)+'\n').encode();(out/'CP-C02-WORKSPACE.json').write_bytes(raw);(out/'WORKSPACE-SHA256.txt').write_text(hashlib.sha256(raw).hexdigest()+'  CP-C02-WORKSPACE.json\n');(out/'LOCAL-TASK.json').write_text(generated['CP-C02-LOCAL-TASK.json']);(out/'INITIALIZATION.txt').write_text(prompt);(out/'BUILD-WORKSPACE.py').write_text(Path(__file__).read_text());print({'files':len(files),'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()})
