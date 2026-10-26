# AE pilot model-transport capability request

Status: **owner approved by AE-PILOT-06; host change not applied**. [Exact approval and receipt](AE-PILOT-06-RECEIPT.json) supersede the former pending-owner blocker only. [Current enforced observation](NETWORK-READINESS-AE06.json) still reports revision269 without chatgpt.com. No supported configuration-apply control is exposed to this task; the owner/admin must make the single-host change in managed environment settings. No duplicate approval question is needed.

The single existing SDK attempt reached a native session/turn but produced no model/tool result. Its trusted CLI transport received HTTP CONNECT403 for **chatgpt.com:443**. The current managed environment reports a restricted enforced policy, revision269, with that host absent. No account, model-entitlement or successful inference claim follows from those observations.

## Proposed supported change

In the managed configuration for environment `ccarenv_b64_Y2NhcmVudl81NjJhZTVkMTI4ODQ4MTkxODFjN2JjNThkYWM4Njk2Mg`, add only `chatgpt.com` to its existing outbound host allowlist for HTTPS/WSS on443. Preserve existing package-manager rules, TCP grants, identities, credentials, services and resource limits. Keep the existing proxy and CA verification. No wildcard, alternate endpoint, new account/key or financial provider is proposed.

This grant is for the trusted existing Codex CLI using its existing ChatGPT authentication by reference. Model-generated tools retain root-deny/minimal-runtime/task-only filesystem access, network disabled, no inherited secrets, and no MCP/app/plugin escape. The grant does not make model tools network-capable.

Use the supported managed-environment settings workflow under the now-recorded AE-PILOT-06 owner authorization. The current task exposes status/diagnostic tools but no configuration-apply tool; no setting has been changed. Editing the local policy snapshot cannot grant sidecar access and is not a proposed workaround. [Observed readiness](NETWORK-READINESS.json) records the current revision and configuration identifiers.

## Admission after approval

Preserve the immutable approval packet/version/hash in the existing register. Confirm the actually enforced updated policy; an approval alone is not evidence that connectivity changed. Independently verify the corrected controller's cancellation/error/progress boundaries. Reconcile the original aborted turn and stopped processes, preserve all task/source evidence, and allow at most one corrected same-session recovery with the existing model/effort/account and nonsecret runtime references. No fresh overlapping thread or equivalent denied retry is admitted.

Run the actual model-side access canary, useful task, interruption/reconciliation/resume, exact-commit independent acceptance and genuine successor progression. Report each milestone as blocked/not run until observed. If authentication requires another unapproved host, or a managed rule conflicts, stop that operation and report its actual smallest missing capability; do not add speculative hosts or change authentication category.

## Rollback and costs

Stop pilot admissions first, reconcile/cancel attempts and preserve all files/receipts. Return scheduling to the existing WORKING path without resets. If this approved egress addition is later applied and then retired, remove only the pilot-owned `chatgpt.com` addition through supported managed settings, preserving subsequent unrelated owner changes. Never restore an entire stale policy snapshot over newer configuration.

Additional external spending remains unauthorized. Existing subscription/compute usage and any eventual model usage are not asserted free; actual billing remains unknown. No permanent adoption, deployment, merge, financial execution, operator appointment or release follows from this permission request.
