# Offline read CLI JSON schemas (v1)

These files define the stdout JSON contracts for the ten subcommands
introduced by wave 2 prompt 33 and the moderation audit verifier introduced
by wave 3 prompt 66. Each is a JSON Schema Draft 2020-12 document;
relative references resolve against the checked-in
[common definitions](common.schema.json). No network lookup is required.
The schema version describes the CLI output, not the seed dataset version.

| Command | Schema |
| --- | --- |
| `project list` | [project-list.schema.json](project-list.schema.json) |
| `project show` | [project-show.schema.json](project-show.schema.json) |
| `discovery list` | [discovery-list.schema.json](discovery-list.schema.json) |
| `evidence token` | [evidence-token.schema.json](evidence-token.schema.json) |
| `evidence creator` | [evidence-creator.schema.json](evidence-creator.schema.json) |
| `ledger status` | [ledger-status.schema.json](ledger-status.schema.json) |
| `support case` | [support-case.schema.json](support-case.schema.json) |
| `harness run` | [harness-run.schema.json](harness-run.schema.json) |
| `seed inspect` | [seed-inspect.schema.json](seed-inspect.schema.json) |
| `frontier todos` | [frontier-todos.schema.json](frontier-todos.schema.json) |
| `moderation verify` | [moderation-verify.schema.json](moderation-verify.schema.json) |

All accept `--json`; without it, output is a table. With valid
arguments, JSON data is one document on stdout. The schemas describe
only the supplied synthetic read model and harness reports. They do not
authorize real-data collection (F14), imply production readiness, or
establish authoritative ledger or lifecycle facts. Amounts in read
records are exact base-unit strings and an absent mint is null. The
shared CLI serializer turns bigint values into unscaled, canonical
decimal strings (including signed values and zero) while retaining
the command's enclosing denomination metadata. It never guesses a
mint or precision from an amount; missing provenance remains unknown.
Harness assertion observations are action-specific JSON objects, not
monetary facts. Its configuration retains whole-token planning values,
not a base-unit supply observation. The support case schema describes
the recognized seed case and its supplied replay, not arbitrary
real-data support histories.
The moderation verifier reports the integrity of a supplied synthetic
audit journal's chain and event replay, not the truth of its recorded
reports or the authority of historical role assignments. A separately
trusted count/head checkpoint is needed to detect a consistent truncation
or wholesale rewrite. Neither format includes any reporter, evidence or
decision payloads.

The [command reference](../commands.md) describes positional arguments
and flags. The exit codes apply to JSON and table output:

| Exit | Meaning / output |
| --- | --- |
| 0 | Read completed; a present ledger with no matching record is explicitly unknown. Help alone prints usage text. A harness report may include not-covered scenarios. |
| 2 | Invalid arguments or options: diagnostic/usage on stderr, no JSON document. |
| 3 | Data unavailable: diagnostic on stderr or schema-conforming JSON with unknown/unavailable evidence or ledger status. |
| 4 | Integrity failure or synthetic marker refusal: diagnostic on stderr, no JSON document. |

No subcommand in this family supports `--out`: each writes only to
stdout/stderr and rejects output-file options. The data directory is an
input, never created or updated by these tools. Harness service scenarios
use in-memory ports and idempotency with the existing local-only
loopback HTTP fixture, and no temporary event journal. Any deliberate
shell redirection is the caller's choice, outside the CLI contract.

The workspace tests validate actual output, including missing variants
and decimal-string denominations, against these files using a
dependency-free validator limited to their schema keyword subset. They
also execute every subcommand's network-free path with Node filesystem
write permissions denied and pin rejection of `--out`. This is a
regression check, not a proof of arbitrary OS-level write isolation or
real-data provenance. The command-reference gate checks inventory
parity with the parser and published usage. Changing a required field,
type or closed object shape is a contract change and needs deliberate
schema versioning; the schemas are not automatically regenerated
from a new output.

Legacy commands (including the separate project replay/status family)
predate this read CLI and have their own documented contracts and
existing regression tests; these schemas do not extend to them. The
read-only legacy JSON formatters use the same serializer while preserving
their existing unit fields and unknown metadata conventions (chain basis
now reports returned quote denominations beside the exact amount fields).
The protected Jupiter V2 `quote` adapter remains a legacy exception:
it emits exact decimal strings with the existing mint fields, but adoption
of the shared serializer and reviewed precision context remains F16.
