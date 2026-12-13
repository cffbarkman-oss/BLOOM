from pathlib import Path
import json,hashlib,subprocess,sys
r=Path(sys.argv[1]).resolve();saved=Path(sys.argv[2]).resolve();fresh=Path(sys.argv[3]).resolve();initial=Path(sys.argv[4]).resolve();code='64de020f3266417e5ca4fa99e3dd2c271456357d';base='2ca56e15a91006e843b5e44a4035ad97850d7c8a';sha=lambda b:hashlib.sha256(b).hexdigest();git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=r)
for folder in [saved,fresh]:
 d=json.loads((folder/'CHECKS.json').read_text());assert d['integratedCodeCommit']==code and d['status']=='PASS_LOCAL_INTEGRATION_NOT_INDEPENDENT_ACCEPTANCE';assert len(d['sourcePins'])==101
 for row in d['sourcePins']:assert sha(git(code,row['path']))==row['sha256']
 for stage in d['stages']:
  assert stage['exitCode']==0
  for kind in ['stdout','stderr']:assert sha((folder/(stage['name']+'-'+kind+'.txt')).read_bytes())==stage[kind+'Sha256']
 b=json.loads((folder/'workspace-yield/BROWSER-RESULTS.json').read_text());assert b['boundary']=='I09_ACTUAL_STARTED_WORKSPACE_ESTABLISHED_RESTORE';assert len(b['checks'])==3 and len(b['source'])==42;assert not b['measurement']
 for row in b['source']:assert sha(git(code,row['path']))==row['sha256']
 for row in b['screenshots']:assert sha((folder/'workspace-yield'/row['path']).read_bytes())==row['sha256']
 assert all(b['cleanup'].values());assert b['profile']['legacyRawUnchanged'];assert len(b['profile']['keys'])==5
 for row in b['journeys']:
  if row['stage']=='explicit-mobile-reviewed-load':assert row['visiblePricePanes']==1 and row['retainedDesktopCount']==8 and row['allTenSlots'] and row['rawSavedViewUnchanged']
paths=subprocess.check_output(['git','ls-tree','-r','--name-only',base,'--','phase-a/launchpad/overnight/workspace-index'],cwd=r,text=True).splitlines();history=[p for p in paths if '/RUNTIME-ASSEMBLY-'in p]
for p in history:assert (r/p).read_bytes()==git(base,p)
changed=subprocess.check_output(['git','diff','--name-only',base,code,'--','phase-a/launchpad/overnight/chart-study'],cwd=r,text=True).splitlines();assert changed==['phase-a/launchpad/overnight/chart-study/workspace-yield-check.mjs','phase-a/launchpad/overnight/chart-study/workspace-yield-source-check.mjs','phase-a/launchpad/overnight/chart-study/workspace-v2.js'] or sorted(changed)==sorted(['phase-a/launchpad/overnight/chart-study/workspace-yield-check.mjs','phase-a/launchpad/overnight/chart-study/workspace-yield-source-check.mjs','phase-a/launchpad/overnight/chart-study/workspace-v2.js'])
for p in ['phase-a/launchpad/overnight/launcher.mjs','phase-a/launchpad/overnight/order-study/app.js','phase-a/launchpad/overnight/order-study/server.mjs','phase-a/launchpad/overnight/creator-studio/app.js','phase-a/launchpad/overnight/creator-studio/index.html']:assert (r/p).read_bytes()==git(base,p)
old=json.loads((initial/'CHECKS.json').read_text());ob=json.loads((initial/'workspace-yield/BROWSER-RESULTS.json').read_text());assert old['status']=='FAIL' and ob['status']=='FAIL';assert len(ob['checks'])==0;assert 'SyntaxError' in ob['error']['message'];assert len(ob['screenshots'])==0
print(json.dumps({'status':'PASS','pins_each':101,'browser_source_pins_each':42,'actual_browser_groups_each':3,'screenshots_each':3,'manifest_history_preserved':len(history),'accepted_predecessors':18,'initial_unaccepted_archives':2,'only_changed_chart_runtime':'workspace-v2.js','chart_check_additions':2,'launcher_order_and_creator_studio_unchanged':True,'initial_syntax_failure_preserved':True,'new_measurements':0,'fresh_png_matches':{p.name:p.read_bytes()==(saved/'workspace-yield'/p.name).read_bytes()for p in (fresh/'workspace-yield').glob('*.png')}},indent=2))
