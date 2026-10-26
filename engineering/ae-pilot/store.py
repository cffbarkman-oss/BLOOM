"""Isolated execution-attempt journal, not a scheduler or canonical task registry.

One OS-locked writer; SQLite transactions bind revision, fence and outbox effects.
Unknown delivery is reconciled, never implicitly retried. No model/provider calls.
"""
import contextlib, fcntl, hashlib, json, os, pathlib, sqlite3, time, uuid

class PilotError(RuntimeError): pass

def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False)
def digest(value): return hashlib.sha256(canonical(value).encode()).hexdigest()
def identity(value):
    if not isinstance(value,str) or not 1 <= len(value) <=128 or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.:-' for c in value):
        raise PilotError('INVALID_IDENTITY')
    return value

def candidate(value):
    if not isinstance(value,str) or len(value)!=40 or any(c not in '0123456789abcdef' for c in value): raise PilotError('EXACT_COMMIT_REQUIRED')
    return value

def normalized_reservation(root, path):
    root=pathlib.Path(root).resolve(strict=True)
    raw=pathlib.Path(path)
    if raw.is_absolute() or '..' in raw.parts or not raw.parts: raise PilotError('RELATIVE_OWNED_PATH_REQUIRED')
    resolved=(root/raw).resolve()
    if not resolved.is_relative_to(root): raise PilotError('PATH_ESCAPE')
    # Existing symlinks are never an ownership alias, including links within root.
    for part in [root/raw,*list((root/raw).parents)[:len(raw.parts)-1]]:
        if part.is_symlink(): raise PilotError('SYMLINK_RESERVATION_DENIED')
    return str(resolved).casefold().rstrip('/')

