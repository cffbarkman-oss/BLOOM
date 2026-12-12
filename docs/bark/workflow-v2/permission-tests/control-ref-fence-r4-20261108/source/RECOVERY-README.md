# Fixed PR24 no-PUT recovery source — not admitted

The original operation and its five protected records plus ADMITTED/FAILURE are retained byte-for-byte. This entry supports only pr24-timezone-reconciled-merge-20261108, at the exact same PR24 source/base/tree, human review and check IDs. It does not call or mask the normal load_qualified entrypoint. It reuses its existing validation operations, then allows precisely the two original attempt records before owner entry and those same two plus this recovery ADMITTED during the post-auth check. Any other record, changed original bytes or true/unknown original PUT flag stops it.

The five new protected records must be independently prepared by CONTROL. RECOVERY-EXTRA-TEMPLATE.json is unaccepted and deliberately has zero hash placeholders/PENDING reviews. It cannot authorize execution. The final shared source manifest and this recovery entry hash are both mandatory in the protected extra qualification.

Owner MERGE PR24 input, hidden App-key entry, fresh exact policy/hold checks and the original one-synchronous-PUT adapter remain mandatory. Original artifacts are never removed or overwritten. A stopped recovery also leaves its own records and prevents automatic retry. Diagnostics contain fixed phase/reason codes, not exception messages, keys or HTTP bodies.

Fifteen public mocked tests include the real R4 adapter composition with first/final policy reads, one fake PUT, new durable marker sequence, preserved originals and negative cases for replay/changed old records/PUT=true/extra markers/source drift/freshness binding. No actual App authentication, network, native model, credential or protected-state mutation occurs in these tests.
