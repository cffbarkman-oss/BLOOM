# Documentation sync and checkout preparation — Stage A

Owner authorization: “Authorize documentation sync and checkout preparation”.

## Concrete scope

Preserve the complete 152-file local product-direction tree under `docs/product-decisions/2026-10-21/`, including research evidence, existing offline calculation sources/results, first-build package and implementation preflight. These are planning/evidence artifacts; no application code is added. Source and existing local mirror matched byte-for-byte before sync. Existing package manifests passed verification.

Base: PR #6 head `bc5b78ff3dfe05310fe07b6fa82f98e83c4e1d07`, tree `cdb7cd9d4cb7d2e9bcb46b053b974d82d7385761`. PR #5 and #6 were verified open, draft and unmerged before preparation. A new dependent draft targets `docs/bloom-owner-direction-2026-10-19`; no ancestor branch update or merge is authorized.

Existing-file changes are confined to dated notices in AGENTS.md and CLAUDE.md, plus an append-only DECISIONS.md entry. [Current owner direction](OWNER_DIRECTION_2026-10-23.md) maps superseded statements and preserves unresolved choices. `DOCUMENTATION_SYNC_MANIFEST_2026-10-23.sha256` lists every added/changed file except itself, with repository-relative paths. Original 152 planning files remain byte-identical; historical package manifests remain intact.

## Checkout result at preparation

Native Git's noninteractive repository read returned HTTP 403 on 23 October 2026. GitHub connector access is separate and succeeded for repository reads. The proposed `/Users/charlesbarkman/Documents/Codex/BLOOM-build` path did not exist. No checkout was created, no authentication material was accessed or altered, and no workaround was attempted. GitHub Desktop is installed; its normal account/repository authentication can be repaired by the owner before retrying the authorized clone.

This document describes preparation evidence. The completion receipt is saved separately after remote commit/PR verification so it can name the resulting commit without a self-referential hash. Do not treat this snapshot as a continuously refreshed access check.

## Boundaries and next gates

No implementation, dependency installation, service startup, spending, merge, deployment or other-chat messaging. AstraSol, CONTROL and the held Bloom - WORKING task remain untouched. Prepare the isolated checkout only after authentication succeeds; then verify origin, exact head, clean status and preservation of the existing planning folder. Stage B setup and Stage C implementation remain separate, unapproved execution steps.
