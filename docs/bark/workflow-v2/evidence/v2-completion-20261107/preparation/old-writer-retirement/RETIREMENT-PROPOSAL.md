# Bark legacy-writer retirement — proposal, no access changes

Prepared 7 November 2026 for the temporary migration operator. This is a new reviewable proposal, not an owner approval, effective fence, cutover event or merge authorization. No access, process, task, lease, journal, repository or connection was changed to prepare it.

The original WORKING and SDK chats are not required actors in the thirteen-implementor architecture. Their verified exports support continued construction. Missing chat access does not prove their host stopped, and a written freeze alone does not disable a credential or an old entrypoint. Retire the old authority through independently checked controls, preserve its history, and keep original execution state historical.

## 1. Evidence and preserved authority

| Item | Verified record and limit |
|---|---|
| WORKING history/state | Export `6718032159bb00547d43d1223a2b5a1bc5f9e800`; independently restored 112 worktrees, 199 refs, 1,275 commits and 17,635 objects. Original shallow boundary preserved; this is not a complete conversation transcript. |
| Actual SDK destination | Export `629959bf7710d2f08ca64f46596b4ff872a6120d`; 53,248-byte generation-4 logical backup, SHA256 `8ae2b5994f467d07c2d69f95a84883e9e931ce4fa9117b6ae3ab9be98b4b5fc9`. Native-v1 cancelled/fence3, native-v2 failed/fence4; two outbox effects acknowledged; four reservations retained. Source generation2 is not a replacement. |
| Old authority freeze | Commit `e6aa8577b324064b38ec5bb60e336e125ecf2680`, 18 original files verified. Effective `2026-10-29T16:09:20.494295Z`: no old admission, scheduling, dispatch, integration, product commits, merges or releases. Not consumed by old entrypoints; not a daemon fence. |
| Historical Mac consoles | Two exact owner-approved consoles were closed previously and 109 source entries stayed unchanged. That finite receipt must not be refreshed by querying or signalling historical PIDs. |
| Current inaccessible host | Durable-host chat access unavailable; latest WORKING read-only request delivery unknown, SDK refresh not sent. Do not resend an uncertain request automatically or infer shutdown from a missing host. |
| Approved target | PROMPTS plans; ordinary implementors deliver uncommitted changes; CONTROL exclusively accepts/integrates after qualified transfer; owner retains reserved decisions and manual dispatch. V2 remains inactive. |

Source files and their current hashes are listed in `SOURCE-MANIFEST.json`. No export or historical journal needs to be rebuilt or initialized for this proposal.

## 2. Identify the actual credential route before revocation

| Identity or route | Evidence | Proposed treatment |
|---|---|---|
| GitHub owner `cffbarkman-oss`, ID312189392 | Same identity can appear behind multiple tokens/apps. Identity alone does not identify scopes or the old host. | Keep human account and review ability unchanged. No owner logout, account removal or account-wide token rotation. |
| CONTROL App5541072, `bark-control-cffbarkman-oss`, installation176882537 | Installed only on private `cffbarkman-oss/BLOOM`, repository1400582760. Contents/Issues/PR write; Actions/Checks/Metadata read. | Preserve installation, six grants, encrypted key store and typed interfaces. No Administration or other grants added. |
| Cursor installation176323579 | Saved GitHub UI explicitly says Cursor, all current/future repositories, multiple write grants, Administration read. | Not established as the old Codex WORKING/SDK route. Do not suspend/uninstall it as a guessed retirement measure. Separate owner decision if its BLOOM route also needs closure. |
| Installation166980896 | Current GitHub connector lists it for `cffbarkman-oss`, all repositories; returned metadata does not identify app name or grants. | Read its GitHub settings and bind its consumers first. It may serve the current knowledge connector as well as historical Codex; either relationship is unproven. No removal yet. |
| Restricted Grok Core/Research profiles | Prior bounded tests qualify Core read-only and Research file/ref writes; broad `cursor-github` signed out. Tokens expire25March2027 by owner choice. | Preserve both profiles and expiries. Shared host secrets and reconnection remain stated limitations. No repeat negative probes or credential rotation. |
| OAuth, PAT, SSH/deploy key or cached legacy route | No complete current inventory from the inaccessible durable host. | Inspect only grant/identity/repository/expiry metadata through owner-authorized settings or provider evidence; never inspect secret values. Unknown routes stay explicit. |

The next read-only preparation is an exact access inventory: app name/slug, app ID, installation ID, current repository selection, permissions, account, and confirmed clients for166980896 and every route capable of old Bark writes. Check installation and user authorization separately. A same-name account or a signed-out connector is insufficient to bind a legacy credential.

## 3. Preferred retirement change: remove BLOOM from a confirmed legacy-only installation

This is the smallest direct credential change **after** the actual legacy route is identified. The review packet must name the app/installation and preserve its exact before-state. Its target is repository1400582760 only.

