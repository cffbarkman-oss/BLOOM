# Wave 3 — 48: Audit regression map

Date: 2026-12-04

Branch: `build/wave3-2026-12`, starting commit `4b7deaf`, clean
at entry. The runner owns the single commit and push
(`Prompt: wave3-48`). No Git writes attempted.

## Steps completed

1. Inventoried existing active tests using current audit-tagged test titles
   (including shared IDs), original fix commit test names, and hand-matched
   named coverage where a title does not carry an audit ID. The new
   [regression map](../audit/regressions.json) covers all 118 findings
   that prompt 39 classified as fixed or partial, plus the 25 subsequently
   added to those categories: 134 fixed and 9 partial, with 580 references across 135 compiled
   test files (558 distinct file/name pairs).
   Entries contain compiled file paths and exact test names. Shared tests
   may support more than one finding; they are not counted as distinct
   executions for each ID.
2. Added the offline `audit-regressions` aggregate/CI gate. It validates
   the registry against the current canonical catalog, runs the mapped
   compiled test files, and checks structured node:test completion events
   for unique matching names in the specified file. A missing ID, absent
   file or result, ambiguous name, failing, skipped or TODO mapped result
   fails the check. Empty fixed or partial entries, stale dist files
   with no corresponding source test and invalid paths are also rejected.
   The synthetic gate selftests cover evidence changes
   independently of the application under audit. The verification index
   describes the limits of this check.
3. [Mutation-check disposition](../audit/MUTATION-CHECK.md) records the
   fixed-build baseline and 15 candidate findings. Historical code
   mutations were not executed; no mutation kill or survivor is claimed.
   Neither reverting fixes nor creating a scratch Git worktree was
   attempted. All verification is against the fixed build.
4. AUD-187 was recorded as fixed guidance, not a deployed embed host.
   Added a named documentation contract test for its existing future
   integration guidance. It checks the documented requirements, not
   an HTTP endpoint, browser framing enforcement, or production
   readiness. All other mapped tests are existing tests. No test is
   newly labelled fixed-weak-test based on mutation evidence because no
   such evidence was obtained.
5. Recorded regression evidence separately from remediation dispositions
   in [WAVE2-STATUS.md](../audit/WAVE2-STATUS.md). Ran
   `node scripts/audit-status.mjs --write` to regenerate
   [OPEN.md](../audit/OPEN.md); no canonical status or source commit changed.

## Audit disposition

No audit finding was newly closed in this prompt. The per-ID mapping is
in [regressions.json](../audit/regressions.json); the exact original
fix disposition, reason source and commit for each mapped ID remain in
[findings.json](../audit/findings.json). The unresolved inventory records
all remaining open, partial, document-only and frontier findings with
their reason and commit (unknown when none is recorded). In particular,
the partial IDs retain their existing unresolved scopes:

| ID | Status | Remaining reason | Recorded commit |
| --- | --- | --- | --- |
| AUD-021 | Partial | F16 denomination grouping, provenance and scoped chart contracts. | Prompt: wave3-47 |
| AUD-033 | Partial | F16 protected quote adapter. | Prompt: wave3-47 |
| AUD-053 | Partial | F16 denomination-aware FIFO grouping and valuation. | Prompt: wave3-47 |
| AUD-054 | Partial | F16 denomination-aware wallet-side grouping. | Prompt: wave3-47 |
| AUD-064 | Partial | F16 reviewed mixed-quote selection and coverage contract. | Prompt: wave3-47 |
| AUD-068 | Partial | F16 protected launch watcher. | Prompt: wave3-46 |
| AUD-069 | Partial | Non-holder callers outside original holder scope. | Prompt: wave3-45 |
| AUD-071 | Partial | F16 protected subscription correlation and socket isolation. | Prompt: wave3-46 |
| AUD-113 | Partial | F16 protected HTTP and quote-adjacent paths. | Prompt: wave3-46 |

These are inherited deferrals, not new boundary changes. AUD-016 remains
F17 KEEP, with frontier review pending. AUD-187's coverage addition
records a documentation check only; existing fix reference is
`Prompt: wave3-47`. No production behavior or protected code changed.
The [frontier TODO registry](../frontier-todos.md) remains authoritative,
with existing TODO tests and markers unchanged.

## Files changed

- `docs/audit/regressions.json`, `docs/audit/MUTATION-CHECK.md`,
  `docs/audit/WAVE2-STATUS.md`
- `scripts/audit-regressions.mjs`, `scripts/audit-regressions.synthetic.test.mjs`,
  `scripts/check-all.mjs`
- `config/secret-scan-allowlist.json` (12 exact-line approvals for reviewed
  benign descriptive test titles; no scanner logic or broad exemption changed)
- `packages/embed/test/guidance.test.ts` (documentation contract)
- `docs/verification.json`, `docs/verification.md`
- Generated package and declaration counts in `README.md`,
  `docs/package-index.md`, `docs/architecture.md`,
  `docs/research/bark-map.md`, `docs/state-of-the-project.md`
- This handoff and `docs/handoff/INDEX.md`

No existing test was skipped, deleted, weakened or changed. No new
runtime dependency, implementation source change, protected path or
protected-region modification.

## STOP notes

**Disposition: STOP — historical mutation verification not performed.**
The runner's read-only Git policy precludes scratch worktrees, and this
session does not restore and execute historical vulnerable code.
The regression mapping, gate and fixed-build verification are separate
from mutation sensitivity; the latter remains unassessed. Existing
F16/F17 deferrals remain in OPEN.md; none was reopened or modified here.

## Verification

Baseline workspace counts are from prompt 47. One workspace documentation
contract test was added. The first full run confirmed the workspace and
system counts and E2E results, then stopped at the secret scan. Twelve
ordinary descriptive test titles collided with its mnemonic word-count
heuristic. Reviewed the lines, added narrowly scoped path/kind/exact-line
digest approvals using the existing allowlist, and reran the secret gate
successfully. The entire command was then rerun successfully.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,711 / 2,642 / 69 / 0 | 2,712 / 2,643 / 69 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| New gate selftests | 0 / 0 / 0 / 0 | 10 / 10 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 45/45 | 47/47 |

Final runner command (runner-owned fetch omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Locked install, build, typecheck, both runtime suites, 19/19 offline E2E
steps and all 47 aggregate gates passed. Both runtime suites had zero
skips or cancellations. The audit-regressions gate independently
confirmed all 558 distinct mapped references passed (135 compiled
files); 10/10 synthetic gate selftests passed. The protected-region
gate passed all 89 hashes and 12 whole-path protections, with F17 KEEP
unchanged. The audit catalog still records 134 fixed, 9 partial,
23 open, 20 document-only and 1 frontier (187 total). No status or
frontier registry change occurred. Only Node 22 was exercised locally;
the existing CI matrix covers the supported versions.

These results establish current-build named test coverage and passing
checks, not historical mutation sensitivity, independent review or
production readiness.
