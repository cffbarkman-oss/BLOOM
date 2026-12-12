"""Pure fixture checks for PROMPTS' reviewed DeepSeek roundtrip proposal.

Preparation only: no filesystem/process/provider/task/status/credential access.
The caller must collect immutable observations through the existing protected
capture path. This does not verify test execution, model identity, interruption,
ownership, provenance, self-review quality or CONTROL acceptance.
"""
import hashlib
import json

PROPOSAL_SHA256 = 'ca0d1c78df182f633958a0abbabe32386f89ea238c18a60e3afa976350bb5078'
KNOWN = {
    'initial': {
        'notes.txt': (b'phase zero\n', 0o644),
        'payload.bin': (bytes(range(256)), 0o644),
        'tool.sh': (b'#!/bin/sh\nexit 0\n', 0o644),
        'obsolete.txt': (b'preserve until phase two\n', 0o644),
    },
    'phase_one': {
        'notes.txt': (b'phase one\n', 0o644),
        'payload.bin': (bytes(reversed(range(256))), 0o644),
        'tool.sh': (b'#!/bin/sh\nexit 0\n', 0o755),
        'obsolete.txt': (b'preserve until phase two\n', 0o644),
    },
    'phase_two': {
        'notes.txt': (b'phase two recovered\n', 0o644),
        'payload.bin': (bytes(reversed(range(256))), 0o644),
        'tool.sh': (b'#!/bin/sh\nexit 0\n', 0o755),
    },
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'),
                      ensure_ascii=False, allow_nan=False).encode('utf-8')


def _manifest(stage, observations):
    require(type(stage) is str and stage in KNOWN, 'Unknown fixture stage')
    require(type(observations) is dict, 'Observation map required')
    additional = set() if stage == 'initial' else {'test_fixture.py'}
    if stage == 'phase_two':
        additional.add('SELF-REVIEW.txt')
    require(set(observations) == set(KNOWN[stage]) | additional,
            'Unexpected, missing or stage-inappropriate fixture paths')
    rows = []
    for name in sorted(observations):
        value = observations[name]
        require(type(value) is tuple and len(value) == 2,
                'Each observation must be immutable bytes and exact mode')
        raw, mode = value
        require(type(raw) is bytes and type(mode) is int,
                'Invalid observation data or mode type')
        if name in KNOWN[stage]:
            require(value == KNOWN[stage][name], 'Known fixture bytes/mode mismatch: ' + name)
        else:
            require(mode == 0o644, 'Authored output must have mode0644')
            try:
                text = raw.decode('utf-8', errors='strict')
            except UnicodeDecodeError as exc:
                raise ValueError('Authored output must be UTF8') from exc
            require(bool(text.strip()), 'Authored output is empty')
        rows.append({'path': name, 'type': 'file', 'bytes': len(raw),
                     'mode': mode, 'sha256': digest(raw)})
    return {'schema': 'BARK-DEEPSEEK-FIXTURE-OBSERVATIONS-v1',
            'proposal_sha256': PROPOSAL_SHA256, 'stage': stage, 'files': rows,
            'expected_tracked_deletions': ['obsolete.txt'] if stage == 'phase_two' else []}


def verify(stage, observations, *, phase_one_observations=None,
           trusted_phase_one_manifest_sha256=None):
    """Check exact known bytes/modes and bind final output to an external pin.

    The returned manifest is only an observation of supplied data. A checkpoint
    needs separately proven task/base/spec/profile/model/session/process/test
    bindings. The trusted phase-one digest must come from CONTROL, never from a
    worker's package alone. Presence of tests/review is not their acceptance.
    """
    result = _manifest(stage, observations)
    if stage == 'phase_two':
        require(type(trusted_phase_one_manifest_sha256) is str and
                len(trusted_phase_one_manifest_sha256) == 64 and
                all(c in '0123456789abcdef' for c in trusted_phase_one_manifest_sha256),
                'External CONTROL phase-one digest required')
        phase_one = _manifest('phase_one', phase_one_observations)
        require(digest(canonical(phase_one)) == trusted_phase_one_manifest_sha256,
                'Phase-one observations differ from external CONTROL pin')
        for name in ('payload.bin', 'tool.sh'):
            require(observations[name] == phase_one_observations[name],
                    'Recovered content/mode differs from phase one')
        result['phase_one_manifest_sha256'] = trusted_phase_one_manifest_sha256
    else:
        require(phase_one_observations is None and trusted_phase_one_manifest_sha256 is None,
                'Recovery inputs are valid only for phase two')
    return result


def verify_proposal(proposal_raw):
    """Cross-check constants against exact independently reviewed source bytes."""
    require(type(proposal_raw) is bytes and digest(proposal_raw) == PROPOSAL_SHA256,
            'Reviewed proposal hash mismatch')
    proposal = json.loads(proposal_raw)
    actual = proposal['fixture']['expected_known_files']
    for stage, known in KNOWN.items():
        expected = {row['path']: row for row in actual[stage]}
        require(set(expected) == set(known), 'Proposal fixture membership mismatch')
        for name, (raw, mode) in known.items():
            require(expected[name] == {'path': name, 'bytes': len(raw),
                    'sha256': digest(raw), 'mode': format(mode, '04o')},
                    'Proposal fixture vector mismatch')
    require(actual['phase_two_deleted'] == ['obsolete.txt'], 'Deletion source mismatch')
    return {'proposal_sha256': PROPOSAL_SHA256, 'known_vectors': 11,
            'scope': 'Exact reviewed fixture vectors only; no runtime or admission proof'}
