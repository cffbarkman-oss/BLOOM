import pathlib,json,hashlib,subprocess,sys
root=pathlib.Path(sys.argv[1]);p=root/'phase-a/launchpad/overnight/notification-response-evaluation';r=json.loads((p/'PROOF-RESULTS.json').read_text());e=json.loads((p/'EVIDENCE.json').read_text());s=json.loads((p/'SOURCE-PINS.json').read_text());sha=lambda b:hashlib.sha256(b).hexdigest()
for row in e['artifacts']:assert sha((root/row['path']).read_bytes())==row['sha256'] and len((root/row['path']).read_bytes())==row['bytes']
for row in s['pins']:
 frozen=subprocess.check_output(['git','show',row['sourceCommit']+':'+row['path']],cwd=root);assert frozen==(root/row['path']).read_bytes() and sha(frozen)==row['sha256']
assert (p/'PROOF-RESULTS.json').read_bytes()==(p/'PROOF-STDOUT.txt').read_bytes();assert len(r['checks'])==4 and all(x['status']=='PASS' for x in r['checks'])
q=r['raw'];a=q['normalControl'];b=q['priorResponse'];c=q['eligibility'];d=q['exactRetry'];assert a['ui']==a['actual'] and a['ui']['preferences']['buy'] is False and a['ui']['version']==3
assert b['substitutedGenuinePrior']==a['ack'] and b['ui']==a['ui'];assert b['actual']['preferences']['buy'] and b['actual']['version']==4 and b['ui']['preferences']['buy'] is False and b['retryEnabled']
assert b['feedback']=='Own queue and preferences are shown. No private source diagnostics are exposed.'
assert c['readerSafeProjection']['version']==6 and c['readerSafeProjection']['preferences']['buy'] and len(c['readerSafeProjection']['records'])==1 and c['readerSafeProjection']['records'][0]['status']=='delivered' and c['readerSafeProjection']['records'][0]['external']=='opted-out'
assert d['sameRequestBody'] and d['requests'][1]==d['requests'][2] and d['retryAck']['body']['duplicate'];assert d['ui']==c['readerSafeProjection'] and len(d['ui']['records'])==1
assert r['externalDelivery'] is False and r['runtimeEdits'] is False
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'retainedArtifactHashes':len(e['artifacts']),'sourcePins':len(s['pins']),'fourProofChecksConsistent':True,'genericFeedbackOnly':True,'retryRemainedEnabled':True,'backendPreferenceHonored':True,'externalDeliveryOptedOut':True,'exactRetryRestoresCurrentWithoutDuplicateDelivery':True,'newBrowserRuns':0,'runtimeCorrectionAccepted':False},indent=2))
