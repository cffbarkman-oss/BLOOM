"""One local zero-tool invocation. No bridge, task scheduler, SDK or automatic retry."""
raise SystemExit("CP-C02 text-patch attempt is terminal and superseded by direct-export revision2. Do not replay.")
import hashlib, json, os, re, signal, subprocess, sys, tempfile, threading
from pathlib import Path
from datetime import datetime, timezone

EXPECTED = '2e2b2030ec5c8414163ca2936c01b805d50382cb3b1fff596e02b28def8a4622'
os.umask(0o077)
raw = Path(sys.argv[1]).read_bytes()
assert hashlib.sha256(raw).hexdigest() == EXPECTED, 'CAPSULE_HASH_MISMATCH'
bundle = json.loads(raw); task = bundle['task']; cli = '/usr/local/bin/claude'
assert task['revision'] == 1 and task['tools'] == []
required = ['--safe-mode', '--setting-sources', '--tools', '--strict-mcp-config',
            '--mcp-config', '--session-id', '--model', '--permission-mode', '--disable-slash-commands', '--no-chrome', '--system-prompt', '--print', '--output-format', '--verbose']
help_run = subprocess.run([cli, '--help'], capture_output=True, text=True, timeout=20)
assert help_run.returncode == 0 and all(flag in help_run.stdout for flag in required), 'INSTALLED_FLAGS_UNVERIFIED'
version = subprocess.run([cli, '--version'], capture_output=True, text=True, timeout=20)
assert version.returncode == 0 and re.search(r'\b2\.1\.220\b', version.stdout), 'CLI_PIN_CHANGED'
overrides = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL',
             'ANTHROPIC_CUSTOM_HEADERS', 'CLAUDE_CODE_USE_BEDROCK',
             'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY']
assert not any(os.environ.get(k) for k in overrides), 'PROVIDER_OR_API_OVERRIDE_PRESENT_STOP_NO_VALUES_PRINTED'
auth_run = subprocess.run([cli, 'auth', 'status', '--json'], capture_output=True, text=True, timeout=20)
auth = json.loads(auth_run.stdout)
assert auth_run.returncode == 0 and all(auth.get(k) == v for k, v in
    {'loggedIn': True, 'authMethod': 'claude.ai', 'apiProvider': 'firstParty', 'subscriptionType': 'pro'}.items()), 'EXISTING_PRO_ROUTE_NOT_VERIFIED'
auth_run.stdout = ''; auth = None

root = Path.home() / 'Library' / 'Application Support' / 'Bark-CP-C02'
assert not root.is_symlink(), 'UNSAFE_RESULT_DIRECTORY'
root.mkdir(mode=0o700, parents=True, exist_ok=True)
attempt = root / task['attempt_id']
attempt.mkdir(mode=0o700)  # Atomic no-replay gate: existing directory always stops.
(attempt / 'TASK.json').write_text(json.dumps(task, indent=2) + '\n')
workspace = attempt / 'empty-working-directory'; workspace.mkdir(mode=0o700)
state = {'attempt': task['attempt_id'], 'session': task['session_id'], 'status': 'DISPATCH_INTENT',
         'capsuleSha256': EXPECTED, 'modelSelector': task['model_selector'], 'modelCallsObserved': None}
lock = threading.RLock()
cancelled = threading.Event()
def save(status):
    with lock:
        state.update(status=status, recordedUtc=datetime.now(timezone.utc).isoformat())
        with (attempt / 'STATE.json').open('w') as f:
            f.write(json.dumps(state, indent=2) + '\n'); f.flush(); os.fsync(f.fileno())
save('DISPATCH_INTENT')
args = [cli, '--safe-mode', '--setting-sources', '', '--tools', '', '--strict-mcp-config',
        '--mcp-config', '{"mcpServers":{}}', '--session-id', task['session_id'],
        '--model', task['expected_main_model'], '--permission-mode', 'dontAsk', '--disable-slash-commands', '--no-chrome', '--system-prompt', 'You are the assigned zero-tool patch author. Use only supplied source. Return the requested JSON unified diff; do not claim tests or inspect other material.', '--print', '--output-format', 'stream-json', '--verbose']
