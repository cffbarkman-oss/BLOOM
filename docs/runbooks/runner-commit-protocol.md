# Runner-owned commit protocol

The runner owns the prompt commit. Keep the worktree and the runner's committed
tree independently verifiable; do not try to predict the commit's hash or cite
its parent as the commit introducing a new change. The former
`r2-rebase(status)` metadata commits are no longer needed.

## Before the runner commit

Scope exceptions after S99 require an authorization file supplied independently
by the runner, before applying the candidate change. Keep this file outside
the candidate's writable worktree and pass its absolute path as
`BARK_COMMIT_SCOPE_AUTHORIZATION_FILE` to pre- and post-commit checks. The
file is JSON with `version: 1` and an `allow` array; each grant has the
same exact `prompt`, `path`, and either `reason` (Sol) or `auditId`
(Astra) as the candidate declaration, plus `parent`: the full object ID
of the runner-selected single parent commit. The candidate declaration
does not include `parent`. The runner supplies only exact prompt-assigned
files; no wildcard entries, duplicate grants, abbreviated refs, or
synthetic authorization manifest. Empty/missing input grants no new
exceptions. Keep the manifest with independent runner verification evidence
and supply its historic grants on subsequent checks against that range;
never generate it from candidate approvals. CI needs the same independently
provisioned manifest when checking new exceptions. The three pre-S99
historical assignments use the immutable runner-accepted snapshot instead.
The separately commit-bound protected-region approval remains mandatory;
neither manifest nor approval alone authorizes a protected edit.

This gate trusts the verifier executable, runner environment and manifest
provisioning. A verification environment that simply runs untrusted
candidate tooling must still apply the runner's independent scope control.

1. Write the numbered handoff with its actual prompt identity, explicit
   `Date: YYYY-MM-DD`, verification totals and one recorded disposition.
   For Astra, use `Disposition: <result> — <reason>` and record blockers and
   decisions explicitly. An optional `Gate: <gate>` handoff declaration must
   match the runner's Gate trailer.
2. For an authorized protected change, use the literal `self` in the new
   [protected-change row](../audit/protected-changes.md), with its actual new
   digest and pending independent review. An audit disposition in WAVE2-STATUS
   can also use `self` when the cited finding file changed in that worktree.
   The gates validate the introducing change; the literal is not a waiver or
   an approval. Do not rewrite existing approval or history rows.
3. Regenerate the registers (and any other affected generated files using
   their respective scripts):

   ```sh
   node scripts/handoff-index.mjs --write
   node scripts/frontier-status.mjs --write
   node scripts/audit-status.mjs --write
   ```

   A new runner handoff is shown as `pending runner commit`. The frontier
   register's Result and Gate are unknown until the runner trailer exists
   (an explicit expected Gate can be displayed). The handoff's disposition
   remains visible. Adding another prompt handoff matures the previous
   pending row to its actual commit evidence, irrespective of prompt order
   or whether the next prompt is Sol or Astra.
4. Verify the offline registers and full workspace, after the runner has
   refreshed the base reference if needed:

   ```sh
   node scripts/handoff-index.mjs --check
   node scripts/frontier-status.mjs --check
   node scripts/check-protected.mjs
   node scripts/audit-status.mjs --check
   npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
   ```

## After the runner commit

The runner records the prompt trailer, recorded Result trailer and (for
Astra) Gate trailer in its one prompt commit. Re-run the same checks against
the committed tree **without regenerating the registers first**. Only the
row for a prompt whose latest commit is HEAD and whose handoff was introduced
by HEAD can retain the exact pre-commit pending representation. The checks
also accept the exact row with the actual hash and committed trailer data.
The frontier checker still validates trailer presence, syntax and agreement
with the handoff. Stale unrelated rows, altered dispositions and arbitrary
commit references are rejected.

The next prompt's regeneration records the preceding real commit evidence.
If an unrelated housekeeping commit advances HEAD without introducing a new
handoff, regenerate against that later HEAD before checking its registers;
the previous pending exception is deliberately no longer available.
The `self` cells in audit/protected source registers stay literal, resolving
to their exact row-introducing changes even after HEAD advances.

For offline regression coverage, run:

```sh
node --test scripts/handoff-index.test.mjs scripts/frontier-status.synthetic.test.mjs scripts/check-protected.synthetic.test.mjs scripts/audit-status.test.mjs
```

These tests create isolated synthetic Git repositories, not commits in this
repository. The same suites are covered by the documentation and frontier
status selftest gates in `npm run check`. No Git remote, network, funds, keys,
chain access or live qualification evidence are required.
