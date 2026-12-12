"""Coordinator-owned exact source extractor. Run once into a NEW empty task workspace."""
import base64,hashlib,json,pathlib,subprocess,sys,os
package=pathlib.Path(sys.argv[1]); destination=pathlib.Path(sys.argv[2]).expanduser().absolute()
raw=package.read_bytes()
assert hashlib.sha256(raw).hexdigest()=='d65ef51e0263c1ba057866787f50ee95bc74e8457c4481ce2bf637a96a79193b','SOURCE_PACKAGE_MISMATCH'
assert not destination.exists(),'NEW_TASK_DIRECTORY_REQUIRED'
x=json.loads(raw); entries=[]; seen=set()
for row in x['files']:
 p=pathlib.PurePosixPath(row['path']);assert not p.is_absolute() and '..' not in p.parts and str(p)==row['path'] and p.parts[0]!='.git' and str(p) not in seen
 seen.add(str(p));b=base64.b64decode(row['content'],validate=True);assert len(b)==row['bytes'] and hashlib.sha256(b).hexdigest()==row['sha256'];entries.append((p,b))
destination.mkdir(parents=True)
for p,b in entries:
 f=destination/str(p);f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(b)
base_manifest={'source_commit':x['source_commit'],'files':[{k:v for k,v in row.items() if k!='content'} for row in x['files']]}
(destination/'CP-C03-BASE-MANIFEST.json').write_text(json.dumps(base_manifest,indent=2)+'\n')
(destination/'.gitignore').write_text('.claude-results/\n')
commands=[['git','init','-b','claude/cp-c03-clock'],['git','add','--','.'],['git','-c','user.name=CP-C03 local snapshot','-c','user.email=cp-c03@invalid.example','-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null','commit','-m','Exact selected-file CP-C03 source snapshot; not upstream history']]
env=dict(os.environ);env['GIT_CONFIG_GLOBAL']='/dev/null';env['GIT_CONFIG_SYSTEM']='/dev/null'
for c in commands:subprocess.run(c,cwd=destination,env=env,check=True,capture_output=True)
local_base=subprocess.check_output(['git','rev-parse','HEAD'],cwd=destination,env=env,text=True).strip()
print(json.dumps({'task':'CP-C03','workspace':str(destination),'source_commit':x['source_commit'],'local_snapshot_commit':local_base,'not_upstream_git_history':True,'files_verified':len(entries),'no_remote':True}))
