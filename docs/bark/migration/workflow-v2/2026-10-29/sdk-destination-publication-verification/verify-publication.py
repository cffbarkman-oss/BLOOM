import pathlib,subprocess,json,hashlib,base64,sqlite3,datetime
root=pathlib.Path('/workspace/work/sdk-destination-preservation-2026-10-29');repo=root/'remote-verification.git';commit='b341d5012f7f8cb0d8e7655996a6bc7bd4f4159d';prefix='docs/bark/migration/workflow-v2/2026-10-29/sdk-destination/'
git=lambda *args:subprocess.check_output(['git','--git-dir='+str(repo),*args])
assert git('rev-parse','FETCH_HEAD').decode().strip()==commit
load=lambda p:git('show',commit+':'+prefix+p)
sha=lambda b:hashlib.sha256(b).hexdigest()
manifest_bytes=load('MANIFEST.json');assert manifest_bytes==(root/'publication/MANIFEST.json').read_bytes();manifest=json.loads(manifest_bytes)
blobs=[]
for item in manifest['text_files']:
 data=load(item['path']);blob=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
 assert len(data)==item['bytes'] and sha(data)==item['sha256'] and blob==item['git_blob'],item['path']
 assert git('rev-parse',commit+':'+prefix+item['path']).decode().strip()==blob
 blobs.append({'path':item['path'],'bytes':len(data),'sha256':sha(data),'git_blob':blob})
actual_paths=git('ls-tree','-r','--name-only',commit,'--',prefix).decode().splitlines();assert len(actual_paths)==len(blobs)+1
decoded=root/'remote-reconstruction';decoded.mkdir(mode=0o700)
artifacts=[]
for artifact in manifest['artifacts']:
 chunks=[]
 for part in artifact['parts']:
  text=load(part['path']);assert text.endswith(b'\n') and b'\n' not in text[:-1]
  data=base64.b64decode(text[:-1],validate=True)
  assert len(text)==part['text_bytes'] and sha(text)==part['text_sha256'];assert len(data)==part['raw_bytes'] and sha(data)==part['raw_sha256'];chunks.append(data)
 data=b''.join(chunks);assert len(data)==artifact['raw_bytes'] and sha(data)==artifact['raw_sha256']
 p=decoded/artifact['artifact'];p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data);p.chmod(0o600)
 artifacts.append({'artifact':artifact['artifact'],'bytes':len(data),'sha256':sha(data),'parts':len(chunks),'verified':True})
backup=decoded/'destination-logical-backup.sqlite';initial=backup.read_bytes();db=sqlite3.connect(backup.as_uri()+'?mode=ro',uri=True,timeout=1.0);db.row_factory=sqlite3.Row
try:
 integrity=[r[0] for r in db.execute('pragma integrity_check')];assert integrity==['ok']
 expected=json.loads(load('LOSSLESS-RECOVERY-RECEIPT.json'))
 tables={name:[dict(r) for r in db.execute('select * from "'+name+'" order by rowid')] for name in expected['logical_tables']}
 assert tables==expected['logical_tables']
finally:db.close()
assert backup.read_bytes()==initial
receipt={'verified_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'repository':'cffbarkman-oss/BLOOM','private_repository_confirmed':True,'branch':'migration/preservation-sdk-destination-2026-10-29','immutable_export_commit':commit,'verification_transport':'Fresh bare repository fetched from private GitHub, not local source objects; existing connector independently fetched summary at same commit','published_files_verified':len(blobs)+1,'all_published_git_blob_ids_and_text_sha256_verified':True,'manifest':{'bytes':len(manifest_bytes),'sha256':sha(manifest_bytes),'git_blob':git('rev-parse',commit+':'+prefix+'MANIFEST.json').decode().strip()},'artifacts':artifacts,'reconstructed_backup_readback':{'integrity':integrity,'all_logical_rows_equal_lossless_receipt':True,'generation':[r['generation'] for r in tables['meta']],'attempts':[{k:r[k] for k in ['id','state','revision','fence','session','turn','last_seq']} for r in tables['attempts']],'outbox':[{k:r[k] for k in ['effect','kind','status','identity']} for r in tables['outbox']],'reservations':tables['reservations']},'source_or_effects_mutated_by_verification':False,'activation_or_ownership_transfer':False,'model_or_auth_requests':0,'stop_after_preservation':True}
(root/'PUBLICATION-VERIFICATION.json').write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt,indent=2))
