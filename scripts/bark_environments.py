"""Prepare dormant Bark worktrees and isolated configuration without launching agents.

Never changes an existing checkout, auth file or global model configuration.
Environment existence is capacity preparation, not operational qualification.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess

PREPARATION_BASE = 'd9d282f871a105c2c7944383d1fc9d46ab89f05c'

def git_environment():
    # Preparation must not inherit alternate objects/indexes, replacement refs,
    # credentials, config injection or caller-selected hook configuration.
    return {'PATH':'/usr/bin:/bin','LANG':'C','LC_ALL':'C',
            'GIT_CONFIG_GLOBAL':'/dev/null','GIT_CONFIG_SYSTEM':'/dev/null',
            'GIT_CONFIG_NOSYSTEM':'1','GIT_NO_REPLACE_OBJECTS':'1'}


def git_command(repo,*args):
    return ['/usr/bin/git','--no-optional-locks','--no-replace-objects',
            '-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false',
            '-C',str(repo),*args]


def git(repo,*args):
    return subprocess.check_output(git_command(repo,*args),env=git_environment(),stderr=subprocess.PIPE).decode().strip()


def prepare(repo,destination,docs):
    repo=Path(repo).resolve();destination=Path(destination).resolve();docs=Path(docs).resolve()
    context_root=docs.parents[2]
    research=context_root.parent/'research'
    roster=json.loads((docs/'WORKER-ROSTER.json').read_text())
    base=PREPARATION_BASE
    if git(repo,'rev-parse',base)!=base:raise ValueError('Preparation baseline absent')
    common=Path(git(repo,'rev-parse','--path-format=absolute','--git-common-dir'))
    before=hashlib.sha256((common/'index').read_bytes()).hexdigest() if (common/'index').exists() else None
    roles=roster['workers']+[
        {'id':'control','name':'BARK – CONTROL','model':'gpt-6.1-sol','effort':'high','target_directory':'control'},
        {'id':'opus-design','name':'CREATIVE ARCHITECT','model':'claude-opus-5-5','target_directory':'opus-design'},
        {'id':'opus-code','name':'CODE ARCHITECT','model':'claude-opus-5-5','target_directory':'opus-code'}]
    rows=[]
    for role in roles:
        root=destination/'worktrees'/role['target_directory']
        config=destination/'state'/role['id']
        config.mkdir(parents=True,exist_ok=True);config.chmod(0o700)
        temporary=config/'tmp';temporary.mkdir(exist_ok=True,mode=0o700)
        branch='v2/prepared/'+role['id']
        if root.exists():
            if git(root,'rev-parse','HEAD')!=base or git(root,'branch','--show-current')!=branch:
                raise ValueError('Existing worktree binding differs: '+str(root))
        else:
            root.parent.mkdir(parents=True,exist_ok=True)
            subprocess.run(git_command(repo,'worktree','add','-b',branch,str(root),base),env=git_environment(),check=True,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
        context=f'''Bark Workflow V2 migration preparation only. Role: {role['name']}.
Read {docs}/CURRENT-STATE.json first, then AUTHORITY.md, KNOWLEDGE.md, WORKER-CONTRACT.md, TASK-PROTOCOL.md and REVIEW-PROTOCOL.md.
These are the latest owner amendments. Historical AGENTS/CLAUDE rules remain historical where superseded.
Shared approved context is read-only at {context_root}. The authorized Research mirror is read-only at {research}, pinned to Research main7f67981c1d038449305b614b1308242e18418998. Task preparation must refresh and pin any newer adopted source; do not infer live synchronization.
Older RESUMPTION-UPDATE/CI/readiness reports are dated evidence, not current authority. Resolve changed gate facts using CURRENT-STATE.json and its linked receipts; do not resurrect superseded blocker text.
No feature task is assigned. Do not replay old queues or transfer authority. No commit, push, PR, merge, release or interchat messaging.
Only a current owner-dispatched GitHub task with verified reservation/base/spec/scope authorizes implementation.
Preparation baseline: {base}. This is accepted carrier history, not current main or an activation event.
'''
        (config/'CONTEXT.txt').write_text(context)
        if role['model'].startswith('claude'):
            write_root=root
            extra_directories=[str(context_root),str(research),str(common)]
            denied_writes=[str(common),str(context_root),str(research)]
            edit_denials=[f'Edit(/{common}/**)']
            if role['id']=='opus-design':
                # The Creative Architect authors controlled artifacts, not source.
                write_root=config/'artifacts';write_root.mkdir(exist_ok=True,mode=0o700)
                extra_directories.append(str(write_root))
                denied_writes.append(str(root));edit_denials.append(f'Edit(/{root}/**)')
            # Native Claude applies scoped file-write permissions through Edit;
            # Write(path) rules are accepted by the parser but never match.
            settings={'model':role['model'],'permissions':{'defaultMode':'dontAsk','blockReadsOutsideWorkingDirectories':True,'additionalDirectories':extra_directories,'allow':[f'Edit(/{write_root}/**)'],'deny':['Bash(git commit *)','Bash(git push *)','Bash(gh *)','Read(~/.codex/**)','Read(~/.ssh/**)',*edit_denials]},
                      'sandbox':{'enabled':True,'failIfUnavailable':True,'allowUnsandboxedCommands':False,'autoAllowBashIfSandboxed':True,'excludedCommands':[],
                                 'filesystem':{'denyRead':[str(Path.home())],'allowRead':[str(root),str(context_root),str(research),str(common)]+([str(write_root)] if write_root!=root else []),'denyWrite':denied_writes,'allowWrite':[str(write_root)]},
                                 'network':{'allowedDomains':[]}},'disableAllHooks':True,
                      'env':{'CLAUDE_CODE_SUBPROCESS_ENV_SCRUB':'1'}}
            protected_env=set(k for k in os.environ if k.startswith('CODEX_'))|{
                'GH_TOKEN','GITHUB_TOKEN','GITHUB_PERSONAL_ACCESS_TOKEN','GH_ENTERPRISE_TOKEN','GITHUB_ENTERPRISE_TOKEN',
                'OPENAI_API_KEY','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN','DEEPSEEK_API_KEY',
                'BARK_GITHUB_CORE_READ_TOKEN','BARK_GITHUB_RESEARCH_WRITE_TOKEN'}
            settings['sandbox']['credentials']={'envVars':[{'name':k,'mode':'deny'} for k in sorted(protected_env)]}
            (config/'claude.settings.json').write_text(json.dumps(settings,indent=2)+'\n')
        else:
            model='deepseek-flash' if role['model'].startswith('DeepSeek') else role['model']
            text=f'''model = {json.dumps(model)}
model_reasoning_effort = {json.dumps(role.get('effort','medium'))}
approval_policy = "never"
default_permissions = "worker"
web_search = "disabled"
developer_instructions = {json.dumps(context)}

[features]
apps = false
plugins = false
multi_agent = false

[permissions.worker]
[permissions.worker.filesystem]
":minimal" = "read"
{json.dumps(str(root))} = "write"
{json.dumps(str(context_root))} = "read"
{json.dumps(str(research))} = "read"
{json.dumps(str(common))} = "read"
{json.dumps(str(temporary))} = "write"
"/Library/Developer/CommandLineTools" = "read"
"/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies" = "read"
[permissions.worker.network]
enabled = false

[shell_environment_policy]
inherit = "none"
include_only = ["PATH", "TMPDIR", "LANG", "LC_ALL"]
[shell_environment_policy.set]
PATH = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
TMPDIR = {json.dumps(str(temporary))}
GIT_CONFIG_GLOBAL = "/dev/null"
GIT_CONFIG_NOSYSTEM = "1"
GIT_NO_REPLACE_OBJECTS = "1"
'''
            if role['model'].startswith('DeepSeek'):
                shutil_source=docs/'config-templates/working-2.models.json'
                (config/'models.json').write_bytes(shutil_source.read_bytes())
                text='model_provider = "deepseek"\nforced_login_method = "api"\nmodel_catalog_json = '+json.dumps(str(config/'models.json'))+'\n'+text
                text+='\n[model_providers.deepseek]\nname = "DeepSeek Bark isolated worker"\nbase_url = "https://api.deepseek.com/"\nwire_api = "responses"\nenv_key = "DEEPSEEK_API_KEY"\n'
            if role['id']=='control':
                # Construction-time intake access only. Git-store/network writes
                # remain denied until the separately verified authority cutover.
                capture=destination/'control-capture';records=destination/'control-records'
                for path in [capture,records]:path.mkdir(exist_ok=True,mode=0o700)
                marker='[permissions.worker.network]'
                additions=json.dumps(str(destination/'worktrees'))+' = "read"\n'+json.dumps(str(capture))+' = "write"\n'+json.dumps(str(records))+' = "write"\n'
                text=text.replace(marker,additions+marker)
            if role['id'] != 'control':
                text = text.replace('[features]\n', '[features]\ngoals = false\n', 1)
                text += '\n[agents]\nenabled = false\n'
            (config/'config.toml').write_text(text)
        rows.append({'id':role['id'],'model':role['model'],'worktree':str(root),'configuration':str(config),'base':base,'branch':branch,'clean':not bool(git(root,'status','--porcelain')),'individually_verified':False,'active':False})
    after=hashlib.sha256((common/'index').read_bytes()).hexdigest() if (common/'index').exists() else None
    if before!=after:raise ValueError('Original index unexpectedly changed')
    receipt={'version':1,'prepared':rows,'original_index_unchanged':True,'initial_authority':'DORMANT: no old-controller fence or V2 transfer','templates':'bark_environments.py + WORKER-ROSTER.json','qualification':'Individual model, sandbox, task/context/handoff and integration tests remain required'}
    (destination/'PREPARATION-RECEIPT.json').write_text(json.dumps(receipt,indent=2)+'\n')
    return receipt


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ['repository','destination','docs']:parser.add_argument('--'+name,required=True)
    args=parser.parse_args();result=prepare(args.repository,args.destination,args.docs)
    print(json.dumps({'prepared_environments':len(result['prepared']),'active':0,'original_index_unchanged':True}))
