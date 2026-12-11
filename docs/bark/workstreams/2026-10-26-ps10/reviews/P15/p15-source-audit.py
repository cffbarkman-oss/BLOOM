from pathlib import Path
import json,hashlib,subprocess,sys
r=Path(sys.argv[1]).resolve();p="docs/bark/workstreams/2026-10-26-ps10/order-support-draft/implementation-01";e=json.loads((r/p/"INTEGRATION.json").read_text());sha=lambda x:hashlib.sha256(x).hexdigest()
for section in ["currentRuntime","readonlySources","tests"]:
 for row in e[section]:
  actual=(r/row["path"]).read_bytes();assert sha(actual)==row["sha256"]
  if section=="readonlySources":assert actual==subprocess.check_output(["git","show",e["base"]+":"+row["path"]],cwd=r)
neg=[]
for rel in ["phase-a/launchpad/overnight/order-study/server.mjs","phase-a/launchpad/overnight/order-study/support-ui.js","phase-a/launchpad/overnight/order-study/model.mjs"]:
 f=r/rel;old=f.read_bytes()
 try:
  f.write_bytes(old+b"\n// independent source-corruption control\n");s=subprocess.run(["node","--test","phase-a/launchpad/overnight/order-study/support-source.test.mjs"],cwd=r,capture_output=True,text=True);assert s.returncode!=0 and rel in s.stdout+s.stderr;neg.append({"path":rel,"exit":s.returncode})
 finally:f.write_bytes(old)
files=[]
for folder in ["driver-failure-01","driver-failure-02","driver-failure-03","browser","browser-final"]:
 for f in sorted((r/p/folder).rglob("*")):
  if f.is_file():files.append({"path":str(f.relative_to(r)),"sha256":sha(f.read_bytes())})
print(json.dumps({"candidate":subprocess.check_output(["git","rev-parse","HEAD"],cwd=r,text=True).strip(),"current_runtime":len(e["currentRuntime"]),"readonly_base_sources":len(e["readonlySources"]),"test_sources":len(e["tests"]),"actual_corruptions":neg,"restored":True,"historical_and_final_artifacts":files},indent=2))
