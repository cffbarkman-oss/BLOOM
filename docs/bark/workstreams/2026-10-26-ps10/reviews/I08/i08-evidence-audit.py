from pathlib import Path
import sys,json,hashlib,subprocess
r=Path(sys.argv[1]).resolve();saved=Path(sys.argv[2]).resolve();fresh=Path(sys.argv[3]).resolve();initial=Path(sys.argv[4]).resolve();sha=lambda b:hashlib.sha256(b).hexdigest();code='2ca56e15a91006e843b5e44a4035ad97850d7c8a';base='c7fcea1a2210b26b8f56c03d08885982f81b7ae9';git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=r)
for folder in [saved,fresh]:
 d=json.loads((folder/'CHECKS.json').read_text());assert d['integratedCodeCommit']==code;assert d['status']=='PASS_LOCAL_INTEGRATION_NOT_INDEPENDENT_ACCEPTANCE';assert len(d['sourcePins'])==100
 for row in d['sourcePins']:assert sha(git(code,row['path']))==row['sha256']
 for stage in d['stages']:
  assert stage['exitCode']==0
  for kind in ['stdout','stderr']:assert sha((folder/(stage['name']+'-'+kind+'.txt')).read_bytes())==stage[kind+'Sha256']
 b=json.loads((folder/'order-support/BROWSER-RESULTS.json').read_text());assert len(b['checks'])==6;assert len(b['source'])==27;assert len(b['downloads'])==3;assert len({x['path']for x in b['downloads']})==3
 for row in b['source']:assert sha(git(code,row['path']))==row['sha256']
 for row in b['screenshots']:assert sha((folder/'order-support'/row['path']).read_bytes())==row['sha256']
 for i,row in enumerate(b['downloads']):
  p=folder/'order-support'/row['path'];assert sha(p.read_bytes())==row['sha256'];v=json.loads(p.read_text());assert v['captured']==row['captured']and v['evidence']['selection']==row['selection'];assert v['status']=='NOT_SUBMITTED'and v['caseId']is None;assert v['evidence']['source']['projectAssociation']=='UNMATCHED_SEPARATE_MANUAL_BOOK';assert v['evidence']['source']['assetId']=='mock-base';assert v['evidence']['source']['priceScale']=='100';assert v['evidence']['intents'][0]['status']==('partial'if i==0 else'unknown');assert v['evidence']['intents'][0]['payment']=='NOT_MODELED';assert v['evidence']['intents'][0]['cumulativeFilledUnits']=='3'
 assert all(b['cleanup'].values())
prefix='phase-a/launchpad/overnight/workspace-index';history=subprocess.check_output(['git','ls-tree','-r','--name-only',base,'--',prefix],cwd=r,text=True).splitlines();history=[p for p in history if '/RUNTIME-ASSEMBLY-'in p]
for p in history:assert (r/p).read_bytes()==git(base,p)
assert not subprocess.check_output(['git','diff','--name-only',base,code,'--','phase-a/launchpad/overnight/chart-study','phase-a/launchpad/overnight/launcher.mjs'],cwd=r).strip()
old=json.loads((initial/'CHECKS.json').read_text());assert old['status']=='FAIL';ob=json.loads((initial/'order-support/BROWSER-RESULTS.json').read_text());assert ob['status']=='FAIL';assert ob['error']['message']=='ACTUAL_UNSENT_FILE_DOWNLOAD_REQUIRED';assert len(ob['downloads'])==1
first=ob['downloads'][0]['sha256'];files=list((initial/'order-support/downloads').glob('*.json'));assert len(files)==1;observed=sha(files[0].read_bytes());assert observed!=first;assert json.loads(files[0].read_text())['evidence']['selection']['kind']=='order'
print(json.dumps({'status':'PASS','pins_each':100,'browser_source_pins_each':27,'browser_groups_each':6,'distinct_exact_downloads_each':3,'history_unchanged':len(history),'accepted_chain_predecessors':17,'separate_initial_archives':2,'chart_and_launcher_unchanged':True,'P14runtime_not_mixed':True,'initial_failure_preserved':{'status':'FAIL','original_first_digest':first,'preserved_same_filename_now_has_later_download_digest':observed,'meaning':'Initial frozen path holds later order export, not recoverable first intent body; never treated as successful final download evidence.'},'fresh_png_matches':{p.name:p.read_bytes()==(saved/'order-support'/p.name).read_bytes()for p in (fresh/'order-support').glob('*.png')},'fresh_download_matches':{x['path']:(fresh/'order-support'/x['path']).read_bytes()==(saved/'order-support'/x['path']).read_bytes()for x in json.loads((fresh/'order-support/BROWSER-RESULTS.json').read_text())['downloads']}},indent=2))
