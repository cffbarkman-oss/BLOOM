# Fictional notification privacy study

A separate local S37/disclosure study using fixed fictional events and the accepted synthetic journal. No real user, account, address, wallet, device notification, email, provider, monitoring service, trade or financial transition exists here. The actor/scenario selector is **not authentication** and does not establish production access control.

```sh
node --test phase-a/launchpad/overnight/notification-study/model.test.mjs phase-a/launchpad/overnight/notification-study/server.test.mjs
node phase-a/launchpad/overnight/notification-study/server.mjs --directory /absolute/path/to/synthetic-study-directory
node phase-a/launchpad/overnight/notification-study/browser-check.mjs
```

The CLI binds literal loopback and stops after 30 minutes. Only an explicit local directory holds synthetic state. The journal fails closed on damaged/uncertain state; it is never silently replaced. The browser runner creates and removes its own test directory/profile and closes both server lifecycles in `finally`. Add `--capture` only to update this study's separate screenshot/receipt files.

## Fixed walkthrough

1. As Mira, opt into a buy category. As Scenario, record and queue the confirmed fictional buy: source broadcasting is initially off, so no item is eligible.
2. As Rowan, explicitly enable the intended source audience. As Scenario, queue the same event; as Mira, manually recheck/deliver. A pending trade or unsigned intent can never use that path.
3. Queue a sell while both gates permit it, then revoke source disclosure before delivery. The queue is suppressed, and current rendering redacts earlier content. Current recipient preferences and membership are checked again too.
4. Supply the higher transfer-correction revision. Existing delivered history is explicitly corrected and marked unread within the study, without external re-delivery; older/repeated revisions cannot regress it.
5. Supply a member notice, then mark the supplied membership evidence stale. Ineligible visitors receive neither private payload nor a diagnostic revealing that notice. “Current” is only a fixture state, not a production proof threshold.
6. Mute Rowan's optional social items and supply own-account recovery. That private attention record survives; simulated external delivery still needs its separate opt-in.
7. Select an explicit public-address fixture watch with profile broadcasting off. It does not infer a private profile link. A later opt-out/redaction retains the fact of previous simulated external output and does not claim recall.

## Source and projection boundaries

Authority comes from S37 in `SCREEN-STATE-DEVICE-MAP.md`, the Notifications and disclosure matrix / Privacy and authorization invariants in `SOCIAL-SPECIFICATION.md`, and audience checks in `SOCIAL-LAUNCHPAD-AND-LIFECYCLE.md`. Later launchpad sequencing remains controlling. This bounded study does not activate the wider social platform or change default product permissions.

Source permission, current audience and independent recipient category preference gate queueing. They are checked again at delivery and rendering. Source trade broadcasts start off. Buy/sell choices are separate. Optional mute never erases an owner's private recovery/status record. External opt-in is a distinct local simulation flag; no OS/service API is called. Public-address evidence carries no profile association.

The HTTP server returns only actor-scoped safe projections, not raw journal records. Sensitive synthetic canaries/amount fields stay server-side. No raw export endpoint exists. Private content withdrawn from an already known item becomes a generic tombstone; a never-eligible actor gets no item or per-source suppression explanation. Generic own-preference explanations identify requirements without revealing private events. A stale notification never grants content access. The fixed scenario console intentionally lists fictional ingress options; selecting it is a local test role, not production authority.

Known event IDs/revisions deduplicate independently of journal request IDs. Reordered older input cannot roll classification backward. Exact request retries return current projection, preventing old acknowledgment state from regressing the UI. Corrections retain delivery history and make changed classification explicit; they do not fabricate a completed trade or recall simulated external output. All deliveries are manual, with no timing promise or background worker.

Literal loopback Host, same-origin action requests, per-run fixture token, actor/body binding, strict fields, 16-KiB JSON bodies, credentials rejection, CSP and static allowlisting reuse the admitted local harness pattern. These are prototype boundaries, not production authentication/security acceptance.

21 Node checks and 11 actual Chromium groups cover model gates, safe API projections, restart/read-state preservation, exact/stale retries, corrupt-journal fail-closed behavior, native keyboard/AX, held response controls and narrow mobile. Three captures are in [the gallery](previews/index.html); `EVIDENCE.json` records exact sources/results. Native devices, assistive technology, cross-device synchronization, real delivery/retention, operational coverage and independent acceptance remain unqualified.
