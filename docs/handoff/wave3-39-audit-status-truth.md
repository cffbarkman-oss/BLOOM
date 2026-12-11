# Wave 3 — 39: Audit status truth

Date: 2026-12-04

Branch: `build/wave3-2026-12`, starting commit `fc16b41`. The
checkout was clean on entry. The runner owns the commit and push; no
Git writes were attempted.

## Steps completed

1. **Status derivation.** `scripts/audit-status.mjs` reads the two
   status tables in order, retaining source path and line, disposition,
   and commit. A recognized full fix can close an earlier partial;
   a later scoped residual addressed does not erase an outstanding
   residual or establish a full fix without prior recorded closure. Explicitly unresolved scope is partial; document-only
   and required frontier reviews are not fixed. Duplicate rows in a
   section, multi-ID rows and unrecognized wording become conflict.
   Unknown IDs, unmappable rows, and fixed rows without commit
   references fail with the source location. The gate also validates
   each recorded commit object with read-only Git.
2. **Generated outputs and gate.** `node scripts/audit-status.mjs --write`
   regenerates the three status fields on each catalog entry and
   [OPEN.md](../audit/OPEN.md); `--check` compares both outputs without
   writes. The new `audit-status` gate runs in the local/CI aggregate.
   A missing disposition or commit is null/unknown, never fixed.
   Original finding titles, severity, identifiers, file inventory,
   money-moving flags and evidence remain unchanged.
3. **Commit backfill.** All 70 pending cells were resolved using
   unique exact `Prompt: wave2-NN` trailers. The two sections missing
   commit columns (23 rows) now record their follow-up commits as well.
   Four existing prose-only scope deferrals were made explicit rows
   (AUD-086, AUD-087, AUD-112, AUD-126); no disposition was invented.

   | Wave-2 prompt | Commit |
   | --- | --- |
   | 17 | `8536837` |
   | 18 | `7498586` |
   | 19 | `de8cb41` |
   | 20 | `d008e1b` |
   | 21 | `b114359` |
   | 22 | `bbcc18f` |

4. **Base reference.** Shared read-only resolution honors
   `BARK_BASE_REF` (default `origin/main`). Both the secret scan
   and OpenAPI check fail on a missing ref with
   `base ref <name> not found: run git fetch origin main or set BARK_BASE_REF`.
   The secret scan retains its existing tree and history ranges,
   using the resolved commit instead of the literal default.
   OpenAPI checks the configured baseline in addition to its existing
   committed, previous-commit and CI-event comparisons. A present
   historical ref without an OpenAPI document still means initial
   adoption; missing history is not silently substituted. No change
   to secret detection, allowlist, or schema comparison logic.
5. **Unresolved inventory.** OPEN groups every non-fixed entry by
   severity and owner. Owner routing follows the named assignments in
   wave-3 prompts 42–47, including prompt 47's remaining non-money
   backlog, and F16 for money-moving and retained frontier work.
   The owner is not permission to edit a protected region.
   The handoff index generator now recognizes wave-3 records, rolling
   the previous newest handoff to its recorded commit.

## Audit disposition

No audit issue was newly remediated in this prompt. The normalized
catalog records the historical, limited-scope local status rather than
a new closure or a claim of independent review. Of 187 entries:

| Status | Count |
| --- | ---: |
| fixed | 100 |
| partial | 18 |
| open | 47 |
| document-only | 21 |
| frontier | 1 |
| conflict | 0 |

Per-ID dispositions, reasons, and commit references are in the
[generated catalog](../audit/findings.json), where every status source
identifies its exact table row, and in the
[unresolved inventory](../audit/OPEN.md), which links each of the 87
unresolved IDs to its reason and recorded commit (or states that no row
is available). The recorded fixed IDs and their commits are enumerated
below. The reason for each is the corresponding local fixed or
addressed-residual row in [FIX-STATUS](../audit/FIX-STATUS.md) or
[WAVE2-STATUS](../audit/WAVE2-STATUS.md); the
[fix review](../audit/2026-12-FIX-REVIEW.md) retains prior limitations.

