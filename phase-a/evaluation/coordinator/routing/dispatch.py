"""Validate bounded native-tool requests. No provider calls, launches or universal enforcement."""
from pathlib import Path
import argparse
import hashlib
import json
import re
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'reuse'))
from validate_reuse import validate_record,validate_tools

parser=argparse.ArgumentParser()
parser.add_argument('--profile',required=True)
parser.add_argument('--task-name',required=True)
parser.add_argument('--prompt-file',type=Path,required=True)
parser.add_argument('--active-contexts',type=int,required=True)
parser.add_argument('--active-implementers',type=int,required=True)
parser.add_argument('--active-reviewers',type=int,required=True)
parser.add_argument('--role',choices=['implementer','reviewer'],required=True)
parser.add_argument('--interface',choices=['spawn','followup'],default='spawn')
parser.add_argument('--target',help='Known existing context for followup; no model/effort/speed mutation')
parser.add_argument('--significant-implementation',action='store_true')
parser.add_argument('--reuse-record',type=Path)
parser.add_argument('--reuse-justification')
parser.add_argument('--no-implementation-reason')
parser.add_argument('--tool-capsules',type=Path)
parser.add_argument('--tool-task')
parser.add_argument('--task-id',help='Registered task ID for task-specific tool binding')
args=parser.parse_args()
policy=json.loads(Path(__file__).with_name('POLICY.json').read_text())
assert re.fullmatch('[a-z0-9_]+',args.task_name)
assert 1<=args.active_contexts<=policy['max_contexts_including_coordinator']
assert 0<=args.active_implementers<=policy['max_implementer_evaluators']
assert 0<=args.active_reviewers<=policy['max_read_only_reviewers']
assert args.active_contexts==1+args.active_implementers+args.active_reviewers
profile=policy['profiles'][args.profile]
assert profile['reasoning_effort'] in policy['supported_declared_catalog'][profile['model']]
prompt=args.prompt_file.read_text();assert prompt.strip()
needs_reuse=args.significant_implementation or profile.get('requires_reuse_record',False)
reuse=None
tools=None
if args.reuse_record:
    reuse=validate_record(args.reuse_record)
    assert args.reuse_justification and len(args.reuse_justification)>=20
elif needs_reuse:
    raise AssertionError('Significant implementation needs an actual reviewed reuse record')
else:
    assert args.no_implementation_reason and len(args.no_implementation_reason)>=20,'Small/read-only task needs an explicit no-implementation reason or justified existing record'
if args.tool_capsules:
    assert args.tool_task and args.task_id
    tools=validate_tools(args.tool_capsules,args.tool_task,task_id=args.task_id,profile=args.profile)
elif needs_reuse:
    raise AssertionError('Significant implementation needs a real task-specific tool capsule')
base={'profile':args.profile,'role':args.role,'prompt_sha256':hashlib.sha256(prompt.encode()).hexdigest(),'reuse':reuse,'tools':tools,'significant_implementation':bool(needs_reuse),'owner_speed_intent':policy['speed']['owner_requested'],'observed_effective_model_effort_speed':'unobservable','setting_mutation':False,'limits':'Emitter only; coordinator acceptance and independent review enforce suitability. No direct tool calls can be prevented by this script.'}
if args.interface=='followup':
    assert args.target in policy['existing_contexts'],'Unknown context; do not contact other chats'
    payload={'target':args.target,'message':prompt}
    print(json.dumps({'status':'dry_run_validated_request','interface':'collaboration.followup_task',**base,'payload':payload,'speed_receipt':'No configuration fields are sent. Existing settings left untouched; Ultrafast inheritance/effect cannot be observed or guaranteed.'},indent=2))
else:
    assert args.active_contexts<policy['max_contexts_including_coordinator']
    assert args.active_implementers<2 if args.role=='implementer' else args.active_reviewers<1
    if policy['speed']['owner_requested']=='ultrafast':
        print(json.dumps({'status':'blocked_unsupported_speed_preservation',**base,'proposed_model':profile['model'],'reason':'Spawn schema has no speed/service_tier field. Cannot guarantee Ultrafast across model selection; no model/tier fallback or invocation performed. Continue an existing context without configuration changes or obtain a supported audited interface.'},indent=2))
    else:
        payload={'task_name':args.task_name,'fork_turns':'none','model':profile['model'],'reasoning_effort':profile['reasoning_effort'],'message':prompt}
        print(json.dumps({'status':'dry_run_validated_request','interface':'collaboration.spawn_agent',**base,'payload':payload},indent=2))
