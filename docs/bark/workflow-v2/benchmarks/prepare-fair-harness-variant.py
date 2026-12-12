from pathlib import Path
import json,hashlib,shutil,subprocess,sys
W=Path(__file__).resolve().parent;old=W/'deepseek-matched-benchmark';new=W/'deepseek-fair-harness-benchmark';sys.path.insert(0,str(W/'migration/scripts'));import bark_environments as safe
if new.exists():raise SystemExit('Refuse overwriting a fair variant or prior evidence')
prepared=json.loads((old/'PREPARED.json').read_text());source=old/'baseline';base=prepared['baseline']
assert safe.git(source,'rev-parse','HEAD')==base
for name,pin in prepared['source_hashes'].items():
 p=source/name;assert p.resolve()==p.absolute() and p.is_file() and hashlib.sha256(p.read_bytes()).hexdigest()==pin
for name,pin in prepared['configuration_hashes'].items():
 p=old/name;assert p.resolve()==p.absolute() and p.stat().st_size<200000 and hashlib.sha256(p.read_bytes()).hexdigest()==pin
new.mkdir(mode=0o700)
for d in ['harness-state','sandbox-profile','harness-verifier','operator-evidence','tmp','codex-state']:(new/d).mkdir(mode=0o700)
subprocess.run(safe.git_command(source,'worktree','add','--detach',str(new/'harness'),base),env=safe.git_environment(),check=True,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
patch=(old/'harness-state/benchmark.patch.yml').read_text();assert 'id: bash-sandbox' not in patch
patch+='\n- id: bash-sandbox\n  name: "@deepseek-ai/dsh-bash-local"\n  config:\n    timeoutMs: 60000\n'
(new/'harness-state/benchmark.patch.yml').write_text(patch)
for name in ['sandbox-profile/config.toml','harness-verifier/config.toml']:
 text=(old/name).read_text()
 for sub in ['harness-state','harness','sandbox-profile','tmp','codex-state/proxy']:
  text=text.replace(str(old/sub),str(new/sub))
 # The actual source Git object store remains the original verified fixture.
 assert str(source/'.git') in text
 (new/name).write_text(text)
for name in ['codex-RESULT.json','CODEX-BASE-RECONCILIATION.json']:
 shutil.copyfile(old/'operator-evidence'/name,new/'operator-evidence'/name)
original_result=json.loads((new/'operator-evidence/codex-RESULT.json').read_text());reconciled=json.loads((new/'operator-evidence/CODEX-BASE-RECONCILIATION.json').read_text())
assert original_result['exit']==0 and original_result['tests_exit']==0 and reconciled['base_unchanged'] is True
assert reconciled['source_result_sha256']==hashlib.sha256((new/'operator-evidence/codex-RESULT.json').read_bytes()).hexdigest()
receipt=dict(prepared);receipt['configuration_hashes']={p:hashlib.sha256((new/p).read_bytes()).hexdigest() for p in ['harness-state/benchmark.patch.yml','sandbox-profile/config.toml','harness-verifier/config.toml']}
receipt['comparison_variant']={'name':'Official Harness with supported local Bash under the same outer boundary','reason':'Original nested sandbox_apply EPERM confounded worker shell tests, not inherent Harness incompatibility','source_prepared_sha256':hashlib.sha256((old/'PREPARED.json').read_bytes()).hexdigest(),'source_comparison':str(old),'source_git_store':str(source/'.git'),'original_results_preserved':True,'Codex_will_rerun':False,'new_Harness_fixture_base':base,'scope_change':'Only bash-sandbox plugin implementation changed to official dsh-bash-local; outer rights/domain/verifier preserved, no danger-full-access','paid_model_rerun':'Requires owner YES and hidden key; nothing launched during preparation'}
(new/'PREPARED.json').write_text(json.dumps(receipt,indent=2)+'\n')
# Preflight is non-financial and never asks for or accesses a key.
import importlib.util
spec=importlib.util.spec_from_file_location('benchmark',W/'tools/deepseek-harness-benchmark.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);module.executable_preflight(receipt)
for name,pin in receipt['configuration_hashes'].items():assert hashlib.sha256((new/name).read_bytes()).hexdigest()==pin
print(json.dumps({'prepared':str(new),'baseline':base,'old_configs_unchanged':True,'new_model_processes':0,'key_accessed':False,'review_required_before_real_run':True}))
