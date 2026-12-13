import pathlib,json,hashlib,subprocess,sys
root=pathlib.Path(sys.argv[1]);p=root/'phase-a/launchpad/overnight/order-response-evaluation';r=json.loads((p/'RESULTS.json').read_text());e=json.loads((p/'EVIDENCE.json').read_text());sha=lambda b:hashlib.sha256(b).hexdigest()
for row in e['files']:assert sha((root/row['path']).read_bytes())==row['sha256']
for row in r['sourcePins']:
 original=subprocess.check_output(['git','show',row['revision']+':'+row['path']],cwd=root);assert original==(root/row['path']).read_bytes() and sha(original)==row['sha256'];assert subprocess.check_output(['git','rev-parse',row['revision']+':'+row['path']],cwd=root,text=True).strip()==row['gitBlob']
q=r['repro'];assert q['injected']['body']==q['before'];assert q['afterWrongResponse']['snapshot']['version']==3 and q['durableAfterWrongResponse']['version']==4
assert q['afterWrongResponse']['visibleIntents']==0 and q['afterWrongResponse']['snapshot']['book']['reservedQuoteUnits']=='0' and q['afterWrongResponse']['notice']=='order added' and not q['afterWrongResponse']['retry'] and not q['afterWrongResponse']['error']
assert q['actualAcceptedTick']['request']['expectedVersion']==3 and q['actualAcceptedTick']['request']['action']=='tick'
assert q['durableView']['book']['reservedQuoteUnits']=='100' and len(q['durableView']['book']['intents'])==1
intent=q['durableView']['book']['intents'][0];assert intent['nonbroadcastable'] and intent['filledUnits']=='0' and intent['receipts']==[]
assert q['afterNextActualTick']['error'] and q['durableAfterNextActualTick']==q['durableAfterWrongResponse']
assert q['exactRetry']['body']['duplicate'] and q['exactRetry']['body']['book']['intents']==q['durableView']['book']['intents']
assert [x['request']['action'] for x in q['records']]==['review','arm','tick']
for k in ['quoteUnits','baseUnits']:assert q['beforeDurable']['book'][k]==q['durableAfterWrongResponse']['book'][k]
assert not any(x['blocked'] or x['errors'] or x['consoleErrors'] for x in r['transport'])
assert (p/'positive-manual-tick-intent.png').read_bytes()==(p/'next-tick-stale-guard-restores-intent.png').read_bytes()
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'retainedEvidenceFiles':len(e['files']),'sourcePins':len(r['sourcePins']),'rawControlAndInjectedCaseConsistent':True,'outerUIVersion':3,'outerJournalVersion':4,'hiddenReservedQuoteUnits':'100','oneAcceptedTickOneIntent':True,'noFillOrBalanceDebit':True,'newBrowserRuns':0,'runtimeCorrectionAccepted':False},indent=2))
