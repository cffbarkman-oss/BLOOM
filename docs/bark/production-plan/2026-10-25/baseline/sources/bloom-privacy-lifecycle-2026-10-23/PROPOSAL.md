# Bloom privacy retention and deletion comparison

23 October 2026. Planning recommendation awaiting owner selection. The owner agrees with the consolidated social specification and requests this comparison. Existing audience, private-wallet association, recording consent, user-control and independent progression decisions remain approved. No records, accounts, keys, services or product settings are changed by this work.

## What is already decided

Preserve the [social specification](../bloom-social-specification-2026-10-23/SOCIAL-SPECIFICATION.md): profile-linked trade/follow broadcasts off by default; private account-wallet links; distinct public-chain observation; audience checks across originals and derived surfaces; no private-data feed personalization without permission; user-approved publication; recording off by default with separate AI-processing consent; ability to delete under an applicable policy; complete performance accounting rather than selective removal of losses. Encryption implementation and retention schedules were explicitly unresolved.

## Three packages

| Option | Private conversations and communities | Main tradeoff |
|---|---|---|
| 1 Cloud-managed privacy | Encryption in transit and storage, strict audience/staff controls; Bloom systems can process authorized conversation content for search, recovery, moderation and enabled AI | Simpler integrated history/features, but content is accessible to the service under those controls; do not label it end-to-end encrypted |
| 2 Private conversations plus managed communities, recommended | End-to-end encrypted direct/friends group conversations and private calls; clearly labelled server-accessible community spaces; explicit cloud AI and recording boundaries; purpose-specific retention | Stronger conversational privacy while keeping the approved community/research experience; needs distinct key, recovery and processing flows |
| 3 End-to-end encryption across all private spaces | Extend the encrypted design to holder/private project/member communities, with authorized AI/recording endpoints only when deliberately admitted | Greater content confidentiality from intermediaries, but substantial group key management, search, multi-device and access-change work before those features qualify |

Public posts remain public under all options. All options need a valid data-processing basis, minimized access and a deletion policy; none permits blanket indefinite retention or hidden model training. Option 2 is recommended as the product architecture target. If it cannot be qualified, surface the concrete tradeoff rather than silently deliver Option 1 under an encrypted label. No provider or protocol has been selected.

## Option 2 encryption and processing boundary

