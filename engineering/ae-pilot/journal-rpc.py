"""One long-lived locked writer; local private pipe, never a network endpoint."""
import json,sys,pathlib
from store import Store
allowed={'inspect','reserve','dispatch_intent','sending','observe','cancel','freeze','review','integrated','backup','effect','resume_intent','resume_receipt','mark_uncertain','close_stream'}
store=Store(sys.argv[1],sys.argv[2])
try:
 print(json.dumps({'ready':True,'generation':store.generation}),flush=True)
 for line in sys.stdin:
  req=None
  try:
   req=json.loads(line)
   if set(req)!={'id','method','args','kwargs'} or req['method'] not in allowed:raise ValueError('INVALID_RPC')
   result=getattr(store,req['method'])(*req['args'],**req['kwargs'])
   print(json.dumps({'id':req['id'],'ok':True,'value':result}),flush=True)
  except Exception as e:print(json.dumps({'id':req.get('id') if isinstance(req,dict) else None,'ok':False,'error':str(e)}),flush=True)
finally:store.close()
