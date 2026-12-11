"""Exact real-register corruptions; checker is read-only and never authorizes work."""
import copy, importlib.util, json, pathlib, subprocess, sys
from datetime import datetime, timezone
root=pathlib.Path(sys.argv[1]).resolve()
spec=importlib.util.spec_from_file_location('window_checker',root/'phase-a/launchpad/overnight/check_window.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
data=json.loads((root/'docs/bark/phase-a/2026-10-25/overnight/2026-10-26/TASK-REGISTER.json').read_text())
def exists(ref):
    return subprocess.run(['git','cat-file','-e',ref+'^{commit}'],cwd=root,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0
assert not exists('b'*40)
results=[]
for task,field,value in [('N01','candidate',None),('N01','candidate',''),('N01','candidate',False),('N01','candidate',0),('N01','candidate',[]),('N05','source_candidate','b'*40)]:
    altered=copy.deepcopy(data)
    next(t for t in altered['tasks'] if t['id']==task)['independent_review'][field]=value
    before=copy.deepcopy(altered)
    try:
        response=module.validate(altered,exists,datetime(2026,10,26,5,tzinfo=timezone.utc))
        result={'task':task,'field':field,'value':value,'rejected':False,'status':response['status']}
    except module.WindowError as error:
        result={'task':task,'field':field,'value':value,'rejected':True,'error':str(error)}
    assert altered==before
    results.append(result)
passed=all(row['rejected'] for row in results)
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'results':results,'passed':passed,'no_input_mutation':True},indent=2))
sys.exit(0 if passed else 1)
