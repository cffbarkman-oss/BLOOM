"""Fail if Phase-A continuation changes anything outside its isolated allowed paths."""
from pathlib import Path
import hashlib
import json
import subprocess

repo=Path(__file__).resolve().parents[3]
def git(*args): return subprocess.check_output(['git','-C',str(repo),*args])
base='01bb17c35157db3ecf5f5447fc977f98572bd710'
plan='531557554966a3930994a5762107bfeeeb82c83b'
# No older app/docs/workflow/artifact changes are allowed by this checkpoint.
changed=git('diff','--name-only',plan,'HEAD').decode().splitlines()
assert all(p.startswith(('phase-a/','docs/bark/phase-a/2026-10-25/')) for p in changed),changed
# Keep all six approved-for-review images and original art source byte-identical.
preserved=git('ls-tree','-r','--name-only',base,'--','phase-a/public','docs/bark/phase-a/2026-10-25/previews').decode().splitlines()
for path in preserved:
    assert (repo/path).read_bytes()==git('show',f'{base}:{path}'),path
print(json.dumps({'status':'passed','reviewed_base':base,'plan_base':plan,'phase_a_paths_only':len(changed),'original_art_browser_source_and_preview_files_unchanged':len(preserved),'scope':'Preserves reviewed visual slice; kernel UTC fix and new evaluation files are explicitly permitted'},indent=2))
