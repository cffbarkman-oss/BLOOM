import json,pathlib,subprocess,hashlib,sys
root=pathlib.Path(sys.argv[1]);prefix='phase-a/launchpad/overnight/response-binding-evaluation/';candidate='698c2f9830a67691630171213814b35f196da25b';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,p):return subprocess.check_output(['git','show',ref+':'+p],cwd=root)
e=json.loads(blob(candidate,prefix+'EVIDENCE.json'));old=json.loads(blob(candidate,prefix+'RESULTS.json'));fresh=json.loads((root/prefix/'RESULTS.json').read_text())
for row in e['files']:assert sha(blob(candidate,row['path']))==row['sha256'],row['path']
for pin in old['sourcePins']:
 b=blob(pin['revision'],pin['path']);assert b==(root/pin['path']).read_bytes();assert sha(b)==pin['sha256'];assert subprocess.check_output(['git','rev-parse',pin['revision']+':'+pin['path']],cwd=root,text=True).strip()==pin['gitBlob']
for r in [old,fresh]:
 assert r['positive']['ui']['snapshot']['version']==r['positive']['durable']['version']==3
 p=r['repro'];assert p['before']['version']==2 and p['before']['trader']['pending'] is None
 assert p['returnedResponse']['body']==p['before'];assert p['afterMismatch']['snapshot']['version']==2 and p['afterMismatch']['snapshot']['trader']['pending'] is None
 assert p['afterMismatch']['snapshot']['trader']['available']['quote']=='500000000'
 assert p['actualAcceptedResponse']['body']['trader']['available']['quote']=='490000000'
 assert p['actualAcceptedResponse']['request']['expectedVersion']==2 and p['actualAcceptedResponse']['request']['action']=='trader.submit'
 assert p['durableAfterMismatch']['version']==3 and p['durableAfterMismatch']==p['durableAfterSecondAttempt']
 assert p['afterMismatch']['retry'] is False and p['afterMismatch']['error'] is False and 'Saved locally' in p['afterMismatch']['notice']
 assert p['afterSecondAttempt']['error'] and p['afterSecondAttempt']['snapshot']['trader']['pending']['id']==p['durableAfterMismatch']['trader']['pending']['id']
 assert p['exactRequestRetry']['body']['duplicate'] and p['exactRequestRetry']['body']['trader']['pending']['id']==p['durableAfterMismatch']['trader']['pending']['id']
 assert len(p['journalRecords'])==2 and sum(x['request']['action']=='trader.submit' for x in p['journalRecords'])==1
 assert p['beforeDurable']['trader']['balances']==p['durableAfterMismatch']['trader']['balances']
 assert not any(x['blocked'] or x['errors'] or x['consoleErrors'] for x in r['transport'])
print(json.dumps({'candidate':candidate,'originalEvidenceFiles':len(e['files']),'unchangedRuntimePins':len(old['sourcePins']),'independentRerunPositiveAndFaultCases':2,'uiVersion':2,'durableVersion':3,'uiAvailableQuoteUnits':'500000000','realAvailableQuoteUnits':'490000000','acceptedTraderSubmissions':1,'exactRetryDuplicate':True,'noSecondJournalAppend':True,'actualTransaction':False,'runtimeCorrectionAccepted':False},indent=2))
