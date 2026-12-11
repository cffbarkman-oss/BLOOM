from pathlib import Path
import tempfile,subprocess,json,hashlib,sys,shutil
base=Path('docs/bark/engineering/2026-10-27-cp-trial');source=(base/'CP-C01-RUN-R2.py').read_text();bundle=(base/'LOCAL-CAPSULE-R2.json').resolve();rows=[]
with tempfile.TemporaryDirectory(prefix='bark-zero-tool-controls-') as temp:
 for mode in ['normal','unsafe_tools','unsupported_flag']:
  folder=Path(temp)/mode;folder.mkdir();fake=folder/'fake-claude';marker=folder/'inferences'
  fake.write_text('#!'+sys.executable+'\n'+'''import sys,json,time
from pathlib import Path
args=sys.argv[1:]
flags=['--safe-mode','--setting-sources','--tools','--strict-mcp-config','--mcp-config','--session-id','--print','--output-format','--verbose']
mode='''+repr(mode)+'''
if '--help' in args:print(' '.join(flags if mode!='unsupported_flag' else flags[1:]));sys.exit()
if '--version' in args:print('2.1.220');sys.exit()
if args[:2]==['auth','status']:print(json.dumps(dict(loggedIn=True,authMethod='claude.ai',apiProvider='firstParty',subscriptionType='pro')));sys.exit()
marker=Path('''+repr(str(marker))+''');marker.write_text(marker.read_text()+'x' if marker.exists() else 'x')
session=args[args.index('--session-id')+1]
print(json.dumps(dict(type='system',subtype='init',session_id=session,model='SYNTHETIC_FIXTURE_NOT_PROVIDER',tools=[] if mode=='normal' else ['Read'],mcp_servers=[])),flush=True)
if mode!='normal':time.sleep(10)
print(json.dumps(dict(type='result',subtype='success',session_id=session,result='SYNTHETIC_CONTROL',is_error=False,num_turns=1)),flush=True)
''');fake.chmod(0o700)
  script=folder/'runner.py';script.write_text(source.replace("cli = '/usr/local/bin/claude'",'cli = '+repr(str(fake))).replace("root = Path.home() / 'Library' / 'Application Support' / 'Bark-CP-C01'",'root = Path('+repr(str(folder/'attempts'))+')'))
  run=subprocess.run([sys.executable,str(script),str(bundle)],capture_output=True,text=True,timeout=30)
  state=list((folder/'attempts').glob('*/STATE.json')) if (folder/'attempts').exists() else []
  status=json.load(open(state[0]))['status'] if state else 'NO_DISPATCH'
  expected={'normal':'RESULT_CANDIDATE_PENDING_WORKING_ADJUDICATION','unsafe_tools':'CANCEL_INTENT_FAILED_OR_INTERRUPTED','unsupported_flag':'NO_DISPATCH'}[mode]
  assert status==expected,(mode,status,run.stdout,run.stderr)
  rows.append({'case':mode,'status':status,'synthetic_inference_count':len(marker.read_text()) if marker.exists() else 0,'pass':True})
  if mode=='normal':
   again=subprocess.run([sys.executable,str(script),str(bundle)],capture_output=True,text=True,timeout=30)
   assert again.returncode!=0 and marker.read_text()=='x';rows.append({'case':'duplicate_attempt','synthetic_inference_count':1,'pass':True})
receipt={'runner_sha256':hashlib.sha256(source.encode()).hexdigest(),'checks':rows,'real_provider_calls':0,'actual_claude_execution':False,'independent_acceptance':False,'scope':'Disposable synthetic process controls only; not real auth, provider tool enforcement, useful-work recovery or adoption proof'}
(base/'RUNNER-R2-LOCAL-CONTROLS.json').write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt,indent=2))
(base/'RUNNER-R2-LOCAL-CONTROLS.py').write_text(Path(__file__).read_text())
