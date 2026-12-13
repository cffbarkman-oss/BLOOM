from pathlib import Path
import os,stat,hashlib,json,subprocess,sys
ROOT=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/pilot-001')
OUT=ROOT/'integration-review-master-20261101';BUILD=ROOT/'integration-build';C=BUILD/'candidate-master-20261101';B=BUILD/'approved-base'
def sha(b):return hashlib.sha256(b).hexdigest()
def blob(b):return hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()
def inventory(root):
 d={}
 for p in sorted(root.rglob('*')):
  rel=p.relative_to(root).as_posix()
  if len(sys.argv)>1 and sys.argv[1]=='after' and (rel=='phase-a/dist' or rel.startswith('phase-a/dist/')):continue
  s=p.lstat()
  if stat.S_ISDIR(s.st_mode):continue
  assert stat.S_ISREG(s.st_mode),('nonregular',rel)
  raw=p.read_bytes();d[rel]={'mode':'100755' if s.st_mode&0o111 else '100644','sha':blob(raw),'sha256':sha(raw),'bytes':len(raw),'posix_mode':oct(stat.S_IMODE(s.st_mode))}
 return d
def tree_id(rows):
 tree={}
 for path,row in rows.items():
  cursor=tree
  parts=path.split('/')
  for part in parts[:-1]:cursor=cursor.setdefault(part,{})
  cursor[parts[-1]]=(row['mode'],row['sha'])
 def calc(node):
  entries=[]
  for name,val in node.items():
   mode,oid=('40000',calc(val)) if isinstance(val,dict) else val
   entries.append((name+('/' if mode=='40000' else ''),mode.encode()+b' '+name.encode()+b'\0'+bytes.fromhex(oid)))
  raw=b''.join(v for k,v in sorted(entries));return hashlib.sha1(b'tree '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
 return calc(tree)
mraw=(BUILD/'CANDIDATE-MASTER-20261101-MANIFEST.json').read_bytes();assert sha(mraw)=='ab6bc2070ef21351be60e771661669c61a7f50c2c8276823006b5d5856ec920d';m=json.loads(mraw)
bm=json.loads((BUILD/'BASE-MANIFEST.json').read_bytes());base=inventory(B);cand=inventory(C)
assert len(base)==5495==bm['leaf_count'];assert tree_id(base)=='4c361df8b637fe04b6f81df127cdf6e34028fc9b'
assert set(base)=={r['path'] for r in bm['files']}
for r in bm['files']:
 a=base[r['path']];assert (a['sha'],a['sha256'],a['bytes'],a['mode'])==(r['git_blob'],r['sha256'],r['bytes'],r['mode']),r['path']
expected=dict(base)
for r in m['changes']:
 path=r['path'];assert r['before_sha']==base.get(path,{}).get('sha'),('preimage',path)
 expected[path]={k:r[k] for k in ['mode','sha','sha256','bytes']}
assert len(m['changes'])==len({r['path'] for r in m['changes']})==308
assert set(cand)==set(expected),{'extra':sorted(set(cand)-set(expected)),'missing':sorted(set(expected)-set(cand))}
for path,row in expected.items():
 assert all(cand[path][k]==row[k] for k in ['mode','sha','sha256','bytes']),('candidate mismatch',path)
assert not any(x['path'].startswith('.github/') for x in m['changes'])
worker=[x['path'] for x in m['changes'] if x['provenance'].startswith('AcceptedTask001')]
manifest=ROOT/'submitted-2484c04ebea5/snapshot/MANIFEST.json';assert sha(manifest.read_bytes())=='2484c04ebea55c0b8f8c5a7d5ee42b2bbf49ba966d84e3c4f8b39aacaa6576be';sm=json.loads(manifest.read_bytes())
assert set(worker)==set(sm['changes'])
for r in sm['evidence']['files']:
 assert cand[r['path']]['sha256']==r['sha256'] and cand[r['path']]['bytes']==r['bytes'] and cand[r['path']]['posix_mode']==oct(r['mode'])
# Compare complete actual accepted reconstructed worker source bytes separately.
review=json.loads((ROOT/'review-2484c04ebea5/CONTROL-REVIEW.json').read_bytes())
print('reconstruction',review['capture_reconstruction']);print('binding',review['assignment_binding']);print('prior',review['prior_review'])
for doc in ['AGENTS.md','CLAUDE.md']:
 old=(B/doc).read_bytes();new=(C/doc).read_bytes();assert new.endswith(old);assert len(new)-len(old)==2600
stage='after' if len(sys.argv)>1 else 'before'
if stage=='after':
 before=json.loads((OUT/'source-inventory-before.json').read_bytes());assert before==cand,'source bytes or complete modes changed after tests'
(OUT/('source-inventory-'+stage+'.json')).write_text(json.dumps(cand,sort_keys=True))
result={'stage':stage,'status':'PASS','manifest_sha256':sha(mraw),'base_manifest_sha256':sha((BUILD/'BASE-MANIFEST.json').read_bytes()),'base_commit':bm['approved_commit'],'base_tree':tree_id(base),'base_files':len(base),'candidate_files':len(cand),'candidate_tree':tree_id(cand),'changes':len(m['changes']),'inherited_unchanged':len(cand)-len(m['changes']),'worker_files':worker,'supplemental_files':len(m['changes'])-len(worker),'workflows_inherited_exactly':True,'root_doc_historical_suffixes_exact':True,'generated_exclusion':'phase-a/dist only' if stage=='after' else None,'pins':{r['path']:{k:r[k] for k in ['mode','before_sha','sha','sha256','bytes','provenance']} for r in m['changes']}}
(OUT/('integrity-'+stage+'.json')).write_text(json.dumps(result,indent=2)+'\n');print(json.dumps({k:v for k,v in result.items() if k!='pins'},indent=2))
