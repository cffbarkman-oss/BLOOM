import pathlib,sqlite3,json,hashlib,os,stat,time,datetime,fcntl,shutil,base64,re
source=pathlib.Path('/workspace/work/bark-pilot-state/republish01')
export=pathlib.Path('/workspace/work/sdk-destination-preservation-2026-10-29')
private=export/'private';private.mkdir(mode=0o700)
sha=lambda b:hashlib.sha256(b).hexdigest()
utc=lambda:datetime.datetime.now(datetime.timezone.utc).isoformat()
names=['attempts.sqlite','writer.lock','attempts.sqlite-wal','attempts.sqlite-shm']
def observe():
 result={'observed_utc':utc(),'files':[]}
 for name in names:
  p=source/name
  try:
   s=p.lstat()
   if p.is_symlink() or not stat.S_ISREG(s.st_mode):raise RuntimeError('UNSAFE_SOURCE_FILE_TYPE')
   data=p.read_bytes();after=p.stat()
   result['files'].append({'path':str(p),'name':name,'present':True,'mode':oct(stat.S_IMODE(s.st_mode)),'uid':s.st_uid,'size':s.st_size,'mtime_ns':s.st_mtime_ns,'inode':s.st_ino,'sha256':sha(data),'stable_during_read':(s.st_ino,s.st_size,s.st_mtime_ns)==(after.st_ino,after.st_size,after.st_mtime_ns)})
  except FileNotFoundError:result['files'].append({'path':str(p),'name':name,'present':False})
 with (source/'writer.lock').open('rb') as f:
  try:fcntl.flock(f,fcntl.LOCK_SH|fcntl.LOCK_NB);result['writer_lock_check']='SHARED_NONBLOCKING_SUCCEEDED';fcntl.flock(f,fcntl.LOCK_UN)
  except BlockingIOError:result['writer_lock_check']='EXCLUSIVE_WRITER_PRESENT'
 return result
def compact(observation):return [(x['name'],x.get('present'),x.get('sha256'),x.get('size'),x.get('mtime_ns'),x.get('inode')) for x in observation['files']]
before=observe();(export/'SOURCE-BEFORE.json').write_text(json.dumps(before,indent=2)+'\n')
if before['writer_lock_check']!='SHARED_NONBLOCKING_SUCCEEDED' or not all(f.get('stable_during_read',True) for f in before['files']):raise SystemExit('STOP_WRITER_OR_UNSTABLE_SOURCE')
# Raw files are a separately labelled stable point-observation set, not a backup API.
rawdir=private/'raw-before';rawdir.mkdir(mode=0o700)
for item in before['files']:
 if item['present']:
  data=(source/item['name']).read_bytes()
  if sha(data)!=item['sha256']:raise SystemExit('STOP_RAW_SOURCE_CHANGED')
  out=rawdir/item['name'];out.write_bytes(data);out.chmod(0o600)
raw_after=observe();(export/'RAW-COPY-AFTER.json').write_text(json.dumps(raw_after,indent=2)+'\n')
if compact(before)!=compact(raw_after):raise SystemExit('STOP_RAW_SET_CHANGED_NO_RETRY')
backup=private/'destination-logical-backup.sqlite'
started=time.monotonic();progress=[];attempt={'attempt_count':1,'source_open':'sqlite3.connect file URI mode=ro; no immutable flag','source_busy_timeout_seconds':1.0,'backup_pages_per_step':16,'progress_deadline_seconds':30,'started_utc':utc(),'source_transaction':'SQLite backup API consistent read; no application Store or controller imported','source_journal_settings_changed':False}
def callback(status,remaining,total):
 progress.append({'status':status,'remaining_pages':remaining,'total_pages':total,'elapsed_seconds':round(time.monotonic()-started,6)})
 if time.monotonic()-started>30:raise TimeoutError('BACKUP_PROGRESS_DEADLINE_30_SECONDS')
src=None;dst=None
try:
 src=sqlite3.connect((source/'attempts.sqlite').as_uri()+'?mode=ro',uri=True,timeout=1.0)
 dst=sqlite3.connect(backup,timeout=1.0)
 src.backup(dst,pages=16,progress=callback,sleep=0.05)
 attempt['result']='CONSISTENT_LOGICAL_SNAPSHOT_COMPLETED'
