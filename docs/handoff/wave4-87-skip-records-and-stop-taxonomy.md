# Wave 4 prompt 87 — Skip records and STOP taxonomy

Date: 2026-12-05

Disposition: pass — runner skip records, redaction, STOP classification and generated skip-run visibility are implemented; all three historical skips are recorded as unverified inferences.

## Steps and regression evidence

| Step | Files and result | Failing-first or offline regression evidence |
| --- | --- | --- |
| 1. Runner skip commit and generated registers | `scripts/skip-record.mjs`, `scripts/frontier-status.mjs`, `scripts/handoff-index.mjs`, their tests, `scripts/check-commit-scope.mjs` and its synthetic tests. Both registers expose skips without a handoff. The exact subject, single Prompt/Result trailers and one-file addition are required. The base binds the parent; a modified, unrelated or missing record is invalid. The scope gate recognizes only this narrow runner form, not a broader runner edit permission. | Status: “runner skip trailers permit no Gate, but require matching subject and exactly one Result: skipped”; “runner skip is latest evidence without a handoff, and an older pass cannot hide it”; “runner skip without a record and a recorded skip without its runner commit fail”. Index: “a runner skip has a separate linked attempt and cannot inherit an older handoff's pass”; “skip history requires matching unique trailers and cannot use a missing or inferred record”. Scope: “runner skip commit authorizes only the one added matching record with exact trailers”; “runner skip Result is parsed as a real trailer, not inferred from its subject”. These expectations failed on the original scripts. Additional tests cover sole addition/base/blob provenance, actual NUL-delimited trailer parsing, retry/pending handling, and stale-until-regenerated behavior in both registers. |
| 2. Redactor | `scripts/skip-record.mjs`, `scripts/skip-record.synthetic.test.mjs`. Redact whole affected lines before selecting the final 40; all supported secret-scan shape classes plus credential URLs, hosts, IPv4/IPv6, paths, SSH references, labeled secrets, key-sized shapes, multiline key/word/byte forms and unsafe controls/fences. The CLI works before a successful workspace build. Metadata and output are validated before rendering or reading; raw inputs are not repeated in diagnostics. | “skip redactor removes synthetic secrets, hosts, IPs and paths”; “skip redactor handles multiline keys and seed-word shapes before clipping”; “skip redactor captures exactly the last forty lines and neutralizes fences and terminal controls”; “skip schema rejects unredacted output and noncanonical records”; “skip-record CLI redacts both output and the STOP line, suppressing unsafe arguments”. First redactor-suite invocation failed to import the not-yet-existing module; all cases now pass, including checks against the existing scanner with synthetic inputs. |
| 3. Taxonomy | `docs/frontier/STOP-TAXONOMY.md`. Seven classes, conservative fixes, round 1–2 examples, runner format and regeneration protocol. Timeout is not invented as a verified historical failure. | Prose has no pre-existing executable assertion; classification itself is tested in step 4. |
| 4. Class and runs table | `scripts/frontier-status.mjs`, `scripts/frontier-status.synthetic.test.mjs` and generated STATUS. Explicit subject classification or conservative legacy STOP patterns; ambiguous or absent causes stay unknown. The skip file supplies class; separate runs table preserves earlier skipped attempts after retry. INDEX also has a skip table, with unknown date/hash for historical skips. | “STOP class comes from explicit subject evidence, ambiguity and unclassified subjects stay unknown”; “skipped attempts stay visible in generated skip runs after a later retry” failed first. Real history generation classifies A03b as process and A07b as test-contract. |
| 5. Historical skips | `docs/frontier/skips/{A23,A02b,A06b}.md`. Each records the supplied inference, unknown actual base/check/output/STOP, and the explicit label inferred, not verified. A06b has class unknown because the competing causes are unresolved. | “historical skip appears as inferred, not verified with no invented commit hash”; “historical inferred skip has explicit unknown date and commit without a synthetic handoff” failed first. “historical skip retains unknowns and demands explicit unverified inference” verifies schema. Generated STATUS and INDEX rows for all three records checked by their normal gates. |

The other new tests exercise scan-record read validation, provenance and
register regeneration, including “read skip records rejects non-regular
entries and uses canonical prompt path”; “skip commit validates sole regular
file addition and exact parent and committed text”; “runner skip followed by
first implementation retry supports exact pending handoff”; “runner skip-only
record leaves STATUS stale until explicitly regenerated”; “a skip-only commit
needs regeneration and a later retry preserves its skipped attempt”; and
“NUL-delimited Git history distinguishes actual trailers and preserves skip
attempts”.

## Evidence boundaries and maintenance

Only a purpose-specific, single-file runner commit is accepted for a future
Astra skip. It requires the exact matching Prompt and skipped Result trailers;
no Gate is invented for it. Base and regular-file addition provenance are
checked with read-only Git queries. Registers must be regenerated separately
after a skip-only commit. The S83 self-reference acceptance for ordinary
handoffs remains unchanged; a stale skip table fails the gate rather than
being silently accepted. Earlier handoff counts are not used for skipped
attempts; an eventual successful retry does not erase the skip.

Historical causes are hypotheses from the supplied review summary, not
verified log contents. To verify any of the three would require original
runner logs, base identification and the fix-attempt STOP transcript, subject
to redaction. The three records are complete as historical inferences;
no actual cause is asserted. No new prompt skips were recorded as actually
executed during this session. All new automated evidence is offline synthetic
test data and not gate qualification evidence. The redactor deliberately
over-masks some useful lines and is not a completeness guarantee. Never
supply real key material; the runner reviews retained output before commit. No raw log, secret, real-funds path, runtime policy or protected
implementation was changed. No AUD, F, G or owner question was closed.

`scripts/check-all.mjs` wires the deterministic skip-record selftests into
the aggregate; existing STATUS, INDEX and scope selftests remain enabled.
`docs/verification.json` describes the expanded gates; the verification
index, privacy evidence inventory and review surface were updated for these
offline tools. The package/index/counts/TODO generators were run; no
workspace declaration changes. No existing test expectation was changed,
removed, skipped or weakened.

## Verification

Baseline workspace and system counts from S86 (head 8853b84).
Offline script tests are separate from the workspace runtime suite.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,868 / 3,733 / 135 / 0 | 3,868 / 3,733 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Frontier status selftests | 23 / 23 / 0 / 0 | 31 / 31 / 0 / 0 |
| Handoff index selftests | 16 / 16 / 0 / 0 | 21 / 21 / 0 / 0 |
| Commit scope selftests | 18 / 18 / 0 / 0 | 20 / 20 / 0 / 0 |
| Skip record selftests | 0 / 0 / 0 / 0 | 8 / 8 / 0 / 0 |

The first full check stopped at the secret scan, identifying a prose-only
line in this handoff as a word-run shape. The sentence was shortened; no
scanner rule, detector, or allowlist was changed.

Full precommit check (runner supplies the main reference; no Git writes by
this session):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Focused offline checks:

```sh
node --test --test-reporter=tap scripts/skip-record.synthetic.test.mjs scripts/frontier-status.synthetic.test.mjs scripts/handoff-index.test.mjs scripts/check-commit-scope.synthetic.test.mjs
node scripts/skip-record.mjs --check
node scripts/frontier-status.mjs --check
node scripts/handoff-index.mjs --check
```

The corrected full command exited 0 on Node v22.23.5: clean install,
build and typecheck, 3,868 workspace tests (3,733 pass, 135 TODO, 0
fail), 76/76 system tests, 19/19 offline E2E steps and all 64 aggregate
gates passed. No skipped or cancelled tests in the workspace/system suites.
The runner owns the single commit and subsequent verification.
