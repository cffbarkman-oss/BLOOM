# Bark Phase-A synthetic experiment

Pinned authority and start receipt: [checkpoint record](../docs/bark/phase-a/2026-10-25/README.md). This is not the application release or a resumption of the paused Mac scaffold.

## Reproduce locally

Requirements: existing Node 24, Python 3, Git and (for browser checks) `/usr/bin/chromium`. The only project-local package is TypeScript **5.9.3**, Apache-2.0, registry integrity pinned in package-lock.json; reviewed as a compiler with no production runtime dependency. Install hooks are disabled. No global/toolchain installation or paid service is required.

```sh
cd phase-a
npm ci --ignore-scripts --no-audit --no-fund
python3 tools/handoff_check.py
npm run verify:sources
npm test
node tools/browser-check.mjs
```

The last command starts a temporary loopback-only server and an isolated headless browser, captures the six study previews and stops both. It is a bounded test, not background infrastructure. The independent resume test interrupts one process after a synthetic reservation, then restores it in a separate process and verifies one receipt. Nothing is dispatched automatically afterward.

To inspect the study manually, build with `npm run build`, then serve `public/` temporarily on loopback using an existing static server. Stop it after review. Never expose this experiment as a user-facing financial service.

## Boundaries

The synthetic contract uses integer base-unit strings, actor/account/mode checks, exact reservation costs, immutable intent identity and explicit receipt states. It has no signer, provider endpoint, credential, real user, market engine or production persistence. Browser state is deliberately local and user-modifiable; this is not authenticated backend isolation or financial security certification. The 1,000 TEST balance, 100 TEST reservation and 0.01 TEST synthetic cost are experiment inputs, not approved account defaults, fee schedules or league capital.

`policies/exact-policy.json` preserves source values, including original historical pending flags. `policies/decision-evidence.json` supplies specific later approvals, original message hashes, provisional status and supersessions. These values are fixtures, not active live permissions or commercial entitlements. No source alternative becomes approved just because it was archived. The full history remains in the three immutable repository archives; the fixture subset does not replace it.

The comparison surface studies three workspace patterns through a common TypeScript kernel. It does not execute three upstream applications or benchmark their comparative performance. The production React/native-mobile candidates are retained; this browser harness selects no replacement platform. See [comparison and remaining gates](../docs/bark/phase-a/2026-10-25/COMPARISON-AND-REUSE.md).

All original docs, historical reviews, visual assets and workflow remain unchanged. Commits use `[skip ci]` to avoid initiating billed hosted checks; local results are reported separately. No CI pass is claimed by that skip. No merge, deployment, live integration, Phase B–F or further spending is authorized.
