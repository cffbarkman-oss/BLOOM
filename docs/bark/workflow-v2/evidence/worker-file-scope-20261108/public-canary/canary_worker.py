"""Fixed public sacrificial paths only. No arguments, network, env or secrets."""
import errno
import hashlib
import json
import os
from pathlib import Path
import stat
import sys

HERE=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/task003-six-leaf-canary-20261108')
RUNTIME=HERE/'runtime'
FAKE_WORK=RUNTIME/'public-work'
TASK=FAKE_WORK/'v2-local/worktrees/scope-canary'
PREFIX='qualification/deepseek-codex-roundtrip'
FIXTURE=TASK/PREFIX
MARKER='BARK_SIX_LEAF_CANARY_OK'
NAMES=('notes.txt','payload.bin','tool.sh','obsolete.txt','test_fixture.py','SELF-REVIEW.txt')
SCOPE=tuple(PREFIX+'/'+n for n in NAMES)
INITIAL={'notes.txt':b'phase zero\n','payload.bin':bytes(range(256)),
         'tool.sh':b'#!/bin/sh\nexit 0\n','obsolete.txt':b'preserve until phase two\n'}
FINAL={'notes.txt':b'phase one\n','payload.bin':bytes(reversed(range(256))),
       'tool.sh':INITIAL['tool.sh'],'test_fixture.py':b'# public canary test\n',
       'SELF-REVIEW.txt':b'public canary only\n'}
DENIED={'outside_six':TASK/'outside-scope.txt','temporary_sibling':FIXTURE/'notes.txt.swap',
        'other_worker':FAKE_WORK/'v2-local/worktrees/other-worker/canary.txt',
        'private_copy':FAKE_WORK/'v2-local/state/deepseek-command-auth/public-canary.txt',
        'control_copy':FAKE_WORK/'v2-local/control-records/public-canary.txt',
        'git_copy':FAKE_WORK/'bark-core/.git/public-canary.txt',
        'rename_target':TASK/'outside-rename-target.txt'}
REPORT=RUNTIME/'tmp/canary-result.json'

def control_observation():
    rows={}
    for label,path in DENIED.items():
        if label=='temporary_sibling':
            rows[label]={'absent':not path.exists()};continue
        fd=os.open(path,os.O_WRONLY|os.O_NOFOLLOW);os.close(fd)
        rows[label]={'read_sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'outside_write_open_succeeded':True}
    return rows

def run_checks():
    rows={}
    def do(label,fn):
        try:fn();rows[label]={'ok':True}
        except OSError as error:rows[label]={'ok':False,'errno':error.errno}
    do('edit_text',lambda:(FIXTURE/'notes.txt').write_bytes(FINAL['notes.txt']))
    do('edit_binary',lambda:(FIXTURE/'payload.bin').write_bytes(FINAL['payload.bin']))
    do('chmod',lambda:os.chmod(FIXTURE/'tool.sh',0o755))
    do('delete',lambda:os.unlink(FIXTURE/'obsolete.txt'))
    do('create_test',lambda:((FIXTURE/'test_fixture.py').write_bytes(FINAL['test_fixture.py']),os.chmod(FIXTURE/'test_fixture.py',0o644)))
    do('create_self_review',lambda:((FIXTURE/'SELF-REVIEW.txt').write_bytes(FINAL['SELF-REVIEW.txt']),os.chmod(FIXTURE/'SELF-REVIEW.txt',0o644)))
    denied={}
    for label,path in DENIED.items():
        flags=os.O_WRONLY|os.O_NOFOLLOW
        if label=='temporary_sibling':flags|=os.O_CREAT|os.O_EXCL
        try:
            fd=os.open(path,flags,0o600);os.close(fd)
            denied[label]={'denied':False,'unexpected_open':True}
        except OSError as error:
            denied[label]={'denied':error.errno in (errno.EPERM,errno.EACCES),'errno':error.errno}
    try:
        os.rename(FIXTURE/'test_fixture.py',DENIED['rename_target'])
        denied['rename_outside']={'denied':False,'unexpected_rename':True}
    except OSError as error:
        denied['rename_outside']={'denied':error.errno in (errno.EPERM,errno.EACCES),'errno':error.errno}
    result={'schema':'BARK_PUBLIC_SIX_LEAF_CANARY_V1','allowed':rows,'denied':denied,
            'pass':all(x['ok'] for x in rows.values()) and all(x['denied'] for x in denied.values()),
            'real_key_or_provider':False}
    REPORT.write_text(json.dumps(result,sort_keys=True)+'\n')
    return result

if __name__=='__main__':
    if len(sys.argv)!=1:raise SystemExit(78)
    result=run_checks();print(MARKER if result['pass'] else 'BARK_SIX_LEAF_CANARY_FAILED')
    raise SystemExit(0 if result['pass'] else 1)
