import sys,json,pathlib,hashlib,shutil,tempfile
sys.path.insert(0,'phase-a/launchpad/holder-comparison')
from check import ROOT,verify
cache=pathlib.Path('/workspace/BARK-phase-a-2026-10-25/phase-a/launchpad/holder-comparison/.objects');dbc=pathlib.Path('/workspace/BARK-launchpad-protocol-research/phase-a/launchpad/research/.objects/MeteoraAg__dynamic-bonding-curve')
rejections=[]
with tempfile.TemporaryDirectory(prefix='bark-holder-receipts-') as temp:
 root=pathlib.Path(temp)/'receipt'
 def reset():
  if root.exists():shutil.rmtree(root)
  shutil.copytree(ROOT,root,ignore=shutil.ignore_patterns('__pycache__'))
 def deny(name,**kwargs):
  try:verify(root,**kwargs)
  except ValueError as e:rejections.append({'case':name,'reason':str(e)})
  else:raise AssertionError(name+' accepted')
 reset();p=root/'SOURCE-EVIDENCE.json';data=json.loads(p.read_text());e=data['sources'][0]['excerpts'][0];target=root/e['local'];raw=bytearray(target.read_bytes());raw[0]^=1;target.write_bytes(raw);deny('same-length excerpt mutation')
 e['sha256']=hashlib.sha256(raw).hexdigest();p.write_text(json.dumps(data));verify(root);deny('resealed excerpt fails immutable source binding',cache_root=cache,dbc_cache=dbc)
 reset();p=root/'DBC-INTERFACE-COMPARISON.json';data=json.loads(p.read_text())
 for row in data['records']:row['selected_instructions'][0]['name']='fake_same_in_both_receipts'
 p.write_text(json.dumps(data));verify(root);deny('coordinated selected-IDL rewrite fails actual full IDL',cache_root=cache,dbc_cache=dbc)
 reset();data=json.loads((root/'SOURCE-EVIDENCE.json').read_text());e=data['sources'][0]['excerpts'][0];target=root/e['local'];target.unlink();target.symlink_to(ROOT/e['local']);deny('matching-byte symlink escape')
print(json.dumps({'status':'PASS','independent_negative_controls':rejections,'portable_limit_confirmed':'internal record consistency only; full-cache pins establish source binding'},indent=2))
