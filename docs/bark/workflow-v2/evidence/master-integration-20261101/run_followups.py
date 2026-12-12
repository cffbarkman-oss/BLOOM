from run_commands import *
mode=sys.argv[1]
if mode=='python':
 for k in list(ENV):
  if k=='GIT_CONFIG_COUNT' or k.startswith('GIT_CONFIG_KEY_') or k.startswith('GIT_CONFIG_VALUE_'):del ENV[k]
 run('python-complete-suite-fixture-env',[PY,'-B','-m','unittest','discover','-s','tests','-p','test_bark_*.py','-v'])
elif mode=='workspace':
 run('workspace-contract-empty-openssl-config',[NODE,'--test','phase-a/launchpad/overnight/workspace-index/index.test.mjs'],extra={'OPENSSL_CONF':'/dev/null','GIT_DIR':'/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/bark-core/.git','GIT_WORK_TREE':str(C),'GIT_ALTERNATE_OBJECT_DIRECTORIES':str(O/'source-history.git/objects')})