class Store:
    def __init__(self, directory, owner):
        identity(owner); supplied=pathlib.Path(directory)
        if any(part.is_symlink() for part in [supplied.absolute(),*supplied.absolute().parents]): raise PilotError('STATE_SYMLINK_DENIED')
        self.directory=supplied.resolve(); self.directory.mkdir(parents=True,exist_ok=True)
        if self.directory.is_symlink(): raise PilotError('STATE_SYMLINK_DENIED')
        for name in ['writer.lock','attempts.sqlite','attempts.sqlite-wal','attempts.sqlite-shm']:
            if (self.directory/name).is_symlink(): raise PilotError('STATE_SYMLINK_DENIED')
        self.lock=open(self.directory/'writer.lock','a+b')
        try: fcntl.flock(self.lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            self.lock.close(); raise PilotError('LIVE_WRITER_OWNS_STATE')
        self.owner=owner; self.closed=False; self.db=None
        try:
            self.lock.seek(0); marker=self.lock.read()
            database=self.directory/'attempts.sqlite'; existing=database.exists()
            if marker:
                try: metadata=json.loads(marker)
                except Exception: raise PilotError('STATE_METADATA_CORRUPT')
                if set(metadata)!={'schema','journal_id'} or metadata['schema']!=1: raise PilotError('STATE_METADATA_CORRUPT')
                if not existing: raise PilotError('INITIALIZED_DATABASE_MISSING')
            else:
                if existing or any((self.directory/n).exists() for n in ['attempts.sqlite-wal','attempts.sqlite-shm']): raise PilotError('INCOMPLETE_INITIALIZATION_REQUIRES_RECONCILIATION')
                metadata={'schema':1,'journal_id':uuid.uuid4().hex}
            self.db=sqlite3.connect(database,isolation_level=None)
            self.db.row_factory=sqlite3.Row
            if self.db.execute('PRAGMA integrity_check').fetchone()[0]!='ok': raise PilotError('CORRUPT_STATE')
            if existing:
                tables={r[0] for r in self.db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                if not {'meta','attempts','reservations','outbox','events','audit'} <= tables: raise PilotError('INITIALIZED_SCHEMA_INCOMPLETE')
                row=self.db.execute('SELECT schema,journal_id FROM meta').fetchone()
                if not row or row['schema']!=1 or row['journal_id']!=metadata['journal_id']: raise PilotError('JOURNAL_IDENTITY_MISMATCH')
            self.db.execute('PRAGMA journal_mode=WAL');self.db.execute('PRAGMA synchronous=FULL');self.db.execute('PRAGMA foreign_keys=ON')
            self.db.executescript('''CREATE TABLE IF NOT EXISTS meta(id INTEGER PRIMARY KEY CHECK(id=1), schema INTEGER NOT NULL, generation INTEGER NOT NULL, journal_id TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, task TEXT NOT NULL, authority TEXT NOT NULL, capsule TEXT NOT NULL, base TEXT NOT NULL, state TEXT NOT NULL, revision INTEGER NOT NULL, fence INTEGER NOT NULL, worker_pid INTEGER, session TEXT, turn TEXT, last_seq INTEGER NOT NULL DEFAULT -1, candidate TEXT, review TEXT, integrated TEXT, observed TEXT NOT NULL DEFAULT '{}');
            CREATE UNIQUE INDEX IF NOT EXISTS one_live_task ON attempts(task) WHERE state NOT IN ('integrated_verified','cancelled','failed','superseded');
            CREATE TABLE IF NOT EXISTS reservations(attempt TEXT NOT NULL REFERENCES attempts(id), path TEXT NOT NULL UNIQUE);
            CREATE TABLE IF NOT EXISTS outbox(effect TEXT PRIMARY KEY, attempt TEXT NOT NULL REFERENCES attempts(id), kind TEXT NOT NULL, payload_hash TEXT NOT NULL, status TEXT NOT NULL, identity TEXT);
            CREATE TABLE IF NOT EXISTS events(event TEXT PRIMARY KEY, attempt TEXT NOT NULL REFERENCES attempts(id), sequence INTEGER NOT NULL, payload_hash TEXT NOT NULL, disposition TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, data TEXT NOT NULL);
            ''')
            if not existing:self.db.execute('INSERT INTO meta VALUES(1,1,0,?)',(metadata['journal_id'],))
            with self.transaction():
                row=self.db.execute('SELECT * FROM meta').fetchone()
                if row['schema']!=1: raise PilotError('UNSUPPORTED_SCHEMA')
                self.generation=row['generation']+1;self.db.execute('UPDATE meta SET generation=?',(self.generation,))
                # Old in-flight claims cannot be safely retried after a lost writer.
                self.db.execute("UPDATE attempts SET state='reconciling',fence=?,revision=revision+1 WHERE state NOT IN ('integrated_verified','cancelled','failed','superseded')",(self.generation,))
                self.db.execute("UPDATE outbox SET status='unknown' WHERE status='sending'")
                self._audit('owner_acquired',{'owner':owner,'generation':self.generation})
            if not existing:
                self.lock.seek(0);self.lock.write(canonical(metadata).encode());self.lock.flush();os.fsync(self.lock.fileno())
                parent=os.open(self.directory,os.O_DIRECTORY)
                try:os.fsync(parent)
                finally:os.close(parent)
        except BaseException:
            self.close();raise
    @contextlib.contextmanager
    def transaction(self):
        if self.closed: raise PilotError('STORE_CLOSED')
        self.db.execute('BEGIN IMMEDIATE')
        try: yield;self.db.execute('COMMIT')
        except BaseException:
            self.db.execute('ROLLBACK');raise
    def _audit(self,event,data):self.db.execute('INSERT INTO audit(event,data) VALUES(?,?)',(event,canonical(data)))
    def _attempt(self,attempt,fence,revision=None):
        if fence!=self.generation: raise PilotError('STALE_FENCE')
        row=self.db.execute('SELECT * FROM attempts WHERE id=?',(attempt,)).fetchone()
        if not row: raise PilotError('UNKNOWN_ATTEMPT')
        if row['fence']!=fence: raise PilotError('STALE_ATTEMPT_FENCE')
        if revision is not None and row['revision']!=revision: raise PilotError('STALE_REVISION')
        return row
    def inspect(self,attempt):
        if self.closed: raise PilotError('STORE_CLOSED')
        row=self.db.execute('SELECT * FROM attempts WHERE id=?',(attempt,)).fetchone()
        return dict(row) if row else None
    def reserve(self, *, attempt,task,authority,capsule,base,root,paths):
        identity(attempt);identity(task);candidate(base)
        if not isinstance(authority,str) or not authority.startswith('docs/bark/') or not isinstance(capsule,str) or len(capsule)!=64: raise PilotError('CANONICAL_AUTHORITY_AND_CAPSULE_REQUIRED')
        if not paths: raise PilotError('OWNED_PATH_REQUIRED')
        names=[normalized_reservation(root,p) for p in paths]
        with self.transaction():
            old=self.inspect(attempt)
            if old:
                expected=(task,authority,capsule,base)
                if tuple(old[k] for k in ['task','authority','capsule','base'])!=expected: raise PilotError('ATTEMPT_ID_CONFLICT')
                actual=[x[0] for x in self.db.execute('SELECT path FROM reservations WHERE attempt=? ORDER BY path',(attempt,))]
                if sorted(names)!=actual: raise PilotError('RESERVATION_ID_CONFLICT')
                return old
            existing=[x[0] for x in self.db.execute('SELECT path FROM reservations')]
            for p in names:
                if any(p==q or p.startswith(q+'/') or q.startswith(p+'/') for q in existing+names[:names.index(p)]): raise PilotError('OWNERSHIP_OVERLAP')
            self.db.execute("INSERT INTO attempts(id,task,authority,capsule,base,state,revision,fence) VALUES(?,?,?,?,?,'reserved',0,?)",(attempt,task,authority,capsule,base,self.generation))
            for path in names:self.db.execute('INSERT INTO reservations VALUES(?,?)',(attempt,path))
            self._audit('reserved',{'attempt':attempt,'task':task,'paths':names})
        return self.inspect(attempt)
    def dispatch_intent(self,attempt,revision,fence,payload,*,fault=False):
        # The payload is a hash-only capsule reference. Never store prompt/secret material.
        payload_hash=digest(payload);effect=attempt+':dispatch'
        with self.transaction():
            row=self._attempt(attempt,fence,revision)
            old=self.db.execute('SELECT * FROM outbox WHERE effect=?',(effect,)).fetchone()
            if old:
                if old['payload_hash']!=payload_hash: raise PilotError('EFFECT_PAYLOAD_CONFLICT')
                return dict(old)
            if row['state']!='reserved': raise PilotError('NOT_DISPATCHABLE')
            self.db.execute("INSERT INTO outbox VALUES(?,?, 'dispatch',?,'pending',NULL)",(effect,attempt,payload_hash))
            if fault: raise OSError('INJECTED_BEFORE_COMMIT')
            self.db.execute("UPDATE attempts SET state='dispatch_pending',revision=revision+1 WHERE id=?",(attempt,))
            self._audit('dispatch_intent',{'attempt':attempt,'effect':effect})
        return self.effect(effect)
    def effect(self,key):
        row=self.db.execute('SELECT * FROM outbox WHERE effect=?',(key,)).fetchone();return dict(row) if row else None
    def sending(self,attempt,revision,fence):
        with self.transaction():
            row=self._attempt(attempt,fence,revision)
            if row['state']!='dispatch_pending':raise PilotError('RECONCILE_BEFORE_DELIVERY')
            effect=self.effect(attempt+':dispatch')
            if not effect or effect['status']!='pending':raise PilotError('RECONCILE_BEFORE_DELIVERY')
            self.db.execute("UPDATE outbox SET status='sending' WHERE effect=?",(effect['effect'],))
            self.db.execute("UPDATE attempts SET state='reconciling',revision=revision+1 WHERE id=?",(attempt,))
    def resume_intent(self,attempt,revision,fence,payload):
        key=attempt+':resume';h=digest(payload)
        with self.transaction():
            row=self._attempt(attempt,fence,revision)
            if self.effect(key):raise PilotError('RESUME_ALREADY_RECORDED_RECONCILE_NO_DUPLICATE')
            if row['state']!='reconciling' or not row['session']:raise PilotError('KNOWN_SESSION_RECONCILIATION_REQUIRED')
            if not isinstance(payload,dict) or payload.get('session')!=row['session']:raise PilotError('EXACT_RESUME_PAYLOAD_SESSION_REQUIRED')
            observed=json.loads(row['observed']);observed.update({'resumeTurnPending':True,'previousTurn':row['turn'],'streamClosed':False})
            self.db.execute("INSERT INTO outbox VALUES(?,?,'resume',?,'sending',?)",(key,attempt,h,row['session']))
            self.db.execute('UPDATE attempts SET revision=revision+1,turn=NULL,observed=? WHERE id=?',(canonical(observed),attempt))
            self._audit('resume_intent',{'attempt':attempt,'session':row['session'],'effect':key})
    def resume_receipt(self,attempt,revision,fence,session):
        with self.transaction():
            row=self._attempt(attempt,fence,revision);effect=self.effect(attempt+':resume')
            if not effect or effect['status'] not in ['sending','unknown'] or row['session']!=session or effect['identity']!=session:raise PilotError('EXACT_RESUME_RECEIPT_REQUIRED')
            self.db.execute("UPDATE outbox SET status='acknowledged' WHERE effect=?",(attempt+':resume',))
            self._audit('resume_receipt',{'attempt':attempt,'session':session})
    def observe(self,attempt,revision,fence,*,event,sequence,kind,session=None,turn=None,worker_pid=None,usage=None):
        identity(event)
        if not isinstance(sequence,int) or sequence<0:raise PilotError('INVALID_SEQUENCE')
        if kind not in ['started','running','completed','failed','cancelled']:raise PilotError('INVALID_EXECUTION_EVENT')
        if session is not None:identity(session)
        if turn is not None:identity(turn)
        if usage is not None and (not isinstance(usage,dict) or set(usage)-{'input_tokens','cached_input_tokens','output_tokens'} or any(not isinstance(v,int) or v<0 for v in usage.values())):raise PilotError('INVALID_USAGE')
        body={'kind':kind,'session':session,'turn':turn,'worker_pid':worker_pid,'usage':usage};h=digest(body)
        with self.transaction():
            row=self._attempt(attempt,fence)
            old=self.db.execute('SELECT * FROM events WHERE event=?',(event,)).fetchone()
            if old:
                if old['attempt']!=attempt or old['sequence']!=sequence or old['payload_hash']!=h:raise PilotError('EVENT_ID_CONFLICT')
                return {'duplicate':True,'state':self.inspect(attempt)}
            if revision!=row['revision']:raise PilotError('STALE_REVISION')
            stale=sequence<=row['last_seq'];self.db.execute('INSERT INTO events VALUES(?,?,?,?,?)',(event,attempt,sequence,h,'reordered' if stale else 'applied'))
            if stale:return {'duplicate':False,'reordered':True,'state':self.inspect(attempt)}
            if row['state'] not in ['dispatch_pending','reconciling','running','cancel_requested','completion_pending']:raise PilotError('EXECUTION_EVENT_IN_WRONG_STATE')
            if kind in ['started','running'] and row['state']=='cancel_requested':raise PilotError('CANCEL_MUST_TERMINATE')
            observed=json.loads(row['observed'])
            if row['session'] is not None and session is not None and session!=row['session']:raise PilotError('SESSION_IDENTITY_CONFLICT')
            if row['turn'] is not None and turn is not None and turn!=row['turn']:raise PilotError('TURN_IDENTITY_CONFLICT')
            if row['turn'] is None and turn is not None and kind!='started':raise PilotError('TURN_START_REQUIRED')
            if observed.get('resumeTurnPending') and turn is not None:
                if kind!='started':raise PilotError('RESUMED_TURN_START_REQUIRED')
                observed['resumeTurnPending']=False
            if row['state']=='completion_pending':raise PilotError('TERMINAL_EVENT_REQUIRES_STREAM_RECONCILIATION')
            new={'started':'running','running':'running','completed':'completion_pending','failed':'failed','cancelled':'cancelled'}[kind]
            if row['state']=='cancel_requested' and kind=='completed':raise PilotError('CANCELLED_STREAM_REQUIRES_RECONCILIATION')
            observed.update({'usage':usage,'streamClosed':False,'terminalKind':kind if kind in ['completed','failed','cancelled'] else None})
            self.db.execute('UPDATE attempts SET state=?,revision=revision+1,last_seq=?,session=COALESCE(?,session),turn=COALESCE(?,turn),worker_pid=COALESCE(?,worker_pid),observed=? WHERE id=?',(new,sequence,session,turn,worker_pid,canonical(observed),attempt))
            self.db.execute("UPDATE outbox SET status='acknowledged',identity=COALESCE(?,identity) WHERE effect=?",(session,attempt+':dispatch'))
            if new=='cancelled':
                self.db.execute('DELETE FROM reservations WHERE attempt=?',(attempt,))
                self.db.execute("UPDATE outbox SET status='acknowledged' WHERE effect=?",(attempt+':cancel',))
            self._audit('execution_event',{'attempt':attempt,'event':event,'sequence':sequence,'state':new})
        return {'duplicate':False,'state':self.inspect(attempt)}
    def close_stream(self,attempt,revision,fence,session=None,turn=None):
        # Trusted adapter calls only after iterator closure, never on a completion event.
        with self.transaction():
            row=self._attempt(attempt,fence,revision);observed=json.loads(row['observed'])
            if row['state']!='completion_pending' or observed.get('terminalKind')!='completed':raise PilotError('COHERENT_PENDING_COMPLETION_REQUIRED')
            if session!=row['session'] or turn!=row['turn']:raise PilotError('EXACT_STREAM_IDENTITY_REQUIRED')
            observed['streamClosed']=True
            self.db.execute("UPDATE attempts SET state='checks',revision=revision+1,observed=? WHERE id=?",(canonical(observed),attempt))
            self._audit('stream_closed',{'attempt':attempt,'session':session,'turn':turn})
        return self.inspect(attempt)
    def cancel(self,attempt,revision,fence):
        with self.transaction():
            row=self._attempt(attempt,fence,revision)
            if row['state'] in ['integrated_verified','cancelled','failed']:raise PilotError('TERMINAL_ATTEMPT')
            self.db.execute("INSERT OR IGNORE INTO outbox VALUES(?,?,'cancel',?,'pending',NULL)",(attempt+':cancel',attempt,digest({'attempt':attempt,'effect':'cancel'})))
            self.db.execute("UPDATE attempts SET state='cancel_requested',revision=revision+1 WHERE id=?",(attempt,))
            self._audit('cancel_requested',{'attempt':attempt})
    def mark_uncertain(self,attempt,revision,fence,reason):
        if reason not in ['STREAM_WITHOUT_VERIFIED_TERMINAL','TERMINAL_EVIDENCE_REQUIRED']:raise PilotError('KNOWN_UNCERTAINTY_REASON_REQUIRED')
        with self.transaction():
            row=self._attempt(attempt,fence,revision)
            if row['state'] in ['integrated_verified','cancelled','failed']:return
            state='cancel_requested' if row['state']=='cancel_requested' else 'reconciling'
            self.db.execute('UPDATE attempts SET state=?,revision=revision+1 WHERE id=?',(state,attempt));self._audit('unverified_stream',{'attempt':attempt,'reason':reason})
    def freeze(self,attempt,revision,fence,sha,checks_hash):
        candidate(sha)
        if len(checks_hash)!=64:raise PilotError('CHECKS_EVIDENCE_REQUIRED')
        with self.transaction():
            row=self._attempt(attempt,fence,revision)
            if row['state'] not in ['checks','revision_needed'] or json.loads(row['observed']).get('streamClosed') is not True:raise PilotError('CHECKS_AND_CLOSED_STREAM_REQUIRED')
            self.db.execute("UPDATE attempts SET state='review_ready',candidate=?,review=NULL,revision=revision+1 WHERE id=?",(sha,attempt));self._audit('candidate_frozen',{'attempt':attempt,'candidate':sha,'checks_hash':checks_hash})
    def review(self,attempt,revision,fence,sha,reviewer,receipt,accepted):
        candidate(sha);identity(reviewer)
        if reviewer==self.owner:raise PilotError('INDEPENDENT_REVIEW_REQUIRED')
        if not isinstance(receipt,str) or len(receipt)!=64:raise PilotError('REVIEW_RECEIPT_REQUIRED')
        with self.transaction():
            row=self._attempt(attempt,fence,revision)
            if row['state']!='review_ready' or row['candidate']!=sha:raise PilotError('EXACT_CANDIDATE_REVIEW_REQUIRED')
            state='accepted_candidate' if accepted else 'revision_needed'
            self.db.execute('UPDATE attempts SET state=?,review=?,revision=revision+1 WHERE id=?',(state,canonical({'reviewer':reviewer,'receipt':receipt,'candidate':sha,'accepted':accepted}),attempt))
    def integrated(self,attempt,revision,fence,*,candidate_sha,integrated_sha,checks_hash):
        candidate(candidate_sha);candidate(integrated_sha)
        if len(checks_hash)!=64:raise PilotError('INTEGRATED_CHECKS_REQUIRED')
        with self.transaction():
            row=self._attempt(attempt,fence,revision)
            if row['state']!='accepted_candidate' or row['candidate']!=candidate_sha:raise PilotError('EXACT_ACCEPTED_CANDIDATE_REQUIRED')
            self.db.execute("UPDATE attempts SET state='integrated_verified',integrated=?,revision=revision+1 WHERE id=?",(integrated_sha,attempt));self.db.execute('DELETE FROM reservations WHERE attempt=?',(attempt,));self._audit('integrated_verified',{'attempt':attempt,'candidate':candidate_sha,'integrated':integrated_sha,'checks_hash':checks_hash})
    def backup(self,destination):
        target=pathlib.Path(destination)
        if target.exists():raise PilotError('NEW_BACKUP_PATH_REQUIRED')
        db=sqlite3.connect(target)
        try:self.db.backup(db)
        finally:db.close()
        b=target.read_bytes();return {'sha256':hashlib.sha256(b).hexdigest(),'generation':self.generation,'schema':1}
    @staticmethod
    def restore(directory,backup,sha256):
        directory=pathlib.Path(directory)
        if directory.exists() and any(directory.iterdir()):raise PilotError('EMPTY_EXPLICIT_RESTORE_DIRECTORY_REQUIRED')
        data=pathlib.Path(backup).read_bytes()
        if hashlib.sha256(data).hexdigest()!=sha256:raise PilotError('BACKUP_DIGEST_MISMATCH')
        db=sqlite3.connect('file:'+str(pathlib.Path(backup).resolve())+'?mode=ro',uri=True)
        try:
            if db.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise PilotError('CORRUPT_BACKUP')
            metadata=db.execute('SELECT schema,journal_id FROM meta').fetchone()
            if metadata[0]!=1:raise PilotError('UNSUPPORTED_SCHEMA')
        finally:db.close()
        directory.mkdir(parents=True,exist_ok=True);path=directory/'attempts.sqlite'
        with open(path,'xb') as out:out.write(data);out.flush();os.fsync(out.fileno())
        with open(directory/'writer.lock','xb') as out:out.write(canonical({'schema':metadata[0],'journal_id':metadata[1]}).encode());out.flush();os.fsync(out.fileno())
        parent=os.open(directory,os.O_DIRECTORY)
        try:os.fsync(parent)
        finally:os.close(parent)
    def close(self):
        if getattr(self,'closed',False):return
        self.closed=True
        if self.db is not None:self.db.close()
        if not self.lock.closed:fcntl.flock(self.lock,fcntl.LOCK_UN);self.lock.close()
