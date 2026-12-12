"""Root-admitted second bounded metadata-only observation of this pilot's own session.
No auth files, other session contents, raw rollout copy, text/tool/config payloads.
"""
import os,pathlib,json,hashlib,datetime,collections
session='01a17975-04f8-7da0-a885-797fd44c57cc'
reference=os.environ.get('CODEX_HOME')
base=pathlib.Path(reference) if reference else pathlib.Path.home()/'.codex'
folder=base/'sessions'/'2026'/'10'/'26';matches=list(folder.glob('*'+session+'*.jsonl')) if folder.is_dir() else []
result={'scope':'AE_PILOT_04_SECOND_OWN_SESSION_METADATA_PROJECTION','session':session,'observedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'helperSha256':hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest(),'rawCopied':False,'textsOrCommandsOrConfigValuesRecorded':False,'metadata':[]}
if len(matches)!=1:result['status']='OWN_SESSION_FILE_NOT_UNIQUELY_AVAILABLE';result['matchingFiles']=len(matches)
else:
 path=matches[0];result['status']='PROJECTED';result['sourceReference']='CODEX_HOME/sessions/2026/10/26/'+path.name;latest=collections.deque(maxlen=35);count=0;categories=collections.Counter()
 with path.open() as file:
  for line in file:
   count+=1
   if count>10000:result['truncated']=True;break
   if len(line)>16000000:continue
   try:record=json.loads(line)
   except Exception:continue
   payload=record.get('payload',{});payload=payload if isinstance(payload,dict) else {};row={'timestamp':record.get('timestamp'),'type':record.get('type'),'eventCategory':payload.get('type')};categories[str(row['type'])+':'+str(row['eventCategory'])]+=1
   for k in ['turn_id','session_id','thread_id']:
    if isinstance(payload.get(k),str):row[k]=payload[k]
   if record.get('type')=='session_meta' and payload.get('id')==session:
    row['session_id']=session
    if isinstance(payload.get('model_provider'),str):row['model_provider']=payload['model_provider']
   if record.get('type')=='turn_context':
    for k in ['model','effort','reasoning_effort','model_reasoning_effort']:
     if isinstance(payload.get(k),str):row[k]=payload[k]
   if payload.get('type')=='token_count':
    info=payload.get('info') or {}
    for group in ['total_token_usage','last_token_usage']:
     raw=info.get(group) if isinstance(info,dict) else None
     if isinstance(raw,dict):row[group]={k:v for k,v in raw.items() if k in ['input_tokens','cached_input_tokens','output_tokens','reasoning_output_tokens','total_tokens'] and isinstance(v,int)}
   latest.append(row)
 result['recordCount']=count;result['categories']=dict(categories);result['metadata']=list(latest)
print(json.dumps(result,indent=2))
