"""Narrow pure JSONL metadata parser. Never persists message/tool output text.

The documented public exec stream is not, by itself, a pre-write identity
barrier. This parser detects conflicting/out-of-order metadata; it cannot undo
an already executed tool. Current-runtime operational qualification is pending.
"""
import hashlib
import json
import re
import shlex

MAX_FRAME = 262144
EVENTS = {'thread.started', 'turn.started', 'turn.completed', 'turn.failed',
          'item.started', 'item.updated', 'item.completed', 'error'}
ITEMS = {'command_execution', 'file_change', 'agent_message', 'reasoning',
         'mcp_tool_call', 'web_search', 'todo_list'}
USAGE_FIELDS = ('input_tokens', 'cached_input_tokens', 'output_tokens', 'reasoning_output_tokens')

def require(ok, message):
    if not ok: raise ValueError(message)

def identity(value):
    return type(value) is str and re.fullmatch('[A-Za-z0-9_.:-]{1,160}', value) is not None

def sha(value): return hashlib.sha256(value.encode('utf-8')).hexdigest()


class PublicEventAdapter:
    def __init__(self, *, expected_test_command_sha256, expected_checkpoint_command_sha256,
                 writes_admitted=False, command_encoding='raw'):
        for value in (expected_test_command_sha256, expected_checkpoint_command_sha256):
            require(type(value) is str and re.fullmatch('[0-9a-f]{64}', value) is not None, 'Expected command pin required')
        require(command_encoding in {'raw', 'zsh-c'}, 'Unsupported explicit command encoding')
        self.command_encoding = command_encoding
        self.test_pin, self.checkpoint_pin = expected_test_command_sha256, expected_checkpoint_command_sha256
        self.writes_admitted = writes_admitted
        self.buffer = b''; self.thread_id = None; self.turn_started = False; self.turn_ended = False
        self.items = {}; self.metadata = []; self.successful_tests = []; self.pending_checkpoint = None
        self.file_change_items = []; self.failed = False
        self.usage = None

    def feed(self, raw, *, final=False):
        require(type(raw) is bytes and not self.failed, 'Byte stream required or parser already failed')
        try:
            self.buffer += raw
            while b'\n' in self.buffer:
                line, self.buffer = self.buffer.split(b'\n', 1)
                require(len(line) <= MAX_FRAME and line.strip(), 'Invalid completed JSONL frame')
                self.accept(json.loads(line.decode('utf-8', errors='strict')))
            require(len(self.buffer) <= MAX_FRAME, 'Incomplete frame exceeds metadata limit')
            if final:
                require(not self.buffer, 'Incomplete final UTF8/JSONL frame; not accepted')
        except BaseException:
            self.failed = True; self.buffer = b''
            raise ValueError('Public event stream malformed or binding/order violation') from None

    def accept(self, event):
        require(type(event) is dict and event.get('type') in EVENTS, 'Unsupported public event')
        kind = event['type']
        require(not self.turn_ended, 'Event after terminal turn')
        if kind == 'thread.started':
            require(self.thread_id is None and not self.turn_started and identity(event.get('thread_id')), 'Duplicate/missing thread binding')
            self.thread_id = event['thread_id']; self.metadata.append({'type': kind, 'thread_id': self.thread_id}); return
        require(self.thread_id is not None, 'Missing thread event')
        if kind == 'turn.started':
            require(not self.turn_started, 'Duplicate turn start')
            self.turn_started = True; self.metadata.append({'type': kind}); return
        require(self.turn_started, 'Item before turn start')
        if kind in {'turn.completed', 'turn.failed', 'error'}:
            require(not any(v['state'] == 'started' for v in self.items.values()), 'Terminal turn with pending item')
            self.turn_ended = True; self.metadata.append({'type': kind})
            if kind == 'turn.completed' and event.get('usage') is not None:
                require(type(event['usage']) is dict, 'Malformed usage metadata')
                counters = {key: event['usage'][key] for key in USAGE_FIELDS if key in event['usage']}
                require(all(type(value) is int and 0 <= value <= 2**63 - 1 for value in counters.values()),
                        'Invalid bounded nonnegative usage counter')
                self.usage = counters or None
            if kind != 'turn.completed': self.failed = True
            return
        item = event.get('item')
        require(type(item) is dict and identity(item.get('id')) and item.get('type') in ITEMS, 'Missing item identity/type')
        iid, itype = item['id'], item['type']; previous = self.items.get(iid)
        if previous: require(previous['type'] == itype and previous['state'] != 'completed', 'Changed type or duplicate completed item')
        if kind == 'item.started': require(previous is None, 'Duplicate item start')
        elif kind == 'item.updated': require(previous is not None and previous['state'] == 'started', 'Update without started item')
        elif itype == 'command_execution': require(previous is not None, 'Command completion without observed start')
        status = item.get('status')
        command_pin = None
        if itype == 'command_execution':
            require(type(item.get('command')) is str, 'Missing command metadata')
            native_command_pin = sha(item['command'])
            payload = item['command']
            if self.command_encoding == 'zsh-c':
                argv = shlex.split(payload, posix=True)
                require(len(argv) == 3 and argv[:2] == ['/bin/zsh', '-c'] and argv[2],
                        'Not the explicitly admitted three-argument zsh wrapper')
                payload = argv[2]
            command_pin = sha(payload)
            if previous:
                require(previous.get('command_sha256') == command_pin, 'Changed command binding')
                if self.command_encoding == 'zsh-c':
                    require(previous.get('native_command_sha256') == native_command_pin, 'Changed native command wrapper')
            if kind != 'item.completed': require(status == 'in_progress', 'Unexpected pending command status')
            else:
                require(status in {'completed', 'failed'} and type(item.get('exit_code')) is int, 'Missing final command status')
                if status == 'completed' and item['exit_code'] == 0 and command_pin == self.test_pin:
                    self.successful_tests.append(iid)
            if command_pin == self.checkpoint_pin:
                if kind == 'item.started':
                    require(self.pending_checkpoint is None and self.successful_tests, 'Checkpoint before successful own test or duplicate gate')
                    self.pending_checkpoint = iid
                elif kind == 'item.completed': self.pending_checkpoint = None
        if itype == 'file_change':
            require(self.writes_admitted is True, 'Observed early fixture write without external admission')
            if kind == 'item.completed': self.file_change_items.append(iid)
        self.items[iid] = {'type': itype, 'state': 'completed' if kind == 'item.completed' else 'started',
                           'command_sha256': command_pin}
        if itype == 'command_execution' and self.command_encoding == 'zsh-c':
            self.items[iid]['native_command_sha256'] = native_command_pin
        row = {'type': kind, 'item_id': iid, 'item_type': itype}
        if status is not None:
            require(type(status) is str and status in {'in_progress', 'completed', 'failed'}, 'Unsupported item status')
            row['status'] = status
        if command_pin:
            row['command_sha256'] = command_pin
            if self.command_encoding == 'zsh-c':
                row['native_command_sha256'] = native_command_pin
                row['command_encoding'] = self.command_encoding
        if itype == 'command_execution' and kind == 'item.completed': row['exit_code'] = item['exit_code']
        self.metadata.append(row)  # No text, arguments, reasoning, stdout/stderr, or raw JSON retained.

    def summary(self):
        return {'schema': 'BARK_CODEX_PUBLIC_METADATA_SUMMARY_V1', 'session_id': self.thread_id,
                'successful_command_items': list(self.successful_tests),
                'pending_checkpoint_item_id': self.pending_checkpoint, 'turn_ended': self.turn_ended,
                'parser_failed': self.failed, 'metadata': list(self.metadata),
                'native_reported_usage': self.usage if self.usage is not None else 'UNKNOWN_NOT_IN_PUBLIC_METADATA',
                'actual_provider_charge': 'UNKNOWN_NOT_AN_INVOICE_OR_COST_ESTIMATE',
                'prewrite_barrier_enforced_by_this_parser': False,
                'provider_returned_model_observed_by_this_parser': False,
                'current_runtime_schema_qualification': 'NOT_ESTABLISHED_BY_DOCUMENTATION_OR_SYNTHETIC_TESTS'}
