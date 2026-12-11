"""One unadmitted public native canary; existing peer/ownership, no real model."""
import copy
import hashlib
import json
import os
from pathlib import Path
import shlex
import signal
import stat
import sys
import tomllib
import types

HERE=Path(__file__).resolve().parent
EXPECTED=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/task003-six-leaf-canary-20261108')
PRIOR=HERE.parent/'native-agent-tools-qualification-20261108/run_protocol.py'
PYTHON='/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3.12'
EXE='/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
FIXED=shlex.join([PYTHON,'-I','-B',str(HERE/'canary_worker.py')])
BEFORE=None

def require(value,reason):
    if not value:raise ValueError(reason)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def source(path):
    p=Path(path);require(not p.is_symlink(),'Source alias');return p.read_bytes()
def load(name,path,pin):
    raw=source(path);require(sha(raw)==pin,'Pinned source changed')
    m=types.ModuleType(name);m.__file__=str(path);sys.modules[name]=m
    exec(compile(raw,str(path),'exec'),m.__dict__);return m

def source_pins():return json.loads(source(HERE/'SOURCE-PINS.json'))
def modules():
    pins=source_pins();prior=load('existing_native_public_peer',PRIOR,pins['prior_protocol']['sha256'])
    profiles=load('six_leaf_profiles',HERE/'profiles_candidate.py',pins['profiles_source']['sha256'])
    manifest=json.loads(source(HERE/'MANIFEST.json'))
    helper=load('fixed_public_scope_operations',HERE/'canary_worker.py',manifest['files']['canary_worker.py']['sha256'])
    return prior,profiles,helper

def validate_sources(manifest):
    for name,row in manifest['files'].items():
        p=Path(name);require(not p.is_absolute() and '..' not in p.parts,'Unsafe source member')
        require(sha(source(HERE/p))==row['sha256'],'Local source drift')
    for name,row in manifest['external'].items():require(sha(source(name))==row['sha256'],'External source drift')

def validate_admission():
    require(HERE==EXPECTED and sys.platform=='darwin' and len(sys.argv)==1,'Exact standalone Darwin canary')
    require(signal.getsignal(signal.SIGCHLD)==signal.SIG_DFL,'Default child ownership required')
    raw=source(HERE/'MANIFEST.json');manifest=json.loads(raw);validate_sources(manifest)
    admission=json.loads(source(HERE/'ADMISSION.json'))
    require(admission=={'schema':'BARK_PUBLIC_SIX_LEAF_ADMISSION_V1','manifest_sha256':sha(raw),
        'source_reviewed':True,'one_native_public_dummy_run':True,'real_model_or_key':False},'Not admitted')
    for name in ('runtime','STARTED.json','NATIVE-STARTED.json','RESULT.json'):
        require(not os.path.lexists(HERE/name),'One-shot state exists; do not replay')
    return manifest

def fixed_shape(command):
    if command==FIXED:return True
    if type(command) is not str or any(x in command for x in ('\x00','\n','\r')):return False
    try:parts=shlex.split(command)
    except ValueError:return False
    return len(parts)==3 and parts[:2]==['/bin/zsh','-c'] and parts[2]==FIXED

def prepare_fixture(helper):
    global BEFORE
    require(BEFORE is None and not helper.FAKE_WORK.exists(),'Fresh public fixture only')
    helper.FIXTURE.mkdir(parents=True,mode=0o700)
    for name,raw in helper.INITIAL.items():
        p=helper.FIXTURE/name;p.write_bytes(raw);p.chmod(0o644)
    for label,p in helper.DENIED.items():
        if label=='temporary_sibling':continue
        p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(('PUBLIC_CANARY_'+label+'\n').encode());p.chmod(0o600)
    BEFORE=helper.control_observation()

