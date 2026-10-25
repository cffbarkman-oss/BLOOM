"""Dry-run native routing/reuse/speed controls. Never dispatches agents or calls inference."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile

here=Path(__file__).resolve().parent
record=here.parent/'reuse/UI-STUDY.json'
with tempfile.TemporaryDirectory(prefix='bark-routing-dry-') as temp:
    temp=Path(temp);prompt=temp/'prompt.txt';prompt.write_text('Bounded synthetic UI work only; no live actions.\n')
    args=[sys.executable,str(here/'dispatch.py'),'--profile','synthetic_workspace_study','--task-name','dry_fixture','--prompt-file',str(prompt),'--active-contexts','2','--active-implementers','1','--active-reviewers','0','--role','implementer','--interface','followup','--target','night_orchard_colours','--reuse-record',str(record),'--reuse-justification','Existing qualified primitives and original bounded Bark composition apply to this synthetic study.','--tool-capsules',str(here.parent/'reuse/TOOL-CAPSULES.json'),'--tool-task','UI','--task-id','UI-WORKSPACE-STUDY']
    def run(arguments):return subprocess.run(arguments,capture_output=True,text=True)
    valid=run(args);assert valid.returncode==0,valid.stderr
    result=json.loads(valid.stdout);assert result['status']=='dry_run_validated_request'
    assert result['interface']=='collaboration.followup_task'
    assert set(result['payload'])=={'target','message'}
    assert result['setting_mutation'] is False and result['owner_speed_intent']=='ultrafast'
    rejected=[]
    for name,key,value in [('role_overflow','--active-contexts','5'),('implementer_overflow','--active-implementers','3'),('unknown_profile','--profile','invented_winner'),('malformed_task','--task-name','../bad'),('foreign_context','--target','some_other_chat'),('wrong_task_tool_key','--tool-task','coordinator'),('wrong_task_id','--task-id','ROUTING')]:
        copy=args.copy();copy[copy.index(key)+1]=value;assert run(copy).returncode!=0,name;rejected.append(name)
    assert run(args+['--Fast','true']).returncode!=0;rejected.append('unsupported_Fast_flag')
    missing=args.copy();i=missing.index('--reuse-record');del missing[i:i+2]
    assert run(missing).returncode!=0;rejected.append('missing_significant_reuse_record')
    missing_tools=args.copy();i=missing_tools.index('--tool-capsules');del missing_tools[i:i+2]
    assert run(missing_tools).returncode!=0;rejected.append('missing_task_tool_capsule')
    original=json.loads(record.read_text())
    for name,mutate in [('empty_evidence',lambda x:x.update(source_evidence=[])),('missing_dimension',lambda x:x['assessment_dimensions'].pop('security')),('invented_classification',lambda x:x['routes'][0].update(classification='F')),('evidence_hash_drift',lambda x:x['source_evidence'][0].update(sha256='0'*64)),('missing_ownership',lambda x:x['ownership'].pop('duplicates_shared_intelligence')),('empty_recommendation',lambda x:x.update(recommendation=''))]:
        value=json.loads(json.dumps(original));mutate(value);bad=temp/(name+'.json');bad.write_text(json.dumps(value));copy=args.copy();copy[copy.index('--reuse-record')+1]=str(bad);assert run(copy).returncode!=0,name;rejected.append(name)
    spawn=args.copy();spawn[spawn.index('--interface')+1]='spawn'
    blocked=run(spawn);assert blocked.returncode==0,blocked.stderr
    value=json.loads(blocked.stdout);assert value['status']=='blocked_unsupported_speed_preservation' and 'payload' not in value
    prompt.write_text('');assert run(args).returncode!=0;rejected.append('empty_prompt')
print(json.dumps({'status':'passed','valid':'Existing-context followup with actual reviewed reuse record; no model/effort/speed fields','rejected':rejected,'blocked':'Fresh model-selection spawn cannot express Ultrafast preservation','provider_calls':0,'agent_dispatches':0,'CLI_inference_calls':0,'limits':'Receipt/schema checks plus coordinator acceptance; not universal prevention of direct tool calls or proof of effective speed'},indent=2))
