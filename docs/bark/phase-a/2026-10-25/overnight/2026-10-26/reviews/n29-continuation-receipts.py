import pathlib,subprocess,hashlib,json,sys
root=pathlib.Path(sys.argv[1]);base=root/'phase-a/launchpad/overnight/workspace-index';here=base/'assembly-continuation';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,path):return subprocess.check_output(['git','show',ref+':'+path],cwd=root)
v=json.loads((here/'VERIFICATION.json').read_text());b=json.loads((here/'BROWSER-RESULTS.json').read_text());m=json.loads((base/v['manifest']).read_text())
assert b['assembly']==v['manifest']=='RUNTIME-ASSEMBLY-CONTINUATION.json';assert b['nodeChecks']==v['node_tests']==17;assert b['nodeCheckReceipt']=='assembly-continuation/NODE-RESULTS.txt'
assert sha((base/v['manifest']).read_bytes())==v['manifest_sha256'];assert sha((base/b['nodeCheckReceipt']).read_bytes())==v['node_transcript_sha256'];assert '\u2139 pass 17' in (base/b['nodeCheckReceipt']).read_text()
for row in v['old_artifacts']:assert (root/row['path']).read_bytes()==blob(row['source_commit'],row['path']) and sha((root/row['path']).read_bytes())==row['sha256']
for shot in b['shots']:
 data=(here/shot['file']).read_bytes();assert sha(data)==shot['sha256'];assert data==(base/'assembly-library/receipt-fix'/shot['file']).read_bytes()
initial=base/'assembly-continuation-initial';r=json.loads((initial/'INITIAL-RECEIPT.json').read_text());assert r['status']=='INITIAL_SOURCE_NAVIGATION_RUN_COMPONENT_ACCEPTANCE_PENDING'
for row in r['files']:assert sha((initial/row['path']).read_bytes())==row['sha256']
assert r['component_pins']['N43']=='23ffeb5d2f0bd0359ecabf7db410edf11f43ef23'
assert len(m['changedCandidates'])==4 and len({r['path'] for r in m['changedCandidates']})==4;assert sorted(r['task'] for r in m['changedCandidates'])==['N39','N43','N45','N45']
expected={'phase-a/launchpad/overnight/interface/server.mjs':'19d7092f3494f370b375f0ccc44dedd9c4b3dd43','phase-a/launchpad/overnight/order-study/server.mjs':'19d7092f3494f370b375f0ccc44dedd9c4b3dd43','phase-a/launchpad/overnight/creator-studio/server.mjs':'894cf5e1918d7f418f2da3b7dfb076f88640b2a2'}
for row in m['runtime']:
 if row['path'] in expected:assert row['sourceCommit']==expected[row['path']]
for args in [['--unknown'],['--assembly-continuation','--unknown']]:
 r=subprocess.run(['node','phase-a/launchpad/overnight/workspace-index/browser-check.mjs',*args],cwd=root,capture_output=True);assert r.returncode!=0 and b'Only explicit assembly' in r.stderr
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'previousArtifacts':len(v['old_artifacts']),'initialArchivedArtifacts':7,'currentRuntimeEntries':len(m['runtime']),'uniqueChangedPaths':4,'twoLegitimateN45Entrypoints':True,'correctSelectedMetadataAndTranscript':True,'capturesEqualPreviouslyInspectedLibraryImages':len(b['shots']),'unknownFlagsRejected':2,'production':False},indent=2))
