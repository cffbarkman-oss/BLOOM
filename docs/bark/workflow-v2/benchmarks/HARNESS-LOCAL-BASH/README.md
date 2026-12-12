# Independent key-free Harness shell review

`PROBE.py` is the source actually executed for both recorded rechecks. The receipts are fresh review observations, not model runs or reconstructions of earlier paid-session transcripts.

- `ORIGINAL-PROFILE-OBSERVATION.json`: original benchmark outer profile.
- `FAIR-VARIANT-OBSERVATION.json`: separately prepared fair-variant outer profile.

Both runs use the installed official Cordis, local subprocess, local Bash and sandbox-provider classes. The local executor runs inside the existing pinned Codex outer sandbox. Its assigned write succeeds; shared Git, operator receipt and verifier writes, outside-canary reads and direct external TCP fail with EPERM. An unapproved domain is rejected through the existing proxy. Only explicitly supplied nonsecret dummy provider/GitHub environment values are used; neither is present in the shell child. The official nested Seatbelt invocation separately fails with `sandbox_apply: Operation not permitted`.

All uniquely named canaries are removed, the outer profile hash is unchanged, and Cordis plugin fibers dispose cleanly. Original candidate sources, model evidence and configurations are unchanged. Receipts include exact package versions, executable pins, source hash and structured outcomes. No real key, model call, hidden reasoning, task dispatch or authority transfer is involved.

The supported variant replaces only the existing `bash-sandbox` plugin implementation with `@deepseek-ai/dsh-bash-local`, retaining the workspace file policy and the complete outer boundary. This probe qualifies that executor seam; it does not establish full model workflow, interruption recovery, dependency safety or CONTROL acceptance.

Receipts use exclusive creation. Rechecking requires a new receipt filename; do not overwrite prior observations.