| Recorded commit | Source table | Fixed IDs |
| --- | --- | --- |
| d008e1b | WAVE2-STATUS.md | AUD-001, AUD-005, AUD-015, AUD-017, AUD-018, AUD-063, AUD-129, AUD-150, AUD-154 |
| 6dcc2fe | FIX-STATUS.md | AUD-002 |
| f428ee2 | FIX-STATUS.md | AUD-003 |
| ab87cfb | FIX-STATUS.md | AUD-004 |
| 11a699a | FIX-STATUS.md | AUD-011 |
| 01df892 | FIX-STATUS.md | AUD-012 |
| bbcc18f | WAVE2-STATUS.md | AUD-013, AUD-024, AUD-034, AUD-038, AUD-065, AUD-131 |
| a6bb2e0 | FIX-STATUS.md | AUD-014 |
| 89b22de | FIX-STATUS.md | AUD-019 |
| 375d099 | FIX-STATUS.md | AUD-020 |
| 847caf0 | FIX-STATUS.md | AUD-022 |
| b6732ef | FIX-STATUS.md | AUD-023 |
| 0ed633b | FIX-STATUS.md | AUD-025 |
| 267080a | FIX-STATUS.md | AUD-026 |
| a9ee5ff | FIX-STATUS.md | AUD-027 |
| d8c5891 | FIX-STATUS.md | AUD-028 |
| 74301f8 | FIX-STATUS.md | AUD-031 |
| 726d094 | FIX-STATUS.md | AUD-032 |
| e41e2e7 | FIX-STATUS.md | AUD-035 |
| 6be3975 | FIX-STATUS.md | AUD-036 |
| 5cbec0f | FIX-STATUS.md | AUD-037 |
| b378b74 | FIX-STATUS.md | AUD-039 |
| 04de945 | FIX-STATUS.md | AUD-051 |
| c1f9ecd | FIX-STATUS.md | AUD-055 |
| 010507a | FIX-STATUS.md | AUD-056 |
| 247d311 | FIX-STATUS.md | AUD-057 |
| 12b716a | FIX-STATUS.md | AUD-058 |
| 00cac4e | FIX-STATUS.md | AUD-059 |
| 331942e | FIX-STATUS.md | AUD-060 |
| 9c7b3cc | FIX-STATUS.md | AUD-061 |
| 882bfc9 | FIX-STATUS.md | AUD-062 |
| 8536837 | WAVE2-STATUS.md | AUD-067, AUD-072, AUD-074, AUD-075, AUD-076, AUD-077, AUD-078, AUD-079, AUD-080, AUD-081, AUD-082, AUD-135, AUD-136, AUD-137, AUD-138, AUD-139, AUD-140, AUD-142, AUD-143, AUD-144, AUD-145, AUD-148 |
| 7498586 | WAVE2-STATUS.md | AUD-083, AUD-084, AUD-085, AUD-088, AUD-090, AUD-091, AUD-092, AUD-093, AUD-094, AUD-095, AUD-098, AUD-124, AUD-127 |
| de8cb41 | WAVE2-STATUS.md | AUD-107, AUD-108, AUD-109, AUD-115, AUD-116, AUD-117, AUD-118, AUD-119, AUD-120, AUD-121, AUD-122, AUD-123, AUD-125, AUD-155, AUD-156, AUD-161, AUD-162, AUD-163, AUD-166, AUD-167 |
| 2036cd0 | FIX-STATUS.md | AUD-128 |

AUD-016 remains frontier review required: original retained audit
commit `571d010` and subsequent read-path work `d008e1b` do not authorize
keeper changes. No implementation or TODO boundary was crossed in this
prompt. The existing [frontier TODO registry](../frontier-todos.md)
remains authoritative for F16 and F17 source/test markers; inherited
open or partial deferrals are listed with reasons in OPEN.md. No
new frontier implementation stub or TODO test was necessary.

## Files changed

- `scripts/audit-status.mjs`, `scripts/audit-status.test.mjs`
- `docs/audit/WAVE2-STATUS.md`, `docs/audit/findings.json`,
  `docs/audit/OPEN.md`
- `scripts/base-ref.mjs`, `scripts/security-scan-io.mjs`,
  `scripts/secret-scan.mjs`, `scripts/openapi.mjs`,
  `scripts/security-scan.synthetic.test.mjs`
- `scripts/check-all.mjs`, `docs/verification.json`,
  `docs/verification.md`
- `scripts/handoff-index.mjs`, `scripts/handoff-index.test.mjs`,
  `docs/handoff/INDEX.md`, this handoff

No package source, protected file, dependency, lockfile or UI changed.

## Verification

Baseline from [prompt 38](wave2-38-docs-consolidation.md). No workspace
test was changed; the new regression cases belong to the script gates.
No existing test was skipped, deleted or weakened. The history range
test now asserts the exact existing range arguments with a resolved
commit because the base is configurable rather than hard-coded.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,582 / 2,496 / 86 / 0 | 2,582 / 2,496 / 86 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| New audit-status script tests | 0 / 0 / 0 / 0 | 6 / 6 / 0 / 0 |
| New base-ref regression cases | 0 / 0 / 0 / 0 | 3 / 3 / 0 / 0 |
| New handoff-index regression case | 0 / 0 / 0 / 0 | 1 / 1 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 40/40 | 41/41 |

The first full sequence exited 0. During that sequence a read-only
review identified a standalone residual row edge case; the parser now
keeps it partial, and its targeted test and regeneration check passed.
The generated dispositions did not change.

Final runner command (without the runner-owned fetch):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final command: exit 0.** Install, build, typecheck, all workspace
and system tests, 19/19 offline E2E steps and all 41 aggregate gates
passed on Node v22.23.5 / npm 10.9.9. The measured workspace and
system summaries both report zero skips or cancellations. The 86
explicit workspace TODOs remain. Final evidence-field comparison,
protected-path inventory and `git diff --check` passed.

## STOP notes

No STOP condition encountered. No status row in the input was
ambiguous as to its ID. All existing protected work and frontier
deferrals remain unresolved; this prompt only changes the bookkeeping
and base-ref configuration diagnostics.
