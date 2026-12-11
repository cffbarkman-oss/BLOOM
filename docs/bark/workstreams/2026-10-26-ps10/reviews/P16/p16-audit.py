from pathlib import Path
import hashlib,json,subprocess,sys
r=Path(sys.argv[1]).resolve();fresh=Path(sys.argv[2]).resolve();d=r/'docs/bark/workstreams/2026-10-26-ps10/notification-export';sha=lambda b:hashlib.sha256(b).hexdigest();rec=json.loads((d/'RECEIPT.json').read_text());m=json.loads((d/'INTEGRATION.json').read_text());git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=r)
for row in [rec['integrationManifest'],rec['finalBrowser'],rec['finalNode'],*rec['testSources']]:assert sha((r/row['path']).read_bytes())==row['sha256']
for row in [*m['currentRuntime'],*m['unchangedDependencies']]:assert sha((r/row['path']).read_bytes())==row['sha256']
for row in m['unchangedDependencies']:assert (r/row['path']).read_bytes()==git(m['base'],row['path'])
for folder in [d/'evidence/browser-final',fresh]:
 b=json.loads((folder/'BROWSER-RESULTS.json').read_text());assert len(b['checks'])==9 and len(b['source'])==12;assert all(b['cleanup'].values())
 for row in b['source']:assert sha((r/row['path']).read_bytes())==row['sha256']
 for row in b['screenshots']:assert sha((folder/row['file']).read_bytes())==row['sha256']
 for row in b['downloads']:
  f=folder/row['file'];assert sha(f.read_bytes())==row['sha256'];value=json.loads(f.read_text());assert value['actorId']==row['actorId'] and value['projectionVersion']==row['projectionVersion'];assert value['authority']=='NONE';assert not any(k in value for k in ['events','actors','catalog','operation','journal','token'])
original=(r/'phase-a/launchpad/overnight/notification-study/server.mjs').read_text();old=git(m['base'],'phase-a/launchpad/overnight/notification-study/server.mjs').decode();needle="['/projection.mjs','projection.mjs','text/javascript']";assert old.replace(needle,needle+",['/notification-export.mjs','notification-export.mjs','text/javascript'],['/notification-export-ui.mjs','notification-export-ui.mjs','text/javascript']")==original
neg=[]
for rel in ['phase-a/launchpad/overnight/notification-study/notification-export-ui.mjs','phase-a/launchpad/overnight/notification-study/projection.mjs',m['predecessor']['path']]:
 f=r/rel;old=f.read_bytes()
 try:
  f.write_bytes(old+b'\nINDEPENDENT_CORRUPTION');p=subprocess.run(['node','--test','phase-a/launchpad/overnight/notification-study/response-integration.test.mjs'],cwd=r,capture_output=True,text=True);assert p.returncode!=0;neg.append({'path':rel,'exit':p.returncode})
 finally:f.write_bytes(old)
print(json.dumps({'status':'PASS','current_runtime_pins':len(m['currentRuntime']),'unchanged_dependency_pins':len(m['unchangedDependencies']),'test_pins':len(rec['testSources']),'browser_groups_each':9,'browser_pins_each':12,'download_count_each':len(b['downloads']),'server_only_two_static_registrations':True,'actual_corruption_controls':neg,'bytes_restored':True,'fresh_png_matches':{p.name:p.read_bytes()==(d/'evidence/browser-final'/p.name).read_bytes()for p in fresh.glob('*.png')}},indent=2))
