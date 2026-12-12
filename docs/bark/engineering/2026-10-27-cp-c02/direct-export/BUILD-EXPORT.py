from pathlib import Path,PurePosixPath
import subprocess,re,json,hashlib,posixpath
base='c7fcea1a2210b26b8f56c03d08885982f81b7ae9';out=Path('docs/bark/engineering/2026-10-27-cp-c02/direct-export');prefix='phase-a/launchpad/overnight/creator-studio/';tracked=set(subprocess.check_output(['git','ls-tree','-r','--name-only',base],text=True).splitlines());rows={};pending=[];missing=set()
roots=[p for p in tracked if p.startswith(prefix) and '/' not in p[len(prefix):] and p.endswith(('.js','.mjs','.html','.css')) and (not re.search(r'(?:test|check|repro|browser|diagnostic)',p.split('/')[-1]) or p.endswith('/model.test.mjs'))]
pending+=roots+[prefix+'assistance-integration-2026-10-26/SOURCE-RECORD.json','phase-a/workspace-study/src/orchard.svg']
while pending:
 p=pending.pop()
 if p in rows:continue
 assert p in tracked and not p.startswith(('/', '../'))
 raw=subprocess.check_output(['git','show',base+':'+p]);text=raw.decode('utf-8');rows[p]={'path':p,'source_commit':base,'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw),'role':'editable' if p in [prefix+'app.js',prefix+'index.html'] else 'read-only','utf8':text}
 if p.endswith(('.mjs','.js')):
  for spec in re.findall(r'(?:from\s*|import\s*\()\s*[\'"]([^\'"]+)[\'"]',text):
   if spec.startswith('node:'):continue
   if spec.startswith('.'):
    target=posixpath.normpath(posixpath.join(posixpath.dirname(p),spec));assert target in tracked,(p,spec,target);pending.append(target)
   elif spec.startswith('/'):
    # Browser URL imports are static server routes, not operating-system paths.
    target=posixpath.normpath(prefix+spec.lstrip('/'));assert target in tracked,(p,spec);pending.append(target)
   else:raise AssertionError(('UNADMITTED_EXTERNAL_DEPENDENCY',p,spec))
  for name in re.findall(r'[\'"]([^\'"\n]+\.(?:json|svg))[\'"]',text):
   for target in [posixpath.normpath(posixpath.join(posixpath.dirname(p),name)),name]:
    if target in tracked and target not in rows:pending.append(target)
# Startup serves these files dynamically; all must be present, not just syntactically imported.
for name in ['index.html','app.js','legacy-inspection-ui.js','legacy-inspection-contract.mjs','legacy-inspection-url.mjs','assistance-ui.js','assistance-contract.mjs','assistance-catalogue.mjs','appearance.mjs','draft-ui.js','import-ui.js','import-contract.mjs','style.css']:
 assert prefix+name in rows,name
payload={'schema':1,'task':'CP-C02','task_revision':2,'lease_generation':2,'source_base_commit':base,'snapshot_kind':'Exact selected-file export, NOT full Git history/clone and NOT a local commit with the upstream SHA','files':[rows[p] for p in sorted(rows)],'dependencies':'Node built-ins only; no package installation or external service required for listed Node/HTTP tests','editable_files':[prefix+'app.js',prefix+'index.html'],'allowed_test_file':'cp-c02-tests/roadmap-feedback.test.mjs','cloud_browser_verification':'Existing commit8cd2d2a4a960c8a9a7482e0541f2349b3948c64f; Linux Chromium helper remains cloud-only, not included as a Mac runnable dependency','security':'Only scoped tracked project source, fixed source-integrity receipt and owned SVG; no .git/auth/environment/logs/credentials/user records. Snapshot/file modes are not an OS sandbox.'}
raw=(json.dumps(payload,indent=2)+'\n').encode();(out/'CP-C02-SOURCE.json').write_bytes(raw);manifest={'source_base_commit':base,'artifact_sha256':hashlib.sha256(raw).hexdigest(),'artifact_bytes':len(raw),'files':[{k:v for k,v in r.items() if k!='utf8'} for r in payload['files']]};(out/'MANIFEST.json').write_text(json.dumps(manifest,indent=2)+'\n');(out/'BUILD-EXPORT.py').write_text(Path(__file__).read_text());print({'files':len(rows),'bytes':len(raw),'sha256':manifest['artifact_sha256']})