1. Independently qualify current GitHub knowledge reads and CONTROL reads through routes that will remain available. Do not create another app, identity or credential automatically.
2. Ask the owner to approve the exact app/installation, repository difference, shared-client impact and rollback. Their instruction requires approval before any access change.
3. If the installation already selects repositories, remove only BLOOM and save. Preserve every other selected repository ID and all other permissions. A GitHub App installation token loses the removed repository's access. [GitHub's app/OAuth comparison](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps).
4. If it grants all repositories, stopping BLOOM requires changing to an explicit selected set. Enumerate the current set first. Preserving all currently selected other repositories ends the all-repositories grant for future owner repositories. GitHub nevertheless automatically grants an installed app access to repositories that the app itself creates, even in selected mode. State both the changed future-repository behavior and this exception in the owner decision; selected mode is not proof that no future grant can arise. Do not silently change unrelated project access or suspend the whole installation.
5. If the route also supplies current PROMPTS/migration reads, stop before changing it. Present a separate least-privilege read replacement decision or explain the interruption. Do not trade continued authoritative knowledge access for an unqualified retirement claim.
6. If the route is a shared OAuth token/classic PAT rather than an installation, do not invent a per-repository exclusion. Show the real broader revocation effect and get a separate owner decision. Removing repository access from one installation does not rule out independent OAuth/PAT/deploy-key routes.

