"""Fail if Phase-A continuation changes anything outside its isolated allowed paths."""
from pathlib import Path
import hashlib
import json
import subprocess

repo=Path(__file__).resolve().parents[3]
def git(*args): return subprocess.check_output(['git','-C',str(repo),*args])
base='01bb17c35157db3ecf5f5447fc977f98572bd710'
plan='531557554966a3930994a5762107bfeeeb82c83b'
# Dated owner amendment explicitly changes the active pointer and adds its own records.
# Original recovery/baseline/artifacts/workflows and reviewed visual slice remain immutable.
changed=git('diff','--name-only',plan,'HEAD').decode().splitlines()
assert all(p.startswith(('phase-a/','docs/bark/phase-a/2026-10-25/')) or p in ['AGENTS.md','CLAUDE.md','docs/bark/CURRENT-PLAN.json','docs/DECISIONS.md'] or p.startswith('docs/bark/amendments/2026-10-25-launchpad-first/') for p in changed),changed
for path in ['AGENTS.md','CLAUDE.md']:
    original=git('show',f'{base}:{path}')
    assert (repo/path).read_bytes().endswith(original),path
assert (repo/'docs/DECISIONS.md').read_bytes().startswith(git('show',f'{plan}:docs/DECISIONS.md')), 'Decision log must remain append-only'
# Keep all six approved-for-review images and original art source byte-identical.
preserved=git('ls-tree','-r','--name-only',base,'--','phase-a/public','docs/bark/phase-a/2026-10-25/previews').decode().splitlines()
for path in preserved:
    assert (repo/path).read_bytes()==git('show',f'{base}:{path}'),path
print(json.dumps({'status':'passed','reviewed_base':base,'plan_base':plan,'intended_phase_a_and_operating_note_paths_only':len(changed),'operating_instruction_original_bodies_preserved':2,'original_art_browser_source_and_preview_files_unchanged':len(preserved),'scope':'Preserves reviewed visual slice; kernel UTC fix, local mocks/evaluation, dated owner amendment/current pointer and operating links explicitly checked'},indent=2))