proc = None; timer = None; init = None; final = None; failure = None
def stop(reason):
    with lock:
        if state['status'] == 'RESULT_CANDIDATE_PENDING_WORKING_ADJUDICATION': return
        cancelled.set()
        save('CANCEL_INTENT_' + reason)  # Durable intent precedes the signal.
    if proc is not None and proc.poll() is None:
        try: os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError: pass
try:
    with tempfile.TemporaryFile(mode='w+t') as errors, (attempt / 'provider-events.jsonl').open('w') as events:
        proc = subprocess.Popen(args, cwd=workspace, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=errors, text=True, start_new_session=True)
        save('PROCESS_STARTED_NOT_TASK_ACCEPTANCE')
        timer = threading.Timer(180, stop, args=['DIAGNOSTIC_TIMEOUT']); timer.start()
        proc.stdin.write(bundle['prompt']); proc.stdin.close()
        for line in proc.stdout:
            event = json.loads(line); kind = event.get('type'); projected = {'type': kind, 'subtype': event.get('subtype')}
            if kind == 'system' and event.get('subtype') == 'init':
                init = {k: event.get(k) for k in ['session_id', 'model', 'tools', 'mcp_servers']}
                projected.update(init)
                if init['session_id'] != task['session_id'] or init['model'] != task['expected_main_model'] or init['tools'] != [] or init['mcp_servers'] != []:
                    stop('EFFECTIVE_BOUNDARY_MISMATCH'); raise RuntimeError('EFFECTIVE_BOUNDARY_MISMATCH')
            if kind == 'assistant':
                content = event.get('message', {}).get('content', [])
                if any(x.get('type') == 'tool_use' for x in content):
                    stop('FORBIDDEN_TOOL_EVENT'); raise RuntimeError('FORBIDDEN_TOOL_EVENT')
                projected['text'] = [x.get('text', '') for x in content if x.get('type') == 'text']
            if kind == 'result':
                final = {k: event.get(k) for k in ['subtype', 'session_id', 'result', 'is_error', 'usage',
                    'modelUsage', 'total_cost_usd', 'duration_ms', 'num_turns']}
                projected.update(final)
            projected['observedUtc'] = datetime.now(timezone.utc).isoformat()
            events.write(json.dumps(projected) + '\n'); events.flush(); os.fsync(events.fileno())
        code = proc.wait(timeout=15)
        assert code == 0 and init is not None and final is not None and not final.get('is_error'), 'NO_VERIFIED_SUCCESSFUL_RESULT'
        assert final.get('session_id') == task['session_id'], 'RESULT_SESSION_MISMATCH'
        timer.cancel()
        with lock:
            assert not cancelled.is_set(), 'CANCELLED_ATTEMPT_CANNOT_SUCCEED'
            save('RESULT_CANDIDATE_PENDING_WORKING_ADJUDICATION')
except BaseException as error:
    failure = type(error).__name__ + ': ' + str(error)[:160]
    stop('FAILED_OR_INTERRUPTED')
finally:
    if timer is not None: timer.cancel()
    if proc is not None and proc.poll() is None:
        try: proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL); proc.wait()
    result = {'task': task, 'init': init, 'result': final, 'failure': failure,
              'processTerminal': proc is None or proc.poll() is not None,
              'acceptance': 'PENDING_WORKING', 'recoveryOrAdoptionQualified': False,
              'billingNote': 'CLI cost fields are estimates, not a verified invoice or additional charge.'}
    (attempt / 'RESULT.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps({'resultPath': str(attempt / 'RESULT.json'), 'status': state['status'],
                      'automaticRetries': 0, **result}, indent=2))
