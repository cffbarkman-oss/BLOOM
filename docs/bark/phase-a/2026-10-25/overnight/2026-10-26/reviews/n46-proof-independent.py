import pathlib,json,hashlib,subprocess,sys
root=pathlib.Path(sys.argv[1]);p=root/'phase-a/launchpad/overnight/wallet-response-evaluation';r=json.loads((p/'RESULTS.json').read_text());e=json.loads((p/'EVIDENCE.json').read_text());sha=lambda b:hashlib.sha256(b).hexdigest()
for row in e['files']:assert sha((root/row['path']).read_bytes())==row['sha256'],row['path']
for row in r['sourcePins']:
 frozen=subprocess.check_output(['git','show',row['revision']+':'+row['path']],cwd=root);assert frozen==(root/row['path']).read_bytes() and sha(frozen)==row['sha256'];assert subprocess.check_output(['git','rev-parse',row['revision']+':'+row['path']],cwd=root,text=True).strip()==row['gitBlob']
q=r['repro'];assert q['before']['view']['actorId']==q['afterSubstitutedResponse']['view']['actorId']==q['genuinePriorActionResponse']['body']['view']['actorId']=='mock-user'
assert q['before']['view']==q['genuinePriorActionResponse']['body']['view']==q['afterSubstitutedResponse']['view']
assert q['afterSubstitutedResponse']['view']['session']['status']['state']=='unlocked' and q['afterSubstitutedResponse']['view']['session']['revoked'] is False
assert 'revoke-session recorded' in q['afterSubstitutedResponse']['status'] and not q['afterSubstitutedResponse']['error'] and q['afterSubstitutedResponse']['retryDisabled'] is False
assert q['actualAcceptedRevokeResponse']['status']==200 and q['actualAcceptedRevokeResponse']['body']['view']['session']['revoked'] and q['actualUserProjectionAfterRevoke']['session']['revoked']
assert q['backendPolicyInspection']['body']['view']['lastCheck']['policy']=='BLOCKED' and q['backendPolicyInspection']['body']['view']['lastCheck']['authorityGranted'] is False
assert q['exactRetry']['request']==q['originalRevokeRequest'] and q['exactRetry']['response']['body']['duplicate'] and q['actualAfterRetry']==q['actualBeforeRetry']
assert q['afterRetry']['view']['session']['revoked'] and q['afterRetry']['view']['lastCheck']['policy']=='BLOCKED'
assert not any(t['blocked'] or t['errors'] or t['consoleErrors'] for t in r['transport'])
failed=json.loads((p/'initial-loader-failure/RESULTS.json').read_text());assert failed['status']=='INVESTIGATION_FAILED' and failed['positive'] is None and failed['repro'] is None and failed['transport']==[]
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'retainedEvidenceFiles':len(e['files']),'sourcePins':len(r['sourcePins']),'sameActorPriorGenuineResponseMismatch':True,'retryRemainedEnabled':True,'backendRevokedAndBlocked':True,'exactRetryRestoresCurrentWithoutStateChange':True,'initialDriverFailurePreservedBeforeActions':True,'newBrowserRuns':0,'backendAuthorityBypass':False,'runtimeCorrectionAccepted':False},indent=2))
