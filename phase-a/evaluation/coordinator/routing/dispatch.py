"""Produce a validated task-level dispatch request. Never calls a provider or launches work."""
from pathlib import Path
import argparse
import hashlib
import json
import re

parser=argparse.ArgumentParser()
parser.add_argument('--profile',required=True)
parser.add_argument('--task-name',required=True)
parser.add_argument('--prompt-file',type=Path,required=True)
parser.add_argument('--active-contexts',type=int,required=True,help='Observed running contexts, including coordinator, before dispatch')
parser.add_argument('--active-implementers',type=int,required=True)
parser.add_argument('--role',choices=['implementer','reviewer'],required=True)
parser.add_argument('--active-reviewers',type=int,required=True)
args=parser.parse_args()
policy=json.loads(Path(__file__).with_name('POLICY.json').read_text())
assert re.fullmatch('[a-z0-9_]+',args.task_name)
assert 1<=args.active_contexts<policy['max_contexts_including_coordinator'],'No context capacity'
assert 0<=args.active_implementers<=policy['max_implementer_evaluators']
assert 0<=args.active_reviewers<=policy['max_read_only_reviewers']
assert args.active_contexts==1+args.active_implementers+args.active_reviewers,'Role counts must include coordinator'
assert args.active_implementers<2 if args.role=='implementer' else args.active_reviewers<1
profile=policy['profiles'][args.profile]
assert profile['reasoning_effort'] in policy['supported_declared_catalog'][profile['model']]
prompt=args.prompt_file.read_text()
assert prompt.strip()
payload={'task_name':args.task_name,'fork_turns':'none','model':profile['model'],'reasoning_effort':profile['reasoning_effort'],'message':prompt}
print(json.dumps({'status':'dry_run_validated_request','interface':policy['interface'],'profile':args.profile,'role':args.role,'prompt_sha256':hashlib.sha256(prompt.encode()).hexdigest(),'requested':{'model':profile['model'],'reasoning_effort':profile['reasoning_effort'],'Fast':'not supported; not requested'},'observed_runtime':{'model':'unobservable','reasoning_effort':'unobservable','Fast':'unobservable'},'payload':payload,'scope':'No invocation, spending or model change performed by this program'},indent=2))
