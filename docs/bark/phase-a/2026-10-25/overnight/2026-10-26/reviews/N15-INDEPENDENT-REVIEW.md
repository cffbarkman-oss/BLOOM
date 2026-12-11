# N15 independent review

Accepted only as fictional local notification privacy/preference study at correction `18dd087ff4ce404a7674a70124fb603134df9191` over original `83e8743d08a8311fbe3714677fe89096279da1a5`. The P2 actor-load context finding is closed. No remaining material findings. Read/tested exact disposable `/tmp/bark-n15-review` and `/tmp/bark-n15-fixed`; root/actor worktrees unchanged. Configuration inherited unchanged; effective model/effort/speed unobservable.

## Finding and closure

Original HTTP 503 during source→visitor selection changed label/hash to visitor while preserving source's private recovery and source controls; real server visitor projection was empty. Exact reproduction/finding and old output remain frozen in `368f7daf828b421e0e5dce84d0af0d5b9749f1dc`. The byte-unchanged original script (`251905ba70c9613b857688210e41460002485188d2829ebdd54284e5094b14e0`) was rerun against final source. Its raw final output correctly shows selected/hash/projected actor all source. Its legacy oracle hardcodes that a visitor switch must finish, so it still exits 1 for the now-valid rollback. This is preserved as `N15-ACTOR-FINAL-LEGACY-ORACLE.json`; it is not reported as a passing test.

The independent closure script verifies the permitted invariant instead: on 503, fetch rejection, invalid JSON, malformed 200, wrong actor, relabelled private source, or stale version, actor/hash/projection remain consistently the prior source and no private content is presented under visitor. A held valid visitor response keeps the old selected actor disabled until it commits actor/hash/view together and removes source controls/private recovery. All seven error variants and held valid commit pass. Read projection contract, transactional commit, generation fence and action-response binding source directly.

## Actual verification

- Original 21 Node and 11 actual Chromium groups passed, but did not detect the actor-load defect.
- Final `node --test phase-a/launchpad/overnight/notification-study/*.test.mjs`: 24/24 pass; final browser runner: 13 actual Chromium groups pass.
- `node docs/bark/phase-a/2026-10-25/overnight/2026-10-26/reviews/n15-independent.mjs /tmp/bark-n15-fixed`: eight independent groups pass. Seventy-two source/audience/category/mute combinations cover queue, delivery and render revocation with all four actor projections. Membership current/stale/absent, private own recovery through mute versus separate external opt-in, public-address evidence without private identity, correction/unread/read stability and repeated/reordered revisions pass.
- Real concurrent identical requests append once; distinct same-version requests accept one/reject one. Lost successful preference response retries exactly through actual UI and changes no journal bytes. Twelve transport/raw-export/actor-body controls preserve persisted state. Real restart preserves all four projections. Browser traffic remains literal loopback, with no exceptions; profiles/listeners/journals cleaned up.
- Eight original source/reuse hashes and lengths match recorded base Git objects; all 16 historical owned-file pins match original frozen Git objects. Five current correction-source and five preserved-file hashes match. Shared journal and model remain unchanged. All three original PNGs visually inspected, zero green pixels; correction preserves their exact bytes and historical receipt.

Source S37/disclosure/audience lifecycle was inspected: source broadcasting initially off, per-category recipient choice, current access rechecked, pending/unsigned never completed trade, private attention separate, no external recall claim. Only safe projections leave HTTP; the fixed scenario role is explicitly fictional, never authentication. No raw export/SDK/provider/OS notification, financial transition, budget, signing, real identity or real data is introduced.

This does not qualify production auth/privacy/security, delivery/retention/synchronization, real notifications, native devices/assistive technology, participant/locale gates, staffing or full platform. No installs, vendor programs, external network, inference, configuration change or spend.

Independent script SHA256 `351edf0551f24a5bbfdbb8e3299db183c691129dbd3f3268ac13d59f61355bd2`; result `1b2107561e9fa58704bd36333bc687e0d5c1895b0b57398a07570ef761c0a8a8`. Closure script `048c8aec2469d8cb511afdf4ba922a3a1e80e80736c44c09c588e4e2f37153c2`; closure result `7138b57eeb92e2f34dc5e47b78bc4dcd7b317833a05d732301b26f2fa4f1f596`. Actual outputs accompany the report; timings confer no performance award.
