# Explicit native command-event encoding repair

Prepared source only; no runtime, model, key, task, state, profile or permission action. Original pureR3 and owner-driverR2 remain unchanged and are preserved in before/. This candidate fixes the actual wrapper mismatch that would otherwise prevent the task test and checkpoint from receiving credit.

The parser retains raw encoding by default. Explicit zsh-c mode accepts only a three-argument shlex representation [/bin/zsh, -c, payload]. It hashes the exact payload against approved task-command pins and separately records the exact original native-command digest plus encoding. Other shell/flag/extra outer arguments fail closed. Modified payload prefixes/suffixes receive distinct hashes and never gain test/checkpoint credit. Other legitimate implementation commands can still be observed; this parser is not a command-execution gate.

The owner driver pre-key plan now requires command_event_encoding, command_protocol_evidence_sha256 and command_protocol_runtime_sha256. The fixed read-only observed receipt must match before the actual driver admits key entry. Runtime must match the reviewed58a91f6e binary. The owner assignment must use the observed non-login command form for its pinned own-test/gate commands. No unobserved -lc/alternate shell shape is guessed. The exact current script/profile boundary remains separately required.

Evidence: nine encoding/proof tests, all original19 pure tests, and original28 driver tests plus two new fully composed wrapped-command phase tests pass (30 driver tests). No shell was executed. Actual protocol receipt18fc3 was generated independently by the parent operator; this source preparation only reads public bytes.

This candidate and its new source/runtime admission pins require independent review and portable-CI repinning before adoption. It is not installed or admitted for real-key execution.

R2 fixes the current interpreter layout: the driver uses the observed regular python3.12 file, not its python3 symlink. AuthR4 remains byte-identical. The tenth encoding/preflight test covers both current regular path success and retained alias rejection. R1 remains preserved with its independent rejection.
