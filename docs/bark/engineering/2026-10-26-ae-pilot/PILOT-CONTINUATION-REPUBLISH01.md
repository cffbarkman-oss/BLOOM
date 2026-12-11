# Pilot-only continuation after environment Republish

This is a continuation checkpoint, **not a new task dispatch or migration**. WORKING's product owners/worktrees remain active in the current environment.

The owner reports adding chatgpt.com and Republish. [Fresh enforced observation](NETWORK-READINESS-REPUBLISH01.json), **20:18:27 UTC**, still shows:
- environment `ccarenv_b64_Y2NhcmVudl81NjJhZTVkMTI4ODQ4MTkxODFjN2JjNThkYWM4Njk2Mg`;
- current/enforced revision **269**, restricted mode;
- source configuration `55e74bec-a0bb-4057-9c17-1a93062c2062~cecfg_6ad5e3deaab4819688287dd0f0387133`;
- source version `55e74bec-a0bb-4057-9c17-1a93062c2062~cecfgver_6ad5e844097881968513ee40c7c97b94`;
- no explicit additional hosts, and chatgpt.com absent from effective egress.

No supported apply/rebind/new-environment continuation control is exposed to this task. An approval question is already resolved; the missing action is a **supported pilot-only continuation task bound to the republished environment configuration**. According to the supplied current lifecycle guide, existing tasks retain state and new tasks use the republished setup. Do not move or restart the main WORKING product task to test this.

## Exact handoff for the owner/admin

Create or open a supported **pilot-only** continuation against the republished configuration, retaining the same existing account/model/resources and private BLOOM source. It continues canonical AE01–AE05 and AE-T01/AE-T02; it must not create another product queue or concurrent pilot writer. Bind source to this checkpoint's commit and the immutable approval receipts, not moving main.

Before any actual dispatch:
1. Read AE-PILOT-01 through06 receipts, AE-NET-CONFIG-01 and AE-NET-REPUBLISH-01. Verify source hashes. Optimization tasks AE06/AE07 and permanent adoption remain inactive.
2. Verify that the new bound environment actually enforces the updated chatgpt.com HTTPS/WSS443 permission. Capture source configuration/version and enforced revision. Keep worker tools network-disabled and all other exclusions unchanged. No wildcard or all-public-internet access.
3. Preserve the current owner and acquire exactly one pilot writer through the existing trusted coordinator. No second controller or overlapping resume. The current original attempt is terminal; the journal remains reconciling, not completed.
4. Use the preserved private journal backup only through an approved private artifact transfer. Validate its SHA256 and restore using the existing `Store.restore` into an explicitly empty owned state directory. Restore alone grants no dispatch and no verified auth.
5. Use existing host-managed ChatGPT authentication by reference and verify availability through the supported CLI. **Do not copy credentials/configuration/auth stores** from this VM. If that same-account capability is unavailable, report the exact host dependency rather than adding an account/key/provider.
6. Reconcile session `01a17975-04f8-7da0-a885-797fd44c57cc`, turn `01a17975-114f-7072-99da-623de339c943`, prior terminal processes, outbox state and source work before one controlled recovery. Native execution must use the accepted shared control at `998af6b96fec3109c7fb8fd276836a6f02bda4b8`, review `acedc98a865d3f342d42bb41696e18c344bd9526`.
7. The current versioned `model-runner.mjs` is **preparation-only and fails closed on start/resume**. It has not been relabelled an executable recovered native path. Once the actual host capability is available, freeze/check/review the minimum trusted native invocation wiring using the accepted shared event/cancellation/identity/closure logic before actual dispatch. Do not bypass that guard or return to the archived defective controller.
8. Verify actual model-side canaries and useful task output, then interruption with useful work preserved, reconciliation/resume, duplicate suppression, exact-source independent acceptance and genuinely eligible successor progression. Use current admitted source requirements; do not manufacture work or repeat accepted campaigns. Preserve real IDs/usage and failure evidence. A transport connection alone passes none of these milestones.

## Preserved state

[Journal preservation receipt](JOURNAL-PRESERVATION-REPUBLISH01.json) records a **53,248-byte private local SQLite backup**, SHA256 `77d8a2708cb5b307c062167784d3b9459e7d38245e0d37bc4096bdcc925e0fc0`, schema1/generation2, with a quiescent nonblocking writer-lock check. Original database/WAL/lock hashes were unchanged. No writer generation was incremented, no restore or transfer occurred, and no credential/config/environment file was copied.

Backup location, accessible only in this current execution workspace:
`/workspace/BARK-ae-pilot/engineering/ae-pilot/control/continuation/republish-01/attempts-backup.sqlite`

The binary remains private local state, outside Git. Its metadata/hash receipt and all source/review evidence are version controlled. This is not a claim that a future task can automatically read the current workspace, or that a private transfer mechanism is exposed here.

Keep the independently authorized product work running here. No model retry, environment migration, new owner/controller, credentials transfer, host policy edit, spending, financial action, merge or deployment was performed by this checkpoint.

