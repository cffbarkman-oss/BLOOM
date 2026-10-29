import pathlib,json,re,hashlib,base64,shutil,datetime,sqlite3
root=pathlib.Path('/workspace/work/sdk-destination-preservation-2026-10-29');private=root/'private';pub=root/'publication';pub.mkdir(mode=0o700)
sha=lambda b:hashlib.sha256(b).hexdigest()
receipt=json.loads((private/'LOSSLESS-RECOVERY-RECEIPT.json').read_text());logical=receipt['logical_tables']
findings=[];classified=0
def classify(v,where):
 global classified
 if v is None or isinstance(v,(bool,int,float)):return
 if not isinstance(v,str):findings.append({'class':'UNSUPPORTED_LOGICAL_TYPE','location':where});return
 classified+=1
 if v.startswith(('{','[')):
  try:parsed=json.loads(v)
  except Exception:findings.append({'class':'UNCLASSIFIED_JSON_CELL','location':where});return
  def walk(x,path):
   if isinstance(x,dict):
    for k,value in x.items():
     if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*',k):findings.append({'class':'UNCLASSIFIED_JSON_KEY','location':path})
     walk(value,path+'.'+k)
   elif isinstance(x,list):
    for i,value in enumerate(x):walk(value,path+'[]')
   else:classify(x,path)
  walk(parsed,where);return
 if re.fullmatch(r'[A-Za-z0-9_.:-]{1,256}',v):return
 if v.startswith('docs/bark/') and not any(x in v for x in ['..','\n','\r']):return
 if v.casefold().startswith(('/workspace/bark-ae-pilot/','/workspace/work/bark-pilot-continuation/')) and not any(x in v for x in ['..','\n','\r']):return
 findings.append({'class':'UNCLASSIFIED_LOGICAL_STRING','location':where})
for table,rows in logical.items():
 for i,row in enumerate(rows):
  for col,value in row.items():classify(value,table+'.'+str(i)+'.'+col)
# Do not output unknown values. The lossless original stays private on any finding.
if findings:
 (root/'CREDENTIAL-SCREEN-STOP.json').write_text(json.dumps({'result':'STOP_UNCLASSIFIED_VALUES','finding_classes':findings},indent=2)+'\n');raise SystemExit('STOP_UNCLASSIFIED_LOGICAL_VALUES_NO_PUBLICATION')
patterns={
 'API_KEY_VALUE':rb'\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}',
 'PRIVATE_KEY_BLOCK':rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',
 'BEARER_VALUE':rb'(?i)bearer[ \t]+[A-Za-z0-9_.~-]{16,}',
 'JWT_VALUE':rb'eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}',
 'TOKEN_VALUE_ASSIGNMENT':rb'(?i)["\x27](?:access_token|refresh_token|id_token|api_key|client_secret)["\x27][ \t]*:[ \t]*["\x27][A-Za-z0-9_.~+/-]{12,}["\x27]',
 'URI_CREDENTIALS':rb'https?://[^\s/:]{2,}:[^\s/@]{4,}@'
}
selected={}
for name in ['PROCESS-PREFLIGHT.json','EFFECTS-PREFLIGHT.json','SOURCE-BEFORE.json','RAW-COPY-AFTER.json','SOURCE-AFTER-BACKUP.json','SOURCE-AFTER-READBACK.json','BACKUP-OPERATION.json']:selected['observations/'+name]=(root/name).read_bytes()
selected['LOSSLESS-RECOVERY-RECEIPT.json']=(private/'LOSSLESS-RECOVERY-RECEIPT.json').read_bytes()
known=pathlib.Path('/workspace/work/BARK-pilot-continuation')
for directory in ['actual-native-v2','auth-diag-01']:
 src=known/'docs/bark/engineering/2026-10-26-ae-pilot'/directory
 for p in sorted(src.iterdir()):
  if p.is_file() and not p.is_symlink():selected['failed-attempt-records/'+directory+'/'+p.name]=p.read_bytes()
for relative in ['destination/2026-10-26/DESTINATION-ACCEPTANCE.json','destination/2026-10-26/DESTINATION-OWNERSHIP-ACCEPTANCE.json','destination/2026-10-26/RESTORE-ACCEPTANCE.json','runtime-01/NEW-TRIAL-PREPARATION.json']:
 selected['provenance/'+relative]=(known/'docs/bark/engineering/2026-10-26-ae-pilot'/relative).read_bytes()
for name in ['OWNERSHIP-TRANSFER.json','BACKUP-INSPECTION.json']:
 selected['provenance/source-transfer/'+name]=(pathlib.Path('/workspace/work/bark-preflight/transfer')/name).read_bytes()
selected['inspection-source/preserve.py']=(root/'preserve.py').read_bytes()
selected['inspection-source/package.py']=pathlib.Path(__file__).read_bytes()
raw_artifacts={'destination-logical-backup.sqlite':(private/'destination-logical-backup.sqlite').read_bytes()}
for p in sorted((private/'raw-before').iterdir()):raw_artifacts['raw-before/'+p.name]=p.read_bytes()
screened=0
for label,data in {**selected,**raw_artifacts}.items():
 # Inspector source contains detection regex literals, not credential values.
 if label.startswith('inspection-source/'):continue
 for cls,pattern in patterns.items():
  if re.search(pattern,data):findings.append({'class':cls,'artifact':label})
 screened+=1
