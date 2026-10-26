# N48 / PS03-A — bounded reload proof review

Accept the finite observations in exact proof candidate `2ab260664395718599920249ba24351b988001e2`, actual source base `6b73a25eba4725bad6de9d7cbecbb7e495f0c753`. No material source/evidence/claim error found. This is evidence acceptance only: no runtime correction or durable command-recovery acceptance. Existing N46 finite acceptance and its expressly tab-local pending-request limit remain unchanged.

The retained single ordinary control and single fault distinguish two different outcomes:

- Acknowledged revoke: safe UI/backend version4 are revoked before and after actual reload. The last-request retry disappears on reload.
- Lost revoke ACK: the real backend reaches version6/revoked while the same document honestly retains version5/unlocked as last verified, marks the action unresolved, enables exact retry and blocks fresh mutations. Actual reload replaces the document, and the initial verified GET restores the **complete correct actor-safe version6 projection**, including revoked session and history. The new document has no prior tab-local request, no unresolved marker and no exact retry; fresh controls are enabled. This is not an incorrect reloaded state or a false successful action ACK.

The exact original request survives in the external driver and backend replay journal, not in the reloaded application's closure. The externally submitted exact retry is duplicate/current and preserves the full safe projection/history. It does not demonstrate UI request recovery. Thus the observed remaining gap is browser continuity of exact-command identity and its unresolved history/retry route across document replacement; it is not loss of all backend provenance, a revocation bypass or a duplicate mutation. No new application mutation was tested after reload.

Reviewed the entire new proof driver, report, audit, raw result and source delta. The driver lets the real revoke finish and captures its200 response externally, then rejects the application's fetch promise. It uses actual Chromium Page.reload and waits for a new-global witness to disappear, also asserting the old request global is absent. No substituted successful body is used. The source confirms N46 lastRequests/unresolved/version maps are closure-local, startup performs the existing safe GET and the request adapter verifies the safe actor-bound projection. All seven runtime pins are byte-identical to accepted N46 ca57ca50, and Git diff contains only the eight new proof/report files. Old N46 artifacts/runtime are unchanged.

Actual read-only checks in a disposable exact snapshot:

```text
node phase-a/launchpad/overnight/wallet-response-evaluation/reload/audit.mjs
node .../reviews/n48-proof-independent.mjs /tmp/bark-n48-proof-review
```

Both pass. Own audit checks six retained artifact hashes/lengths, seven source pins against actual base and accepted N46, exact proof-only delta, raw before/after projection equality and versions, original acceptance and external duplicate with the existing unchanged wallet response verifier, plus rejection for a wrong request ID. Thirty retained requests are on one literal loopback origin; browser/console/blocked arrays are empty. Source inspection began11:26:15, recorded run11:26:55.591–11:26:57.385; completion is42.385 seconds after inspection started, within the initial four-minute proof bound and original window. Driver finally closes browser/server and removes the temporary journal; retained cleanup status agrees. The review did not rerun the browser or start a second campaign.

Both retained PNGs were inspected. Before reload, the last-verified/action-unreconciled notice and unlocked prior session are visible with disabled mutation controls. After reload, the notice is gone, retry is disabled, the safe projection explicitly shows session2 revoked, and the ordinary fictional loaded message makes no claim of receiving the missing ACK. These are scrolled desktop captures; they are not full-page, physical-device, participant or privacy acceptance.

Preserving this proof and deferring implementation is consistent with the coordinator's explicit no-runtime-fix decision and the remaining validation time before11:43:19 UTC. The existing offline authorization is not treated as absent. A future change requires a concrete bounded command-recovery contract, storage/privacy/corruption/staleness/actor controls and independent acceptance; work after this window needs a new bounded authorization. No browser persistence mechanism or backend lookup architecture is selected here, and no requirement for a particular architecture is demonstrated by this proof.

No new model/projection/journal/server/shared verifier, signing, funds, provider, install, agent, resource setting or model/speed change occurred. Effective inherited model/effort/speed remains unobservable. Durable browser exact-request recovery, broader studies, real wallet authority, authentication/security and production operation remain unqualified. Own script/raw audits and SHA receipt are preserved alongside this report; reviewer and disposable trees are clean after recording evidence.
