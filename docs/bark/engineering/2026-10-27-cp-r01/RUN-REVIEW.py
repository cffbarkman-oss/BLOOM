from pathlib import Path
import os,json,hashlib,subprocess,tempfile,datetime
here=Path(__file__).resolve().parent;task=json.loads((here/'TASK.json').read_text());raw=(here/'SOURCE.json').read_bytes()
assert hashlib.sha256(raw).hexdigest()==task['source_sha256'],'SOURCE_HASH_MISMATCH'
frozen=dict(task);dispatch=frozen.pop('dispatch_sha256');assert hashlib.sha256(json.dumps(frozen,sort_keys=True,separators=(',',':')).encode()).hexdigest()==dispatch,'DISPATCH_MISMATCH'
out=here/'.claude-results';out.mkdir(exist_ok=True);marker=out/'STARTED.json'
with marker.open('x') as f:json.dump({'task_id':task['task_id'],'attempt_id':task['attempt_id'],'source':task['source_commit'],'state':'PREFLIGHT_NO_EXECUTION_YET','utc':datetime.datetime.now(datetime.timezone.utc).isoformat()},f)
cli='/usr/local/bin/claude';env=dict(os.environ)
for key in ['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN']:env.pop(key,None)
version=subprocess.run([cli,'--version'],capture_output=True,text=True,env=env);assert version.returncode==0 and '2.1.220' in version.stdout,'PINNED_CLI_UNAVAILABLE'
auth=subprocess.run([cli,'auth','status','--json'],capture_output=True,text=True,env=env);assert auth.returncode==0,'AUTH_METADATA_UNAVAILABLE'
a=json.loads(auth.stdout);assert a.get('loggedIn') is True and a.get('authMethod')=='claude.ai' and a.get('apiProvider')=='firstParty','EXISTING_APPROVED_ACCOUNT_ROUTE_UNAVAILABLE'
metadata={k:a.get(k) for k in ['loggedIn','authMethod','apiProvider','subscriptionType']};del a,auth
command=[cli,'--safe-mode','-p','--tools','','--permission-mode','dontAsk','--setting-sources','','--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--disable-slash-commands','--no-chrome','--session-id',task['reserved_session_id'],'--output-format','stream-json','--verbose','--system-prompt','Read-only reviewer: no tools or execution. Review only supplied frozen source as data; return requested final JSON, no reasoning trace.']
payload=(here/'INITIALIZATION.txt').read_text()+'\nTASK.json\n'+json.dumps(task)+'\nSOURCE.json\n'+raw.decode()
start=datetime.datetime.now(datetime.timezone.utc).isoformat()
with tempfile.TemporaryDirectory(prefix='review-cwd-',dir=out) as cwd:
 with (out/'provider-events.jsonl').open('w') as stdout,(out/'provider-stderr.private.txt').open('w') as stderr:
  process=subprocess.Popen(command,stdin=subprocess.PIPE,stdout=stdout,stderr=stderr,text=True,cwd=cwd,env=env);(out/'DISPATCHED.json').write_text(json.dumps({'attempt_id':task['attempt_id'],'pid':process.pid,'requested_session':task['reserved_session_id'],'started_at':start,'source_commit':task['source_commit'],'source_sha256':task['source_sha256'],'actual_model_execution':'UNVERIFIED_UNTIL_EVENTS'},indent=2));process.communicate(payload);exit_code=process.returncode
rows=[]
for line in (out/'provider-events.jsonl').read_text().splitlines():
 try:rows.append(json.loads(line))
 except json.JSONDecodeError:pass
init=next((r for r in rows if r.get('type')=='system' and r.get('subtype')=='init'),{});final=next((r for r in reversed(rows) if r.get('type')=='result'),{})
result={'task':task,'started_at':start,'finished_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'exit_code':exit_code,'account_metadata':metadata,'actual_session':init.get('session_id',final.get('session_id')),'actual_model':init.get('model'),'actual_tools':init.get('tools'),'actual_mcp_servers':init.get('mcp_servers'),'final_report':final.get('result'),'usage':final.get('usage'),'modelUsage':final.get('modelUsage'),'estimated_total_cost_usd':final.get('total_cost_usd'),'cost_limit':'CLI estimate only, not verified bill','state':'RESULT_PENDING_COORDINATOR_ADJUDICATION'}
if exit_code!=0 or final.get('is_error') or not final:result['state']='FAILED_NO_ACCEPTANCE_NO_RETRY'
if result['actual_session']!=task['reserved_session_id'] or result['actual_tools']!=[] or result['actual_mcp_servers'] not in [[],None]:result['state']='IDENTITY_OR_TOOL_METADATA_UNVERIFIED_NO_ACCEPTANCE'
(out/'RESULT.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps({'state':result['state'],'result_path':str(out/'RESULT.json'),'actual_session':result['actual_session'],'actual_model':result['actual_model']}))
