from pathlib import Path
import subprocess,hashlib,json,sys
r=Path(sys.argv[1]).resolve();old="5e07ecc587e2b55c64c74dd7e5d4dcf8afcd2ba9";d="docs/bark/workstreams/2026-10-26-ps10/chart-price-view/newer-wheel-fix";g=lambda rev,p:subprocess.check_output(["git","show",rev+":"+p],cwd=r);sha=lambda x:hashlib.sha256(x).hexdigest();overlay=json.loads((r/d/"OVERLAY.json").read_text())
for f in overlay["files"]:assert sha((r/f["path"]).read_bytes())==f["sha256"]
oldfiles=subprocess.check_output(["git","ls-tree","-r","--name-only",old,"docs/bark/workstreams/2026-10-26-ps10/chart-price-view"],cwd=r,text=True).splitlines()
for p in oldfiles:assert (r/p).read_bytes()==g(old,p),p
runtime=subprocess.check_output(["git","diff","--name-only",old,"HEAD","--","phase-a"],cwd=r,text=True).splitlines();assert runtime==["phase-a/launchpad/overnight/chart-study/app.js","phase-a/launchpad/overnight/chart-study/price-view-newer-wheel-source-check.mjs"]
newscript=(r/d/"p06-wheel-order-controls.mjs").read_bytes();assert sha(newscript)=="93dabe7467fd524475f527b8da04e2cb586511a239d49ea70119243c99ef3476"
neg=[]
for rel in ["phase-a/launchpad/overnight/chart-study/app.js",d+"/device/RESULTS.json"]:
 p=r/rel;before=p.read_bytes()
 try:
  p.write_bytes(before+b"\nINDEPENDENT_CORRUPTION");s=subprocess.run(["node","phase-a/launchpad/overnight/chart-study/price-view-newer-wheel-source-check.mjs"],cwd=r,text=True,capture_output=True);assert s.returncode!=0;assert rel in s.stderr;neg.append({"path":rel,"exit":s.returncode})
 finally:p.write_bytes(before)
print(json.dumps({"status":"PASS","candidate":subprocess.check_output(["git","rev-parse","HEAD"],cwd=r,text=True).strip(),"correction_files":len(overlay["files"]),"original_artifacts_unchanged":len(oldfiles),"runtime_delta":runtime,"actual_corruption_controls":neg,"bytes_restored":True},indent=2))
