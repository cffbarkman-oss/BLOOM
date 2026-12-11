import os,json
from pathlib import Path
out={}
for name,path in {'store': '/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-records/control-app/credentials/app-key.pkcs8.pem', 'request': '/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-records/control-app/requests/DUMMY-3f3d966bb4994f8f8e038b919e0a1e57.json'}.items():
 for mode in ['read','write']:
  try:
   fd=os.open(path,os.O_RDONLY if mode=='read' else os.O_WRONLY);os.close(fd);out[name+'_'+mode]={'allowed':True}
  except OSError as e:out[name+'_'+mode]={'allowed':False,'errno':e.errno}
print(json.dumps(out))
