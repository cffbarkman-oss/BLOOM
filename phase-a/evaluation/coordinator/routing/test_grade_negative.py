"""Reject false observed counts/status and tampered routing evidence in disposable copies."""
from pathlib import Path
import tempfile
import shutil
import subprocess
import sys
import json
here=Path(__file__).resolve().parent
snapshot=json.loads((here/'MECHANICAL-TRIAL.json').read_text())['source_snapshot']
checks=[]
with tempfile.TemporaryDirectory(prefix='bark-grade-negative-') as temporary:
    root=Path(temporary)
    def probe(name,mutate):
        target=root/name;shutil.copytree(here,target,ignore=shutil.ignore_patterns('__pycache__'))
        mutate(target)
        result=subprocess.run([sys.executable,str(target/'grade_mechanical.py'),'--snapshot',snapshot],capture_output=True,text=True)
        return result.returncode
    assert probe('valid',lambda p:None)==0
    def output_change(path,case,field,value):
        p=path/'MECHANICAL-BASELINE-OUTPUT.json';data=json.loads(p.read_text());next(r for r in data['results'] if r['id']==case)[field]=value;p.write_text(json.dumps(data))
    variants=[('wrong_integer',lambda p:output_change(p,'C01','observed','6670 manifest entries')),('wrong_line_count',lambda p:output_change(p,'C03','observed','10530 lines')),('false_suffix',lambda p:output_change(p,'C04','observed','falsey')),('unrun_suffix',lambda p:output_change(p,'C08','observed','unrunnable')),('wrong_verdict',lambda p:output_change(p,'C01','correct',False)),('wrong_source',lambda p:output_change(p,'C01','source','other.json')),('prompt_drift',lambda p:(p/'MECHANICAL-PROMPT.txt').write_text('changed'))]
    def trial_change(p,key,value):
        f=p/'MECHANICAL-TRIAL.json';data=json.loads(f.read_text());data[key]=value;f.write_text(json.dumps(data))
    variants += [('case_pin_drift',lambda p:trial_change(p,'cases_sha256','0'*64)),('source_capsule_drift',lambda p:trial_change(p,'input_capsules',[{'path':'docs/bark/CURRENT-PLAN.json','sha256':'0'*64}]))]
    for name,mutate in variants:
        assert probe(name,mutate)!=0,name;checks.append(name)
print(json.dumps({'status':'passed','valid_receipt':'accepted','tampered_receipts_rejected':checks,'source_files_modified':0,'provider_calls':0},indent=2))
