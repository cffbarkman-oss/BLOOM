#!/usr/bin/env python3
"""Secure provider-only connection check. Does not launch Codex or any agent."""
import datetime, getpass, json, os, sys, time, uuid, warnings
from pathlib import Path
from urllib import error, request
ROOT=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h')
MAGIC='BARK_DEEPSEEK_PROVIDER_CONNECTION_OK'
ENDPOINT='https://api.deepseek.com/responses'

class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise error.HTTPError(req.full_url,code,'Redirect refused',headers,fp)

def save_new(path,data):
    fd=os.open(str(path),os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    with os.fdopen(fd,'w') as f:json.dump(data,f,indent=2);f.write('\n')

def main():
    print('Bark WORKING 2 — DeepSeek provider connection check')
    print('One HTTPS request using existing DeepSeek API billing. No agent, tools or product files.')
    print('Your key is entered without echo and is not saved or passed as a command argument.')
    print('This does not validate or activate the native Codex worker.')
    if not sys.stdin.isatty():print('Use a local interactive terminal.');return 2
    if input('Type YES to run this connection check: ').strip()!='YES':print('Not started.');return 0
    attempt=ROOT/'work/model-probes'/('deepseek-connection-'+uuid.uuid4().hex)
    attempt.mkdir(mode=0o700,parents=True)
    record={'attempt_id':attempt.name,'created_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'endpoint':ENDPOINT,'requested_model':'deepseek-flash','owner_target':'DeepSeek-V4.1-Flash-1017','native_cli_authenticated':False,'native_tool_task_pilot':'pending','tools_available':[],'key_saved':False,'network_attempt_started':False,'outcome':'not_started','limits':'Provider-only Responses API test. No agent process or tool executor exists. Backend build identity and native Codex/worktree/isolation/end-to-end pilots remain separate. Usage is provider telemetry, not a billing receipt.'}
    save_new(attempt/'STARTED.json',record)
    key=None;start=time.monotonic();status=1
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error',getpass.GetPassWarning)
            key=getpass.getpass('Paste your NEW DeepSeek API key here (hidden), then press Return: ').strip()
        if not key or any(c.isspace() for c in key):raise ValueError('Invalid key format')
        payload={'model':'deepseek-flash','instructions':'Connection test only. Reply with exactly the requested constant.','input':'Reply exactly '+MAGIC,'tools':[],'tool_choice':'none','stream':False,'store':False}
        req=request.Request(ENDPOINT,data=json.dumps(payload).encode(),headers={'Authorization':'Bearer '+key,'Content-Type':'application/json'},method='POST')
        opener=request.build_opener(request.ProxyHandler({}),NoRedirect())
        record['network_attempt_started']=True
        save_new(attempt/'NETWORK-ATTEMPTED.json',{'network_attempt_started':True,'note':'Request about to be sent; lack of final receipt cannot establish whether provider processed it.'})
        with opener.open(req) as response:
            record['http_status']=response.status
            data=json.loads(response.read())
        items=data.get('output',[])
        types=[i.get('type') for i in items if isinstance(i,dict)]
        allowed={'message','reasoning'}
        texts=[c.get('text','') for i in items if isinstance(i,dict) and i.get('type')=='message' and i.get('role')=='assistant' for c in i.get('content',[]) if isinstance(c,dict) and c.get('type')=='output_text']
        unexpected=any(not isinstance(i,dict) or i.get('type') not in allowed for i in items)
        reported=data.get('model')
        model_match=reported in ['deepseek-flash','deepseek-v4.1-flash-1017','DeepSeek-V4.1-Flash-1017']
        passed=data.get('status')=='completed' and texts==[MAGIC] and not unexpected and model_match
        record.update(provider_response_id=data.get('id'),reported_model=reported,response_status=data.get('status'),output_item_types=types,unexpected_output_item=unexpected,exact_constant_match=texts==[MAGIC],configured_model_match=model_match,usage=data.get('usage'),outcome='pass_provider_connection' if passed else 'response_not_qualified')
        status=0 if passed else 1
    except (KeyboardInterrupt,EOFError):record['outcome']='interrupted_after_network_start' if record['network_attempt_started'] else 'cancelled_before_network';status=130
    except error.HTTPError as exc:record.update(outcome='http_error',http_status=exc.code);status=1
    except Exception as exc:record.update(outcome='network_outcome_unknown' if record['network_attempt_started'] else 'local_input_error',error_class=type(exc).__name__);status=1
    finally:
        key=None
        record['elapsed_seconds']=round(time.monotonic()-start,3)
        save_new(attempt/'RESULT.json',record)
    print('PASS: DeepSeek provider connection verified.' if status==0 else 'Connection check did not pass; no key was saved.')
    print('Diagnostic receipt:',attempt/'RESULT.json')
    print('Native Codex validation and V2 activation remain pending.')
    return status

if __name__=='__main__':
    try:raise SystemExit(main())
    except (KeyboardInterrupt,EOFError):print('\nCancelled before connection check started.');raise SystemExit(130)
