from pathlib import Path
import sys,json,hashlib,subprocess
r=Path(sys.argv[1]).resolve(); d="docs/bark/workstreams/2026-10-26-ps10/chart-price-view"; sha=lambda b:hashlib.sha256(b).hexdigest(); git=lambda rev,p:subprocess.check_output(["git","show",rev+":"+p],cwd=r)
e=json.loads((r/d/"EVIDENCE.json").read_text()); checked=[]
for f in e["files"]:
 assert sha((r/f["path"]).read_bytes())==f["sha256"],f["path"];checked.append(f["path"])
for f in e["immutable"]:
 assert (r/f["path"]).read_bytes()==git(f["revision"],f["path"])
for f in e["reusedCodecSources"]:assert (r/f["path"]).read_bytes()==git(e["codec"],f["path"])
for folder in ["final-browser","final-device"]:
 report=json.loads((r/d/"evidence"/folder/"RESULTS.json").read_text())
 for shot in report.get("shots",[]):assert sha((r/d/"evidence"/folder/shot["file"]).read_bytes())==shot["sha256"]
neg=[]
for rel,edit in [("phase-a/launchpad/overnight/chart-study/app.js",lambda b:b+b"\n// independent corrupt runtime\n"),(d+"/evidence/final-device/RESULTS.json",lambda b:b.replace(b"PASS_DEVICE_PRICE_VIEW_INDEPENDENT_REVIEW_REQUIRED",b"PASS"))]:
 path=r/rel;old=path.read_bytes();changed=edit(old);assert changed!=old
 try:
  path.write_bytes(changed);s=subprocess.run(["node","phase-a/launchpad/overnight/chart-study/price-view-source-check.mjs"],cwd=r,capture_output=True,text=True);assert s.returncode!=0;assert rel in s.stderr;neg.append({"path":rel,"exit":s.returncode,"assertion":s.stderr.splitlines()[5:10]})
 finally:path.write_bytes(old)
print(json.dumps({"candidate":subprocess.check_output(["git","rev-parse","HEAD"],cwd=r,text=True).strip(),"current_files":len(checked),"immutable":len(e["immutable"]),"exact_codec_sources":len(e["reusedCodecSources"]),"actual_file_corruption_controls":neg,"mutation_cleanup":"all original bytes restored","qualification":"source/receipt integrity only; finding remains open"},indent=2))