except Exception as e:
 attempt.update({'result':'STOP_FAILED_NO_RETRY','error_class':type(e).__name__,'safe_error':str(e) if isinstance(e,(TimeoutError,sqlite3.OperationalError)) else 'UNPROJECTED'})
 raise
finally:
 if dst:dst.close()
 if src:src.close()
 attempt.update({'finished_utc':utc(),'elapsed_seconds':round(time.monotonic()-started,6),'progress':progress})
 (export/'BACKUP-OPERATION.json').write_text(json.dumps(attempt,indent=2)+'\n')
backup.chmod(0o600)
after=observe();(export/'SOURCE-AFTER-BACKUP.json').write_text(json.dumps(after,indent=2)+'\n')
if after['writer_lock_check']!='SHARED_NONBLOCKING_SUCCEEDED':raise SystemExit('STOP_WRITER_OBSERVED_AFTER_SNAPSHOT')
initial_backup=backup.read_bytes()
readback_started=time.monotonic();db=sqlite3.connect(backup.as_uri()+'?mode=ro',uri=True,timeout=1.0);db.row_factory=sqlite3.Row
db.set_progress_handler(lambda:1 if time.monotonic()-readback_started>10 else 0,1000)
try:
 integrity=[r[0] for r in db.execute('pragma integrity_check')]
 schema=[dict(r) for r in db.execute("select type,name,tbl_name,sql from sqlite_master order by type,name")]
 tables=[r['name'] for r in schema if r['type']=='table']
 expected={'meta','attempts','reservations','outbox','events','audit','sqlite_sequence'}
 if set(tables)!=expected or any(r['type'] in ['view','trigger'] for r in schema):raise SystemExit('STOP_UNKNOWN_LOGICAL_SCHEMA')
 logical={table:[dict(r) for r in db.execute('select * from "'+table+'" order by rowid')] for table in tables}
 if integrity!=['ok']:raise SystemExit('STOP_BACKUP_INTEGRITY_FAILED')
finally:db.close()
if backup.read_bytes()!=initial_backup:raise SystemExit('STOP_BACKUP_BYTES_CHANGED_DURING_READBACK')
if any(r['status']!='acknowledged' for r in logical['outbox']):raise SystemExit('STOP_SNAPSHOT_UNRESOLVED_EFFECT')
source_final=observe();(export/'SOURCE-AFTER-READBACK.json').write_text(json.dumps(source_final,indent=2)+'\n')
receipt={'kind':'LOSSLESS_DESTINATION_LOGICAL_SNAPSHOT','backup':{'path':str(backup),'bytes':len(initial_backup),'sha256':sha(initial_backup),'integrity':integrity,'read_only_readback':True,'backup_attempts':1,'byte_identical_to_source_database_observed':sha(initial_backup)==next(f['sha256'] for f in after['files'] if f['name']=='attempts.sqlite')},'source':str(source),'schema':schema,'logical_tables':logical,'table_counts':{k:len(v) for k,v in logical.items()},'writer_lock_marker':json.loads((rawdir/'writer.lock').read_text()),'application_store_or_controller_opened':False,'generation_changed':False,'effects_replayed':False,'leases_or_ownership_changed':False,'source_observation_limits':'Before/after hashes and momentary lock checks, not proof of continuous quiescence. Logical snapshot is authoritative; raw-before files are separately labelled point observations. SQLite may update SHM read marks; no journal setting was changed.','source_state_same_before_after_backup':compact(before)==compact(after),'source_state_same_before_final':compact(before)==compact(source_final)}
(private/'LOSSLESS-RECOVERY-RECEIPT.json').write_text(json.dumps(receipt,indent=2)+'\n')
print(json.dumps({'backup_bytes':len(initial_backup),'backup_sha256':sha(initial_backup),'generation':[r['generation'] for r in logical['meta']],'attempt_count':len(logical['attempts']),'outbox_statuses':[r['status'] for r in logical['outbox']],'reservations':len(logical['reservations']),'source_state_same_before_final':receipt['source_state_same_before_final'],'integrity':integrity,'publication':'NOT_ATTEMPTED_PENDING_CREDENTIAL_SCREEN'},indent=2))
