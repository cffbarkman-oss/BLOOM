import pathlib,subprocess,hashlib,json,sys
root=pathlib.Path(sys.argv[1]);candidate='23ffeb5d2f0bd0359ecabf7db410edf11f43ef23';prefix='phase-a/launchpad/overnight/creator-studio/legacy-inspection-2026-10-26/';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,p):return subprocess.check_output(['git','show',ref+':'+p],cwd=root)
s=json.loads(blob(candidate,prefix+'SOURCE-RECORD.json'));i=json.loads(blob(candidate,prefix+'INTEGRATION.json'));e=json.loads(blob(candidate,prefix+'EVIDENCE.json'))
for row in s['sources']:assert sha(blob(s['base'],row['path']))==row['sha256']
for row in e['files']:assert sha(blob(candidate,prefix+row['path']))==row['sha256'],row['path']
for row in i['unchangedDependencies']:assert (root/row['path']).read_bytes()==blob(s['base'],row['path'])
ref=s['independentFixture'];raw=blob(ref['commit'],ref['path']);assert sha(raw)==ref['sha256'];f=json.loads(raw);last=json.loads(f['log'].strip().splitlines()[-1]);url=last['state']['drafts']['curve']['appearance']['links'][0]['url'];assert len(url)==744 and sha(url.encode())==s['legacyCanonicalUrlSha256']
print(json.dumps({'candidate':candidate,'sourcePins':len(s['sources']),'evidenceFiles':len(e['files']),'unchangedDependencies':len(i['unchangedDependencies']),'currentRuntimeFiles':len(i['currentRuntime']),'fixtureSha256':sha(raw),'logSha256':sha(f['log'].encode()),'manifestSha256':sha(f['manifest'].encode()),'exactLegacyURLLength':len(url),'production':False},indent=2))
