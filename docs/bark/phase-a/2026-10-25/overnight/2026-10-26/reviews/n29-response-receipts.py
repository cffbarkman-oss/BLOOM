import pathlib,subprocess,hashlib,json,sys
root=pathlib.Path(sys.argv[1]);base=root/'phase-a/launchpad/overnight/workspace-index';here=base/'assembly-response';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,path):return subprocess.check_output(['git','show',ref+':'+path],cwd=root)
v=json.loads((here/'VERIFICATION.json').read_text());b=json.loads((here/'BROWSER-RESULTS.json').read_text());m=json.loads((base/v['manifest']).read_text())
assert b['assembly']==v['manifest']=='RUNTIME-ASSEMBLY-RESPONSE.json';assert b['nodeChecks']==v['node_tests']==18;assert b['nodeCheckReceipt']=='assembly-response/NODE-RESULTS.txt';assert len(b['results'])==v['browser_groups']==7
assert sha((base/v['manifest']).read_bytes())==v['manifest_sha256'];assert sha((base/b['nodeCheckReceipt']).read_bytes())==v['node_transcript_sha256'];assert '\u2139 pass 18' in (base/b['nodeCheckReceipt']).read_text();assert sha((here/'BROWSER-RESULTS.json').read_bytes())==v['browser_receipt_sha256']
for row in v['old_artifacts']:assert (root/row['path']).read_bytes()==blob(row['source_commit'],row['path']) and sha((root/row['path']).read_bytes())==row['sha256']
for shot in b['shots']:
 data=(here/shot['file']).read_bytes();assert sha(data)==shot['sha256'];assert data==(base/'assembly-library/receipt-fix'/shot['file']).read_bytes()
initial=base/'assembly-response-initial';r=json.loads((initial/'INITIAL-RECEIPT.json').read_text());assert r['status']=='SUPERSEDED_UNACCEPTED_INITIAL_ASSEMBLY'
assert sha((initial/'INITIAL-RECEIPT.json').read_bytes())==v['initial_archive']['sha256'];assert r['original_candidate']==v['initial_archive']['original_candidate']=='6ce0d155647c14a8f8a632f56cde9094da01502d'
for row in r['rows']:assert (root/row['archived_path']).read_bytes()==blob(r['original_candidate'],row['original_path']) and sha((root/row['archived_path']).read_bytes())==row['sha256']
assert (root/r['archived_report_path']).read_bytes()==blob(r['original_candidate'],r['original_report_path']);assert sha((root/r['archived_report_path']).read_bytes())==r['report_sha256']
assert len(m['changedCandidates'])==6 and len({r['path'] for r in m['changedCandidates']})==6;assert sorted(r['task'] for r in m['changedCandidates'])==['N39','N43','N45','N45','N46','N47']
expected={'N46':'ca57ca50c76355edb414b677bb9b535f310222ee','N47':'b025d92adb77936b77b26b07a4baf86bd96ec65c'}
for task,commit in expected.items():assert m['dependencies'][task]==commit;assert all(row['commit']==commit for row in m['changedCandidates'] if row['task']==task)
for args in [['--unknown'],['--assembly-response','--unknown']]:
 q=subprocess.run(['node','phase-a/launchpad/overnight/workspace-index/browser-check.mjs',*args],cwd=root,capture_output=True);assert q.returncode!=0 and b'Only explicit assembly' in q.stderr
prior='1df29b9af68fa1921f82df8b9947b2845f9ac4fe'
names=subprocess.check_output(['git','diff','--name-only',prior,'HEAD','--',str(base.relative_to(root))],cwd=root,text=True).splitlines()
assert all('/assembly-response/' in p or '/assembly-response-initial/' in p or pathlib.PurePosixPath(p).name in ['README.md','RUNTIME-ASSEMBLY-RESPONSE.json','source-check.mjs','index.test.mjs','browser-check.mjs'] for p in names)
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'previousArtifacts':len(v['old_artifacts']),'initialArchivedArtifacts':len(r['rows']),'initialReportBytePreserved':True,'currentRuntimeEntries':len(m['runtime']),'supportingFiles':len(m['responseSources']),'uniqueChangedPaths':6,'correctSelectedMetadataAndTranscript':True,'capturesEqualPreviouslyInspectedLibraryImages':len(b['shots']),'unknownFlagsRejected':2,'historicalDirectoriesUnmodified':True,'production':False},indent=2))
