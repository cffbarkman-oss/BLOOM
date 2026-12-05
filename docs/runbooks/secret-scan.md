# Secret-scan failure

Treat a failed shape check as an unresolved finding. The gate is not a
credential validator; never test whether suspicious material works.
[Verification limits](../verification-local.md#supply-chain-gate-limits)
describe the actual scan scope.

## Reproduce without disclosing values

From the workspace root, after building the support package with the
locked install:

```sh
git rev-parse --is-shallow-repository
git rev-parse --verify 'refs/remotes/origin/main^{commit}'
node scripts/secret-scan.mjs --check
```

Expect a non-shallow repository and the approved, fresh base commit.
During wave 3 the runner supplies the refreshed base; do not fetch or
change Git state in the read-only worktree. In CI the preflight checks
the base ref and history depth. If unavailable, stop verification and
use the authorized checkout/runner recovery procedure. Never switch to
a convenient base to narrow the scan.

The scanner's exit 0 means its tree and branch-history shape checks
passed. Exit 1 indicates findings or an inability to finish the check;
exit 2 is command usage failure. A diagnostic identifies scope (tree
or history), location and rule, not the matching content. A sensitive
filename may be redacted. The scan covers tracked and nonignored
prospective files, changed HEAD blobs and intermediate changed history
against the configured base. It is offline, and does not check external
stores, all refs, ignored untracked files or unreachable history.

## Respond

1. Stop publishing artifacts, opening reviews or distributing output
   from the affected work. Record only sanitized scope/rule/location,
   time and affected environment in a restricted incident record.
   Do not copy suspicious strings, private filenames or matching lines.
2. Determine through authorized restricted review whether the finding
   represents a true exposure, public non-sensitive metadata, or unknown
   content. Uncertain material remains suspected exposure. Prohibited
   environment files/values and unreviewed binary material are blockers.
3. For suspected or confirmed exposure use the authorized credential
   owner's incident process to revoke/rotate the affected credential
   outside the repository and assess related access or artifacts. Do
   not log into any service with the discovered material. Remove
   accidental confidential content from prospective repository files
   using the permitted workflow; keep actual secret values out of source,
   reports, fixtures and documentation. If the finding is in committed
   history, changing the current file cannot clear historical exposure.
   Stop and escalate for an authorized history-response decision rather
   than rewriting history or attempting to push.
4. If restricted review establishes a genuine inert false positive,
   correct misleading documentation or non-sensitive content where
   appropriate. The existing scoped exception mechanism is for independently
   reviewed non-secret material only (see the
   [allowlist](../../config/secret-scan-allowlist.json)); no new exception
   is authorized by this runbook. Never loosen the scanner, mark a real
   credential as synthetic or hide a finding.
5. For read errors or invalid policy metadata, repair the environment
   through the authorized workflow. Rerun the same checker against
   the same approved base, then the full verification pipeline. The
   [synthetic gate tests](../../scripts/security-scan.synthetic.test.mjs)
   cover failure paths without real credentials.

A passing scan is not proof of absence, nor does it close an incident
or authorize release. Track unresolved findings in the
[incident template](incident-template.md); incident ownership is
TODO(Q06), independent F13 review and Q05 privacy obligations remain
open.
