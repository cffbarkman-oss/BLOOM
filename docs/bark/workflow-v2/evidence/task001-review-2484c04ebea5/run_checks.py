import copy, hashlib, json, os, shutil, subprocess, sys
from pathlib import Path
from datetime import datetime, timezone

OUT=Path(__file__).resolve().parent
RECON=OUT/'reconstructed'
OLD=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/migration/docs/bark/workflow-v2/evidence/task001-review-c86b277a3287')
TMP=OUT/'tmp';TMP.mkdir(exist_ok=True)
env=dict(os.environ,PYTHONDONTWRITEBYTECODE='1',TMPDIR=str(TMP),TMP=str(TMP),TEMP=str(TMP))
results=[]

def run(name,cmd,cwd=RECON,expected=0):
    started=datetime.now(timezone.utc).isoformat()
    p=subprocess.run(cmd,cwd=cwd,env=env,capture_output=True)
    prefix=OUT/'logs'/name
    prefix.with_suffix('.stdout').write_bytes(p.stdout);prefix.with_suffix('.stderr').write_bytes(p.stderr)
    row={'name':name,'command':cmd,'cwd':str(cwd),'started_utc':started,
        'exit_code':p.returncode,'expected_exit':expected,'expected_exit_matches':p.returncode==expected,
        'stdout':str(prefix.with_suffix('.stdout').relative_to(OUT)),
        'stderr':str(prefix.with_suffix('.stderr').relative_to(OUT)),
        'stdout_sha256':hashlib.sha256(p.stdout).hexdigest(),'stderr_sha256':hashlib.sha256(p.stderr).hexdigest(),
        'profile':'Existing restricted native CONTROL profile; no escalation or unrestricted execution',
        'environment_overrides':{'PYTHONDONTWRITEBYTECODE':'1','TMPDIR':str(TMP),'TMP':str(TMP),'TEMP':str(TMP)}}
    results.append(row)
    (OUT/'ACTUAL-TEST-RUNS.json').write_text(json.dumps(results,indent=2)+'\n')
    print(name,p.returncode,flush=True)
    return p

if __name__=='__main__':
    fixtures=OUT/'tests/original-ordering';fixtures.mkdir(exist_ok=True)
    for direction in ['forward','reverse']:
        shutil.copyfile(OLD/('logs/ordering-'+direction+'.json'),fixtures/('ordering-'+direction+'.json'))
    focused=run('focused-14',[sys.executable,'-B','-m','unittest','discover','-s','tests','-p','test_bark_scorecard.py'])
    independent=run('independent-8',[sys.executable,'-B',str(OUT/'tests/independent_checks.py')])
    data=json.loads((fixtures/'ordering-forward.json').read_text())
    valid=copy.deepcopy(data)
    missing=copy.deepcopy(data)
    for t in missing['tasks']:t.pop('costs')
    empty={**data,'tasks':[]}
    invalid=copy.deepcopy(data);invalid['tasks'][0]['costs'][0]['kind']='list-price-estimate'
    for label,fixture in [('valid',valid),('missing-cost',missing),('empty',empty),('invalid-list-price',invalid)]:
        path=OUT/'tests'/(label+'.json');path.write_text(json.dumps(fixture,indent=2)+'\n');before=path.read_bytes()
        outputs={}
        for source in ['base','revision2','reconstructed']:
            options=[[]] if source=='base' else [[],['--format','json'],['--format','markdown']]
            for option in options:
                mode=option[-1] if option else 'default'
                expected=1 if (label=='missing-cost' and mode!='markdown') or label=='invalid-list-price' else 0
                p=run('cli-'+label+'-'+source+'-'+mode,[sys.executable,'-B',str(OUT/source/'scripts/bark_scorecard.py'),str(path),*option],expected=expected)
                outputs[(source,mode)]=p
                assert p.returncode==expected
                if label=='missing-cost' and mode!='markdown':assert b'Decimal is not JSON serializable' in p.stderr
                if label=='valid' or label=='empty':
                    if mode!='markdown':assert json.loads(p.stdout)==json.loads(outputs[('base','default')].stdout)
                if label=='missing-cost' and mode=='markdown':assert b'Actual account cost (USD): unavailable' in p.stdout
        assert path.read_bytes()==before
    assert focused.returncode==independent.returncode==0
    assert all(r['expected_exit_matches'] for r in results)
    print('All expected outcomes verified; failing CLI cases intentionally reproduce validation/preserved base limitation.')
