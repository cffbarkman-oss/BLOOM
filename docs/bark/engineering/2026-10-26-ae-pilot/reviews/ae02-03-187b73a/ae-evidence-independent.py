"""Read-only checks of retained sanitized receipts; no native/model/session access."""
import pathlib,json,datetime,sys
r=pathlib.Path(sys.argv[1]).resolve();p=r/'docs/bark/engineering/2026-10-26-ae-pilot/execution'
e=json.loads((p/'EVIDENCE.json').read_text());paths=[x['path'] for x in e['files']]
assert len(paths)==len(set(paths))==103
assert all(not pathlib.PurePosixPath(x).is_absolute() and '..' not in pathlib.PurePosixPath(x).parts for x in paths)
actual=json.loads((p/'ACTUAL-START-RESULT.json').read_text());parse=lambda x:datetime.datetime.fromisoformat(x.replace('Z','+00:00'))
duration=(parse(actual['finishedUtc'])-parse(actual['startedUtc'])).total_seconds();assert duration==1751.689
count=sum(x['type']=='error' for x in actual['events']);assert count==35
assert not any(x['type']=='turn.completed' for x in actual['events']);assert actual['usage'] is None
signal=json.loads((p/'AE04-SIGNAL-RESULT.json').read_text());checkpoint=json.loads((p/'AFTER-STOP-JOURNAL-CHECKPOINT.json').read_text())
assert signal['sqlCancelIntentPresent'] is False and signal['rootCanonicalIntentPresent'] is True
assert checkpoint['state']['attempts'][0]['fence']==2 and checkpoint['state']['attempts'][0]['session']==actual['session']
assert checkpoint['retroactiveSqlCancelClaimed'] is False
canary=json.loads((p/'MINIMAL-ROOT-CANARY-RESULT.json').read_text())
assert canary['exit']==0 and canary['allFilesystemAndNetworkCanariesPass']
assert canary['hostCanaryPresent'] and canary['unlistedCanaryPresent'] and canary['unlistedAbsentFromProfile']
assert canary['observed']['fictionalEnvAbsent'] is True and canary['observed']['host_listener']!='ALLOWED'
argv=json.loads((p/'SDK-ARGV-FINAL-CORRECTED.json').read_text())
assert argv['fullActualArgs'][:4]==['--no-daemon','exec','--ignore-user-config','--strict-config']
assert '--sandbox' not in argv['generatedArgs']
assert not any('sandbox_workspace_write' in x for x in argv['generatedArgs'])
assert argv['environmentValuesRecorded'] is False
assert not any(any(k in x for k in ['API_KEY','TOKEN','AUTHORIZATION']) for x in argv['environmentReferencesOnly'])
print(json.dumps({'scope':'RETAINED_SANITIZED_EVIDENCE_ONLY','uniqueInventory':103,'durationRecomputed':duration,'errorEventsRecomputed':count,'noCompletionOrUsage':True,'oldSQLCancelFalsePreserved':True,'fence2SameSessionReconciliation':True,'retainedMinimalCanaryAudit':'PASS_RETAINED_NOT_RERUN','argvPositionAndLegacyOverrideExclusion':'PASS_RETAINED','noNewNativeModelRequest':True},indent=2))
