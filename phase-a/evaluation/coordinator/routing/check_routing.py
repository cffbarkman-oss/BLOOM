"""Dry-run routing checks only. No agents, CLI inference or API calls."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile

here=Path(__file__).resolve().parent
with tempfile.TemporaryDirectory(prefix='bark-routing-dry-') as temp:
    prompt=Path(temp)/'prompt.txt';prompt.write_text('Bounded Phase-A synthetic fixture only. No live actions.\n')
    args=[sys.executable,str(here/'dispatch.py'),'--profile','colour_invariance','--task-name','dry_fixture','--prompt-file',str(prompt),'--active-contexts','2','--active-implementers','1','--active-reviewers','0','--role','implementer']
    def run(arguments): return subprocess.run(arguments,capture_output=True,text=True)
    valid=run(args);assert valid.returncode==0,valid.stderr
    record=json.loads(valid.stdout)
    assert record['payload']['model']=='gpt-6.1-sol' and record['payload']['reasoning_effort']=='high'
    assert record['payload']['fork_turns']=='none' and 'Fast' not in record['payload']
    rejected=[]
    for name,key,value in [('capacity','--active-contexts','4'),('implementer_capacity','--active-implementers','2'),('unknown_profile','--profile','invented_model_winner'),('invalid_task_name','--task-name','../bad'),('negative_roles','--active-reviewers','-1')]:
        copy=args.copy();copy[copy.index(key)+1]=value
        assert run(copy).returncode!=0,name;rejected.append(name)
    assert run(args+['--Fast','true']).returncode!=0;rejected.append('unsupported_Fast_flag')
    prompt.write_text('');assert run(args).returncode!=0;rejected.append('empty_prompt')
print(json.dumps({'status':'passed','valid_profile':'colour_invariance ->gpt-6.1-sol/high; fork none','rejected':rejected,'provider_calls':0,'agent_dispatches':0,'CLI_inference_calls':0,'scope':'Dry-run payload validation only; not a model performance or billing benchmark'},indent=2))
