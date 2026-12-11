"""Trusted offline reconciliation after committed root cancel and verified old process/turn stop.
No SDK/provider request; snapshot old state before acquiring a new fence.
"""
import pathlib,json,sqlite3,hashlib,datetime
from store import Store
root=pathlib.Path(__file__).resolve().parents[2];docs=root/'docs/bark/engineering/2026-10-26-ae-pilot/execution';state=pathlib.Path(__file__).resolve().parent/'control/runtime/attempt-state'
receipt=json.loads((docs/'AE04-RECONCILIATION.json').read_text());assert all(p['terminal'] for p in receipt['knownProcesses']);assert any(e.get('eventCategory')=='turn_aborted' and e.get('turn_id')=='01a17975-114f-7072-99da-623de339c943' for e in receipt['ownSessionLastMetadata'])
for pid in [414888,414921]:assert not pathlib.Path('/proc',str(pid)).exists()
def snapshot():
 db=sqlite3.connect('file:'+str(state/'attempts.sqlite')+'?mode=ro',uri=True);db.row_factory=sqlite3.Row
 try:return {name:[dict(r) for r in db.execute('SELECT * FROM '+name)] for name in ['meta','attempts','outbox','events','audit']}
 finally:db.close()
before=snapshot();old=docs/'ACTUAL-FIRST-ATTEMPT-JOURNAL.json'
with old.open('x') as f:json.dump({'scope':'ORIGINAL_LOADED_CONTROLLER_FINAL_SQL_STATE','staleRunningIsNotLiveWorker':True,'state':before},f,indent=2);f.write('\n')
s=Store(state,'ae-controller-poststop')
try:
 row=s.inspect('AE-T01-native-v1');assert row['state']=='reconciling';s.mark_uncertain(row['id'],row['revision'],s.generation,'TERMINAL_EVIDENCE_REQUIRED')
finally:s.close()
after=snapshot();result={'scope':'POST_STOP_JOURNAL_FENCE_RECONCILIATION_ONLY','observedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'originalRootCancelIntent':'df7d500f819815e52ac8a8188c42a177c15e370c','reconciliationReceiptSha256':hashlib.sha256((docs/'AE04-RECONCILIATION.json').read_bytes()).hexdigest(),'beforeSnapshotSha256':hashlib.sha256(old.read_bytes()).hexdigest(),'oldFence':before['meta'][0]['generation'],'newFence':after['meta'][0]['generation'],'state':after,'sameSessionPreserved':after['attempts'][0]['session']=='01a17975-04f8-7da0-a885-797fd44c57cc','newSDKRequest':False,'networkPermission':'PENDING','retroactiveSqlCancelClaimed':False}
with (docs/'AFTER-STOP-JOURNAL-CHECKPOINT.json').open('x') as f:json.dump(result,f,indent=2);f.write('\n')
print(json.dumps({k:v for k,v in result.items() if k!='state'},indent=2))
