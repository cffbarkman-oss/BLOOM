"""AE-PILOT-04 exact own controller/CLI metadata. No arguments, endpoints, payloads or environment."""
import subprocess,pathlib,json,datetime,hashlib,os,collections
r=subprocess.run(['/usr/bin/pgrep','-f',r'(^|/)node engineering/ae-pilot/model-runner\.mjs start$'],text=True,capture_output=True)
pids=[int(s) for s in r.stdout.split() if s.isdigit()]
result={'scope':'OWN_ACTUAL_CLI_AND_PARENT_METADATA_ONLY','observedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'helperSha256':hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest(),'controllerCount':len(pids),'processes':[],'argumentsEnvironmentEndpointsPayloadsRecorded':False}
state_names={'01':'ESTABLISHED','02':'SYN_SENT','03':'SYN_RECV','04':'FIN_WAIT1','05':'FIN_WAIT2','06':'TIME_WAIT','07':'CLOSE','08':'CLOSE_WAIT','09':'LAST_ACK','0A':'LISTEN','0B':'CLOSING'}
def project(pid,role):
 p=pathlib.Path('/proc')/str(pid);stat=(p/'stat').read_text();suffix=stat[stat.rfind(')')+2:].split();comm=(p/'comm').read_text().strip();row={'pid':pid,'role':role,'comm':comm,'state':suffix[0],'parentPid':int(suffix[1]),'userCpuTicks':int(suffix[11]),'systemCpuTicks':int(suffix[12]),'startTicks':int(suffix[19]),'clockTicksPerSecond':os.sysconf('SC_CLK_TCK'),'waitChannel':(p/'wchan').read_text().strip()};inodes=set()
 for fd in (p/'fd').iterdir():
  try:link=os.readlink(fd)
  except OSError:continue
  if link.startswith('socket:['):inodes.add(link[8:-1])
 states=collections.Counter()
 for table in ['tcp','tcp6','udp','udp6']:
  try:lines=(p/'net'/table).read_text().splitlines()[1:]
  except OSError:continue
  for line in lines:
   cells=line.split()
   if len(cells)>9 and cells[9] in inodes:states[table+':'+state_names.get(cells[3],cells[3])]+=1
 row['ownSocketStateCounts']=dict(states);row['ownSocketDescriptorCount']=len(inodes);return row
if len(pids)==1:
 controller=pids[0];result['processes'].append(project(controller,'controller'))
 c=subprocess.run(['/usr/bin/ps','--ppid',str(controller),'-o','pid='],text=True,capture_output=True)
 for text in c.stdout.split():
  if not text.isdigit():continue
  pid=int(text)
  try:
   if (pathlib.Path('/proc')/str(pid)/'comm').read_text().strip()=='codex':result['processes'].append(project(pid,'trusted CLI child'))
  except FileNotFoundError:continue
else:result['status']='EXACT_CONTROLLER_NOT_UNIQUE_NO_BROAD_INSPECTION'
print(json.dumps(result,indent=2))
