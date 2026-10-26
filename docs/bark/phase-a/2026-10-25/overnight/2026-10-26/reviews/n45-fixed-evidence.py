import pathlib,json,hashlib,subprocess,sys
root=pathlib.Path(sys.argv[1]);prefix='phase-a/launchpad/overnight/';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,p):return subprocess.check_output(['git','show',ref+':'+p],cwd=root)
old=blob('c0925280e12ec1c7a093aa5f27dc3b5fcec8057e',prefix+'interface/appearance-handoff-ui.js').decode();new=(root/prefix/'interface/action-response.mjs').read_text()
starts=['const stable=','function actionJson(','export async function actionFingerprint(','export function actionView(','export async function verifyActionResponse(']
for start in starts:
 a=next(l for l in old.splitlines() if l.startswith(start));b=next(l for l in new.splitlines() if l.startswith(start));assert a==b,start
r=json.loads((root/prefix/'interface/ORDER-ACTION-RESPONSE-EVIDENCE.json').read_text())
for pin in r['sources']:
 data=blob(pin['revision'],pin['path']);assert sha(data)==pin['sha256'];assert subprocess.check_output(['git','rev-parse',pin['revision']+':'+pin['path']],cwd=root,text=True).strip()==pin['git_blob']
for row in r['files']+r['preserved']:assert sha((root/row['path']).read_bytes())==row['sha256'],row['path']
for p in ['order-study/model.mjs','orders/index.mjs','journal/index.mjs','interface/model.mjs']:
 assert (root/prefix/p).read_bytes()==blob('05b1170b33db31912e929329c7a41397e9f31212',prefix+p)
names=['unmatched-200-retains-unreconciled-request.png','unmatched-200-last-verified-320.png','reload-reconciles-real-pending.png']
for n in names:assert (root/prefix/'order-response-evaluation/fix'/('n44-'+n)).read_bytes()==blob('c0925280e12ec1c7a093aa5f27dc3b5fcec8057e',prefix+'response-binding-evaluation/fix/'+n)
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'acceptedN44HelperDeclarationsByteIdentical':len(starts),'sourcePins':len(r['sources']),'currentInventory':len(r['files']),'preservedInventory':len(r['preserved']),'unchangedDomainCoreSources':4,'compatibilityImagesEqualPreviouslyInspectedN44':len(names),'production':False},indent=2))