End-to-end encryption means ordinary delivery servers do not possess the content-decryption capability; it does not hide all metadata or protect content from its recipients. The [IETF MLS standard](https://www.rfc-editor.org/rfc/rfc9420.html) specifies mechanisms for encrypted group messaging and is a candidate reference, not a reviewed Bloom integration. Do not invent a proprietary protocol.

Target end-to-end encryption for DMs, friends/group-direct conversations and their private calls. A member-created community or holder/rank channel is instead a managed, audience-restricted space unless separately designated and qualified as encrypted. Its room header must explain that Bloom can process content for the enabled community services. A private audience label must not imply end-to-end encryption. Moderator access is scoped to their area; administrators do not gain unrestricted browsing of private DMs.

Search of encrypted conversation content occurs on authorized endpoints or another explicitly qualified privacy-preserving method. Multi-device history requires authenticated device enrollment and user-controlled key distribution. Key changes, lost devices and group-member removal need tested recovery and future-message protection. Account/wallet recovery does not automatically decrypt old conversations. Optional encrypted history backup must not give ordinary support a master key. Explain any unrecoverable-history outcome before enrollment; never ask for keys in support chat. Current device copies and previously received content cannot be cryptographically recalled by removing a member.

Reports can deliberately submit selected message/context evidence to a restricted review case; that report copy is then subject to its own retention policy. This is different from routinely decrypting every conversation. Do not assert a reported screenshot alone proves authenticity. Preserve the existing human review and appeal rules.

Public and managed-community calls/broadcasts use the qualified provider's security and access controls. An encrypted private call can add an authorized recorder/AI participant only through a disclosed consent transition. Such an endpoint can read what it processes; encryption against the relay does not make its cloud processing invisible to the provider. LiveKit documents encrypted media/data separately from readable signaling and key-distribution responsibilities; this establishes a feasible class of architecture, not Bloom readiness. [LiveKit encryption documentation](https://docs.livekit.io/transport/encryption/).

## Private AI and the routing experiment

Private AI conversations are confidential cloud processing, not automatically end-to-end encrypted against Bloom or the selected model provider. Tell users what context is used and what kind of provider processing occurs. Requesting portfolio analysis can authorize the disclosed scoped task; do not create a fresh confirmation for every ordinary turn inside that scope. Adding a shared private conversation, audio participant or materially broader data source requires its appropriate processing authorization. An entire chat/call AI helper needs participant-visible disclosure and applicable permissions rather than a hidden bot.

Propose no use of private messages, portfolios, recordings or assistant content for Bloom or provider model training at launch. Require appropriate contractual and technical controls; a later optional research donation would be a separate proposal. Free and paid users receive the same privacy floor. Do not train on public content merely because it is publicly viewable; rights and lawful purpose still need assessment.

Route by data class as well as quality, price and plan entitlement. Only qualified providers/endpoints may receive the relevant private data. Minimize/redact irrelevant identifiers, never send wallet signing secrets or recovery material, and apply the same restrictions to tools, retrieval, evaluations, traces and subprocessors. Thirty-plus candidate models do not mean every model is permitted to receive every user's private data. No automatic fallback to an unqualified endpoint. Explicitly identify unavailable service rather than silently weakening privacy.

Stored history, user-managed memory, private retrieval indexes and tool/action audit records are distinct. Deleting chat text also removes eligible derivatives and prevents future retrieval, but does not delete a separately justified trading-authorization record or reverse a transaction. Temporary chat means no saved conversational history or personalization memory; disclose any necessary short-lived provider/security processing. Do not call it zero retention until the complete endpoint/tool path is verified.

The deferred broad model experiment remains at the approved integrated-workflow stage. Add privacy/retention qualification to its provider eligibility checklist; this proposal does not run it, purchase accounts or make provider claims. [EDPB Opinion 28/2024](https://www.edpb.europa.eu/system/files/2024-12/edpb_opinion_202428_ai-models_en.pdf) explains why model anonymity and lawful processing cannot simply be presumed. The no-private-training rule here is a proposed Bloom policy.

## Proposed retention schedule

These are initial product/engineering targets for approval and qualification, not legal retention periods or measured service guarantees. The [Irish Data Protection Commission](https://dataprotection.ie/en/faqs/responsibilities-data-controllers/how-long-should-personal-data-be-held-meet-obligations-imposed-gdpr) explains that GDPR does not assign universal periods by data type; necessity, purpose and applicable obligations determine the schedule. A stricter applicable deadline or valid erasure requirement prevails.

| Data class | Proposed default | Deletion or extension rule |
|---|---|---|
| Published Bloops, theses and user-selected persistent community history | Available for the ongoing published-content purpose until removed, with periodic necessity review | User deletion removes normal access promptly; a minimal tombstone may preserve conversation structure without retaining the deleted body |
| DMs and direct-group history | Authorized users retain their encrypted history until deletion or a clearly chosen expiry setting | Distinguish delete-for-me from delete-for-everyone; server-held copies and app-controlled clients follow the declared scope, without a promise to erase recipient exports |
| Undelivered message relay queue | At most 30 days | Remove delivered relay copies when no longer needed; optional encrypted history/backup has a separately visible purpose and lifecycle |
| Private AI conversation history | 90 days by default | Users can delete sooner or deliberately save selected conversations; saving remains subject to necessity/rights, not permanent provider logging |
| Temporary AI sessions | No saved chat or memory | Provider processing/log limits must be qualified and disclosed; avoid transcript payloads in routine diagnostics |
| Optional recordings and replays | Recording off; when enabled, 30-day default availability | Host can explicitly archive within disclosed storage entitlements and participant-authorized use; review continued purpose and remove when no longer justified |
| Ordinary diagnostic logs | 30 days | Avoid raw messages, prompts, financial payloads and secrets; non-personal aggregate metrics can have their own schedule |
| Minimal security/access audit logs | 90 days | Longer only for a documented, necessary incident/obligation, with restricted access and scheduled review |
| Routine resolved moderation/appeal evidence | Up to 180 days after closure if necessary | Delete sooner if purpose ends; longer sanctions, reconsideration rights or claims need a case-specific minimal evidence schedule and periodic review, not a whole-account archive |
| Financial, permission, competition and progression records | Purpose/jurisdiction-specific schedule to qualify | Keep the minimum supporting a continuing service, valid obligation or claim; no universal seven-year period, all-content exception or perpetual public record is selected |

Retain user-saved content for its ongoing purpose, not merely because storage is cheap. Review dormant-account data without introducing the disallowed ordinary rank-point decay. Valid permanent Diamond means no loss/relegation-based revocation; it does not create a legal duty to retain identifiable data after account erasure forever. Any retained qualification record needs a continuing justified basis. Do not promise a deleted account can always be reconstructed.

Routine evidence retention is a ceiling candidate, not an entitlement to retain all reports for 180 days. Long-term role restrictions have existing reconsideration rules; preserve a minimal justified decision/evidence record for those rights where applicable. Record purpose, access, review date and deletion trigger for every extension. Criticism, embarrassment or a desire to improve AI are not retention exceptions. Pseudonymous identifiers, hashes and wallet addresses are not automatically anonymous.

## What deletion does

Offer clear delete-for-me, delete-my-message-for-everyone, retract/delete-publication, delete-AI-history/memory, close-account and export actions. They have different effects. Message deletion on connected Bloom-controlled surfaces should propagate to attachments, quotes/previews containing the removed material, caches and search/AI indexes. Preserve other people's independent comments where appropriate without republishing the removed body. Source X removals follow applicable source rights; Bloom cannot erase the original X post.

Proposed ordinary self-service targets: revoke normal visibility/access promptly when deletion is accepted; purge eligible active stores, caches, indexes and derivatives as soon as practicable and within seven days; expire residual disaster-recovery backup copies within 30 days. These are service targets to validate, not a legal grace period or a reason to wait. Provider obligations must match the actual policy, with any necessary exception visible before promising deletion completion.

Keep inaccessible backup copies beyond normal use until expiry; they must not feed analytics, staff search or AI. On restoration, replay deletion restrictions before restored data can become accessible. A deletion receipt identifies completed surfaces, pending systems and any limited justified retained records. The [ICO backup guidance](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/individual-rights/right-to-erasure/) supports transparent handling and putting residual backups beyond use. It is UK-specific guidance currently flagged for review, not a global clearance or approval of these proposed numbers.

E2EE message removal is not a remote-erasure guarantee for someone else's device, screenshot or export. Explain the boundary and still remove controlled copies where required. Public blockchain transactions cannot be removed by deleting the Bloom account; private Bloom identity links remain separately subject to deletion and lawful processing rules. Distinguish transaction records from private association and avoid re-creating deleted private links through later indexing.

## Edits, retractions and accurate results

Keep edited markers for Bloops. Recommend prior Bloop text is not publicly exposed by default; retain only the short internal deletion/correction lifecycle or a specific justified evidence copy. Material thesis versions remain visible to the same authorized audience while the thesis remains published, so changing a target after an outcome cannot silently manufacture a correct prediction. Retraction/deletion removes the eligible body/attachments and replaces them with a minimal marker where justified, rather than promising perpetual publication.

Users may stop publishing a profile's performance, subject to clearly disclosed active-event/provider obligations. They cannot keep an otherwise verified complete record while deleting only losing trades. Offer removal/restriction of the overall public presentation rather than an inaccurate filtered certification. On account deletion, minimize identifying details in eligible historical event results where possible and retain only justified evidence; do not assume a renamed participant is anonymous if wallets or other links remain. Deletion does not confiscate funds or undo fair outcomes. Actual legal requests need individualized assessment, not an automatic refusal because a competition occurred.

## Account closure and owner-controlled assets

Verify the account owner proportionately without demanding unrelated identity documents by default. Offer an export with third-party/private material handled appropriately; a useful user export should not require access to someone else's secrets or a paid subscription. Account closure and wallet control are separate.

Show outstanding assets, liabilities, standing orders, delegates, positions, pending transfers and group responsibilities. Explain pause-new-exposure, cancel orders, revoke authority, close positions and withdraw as separate actions under the approved permission model. Do not silently liquidate assets or pretend revocation cancels already-broadcast transactions. Do not destroy the sole means of user wallet control before a qualified exit/recovery path or explicit informed disposition. Revoked authority cannot still sign under an emergency exception.

Social/profile deletion should not wait indefinitely for a financial position or group handover to finish. Remove unrelated social data while a minimal restricted operational/required record is resolved. A documented closure workflow can retain only what is necessary for that remaining task; it does not justify keeping the entire chat history. Preserve applicable maintenance only while expressly authorized, with its endpoint and revocation consequences visible. Offer group transfer or the established continuity/read-only handling; never assign ownership to an unwilling person or require continued public membership.

## Retention exceptions and legal qualification

An exception must identify the actual record, purpose, lawful basis, access owner, review/expiry trigger and applicable region. Keep it separate from ordinary product use and notify the user unless lawfully restricted. End the hold when the basis ends. Legal holds do not make retained private content available for model training, marketing, public reputation attacks or unrelated staff browsing.

The [European Commission's rights guidance](https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/dealing-requests-individuals_en) describes erasure rights, limited exceptions and generally a one-month response requirement without undue delay. That response timetable is not permission to retain everything for a month or a universal financial-record duration. EU/UK findings here are a planning baseline; Bloom's entity, products, regions, children/age eligibility, cross-border transfers and provider contracts require qualified review before real-user operation. No blanket legal-compliance conclusion is made.

## Qualification and next decision

Before promising the policy, verify provider/subprocessor contracts, actual key access, multi-device and recovery behavior, encrypted backups, report submission, member removal, cloud AI boundaries, recording consent, deletion of derivatives and restored backups, limited evidence access, closure with outstanding positions and lawful response handling. Demonstrate these on synthetic data first under a separately bounded implementation/test authorization. No existing real data is deleted or exported here.

If Option 2 is selected, the next consequential comparison is project-representative and holder verification: what proves authority/control, which forms of holdings qualify, and how access remains current without exposing balances. Preserve existing public-hub freedom and the distinction between proof of control and proof of legitimacy. Provider and numerical retention qualification can proceed as planned work rather than restarting the social governance discussion.

This pack is saved locally with checksums. Earlier source files stay unchanged. It is not committed or remotely backed up; no paid services, external messages, implementation or AstraSol changes occurred.
