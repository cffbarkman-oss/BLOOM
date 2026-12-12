"""AE-PILOT-04 exact own-process ENV NAME presence only; values are skipped bytewise, never stored/output."""
import pathlib,json,datetime,hashlib
keys=['OPENAI_BASE_URL','CODEX_BASE_URL','CHATGPT_BASE_URL','CODEX_CAAS_SESSION_ID','CODEX_SESSION_ID','CODEX_THREAD_ID','CODEX_TOOL_CALL_ID','CODEX_EXEC_SERVER_URL','CODEX_EXEC_SERVER_REMOTE_BASE_URL'];observed=[]
for pid,comm,start,role in [(414888,'MainThread',8942818,'controller'),(414921,'codex',8942838,'trusted CLI')]:
 p=pathlib.Path('/proc')/str(pid)
 try:
  stat=(p/'stat').read_text();fields=stat[stat.rfind(')')+2:].split()
  if (p/'comm').read_text().strip()!=comm or int(fields[19])!=start:raise ValueError('IDENTITY_CHANGED')
  found=set();key=bytearray();in_value=False
  with (p/'environ').open('rb',buffering=0) as stream:
   while True:
    c=stream.read(1)
    if not c:break
    if c==b'\0':
     if not in_value and key:found.add(key.decode(errors='replace'))
     key.clear();in_value=False
    elif c==b'=' and not in_value:
     found.add(key.decode(errors='replace'));key.clear();in_value=True
    elif not in_value and len(key)<256:key.extend(c)
  observed.append({'pid':pid,'role':role,'keys':[{'name':k,'present':k in found} for k in keys]})
 except Exception:observed.append({'pid':pid,'role':role,'status':'OWN_PROCESS_IDENTITY_OR_METADATA_UNAVAILABLE_NO_VALUES_RECORDED'})
print(json.dumps({'scope':'OWN_LIVE_SELECTOR_NAME_PRESENCE_ONLY','observedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'helperSha256':hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest(),'processes':observed,'valuesRecorded':False,'authFilesRead':False},indent=2))
