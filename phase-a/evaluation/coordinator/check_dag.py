"""Validate the bounded task graph and report ready tasks; never launches work."""
from pathlib import Path
import json
import hashlib

root = Path(__file__).resolve().parents[3]
register = json.loads((root/'docs/bark/phase-a/2026-10-25/TASK-REGISTER.json').read_text())
assert register['max_active_contexts'] == 4
assert register['budget_usd_new_spend'] == 0 and register['cap_engineering_days'] == 5
for capsule in register.get('capsules', []):
    path = Path(capsule['path'])
    assert not path.is_absolute() and '..' not in path.parts
    assert hashlib.sha256((root/path).read_bytes()).hexdigest() == capsule['sha256'], str(path)
nodes = {row['id']:row for row in register['dag']}
assert len(nodes)==len(register['dag'])
visited=set(); visiting=set()
def visit(key):
    assert key in nodes, f'Unknown dependency {key}'
    assert key not in visiting, f'Cycle through {key}'
    if key in visited: return
    visiting.add(key)
    for dependency in nodes[key]['depends_on']: visit(dependency)
    visiting.remove(key); visited.add(key)
for key in nodes: visit(key)
active=[row for row in nodes.values() if row['state']=='in_progress']
assert len({row['owner'] for row in active}) <= 4
leases=[]
for row in active:
    for path in row.get('lease',{}).get('files',[]):
        for other,owner in leases:
            if owner != row['owner']:
                assert not (path==other or path.startswith(other.rstrip('/')+'/') or other.startswith(path.rstrip('/')+'/')), f'Overlapping owners: {owner}, {row["owner"]}'
        leases.append((path,row['owner']))
complete={'accepted','verified','complete'}
ready=[row['id'] for row in nodes.values() if row['state']=='waiting' and all(nodes[d]['state'] in complete for d in row['depends_on'])]
print(json.dumps({'status':'passed','nodes':len(nodes),'acyclic':True,'active_owners':sorted({row['owner'] for row in active}),'ready':ready,'blocked':[{ 'id':r['id'],'question':r.get('question',r.get('reason'))} for r in nodes.values() if r['state'].startswith('blocked')],'execution':'Read-only readiness report; no background automation, phase advancement or implicit authorization'},indent=2))
