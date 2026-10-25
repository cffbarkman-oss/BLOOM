"""Adjudicate eight mechanical receipt cases; never invokes a model or promotes routing."""
from pathlib import Path
import json
import hashlib
import argparse
import re

here=Path(__file__).resolve().parent
trial=json.loads((here/'MECHANICAL-TRIAL.json').read_text())
parser=argparse.ArgumentParser()
parser.add_argument('--snapshot',type=Path,help='Existing exact e886352 source export; default is the recorded WORKING path')
args=parser.parse_args()
snapshot=args.snapshot or Path(trial['source_snapshot'])
cases=json.loads((snapshot/'phase-a/evaluation/coordinator/routing/MECHANICAL-CASES.json').read_text())['cases']
assert hashlib.sha256((snapshot/'phase-a/evaluation/coordinator/routing/MECHANICAL-CASES.json').read_bytes()).hexdigest()==trial['cases_sha256']
for capsule in trial['input_capsules']:
    relative=Path(capsule['path'])
    assert not relative.is_absolute() and '..' not in relative.parts
    source=snapshot/relative
    if source.is_dir():
        values={x.name:hashlib.sha256(x.read_bytes()).hexdigest() for x in sorted(source.glob('*.png'))}
        assert len(values)==capsule['files']
        raw=json.dumps(values,sort_keys=True).encode()
    else:
        raw=source.read_bytes()
    assert hashlib.sha256(raw).hexdigest()==capsule['sha256']
expected=[True,False,True,False,True,True,False,False]
required=[['667'],['1094'],['1053'],['false'],['Night Orchard','not selected'],['7'],['backup'],['unrun']]
assert hashlib.sha256((here/'MECHANICAL-PROMPT.txt').read_bytes()).hexdigest()==trial['prompt_sha256']
scores=[]
for entry in trial['results']:
    output=json.loads((here/entry['output']).read_text())['results']
    assert len(output)==len(cases)==8
    for answer,case,truth,words in zip(output,cases,expected,required,strict=True):
        assert set(answer)=={'id','correct','observed','source'}
        assert answer['id']==case['id'] and type(answer['correct']) is bool and answer['correct']==truth
        assert answer['source']==case['source']
        assert all(re.search(r'(?<!\w)'+re.escape(word)+r'(?!\w)',answer['observed'],re.IGNORECASE) for word in words),answer['id']
        if answer['id']=='C07':
            assert re.search(r'\b(?:not|never)\b',answer['observed'],re.IGNORECASE)
    scores.append({'requested_model':entry['requested_model'],'mandatory_verdicts':8,'source_paths':8,'observed_value_controls':8})
print(json.dumps({'status':'passed','scores':scores,'promotion':False,'limits':'Transparent eight-case source-receipt set only. No model/effort/speed/cost winner or security/architecture qualification. Independent adjudication required for any broader promotion.','provider_calls':0},indent=2))
