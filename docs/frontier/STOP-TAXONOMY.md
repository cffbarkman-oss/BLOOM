# STOP and skip taxonomy

A recorded prompt result is not a gate verdict or a measure of production
readiness. See the generated [frontier status](STATUS.md) and
[handoff index](../handoff/INDEX.md). A STOP may preserve useful, green work;
a skip record says the attempted prompt did not land. Neither can silently be
converted to a pass. A limitation may be recorded without stopping a prompt.

| Class | Meaning | Round 1–2 example | Usual fix |
| --- | --- | --- | --- |
| process | Gate, register or runner bookkeeping prevents recording or verifying otherwise allowed work. | [A03b](../handoff/astra-A03b-f3-atomic-consent-store.md): the status gate required the hash of the very commit being verified. | Correct generator/provenance protocol, rerun gates before and after commit, and record the actual technical result; S83 addresses the self-reference. |
| test-contract | A requested change conflicts with an existing test's assertion or a pinned public contract. | [A07b](../handoff/astra-A07b-f16b-per-id.md): existing AUD-044 unattributed-error test required the honeypot verdict. | Preserve the warning and fail-closed behavior; obtain explicit authorization for the exact changed assertion, add the positive/negative regression, then proceed on other items. Do not remove or skip the conflicting test. |
| boundary | The requested work crosses a dependency, protected-region, reviewer independence or permitted-effect boundary. | [A21](../handoff/astra-A21-f13-independent-review.md): the selected reviewer authored code in the review scope. [A06b](skips/A06b.md) may have hit the recon import boundary (inferred, not verified). | Assign independent reviewer or expose a permitted narrow interface through the owning prompt; keep the effect disabled, never bypass the boundary gate. |
| toolchain | Required build/test tool or sandbox capability is absent or incompatible. | [A12b](../handoff/astra-A12b-f7-immutable-controller-localnet.md) records the Agave 4.1.2 io_uring restriction and working cached 2.3.13; [A23](skips/A23.md) is an inferred skip, not a verified validator failure. | Pin an approved compatible toolchain; reproduce in the permitted sandbox; if unavailable, label the specific item blocked rather than treating synthetic evidence as qualification. |
| evidence | Necessary independent, native, recorded or documentation evidence is unavailable, conflicting or incomplete. | [A10](../handoff/astra-A10-f2-final-fill-parity.md): no admissible final-fill corpus; parity is unknown. | Obtain qualified provenance and matched observations or independent evidence; maintain denial until then. |
| decision | A required owner decision or explicit approval has not been recorded. | [A02](../handoff/astra-A02-f1-curve-engine.md): Q01/O3 representation decision; [A20](../handoff/astra-A20-f12-r2-screens.md): unresolved listing-appeal policy. | Record the specific question and evidence needed; never select a candidate or infer owner approval. |
| timeout | An attempt exceeds its execution budget or is terminated by a timeout. | Review of A02b named suite runtime as a possible contributor, **not** a verified timeout. No round 1–2 prompt-level timeout has been established from local evidence. | Identify the timed-out step and limit; bound work, separate long opt-in tests, retry without weakening assertions; preserve incomplete evidence. |

Use `unknown` where the subject or skip record does not identify a class
unambiguously. A subject can include an explicit `STOP-RECORDED [process]`
marker (replace `process` with the applicable class); legacy subjects
are recognized conservatively. A skip record supplies its class explicitly.
For historical records that field is a hypothesis, not an observed cause.
Multiple plausible causes can be explained in the record without declaring
one established. A redacted tail is diagnostic evidence, not proof of root cause.

## Runner workflow (round 3 onward)

If a prompt fails verification and its fix attempt STOPs, the runner may
add a **single new** `docs/frontier/skips/<id>.md` (for Astra, e.g.
`A23.md`, with `prompt: astra-A23`). The skip commit's subject is
`r3-runner(skip): astra-A23 <short sanitized reason>` and its trailers
are exactly one `Prompt: astra-A23` and one `Result: skipped`.
The base is the exact full parent commit ID. A skip commit contains no
handoff, source, policy, register or other change. Do not overwrite a skip
record or reuse a prompt ID for a second skip: assign a new retry ID.

Generate a record from the failed check's output and the fix-attempt STOP
line via the offline redactor (see `scripts/skip-record.mjs`):

```sh
node scripts/skip-record.mjs --prompt astra-A23 --base <full-parent-id> --check 'npm run check' --class toolchain --stop-file <stop-line-file> < <failed-output-file> > docs/frontier/skips/A23.md
```

The example uses the failed check step name, not the entire runner command;
the runner supplies the actual values. A generated record contains the
prompt, base, failed check, class, cause, fix-attempt STOP line and at most
the last 40 output lines. No raw logs are committed. Inspect the redacted
file before committing; omit sensitive material that is not confidently
redacted, including free-form secrets not identifiable by shape. Do not put
raw output in commit subjects, trailers, or handoffs. Redaction is
conservative and shape-based, not proof of the absence of secrets; do not
supply inputs containing real keys or seeds.

After the skip-only commit, regenerate both registers with
`node scripts/handoff-index.mjs --write` and
`node scripts/frontier-status.mjs --write`; the runner records their changes
in its separate generated-register commit. During this interval, a stale
register properly fails `--check`. The aggregate gate includes offline
synthetic redaction, provenance and register tests.

## Historical records

The round-2 review reports three skipped prompts with no corresponding
commit or handoff. Their records are [A23](skips/A23.md),
[A02b](skips/A02b.md) and [A06b](skips/A06b.md), all
`cause: inferred` and explicitly **inferred, not verified**. The actual
base, failing check, output and fix-attempt STOP line are unknown; no log
was reconstructed. The runner's original logs and fix-attempt transcripts,
if recovered and sanitized, could establish the cause. These historical
files are not round-3 runner skip commits or successful qualification evidence.
