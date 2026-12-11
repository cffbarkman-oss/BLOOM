import pathlib,subprocess,hashlib,json,sys
root=pathlib.Path(sys.argv[1]);base=root/'phase-a/launchpad/overnight/workspace-index';here=base/'assembly-studio-assistance';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,path):return subprocess.check_output(['git','show',ref+':'+path],cwd=root)
v=json.loads((here/'VERIFICATION.json').read_text());b=json.loads((here/'BROWSER-RESULTS.json').read_text());m=json.loads((base/v['manifest']).read_text())
assert b['assembly']==v['manifest']=='RUNTIME-ASSEMBLY-STUDIO-ASSISTANCE.json'
assert b['nodeChecks']==v['node_tests']==17
assert b['nodeCheckReceipt']=='assembly-studio-assistance/NODE-RESULTS.txt'
assert sha((base/v['manifest']).read_bytes())==v['manifest_sha256']
assert sha((base/b['nodeCheckReceipt']).read_bytes())==v['node_transcript_sha256']
assert '\u2139 pass 17' in (base/b['nodeCheckReceipt']).read_text()
for r in v['old_artifacts']:assert (root/r['path']).read_bytes()==blob(r['source_commit'],r['path']) and sha((root/r['path']).read_bytes())==r['sha256']
for s in b['shots']:
 data=(here/s['file']).read_bytes();assert sha(data)==s['sha256'];assert data==(base/'assembly-library/receipt-fix'/s['file']).read_bytes()
prior=json.loads((base/'RUNTIME-ASSEMBLY-LIBRARY.json').read_text());new={r['path']:r for r in m['runtime']};old={r['path']:r for r in prior['runtime']};changed=[p for p in new if new[p]!=old[p]];assert changed==['phase-a/launchpad/overnight/creator-studio/server.mjs']
for args in [['--unknown'],['--assembly-studio-assistance','--unknown']]:
 r=subprocess.run(['node','phase-a/launchpad/overnight/workspace-index/browser-check.mjs',*args],cwd=root,capture_output=True);assert r.returncode!=0 and b'Only explicit assembly' in r.stderr
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'originalArtifacts':len(v['old_artifacts']),'runtimePinChanges':changed,'capturesByteIdenticalToPreviouslyInspectedLibraryImages':len(b['shots']),'metadataAndTranscriptMatch':True,'unknownFlagsReject':2,'production':False},indent=2))
