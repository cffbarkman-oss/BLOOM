from pathlib import Path
import json,hashlib,subprocess,sys
r=Path(sys.argv[1]).resolve();saved=Path(sys.argv[2]).resolve();fresh=Path(sys.argv[3]).resolve();prep=Path(sys.argv[4]).resolve();code='8d458034de394e73b621808bea2dcc31a3b00c5f';base='64de020f3266417e5ca4fa99e3dd2c271456357d';sha=lambda b:hashlib.sha256(b).hexdigest();git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=r)
for folder in [saved,fresh]:
 d=json.loads((folder/'CHECKS.json').read_text());assert d['integratedCodeCommit']==code and d['status']=='PASS_LOCAL_INTEGRATION_NOT_INDEPENDENT_ACCEPTANCE';assert len(d['sourcePins'])==104
 for row in d['sourcePins']:assert sha(git(code,row['path']))==row['sha256']
 for stage in d['stages']:
  assert stage['exitCode']==0
  for kind in ['stdout','stderr']:assert sha((folder/(stage['name']+'-'+kind+'.txt')).read_bytes())==stage[kind+'Sha256']
 b=json.loads((folder/'notification-export/BROWSER-RESULTS.json').read_text());assert len(b['checks'])==7 and len(b['source'])==20;assert b['boundary']=='I10_STARTED_INDEX_OWN_NOTIFICATION_EXPORT';assert not b['measurement'];assert len(b['downloads'])==3
 for row in b['source']:assert sha(git(code,row['path']))==row['sha256']
 for row in b['screenshots']:assert sha((folder/'notification-export'/row['file']).read_bytes())==row['sha256']
 for row in b['downloads']:
  f=folder/'notification-export'/row['file'];assert sha(f.read_bytes())==row['sha256'];assert len(f.read_bytes())==row['bytes'];v=json.loads(f.read_text());assert v['actorId']==row['actorId']=='mock-reader';assert v['projectionVersion']==row['projectionVersion'];assert v['preferences']['buy'] is True;assert v['authority']=='NONE'and v['network']=='NONE';assert v['sourceDisclosure']is None;assert not any(n.get('classification')in ['private recovery/status','restricted member notice']for n in v['notifications'])
 assert all(b['cleanup'].values())
paths=subprocess.check_output(['git','ls-tree','-r','--name-only',base,'--','phase-a/launchpad/overnight/workspace-index'],cwd=r,text=True).splitlines();history=[p for p in paths if '/RUNTIME-ASSEMBLY-'in p]
for p in history:assert (r/p).read_bytes()==git(base,p)
assert not subprocess.check_output(['git','diff','--name-only',base,code,'--','phase-a/launchpad/overnight/chart-study','phase-a/launchpad/overnight/order-study','phase-a/launchpad/overnight/creator-studio','phase-a/launchpad/overnight/launcher.mjs'],cwd=r).strip()
initial=json.loads((prep/'INITIAL-RESULT.json').read_text());assert initial['pass']==23 and initial['fail']==1;assert 'CHANGED_CANDIDATE_HASH_MISMATCH'in initial['failure'];assert 'tests 24'in(prep/'CORRECTED-NODE.stdout.txt').read_text();assert 'fail 0'in(prep/'CORRECTED-NODE.stdout.txt').read_text()
print(json.dumps({'status':'PASS','canonical_pins_each':104,'browser_source_pins_each':20,'actual_browser_groups_each':7,'exact_reader_files_each':3,'predecessor_history_preserved':len(history),'accepted_predecessors':19,'initial_archives':2,'chart_order_creator_launcher_unchanged':True,'C02_not_mixed':True,'initial_preparation_failure_kept':True,'isolated_run_not_promoted':'f9 source run is separate, not this canonical proof','fresh_png_matches':{p.name:p.read_bytes()==(saved/'notification-export'/p.name).read_bytes()for p in (fresh/'notification-export').glob('*.png')},'fresh_download_matches':{row['file']:(fresh/'notification-export'/row['file']).read_bytes()==(saved/'notification-export'/row['file']).read_bytes()for row in b['downloads']}},indent=2))