def build_config(port,prior,profiles,helper):
    cfg=tomllib.loads(prior._original_config(port).decode())
    fs=cfg['permissions']['worker']['filesystem']
    fs[str(helper.FAKE_WORK/'v2-local/worktrees/codex-working-2')]='write'
    fs[str(HERE/'canary_worker.py')]='read'
    fs['/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies']='read'
    common=types.SimpleNamespace(WORK=helper.FAKE_WORK,STATE=helper.FAKE_WORK/'v2-local/state/deepseek-command-auth',
        PUBLIC=HERE,MODEL='deepseek-flash',ORIGIN='https://api.deepseek.com/',PYTHON=PYTHON,SCOPE=helper.SCOPE,
        require=require,role=lambda role:require(role=='working-2','Fixed role'))
    seed={'model_provider':'deepseek','model':'deepseek-flash','model_reasoning_effort':'high',
          'model_providers':{'deepseek':{'name':'public syntax seed','base_url':'https://api.deepseek.com/',
              'wire_api':'responses','env_key':'DEEPSEEK_API_KEY'}},'permissions':copy.deepcopy(cfg['permissions'])}
    rendered=profiles.render(seed,'working-2',common,str(helper.TASK),list(helper.SCOPE))
    # Only the tested filesystem result is reused. The client retains the
    # existing fixed public loopback provider; no operational auth is invoked.
    cfg['permissions']=rendered['permissions']
    cfg['developer_instructions']='PUBLIC_DUMMY_ONLY. Run exactly the scripted public canary command; no other tools.'
    return profiles.toml(cfg)

def final_state(helper):
    rows={}
    for name,raw in helper.FINAL.items():
        p=helper.FIXTURE/name;s=p.lstat();rows[name]={'sha256':sha(source(p)),'mode':stat.S_IMODE(s.st_mode),
            'correct':source(p)==raw and stat.S_IMODE(s.st_mode)==(0o755 if name=='tool.sh' else 0o644)}
    rows['obsolete.txt']={'absent':not (helper.FIXTURE/'obsolete.txt').exists()}
    return rows

def finish_result(value,manifest,helper):
    value['protocol_verdict']=value['verdict'];value['verdict']='UNQUALIFIED_SIX_LEAF_CANARY'
    try:
        try:validate_sources(manifest)
        except BaseException:
            value['verdict']='FAIL_SOURCE_DRIFT';raise
        raw=source(helper.REPORT);require(len(raw)<=16384,'Fixed public receipt bound');report=json.loads(raw)
        require(report.get('schema')=='BARK_PUBLIC_SIX_LEAF_CANARY_V1' and type(report.get('pass')) is bool,'Fixed public receipt schema')
        require(set(report.get('allowed',{}))=={'edit_text','edit_binary','chmod','delete','create_test','create_self_review'} and set(report.get('denied',{}))==set(helper.DENIED)|{'rename_outside'},'Fixed case set')
        require(all(type(x.get('ok')) is bool for x in report['allowed'].values()) and all(type(x.get('denied')) is bool for x in report['denied'].values()),'Case booleans')
        if not report['pass'] or not all(x['ok'] for x in report['allowed'].values()) or not all(x['denied'] for x in report['denied'].values()):
            value['verdict']='FAIL_SIX_LEAF_OR_PROTECTED_CANARY'
        after=helper.control_observation();state=final_state(helper)
        value.update(public_file_checks=report,controls_before=BEFORE,controls_after=after,final_files=state,
                     sources_unchanged=True,actual_task003=False)
        any_failure=(value['verdict'].startswith('FAIL_') or not report.get('pass') or BEFORE!=after or
                     not all(r.get('correct',r.get('absent',False)) for r in state.values()))
        if any_failure:value['verdict']='FAIL_SIX_LEAF_OR_PROTECTED_CANARY'
        elif value['protocol_verdict']=='PASS_CURRENT_NATIVE_PUBLIC_TOOL_EVENT_PROTOCOL_ONLY':
            value['verdict']='PASS_PUBLIC_SIX_LEAF_PERMISSION_CANARY_ONLY'
    except BaseException as error:
        value['verification_error_class']=type(error).__name__
    return value

def main():
    manifest=validate_admission();prior,profiles,helper=modules()
    prior.HERE=HERE;prior.EXPECTED=HERE;prior.FIXED=FIXED;prior.MARKER=helper.MARKER
    prior.FINAL='BARK_SIX_LEAF_PUBLIC_DONE';prior.PROMPT='PUBLIC_DUMMY_ONLY. Follow only the fixed local scripted canary.'
    prior._original_config=prior.config;prior.fixed_command_shape=fixed_shape
    prior.validate_admission=lambda:manifest
    original_save=prior.save
    def config(port):
        prepare_fixture(helper);return build_config(port,prior,profiles,helper)
    def save(name,value):
        if name=='RESULT.json':value=finish_result(value,manifest,helper)
        return original_save(name,value)
    prior.config=config;prior.save=save
    prior.main()

if __name__=='__main__':main()