if findings:
 (root/'CREDENTIAL-SCREEN-STOP.json').write_text(json.dumps({'result':'STOP_POTENTIAL_CREDENTIAL_FINDING','finding_classes':findings},indent=2)+'\n');raise SystemExit('STOP_CREDENTIAL_FINDING_NO_PUBLICATION')
screen={'result':'PASS_NO_CREDENTIAL_FINDING_IN_SCOPED_SET','logical_text_and_json_leaf_values_classified':classified,'logical_tables':list(logical),'artifacts_scanned':screened,'whole_binary_scanned':list(raw_artifacts),'finding_classes':[],'unknown_logical_values':0,'limits':'Schema-shaped complete logical-value classification plus specific secret-marker scans of whole raw files and exported evidence; not a universal secret detector. Inspector source regex literals were excluded from marker matching. No credential store, raw environment or browser state inspected.'}
selected['CREDENTIAL-SCREEN.json']=(json.dumps(screen,indent=2)+'\n').encode()
artifacts=[]
for name,data in raw_artifacts.items():
 parts=[];chunks=[data[i:i+6144] for i in range(0,len(data),6144)] or [b'']
 for i,chunk in enumerate(chunks,1):
  path='encoded/'+name+'.part-'+str(i).zfill(3)+'.b64';text=base64.b64encode(chunk)+b'\n';selected[path]=text
  parts.append({'path':path,'sequence':i,'raw_bytes':len(chunk),'raw_sha256':sha(chunk),'text_bytes':len(text),'text_sha256':sha(text)})
 reconstructed=b''.join(base64.b64decode(selected[p['path']].strip(),validate=True) for p in parts)
 if reconstructed!=data:raise SystemExit('LOCAL_RECONSTRUCTION_FAILED')
 artifacts.append({'artifact':name,'kind':'consistent_logical_snapshot' if name=='destination-logical-backup.sqlite' else 'raw_source_point_observation','raw_bytes':len(data),'raw_sha256':sha(data),'encoding':'Each numbered file is one base64 string followed by LF; decode each strictly and concatenate in sequence order','parts':parts})
selected['PRESERVATION-SUMMARY.txt']=('Bark SDK destination preservation only. Pilot remains paused/authentication-blocked.\nActual destination generation4; v1 cancelled/revision7/fence3 and v2 failed/revision5/fence4. Both dispatch effects acknowledged; four retained reservations.\nLogical backup obtained once using sqlite3 mode=ro Connection.backup with1s busy timeout and30s progress abort; readback integrity ok. No Store/controller constructor, inference/auth refresh, worker start, journal generation/lease/authority mutation, outbox replay, merge, PR or deployment.\nNo non-ancestry exact Bark process or exclusive writer lock observed at preflight. Diagnostic command ancestry was explicitly excluded. This is bounded point-in-time evidence, not continuous quiescence.\nRaw DB/lock/WAL/SHM copied as a separately labelled stable before-observation set. Source DB/lock/WAL/SHM byte hashes stayed unchanged across backup/readback, but SHM mtime changed. Do not treat SHM time changes as product execution or claim the source was wholly untouched. No journal setting was changed.\nLossless logical receipt preserves all tables, operation identities, effects, paths and ownership provenance. Generation2 source receipt is provenance only, not a replacement backup.\nRestore/activation/ownership acquisition is not performed or authorized by this export. Operator must independently reconcile processes/locks/effects and obtain migration authority before any constructor/restore/resume. Never make acknowledged effects resendable. Raw SHM/WAL are forensic observations, not instructions to replace a live journal.\nAll export lengths, SHA256 and Git blob IDs are in MANIFEST.json; decode numbered parts separately and concatenate, then verify the raw digest.\n').encode()
for path,data in selected.items():
 dest=pub/path;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(data);dest.chmod(0o600)
manifest={'version':1,'created_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'repository':'cffbarkman-oss/BLOOM','requested_new_branch':'migration/preservation-sdk-destination-2026-10-29','source_base_commit':'f4c0a54c0a76cb2c88ae45b7c1556805ca7f33e6','source_journal':'/workspace/work/bark-pilot-state/republish01/attempts.sqlite','artifacts':artifacts,'text_files':[{'path':p,'bytes':len(b),'sha256':sha(b),'git_blob':hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()} for p,b in sorted(selected.items())],'backup_attempts':1,'credential_screen':screen,'publication_verification':'Required after publication; the immutable manifest cannot self-reference its own commit or hash. Final publication receipt supplies these.'}
(pub/'MANIFEST.json').write_text(json.dumps(manifest,indent=2)+'\n')
print(json.dumps({'screen':screen,'artifacts':[{k:a[k] for k in ['artifact','raw_bytes','raw_sha256']} for a in artifacts],'text_files':len(selected),'manifest_bytes':(pub/'MANIFEST.json').stat().st_size,'manifest_sha256':sha((pub/'MANIFEST.json').read_bytes())},indent=2))