Owner navigation, only after approval: GitHub Settings → Applications → Installed GitHub Apps → the **confirmed** app → Configure → Repository access → the approved exact selected set → Save. Installation changes can affect all repositories served by that installation. Suspension/uninstall is a broader action and is not included. [GitHub's installation instructions](https://docs.github.com/en/apps/using-github-apps/reviewing-and-modifying-installed-github-apps).

Rollback is a separately approved access change: restore the captured selection/grants. Restoring a legacy route can re-enable stale writers, so quiesce/fence V2 first, retain post-change operations, inspect uncertain effects and do not replay work. Revocation cannot recover undocumented work created after the preserved snapshot; retain that gap.

## 4. Optional BLOOM-only source-ref fence while old-host access is unavailable

The exact two candidate payloads in `REF-FENCE-CANDIDATES.json` add repository-local branch/tag rulesets. They are **not installed** and require independent review, plan availability, current identity/rule verification and owner approval. They add no app or credentials.

- Branch ruleset: all branches, restrict creation/update/deletion, only CONTROL App5541072 may bypass this new fence. Use the **app ID**, not installation176882537. Disable the fetch-and-merge exception. This allows the existing typed CONTROL publication path to create branches.
- Tag ruleset: all tags, restrict creation/update/deletion, no bypass actors. No release or tag operation is needed for migration. Any future release requires its own approved change.
- Preserve existing main/integration protections and their required review/CI gates. Only this new ref-restriction fence receives CONTROL bypass; do not give CONTROL bypass of reviews, stale-approval dismissal, last-push approval, CI or conversation resolution. Rulesets layer with existing branch protection. [Rule layering](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets).

These restrictions prevent matching ref writes by actors outside the bypass list while the rules remain active. They also block the owner's direct source pushes and other automation; the owner can still review PRs. Confirm existing CI requires no source writes before approval. This is a new permission/control effect on BLOOM even though no credential is replaced. [Available rules](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets).

**Limits:** this fence does not remove any token, stop a local process, revoke data read access, prohibit Issue/PR mutations or disable Actions/other administration. A credential authorized to change repository administration may remove the fence; its absence must be established before treating this as effective legacy exclusion. Objects may still be uploaded without moving refs. It does not solve the merge API's lack of an atomic target-base pin. Therefore this is source-ref containment, not a substitute for identifying and retiring all relevant old routes or reconciling effects.

The current CONTROL App lacks Administration write, and must keep lacking it. Owner performs any approved rule change through existing GitHub settings; no new admin credential is created. Confirm private-repository ruleset availability on the existing plan without upgrading or spending. [Rules API and permission requirements](https://docs.github.com/en/rest/repos/rules).

Rollback: disable only the newly created rulesets by captured ID, leaving existing protections intact, after separate owner approval and renewed writer exclusion. Preserve their full readback/history. Prefer disabling to deleting; removing this fence reopens ref writes and does not resume development automatically.

## 5. Provider/host retirement when an authenticated administrative route is available

Do not create a new cloud task or revive a source journal just to reach the old chats. If the provider exposes the existing host/task, inspect its stable ID, project binding and state first. Preserve config, logs, pending effects and any post-snapshot work. The original chat UI is one possible evidence route, not a prerequisite.

Submit a separate exact owner decision for any provider access revocation, service disablement, process interruption or host shutdown. Scope it to the verified Bark legacy environment or identified Bark entrypoint. Checkpoint healthy work before a targeted stop; verify process identity/start/cwd and children at execution time, never by historical PID alone. Retain host storage and exports. Do not delete the host, unregister unrelated environments, use broad process kills or disable account-wide services.

Retire only old admission/restart/scheduler entrypoints that are actually found, preserving their configuration and receipts. An unavailable original host with a verified GitHub-side credential exclusion can support a bounded retirement assessment; it does not certify host termination or the absence of later unpublished files. If a provider offers only a shared destructive control, leave it unchanged and present the blast radius to the owner.

## 6. Lease, uncertain-effect and late-result treatment

Prepare one new retirement/admission generation in the authoritative V2 task system **without activating it**. Bind it to the original freeze/export commits, actual SDKgeneration4 evidence, accepted runtime and future independently approved effective transfer event. Do not overwrite old generations, lease IDs, task IDs, ACKs or operation IDs.

- Import historical records for inspection only; no old queue, scheduler or Store initialization.
- Keep CP-C03 author ownership and correction, CP-C04's unverified execution, CP-R01's original-candidate review and SDK relinquishment/ACK history explicit. No replacement writer merely because the old chat is absent or a lease is old.
- Continue rejecting legacy V2 queue submissions at the V3 CONTROL intake. Bind all new handoffs to one current Issue, owner/reservation, exact base/specification/scope and generation; original CP/PS identifiers remain provenance.
- Any newly recovered old file/result or possible post-freeze operation enters quarantine with source identity, original bytes/hash, operation/lease/generation and observed receipt. It cannot silently update a task, reopen a writer or enter an accepted baseline.
- Reconcile each uncertain network write once against current GitHub state. Preserve the unknown WORKING message delivery; no automatic resend. Preserve acknowledged SDK outbox effects; no replay.
- Cancel/supersede a legacy reservation only through a separately reviewed authority record. A proposed retirement epoch is not itself the effective transfer event.

## 7. Required verification and acceptance

No probes were run for this plan. Prepare deterministic local qualification independently; perform a real negative/write probe only under a new bounded owner-approved operation specifying caller, exact route, base, nonexisting branch, one attempt and evidence handling.

Before any approved access change, record current refs, PR state, complete effective rules, selected repository/grant sets, current clients and pending Actions/auto-merge routes. Reference pins at this proposal's checkpoint: main `a1eb2d0dbc6944dc354e11ae6f0d1438ecc1097f`; integration `c244949cb062e4c7956a6a8fa7dca19c0331742b`; PR23 head `66c74986f062c0413c253a3419eb6ade6e5bb864`, tree `700a98f3d08f195011ca7e843930eb57f9707114`, owner review5813257180. These are captured checkpoint pins, not substitutes for live preflight.

After a repository-removal change:

1. Read settings back independently: confirmed installation no longer grants BLOOM, all approved other repository IDs/grants unchanged, CONTROL176882537 still BLOOM-only. Record the exact save result and time; inspect current effective routes rather than token expiry alone.
2. Verify surviving CONTROL and authorized Core read paths using fixed immutable reads. Do not expose keys or mint a general-purpose admin token.
3. If the old caller can be reached safely, one bounded authentication/read-denial check through that exact old route can demonstrate lost BLOOM access. A private-repository404 needs a positive read through a surviving route to distinguish repository absence. If unreachable, report `OLD_CALLER_NEGATIVE_TEST_NOT_OBSERVED` and preserve GitHub installation evidence; do not fabricate a live negative test.
4. If the old caller can still read BLOOM, investigate independent credentials; do not retry a write. A separately approved single empty-ref denial test may be warranted only when reads are intentionally retained. If it unexpectedly creates a ref, stop, preserve it and fail the boundary; no automatic deletion or retry.

After a ref-fence change, independently read both new active rulesets and effective rules, confirm CONTROLApp5541072 alone bypasses the branch fence and nobody bypasses the tag fence, and re-read existing CI/review protections unchanged. Qualification must cover excluded caller branch creation/update/deletion denial and surviving CONTROL capability through explicit reviewed harmless operations; no main mutation, release or force-push. If a denied caller cannot be tested or its admin grants are unknown, the corresponding condition stays partial/blocked.

Finally reconcile current refs/PRs/effects after the exclusion window, the seven writer routes (owner; CONTROLApp/operator; old WORKING; SDK; native/local workers; Grok/Cursor; Actions/auto-merge), known legacy reservations and quarantined results. Missing chat access cannot be converted into `quiescent=true`. No merge helper contract is weakened. PR23 merge, pilot dispatch, new credentials, production release, CONTROL transfer and V2 activation each retain their existing separate gates.

## 8. Owner decision required later

**Recommended order:** finish read-only route identification; approve the smallest confirmed BLOOM-only credential exclusion; add the optional ref fence if its protections, resource plan and callers can be qualified; retire Bark host entrypoints when accessible; reconcile effects and record a reviewed transfer event only after all mandatory acceptance conditions pass.

Do not ask the owner to approve an unspecified installation today. The exact credential-change packet must fill `confirmed_legacy_route`, complete before/after repository IDs, shared-client consequences, rollback and qualification operation. The optional two-ruleset proposal is concrete but must still be checked against live settings and independently reviewed before asking for approval. No guessed app suspension or account-wide revocation is a default.

Until those conditions pass, report: **preservation verified; old authority frozen; continued V2 construction authorized; technical legacy retirement partly verified/blocked on route evidence; thirteen-worker qualification and activation assessed separately.**
