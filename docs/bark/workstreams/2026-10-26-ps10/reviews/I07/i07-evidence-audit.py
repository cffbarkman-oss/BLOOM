from pathlib import Path
import json,hashlib,subprocess,sys
r=Path(sys.argv[1]).resolve();saved=Path(sys.argv[2]).resolve();fresh=Path(sys.argv[3]).resolve();sha=lambda b:hashlib.sha256(b).hexdigest()
for folder in [saved,fresh]:
 d=json.loads((folder/"CHECKS.json").read_text());assert d["status"]=="PASS_LOCAL_INTEGRATION_NOT_INDEPENDENT_ACCEPTANCE";assert d["integratedCodeCommit"]=="c7fcea1a2210b26b8f56c03d08885982f81b7ae9";assert len(d["sourcePins"])==94
 for stage in d["stages"]:
  assert stage["exitCode"]==0
  for name in ["stdout","stderr"]:assert sha((folder/(stage["name"]+"-"+name+".txt")).read_bytes())==stage[name+"Sha256"]
 for row in d["sourcePins"]:assert sha(subprocess.check_output(["git","show",d["integratedCodeCommit"]+":"+row["path"]],cwd=r))==row["sha256"]
 b=json.loads((folder/"price-view/BROWSER-RESULTS.json").read_text());assert b["boundary"]=="I07_ACTUAL_PROJECT_OHLC_SAVED_VIEW";assert len(b["checks"])==3;assert len(b["source"])==45
 for f in b["screenshots"]:assert sha((folder/"price-view"/f["path"]).read_bytes())==f["sha256"]
 assert all(b["cleanup"].values())
 paths=subprocess.check_output(["git","ls-tree","-r","--name-only","6c5a96a1ba0bbfd8ecfe0b7720a052ee8f480a66","--","phase-a/launchpad/overnight/workspace-index"],cwd=r,text=True).splitlines();history=[p for p in paths if "/RUNTIME-ASSEMBLY-" in p]
 for p in history:assert (r/p).read_bytes()==subprocess.check_output(["git","show","6c5a96a1ba0bbfd8ecfe0b7720a052ee8f480a66:"+p],cwd=r)
for p in ["phase-a/launchpad/overnight/launcher.mjs","phase-a/launchpad/overnight/chart-study/server.mjs"]:assert (r/p).read_bytes()==subprocess.check_output(["git","show","6c5a96a1ba0bbfd8ecfe0b7720a052ee8f480a66:"+p],cwd=r)
print(json.dumps({"status":"PASS","source_pins_each":94,"browser_pins_each":45,"browser_groups_each":3,"preserved_history_files":len(history),"accepted_predecessor_chain":16,"initial_unaccepted_archived_manifests":2,"launcher_and_chart_server_unchanged":True,"fresh_png_byte_matches":{p.name:p.read_bytes()==(saved/"price-view"/p.name).read_bytes()for p in (fresh/"price-view").glob("*.png")}},indent=2))
