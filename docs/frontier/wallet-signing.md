# Wallet and embedded-wallet signing flows

## 1. Goal and scope

F9 supplies the authorization boundary between a prepared financial action and an external signer. It covers wallet discovery and connection, proof of wallet control, login and session lifecycle, transaction review, scoped one-use signing requests, verification of the signed result, submission handoff, recovery, independent exit, and the design (not unconditional activation) of delegated signing. F9 depends directly on prompt 07 and Q02. Its release gate is G8: threat model, independent external security review, and devnet-only integration qualification before any funded use. Code written, tests passing, independent review and production-ready are separate statuses.

- [DECIDED] No Bark custody of user keys or unilateral authority to redirect their funds. Authentication, a wallet connection, a subscription, a support case, a draft permission, and a quote consent are distinct from permission to move money. Every effect must have explicit authorization. Never ingest, generate, store, display, transmit or log a user's private key, mnemonic, key share or recovery credential in Bark-controlled code, tests, servers, analytics or support tooling. Signing occurs in the user's external wallet or a separately approved user-controlled embedded signing boundary.
- [DECIDED] Solana first; all monetary integers and counters used for authorization are bigint base units, explicitly denominated; round conservatively and preserve fractions. Missing evidence is unknown, never zero or safe. Confirmed progress is not finalized settlement. Paper/demo/live/event accounts are isolated. Devnet, localnet, LiteSVM and simulation first; absolutely no mainnet signing, mainnet send or real funds without separate explicit owner approval. A provider advertising mainnet capability is a procurement requirement from `docs/embedded-wallets.md`, not authorization to use it.
- [PREFERRED] Proposed design: capability-based wallet host; external wallet with interactive approval of exact bytes first; embedded wallet as an optional equivalent signer; user-verifiable exit before deposit; no default delegated permission. These are recommendations, **OPEN** under Q02, not a selected provider or owner-approved UX.
- [IDEA] Provider-enforced, narrowly scoped delegated signing for separately approved use cases. Implement the policy model and deny-by-default fakes, not a general signing service. Approval of unattended execution, limits and guarantees is **OPEN** (Q02).
- [UNDECIDED] Q02 sign-in method, supported wallet host/device matrix, embedded provider and recovery. Q08 production repository, datastore, host and stack; Q05 eligibility/privacy review. The full vision file is not in the supplied prompt directory or this checkout; no additional owner decisions are inferred (**OPEN**, O1).

Out of scope: authoritative fees/quote calculations (F3), venue layouts and final-fill/transaction construction (F2/F6), on-chain reconciliation and migration (F4/F8), claims entitlement/payment rules (F5/F10), MEV policy (F11), full UI design (F12), legal conclusions (F14), cross-chain wallets, importing user seeds into Bark, server-controlled user wallets, arbitrary transaction signing, fee sponsorship/relayer custody, durable-nonce transaction signing and a new on-chain delegation program. The document specifies mandatory review content and UX state contract for F12, not screens or visual design. A wallet connection can be read-only even when F3/F4/F6 are still denied. No new money-moving capability is conferred by this document.

## 2. Blocking questions and options

### Q02 — Sign-in, wallet host, embedded provider, independent exit and recovery (hard for F9)

The choices below are packages of architecture decisions, not certification that a vendor satisfies them. All options require independent per-transaction review, and recovery cannot silently upgrade an account's permissions.

| Option | Sign-in and wallet control | Benefits | Costs and risks |
|---|---|---|---|
| A. External wallet first | Wallet proof + Bark session; user explicitly selects an external browser/mobile/hardware wallet; separate read-only login possible | No embedded-wallet signing vendor or vendor signature meter; smallest Bark custody surface; user manages own independent exit | Wallet install, mobile handoff and lost credentials; no seamless unattended orders; support/testing across devices |
| B. External and user-owned embedded | Same Bark session model; provider authentication (passkey preferred) plus wallet proof; per-action prompt; vendor export/recovery outside Bark | Easier onboarding without abandoning external wallets; vendor recovery | Commercial dependency, availability, identity-link takeover, key export exposure, need to demonstrate Bark cannot sign or hold up exit |
| C. B plus independently constrained delegation | Separately opt in after fresh proof, user-controlled revocation and a proven provider/on-chain enforcement boundary | Potential conditional or frequent trading without repeated modal prompts | Materially larger authority and racing/replay surface; provider rule coverage may not match Solana instructions; recurring signing cost; re-review and separate owner release required |
| D. Bark-managed signing/custodial account | Backend holds or can use unrestricted signer, including where a vendor stores the bytes | Simplest centralized operation | Rejected: effective custody even without exposed key bytes; loss, fraud, recovery and compliance risks; violates hard requirements |

**OPEN (O2, Q02 recommendation):** prefer A for the first non-funded qualification, keep B optional behind a provider-independent port, evaluate C only after B and a separate threat model. D is not eligible. Wallet connection alone is not login; login alone is not authorization. Prefer Wallet Standard native sign-in when supported; a separately labelled challenge signed as a message is a possible fallback. If neither is supported, use a separately authenticated read/draft account with no wallet-control proof or signing eligibility until an approved proof method exists. Never use a transfer or a transaction as proof of login. Do not select a wallet automatically because its name matches a preference.

Recovery choices within A/B/C: (1) external wallet-native recovery with Bark account re-link after independent wallet proof; (2) user-controlled passkey with a separately enrolled recovery factor, including a tested provider-direct exit; (3) email/social recovery through provider, with explicit mailbox/identity-provider takeover risk and risk-based step-up; (4) recovery requiring Bark staff approval or Bark-held backup keys — rejected. **OPEN (O3):** recommend (1) for A and (2) for B, allow (3) only with explicit owner/security/counsel decision and user-visible risk; define timeouts, step-up factors, loss-of-all-factors behavior, retention and notification policy. A provider outage cannot be hidden as a guaranteed recovery. A lost wallet key is not restored by relinking an account.

### Q02 procurement — custody boundary and cost

`@bark/embedded` (`packages/embedded/src/providers.ts`) has existing pure criteria functions and records: `ProviderProfile`, `Assessment`, `REQUIREMENTS`, `assess`, `chooseProvider`. The repository's deterministic ranking (`self` > `enclave` > `mpc` > `custodial`) is a preference heuristic, not evidence of security. Pass the hard requirements (non-custodial, user export, Solana, recovery) with evidence first. A policy engine is optional for explicit interactive signatures, mandatory for any delegated signer; merely advertising one is insufficient. The actual authority graph, not the custody label, determines eligibility.

| Custody option | Principal risk and qualification |
|---|---|
| External self-controlled wallet (A) | Bark cannot recover the key or guarantee user backups. Prove selected-address ownership, device support, signature-only return and exit via independent wallet. No Bark-operated wallet infrastructure. |
| User-owned enclave/key-splitting service (e.g. Privy, Turnkey) (B) | Trust the service's implementation, user authentication, enclave and updates. Inspect owner/admin/quorum/policy/export/recovery principals; prove neither Bark service nor support nor a compromised app credential alone can sign, change owners/policy or export. |
| User-owned distributed MPC service (e.g. Dynamic, Para) (B) | Trust threshold/share distribution, coordination, recovery and implementation; fewer single-party raw-key exposure points is not proof of exclusive user control. Prove the same authority constraints and recovery/exit without Bark intervention. |
| Any vendor setup with Bark-controlled root, recovery quorum or broad API signing permission (D) | Ineligible even if marketing uses “non-custodial”. No workaround through service wallets, shared keys or omnibus accounts. |

Vendor disclosures checked 2026-12-03; these are service/policy statements, not independent attestations. See sources in §8 and SDK restrictions in §3. **OPEN (O4):** actual Solana support on devnet for the intended client, exact signed-message return, exit without Bark account or active Bark subscription, recovery under outage, provider roles, policy enforceability, commercial contract, availability and latency, and licence-qualified dependencies. No vendor qualifies solely from documentation. Specifically exercise user-controlled export in the vendor's own isolated UI with Bark absent (Bark receives only public address and result of re-proof), and demonstrate a user can access ordinary wallet assets from an independent compatible wallet. Do not equate export of a recovery phrase with automatic access to an identical Solana account: verify derivation/address compatibility without receiving the secret. A protocol-locked asset is not made withdrawable by changing a wallet.

`docs/embedded-wallet-cost.md` and `packages/embedded/src/cost.ts` contain a 2026-11-19 comparison, not a contract. Update the planning comparison without silently promoting its `number`/`Infinity` fields or historical rates to authoritative inputs. Use the current official pricing pages (P1–P4, §8). Published pricing is commercial service pricing, not the SDK licence. Count signing *requests* (including login/step-up where metered, failed attempts, multiple signers, retries and batch expansion according to each contract), active users under vendor-specific definitions, wallet count, volume, API calls, peak request rate, ancillary recovery/egress and enterprise support. Costs are **OPEN** until actual workload and terms are established.

Illustration only: 1,000 billable active traders × 20 single-signature requests/day × 30 days = 600,000 requests. No other users, volume, retries or service add-ons are assumed in this arithmetic; it is not a forecast or an invoice. Use exact rationals in USD, convert to integer cents at the end with ceiling for a budget. `N` = measured/signature-meter count, `M` = vendor-defined active users; `max(0,N−allowance)` is billable quantity where applicable. Unknown allowances/rates/definition return unknown, not zero. Current published examples:

| Vendor and source | Public price basis checked 2026-12-03 | Illustrative monthly component at N=600,000, M=1,000 |
|---|---|---|
| Privy (P1) | Core $299, up to 2,500 MAU; developer signature allowance 50,000; FAQ PAYG base $2,000, $0.01 per excess signature, $0.05 per MAU beyond 10,000; $1M volume threshold; negotiated signature rate advertised as low as $0.001 | Excess signatures = 550,000; public PAYG components $2,000 + 550,000/100 = $7,500; **OPEN** whether base replaces/adds to tier and any volume charges (if additive $7,799). Old ~$850 estimate using enterprise-floor rate is not a public PAYG quote. |
| Turnkey (P2) | PAYG 25 free signatures then $0.10; up to 1,000 free wallets. Pro $99/mo minimum, $0.05/signature; up to 2,000 free wallets. Enterprise advertises $0.0015/signature as low end | PAYG signature component (600,000−25)/10 = $59,997.50; Pro signature-only component 600,000/20 = $30,000 before any minimum/add-ons (**OPEN** Pro base/allowance mechanics); enterprise floor × N = $900, not a contracted rate. |
| Para (P3) | MAU free tier up to 1,200; REST ceiling 30 requests/min; Starter $200/mo includes 2,500 MAU, then $0.06 per additional MAU | Free tier MAU component $0; **OPEN** signing/API throughput quotas, features, contract. Starter MAU component $200. 600,000 / (30×24×60) = 125/9 requests/min on average if one call per signature, not peak load. No assumption that free tier can actually carry that load. |
| Dynamic (P4, redirected to Fireblocks) | Growth $249/mo to 5,000 MAU, $0.05/additional MAU; rate limits; delegated access/enterprise coverage must be qualified | Growth MAU component $249; **OPEN** transaction/feature/rate/enterprise terms at this throughput. Supersedes old “not published” cell, not a vendor selection. |

Also compare a low-frequency profile (e.g. N=M=1,000: one proof or signature per active user), peak signing and export/recovery load, and higher-intensity profiles including failed transactions. Measure p50/p95 request latency, user prompts/timeouts, availability, billable requests per successful action, rate-limits and recovery outcomes with synthetic/devnet traffic before estimating cost. Do not optimize cost by removing user consent or broadening delegation. Vendor switching cost includes re-proving ownership, preserving ledger/receipt associations, policy revocation, user-facing exit and possible user-initiated transfers. **OPEN (O5):** owner/procurement choose vendor and cost ceiling on signed terms after measurement; no purchase or vendor commitment now. If no candidate passes, ship no embedded signing.

### Q08 — Canonical repository, host and durable session/effect storage (hard before Core merge)

| Option | Trade-off |
|---|---|
| A. Existing bark-recon interfaces, in-memory fake | Fast offline verification; process-local only, loses revocations and reservations on restart. Never authorize funded or unattended sends. |
| B. ACID relational datastore via approved service, explicit transactions/unique constraints | Durable conditional update of challenge, consent, grant and effect reservations; migration/backup/privacy overhead and application-layer authorization still required. |
| C. Strongly consistent transactional key/value store plus append-only journal | Possible atomic CAS and recovery with partition/namespace care; more complexity for cross-record caps and consistency; must prove equivalent behavior. |

**OPEN (O6, Q08 recommendation):** B for durable authority and accounting unless owner demonstrates C meets the same invariants. A for fakes only. No choice of host, database driver, framework, import into Bark Core or production integration is authorized. Build ports, synthetic state machine and store contract tests first.

### Q05 — Eligibility, privacy and recovery support (F14 release prerequisite)

Options: (1) disable effectful use pending counsel-approved eligibility, terms and retention; (2) accept a versioned counsel-approved eligibility matrix and privacy/retention policy as an input, with fresh evidence and step-up for recovery; (3) assume sign-in/chain ownership grants eligibility or use geography/identity guesses — reject. **OPEN (O7, Q05 recommendation):** implement (1) and design hooks for (2). No legal conclusions, sanctions/identity assertions, or wallet-to-person claims from public addresses. Support may never collect credentials or gain spending authority. F14/counsel supplies the policy; Q06 governs support/escalation owners, not signing.

### Adjacent frontier dependencies (not additional F9 product choices)

F9 consumes F3's Q03-approved fee sheet and consent/waterfall, F6's Q01-approved provider binding and verified exact plan, and F4's reconciliation proof. These are hard for real route signing in their respective designs (`fees-and-consent.md`, `meteora-raydium-transactions.md`, `reconciliation.md`); F9 cannot substitute a wallet feature, vendor transaction builder, UI preview or simulated success for them. **OPEN (O8):** F3/F4/F6 owners supply reviewed implementations; until then only blocked/synthetic flows. For Q01/Q03 choices use those documents, not a second incompatible provider/fee decision in F9.

Pre-decision work: normalize capabilities; fixture-only identity/challenge/session/permission and signing envelope schemas; render-independent review projection; fail-closed gates; independent exit/recovery conformance contract; threat model and property/model tests with fakes; licence and procurement evidence. Do not mark F9 implemented until Q02 is answered and the external review passes.

## 3. On-chain programs and official SDKs

No new on-chain Bark program, PDA, account layout, program ID or instruction for login/consent/sessions is specified by F9. Identity and scoped review are off-chain; financial authority still comes from transaction signatures and the invoked programs. Only reviewed F6 routes may be built or decoded; no guessed instruction names, account metas or venue IDs. All facts below were checked 2026-12-03; references S1–S12 in §8.

| Surface | Verified facts relevant to F9 | Design consequence |
|---|---|---|
| Solana transaction runtime, legacy/v0 (S1, S2) | Ed25519 signs the serialized transaction message, not a quote hash. Message commits to instructions, program/account indices, static account ordering/permissions and recent blockhash. Fee payer is first account and first signer; first signature identifies transaction. v0 supports lookup table references, loaded accounts cannot sign. | Bind exact raw message bytes and all resolved keys/roles. Check signature for each required signer at its prescribed index. Login and off-chain consent do not add on-chain spending constraints. Default to legacy; v0 only after verified parser/ALT evidence; refuse all other versions. |
| System Program (S1) | Native SOL transfer debits a signing source and credits the named writable recipient; recipient address alone does not prove control or recoverability. | Verify source/recipient and purpose. No generic system instruction entrypoint or authority change. System Program ID/layout not needed here; use reviewed F6 evidence, not constants added from memory. |
| Compute Budget Program / fees (S3, S4) | For legacy/v0, `SetComputeUnitLimit` and `SetComputeUnitPrice` select requested CU limit and price; priority fee uses requested limit, not measured consumption. Fees can be charged even when execution fails. | Decode only reviewed variants; bind cap, payer, amounts, explicit CU instructions and fee observation. `priorityLamports = ceil(priceMicroLamportsPerCU × limitCU / 1,000,000)` with bigint; use `getFeeForMessage` for exact-message fee rather than assuming a flat signature count/rate. No implied fee defaults. |
| SPL Token Program / Token Extension Program (S5, S6, S7) | `Approve` / `ApproveChecked` set one delegate and allowance on a token account; `ApproveChecked` verifies mint/decimals. `Revoke` removes the delegated allowance. Approval allows transfer or burn within the allowance. Relevant fields are token-account owner, mint, delegate, delegated amount (see official instruction definitions, docs with state/processor links). | This primitive is not a venue/recipient/action/expiry-scoped session grant. No allowance in initial F9, no `Approve`, `SetAuthority`, burn or close as incidental instructions; reject unexpected authority changes. Token-2022 extensions may change semantics; allow only F6-reviewed profiles. Revoke rights and behavior must be tested for the exact deployed version; never treat logout as on-chain revoke. |
| Upgradeable programs (S8) | Loader-v3 programs may change while upgrade authority exists; program executable/data evidence matters beyond program ID. | Pin reviewed route schema, program identity and deployment evidence; changes/missing evidence disable signing. IDL is a decoder contract, not proof of the deployed behavior. |
| RPC (S9–S12) | `getGenesisHash` identifies cluster; `getLatestBlockhash` gives blockhash and last valid block height; `getFeeForMessage` reports fee for serialized message. `simulateTransaction` can skip signature checks on unsigned input and optionally replace blockhash; replacement conflicts with signature verification. `sendTransaction` acceptance does not establish inclusion; statuses/transaction records are separate queries. | Verify devnet/local genesis and expiry at each boundary; simulate exact message with no replacement for review, and signed message with verification before send. No skip-preflight fallback. Reconcile using independent observation and finality. No hard-coded fee number or wall-clock-derived block expiry. |

Use official public source and IDL references in F6 for venue transactions. SPL/Compute Budget/System have official instruction references rather than a required Anchor IDL. Any unsupported account type, missing IDL/decoder, program deployment evidence or version is **OPEN** (O8/O9) and denies signing. No on-chain delegation/session contract is selected. Delegation cannot rely on a bare SPL token allowance, and an embedded vendor accepting arbitrary raw messages is not a scoped policy engine.

### Licence and SDK decision

Stay zero-runtime-dependency in the server/core while Q08/Q02 are unresolved; use the MIT in-repo packages, Node's standard library for public verification after review, and a small independently written host port. Public specification facts may be used without copying vendor code. Wallet Standard compatibility is a protocol, not a permission to install its SDK packages. Registry versions below are observations on 2026-12-03, not semver ranges or a decision to install. Any integration needs pinned package tarball, licence file/notice, lockfile/transitive SBOM/security review, exact version test and owner gate. A non-MIT dependency blocks this task's SDK use; do not treat Apache-2.0 as MIT.

| Package or boundary | Verified version/licence | Use |
|---|---|---|
| `@bark/wallet`, `@bark/embedded`, `@bark/auth`, `@bark/solana`, `@bark/txbuilder`, `@bark/execution`, `@bark/orderentry` | In-checkout `0.1.0`, MIT (package manifests and root LICENSE) | Reuse relevant declarations, public verification/decoders after review; no local seed signer. |
| `@solana/kit` | 8.6.0, MIT (L1) | Candidate cross-check of message parsing and public verification in a separately approved, version-pinned adapter; not necessary to design; no assumed method names. |
| `@solana/web3.js` | 3.2.1, MIT (L2) | Alternative candidate; do not assume older 1.x APIs are available in this version. Prefer one verified SDK if needed, not both. |
| `@solana/wallet-standard-features`, `@wallet-standard/core`, `@solana/wallet-standard-util`, `@solana/wallet-standard-chains` | 1.5.0, 1.1.2, 1.2.0, 1.1.2 respectively; Apache-2.0 each (L3–L6) | Reference published feature contract only. Not approved SDK dependencies. |
| `@solana/wallet-adapter-base`, `@solana/wallet-adapter-react` | 0.9.28, 0.15.40; Apache-2.0 (L7–L8) | Do not install/vendor. **OPEN** (O9) licence decision if the owner explicitly changes the constraint. |

F9 does not import Meteora or Raydium SDKs. In F6 only the permitted MIT Meteora packages `@meteora-ag/cp-amm-sdk` and `@meteora-ag/dynamic-bonding-curve-sdk` may be chosen (version/IDL records in F6); no noncommercial Meteora repositories. Raydium SDK V2 is GPL-3.0 per the frontier inputs: use public docs for protocol understanding and independent implementation where allowed, no vendor/copy or assumed licence exception. F9 must not introduce these dependencies indirectly through a wallet SDK. Any proposed vendor SDK has the same MIT-only requirement (§8 and O9); vendor SDK and hosted service may have different licence and terms.

Candidate embedded SDK inventory (no packages selected, no install). The service descriptions below support threat modeling, not certification:

| Candidate | Verified documentation and limits | SDK metadata checked 2026-12-03; deployment decision |
|---|---|---|
| Privy | V1–V4: describes share/enclave and device/recovery configurations, owner vs additional signer, programmable rules; some checks such as simulation-dependent spending validation occur outside enclave. Require user owner; reject service-owner or recovery bypass. | `@privy-io/react-auth` 3.52.2 and `@privy-io/node` 0.42.0 Apache-2.0 (L9, L10); not permitted. **OPEN** alternative MIT-only boundary or no integration. |
| Turnkey | V5–V8: encrypted key handling in enclave, user suborganization; root quorum can bypass normal policies. Require user-only root, tested independent export. Export does not itself delete the prior wallet. Policy syntax alone cannot prove venue CPI constraints. | `@turnkey/react-wallet-kit` 2.9.0 / `@turnkey/core` 2.15.0 MIT (L11–L12); `@turnkey/sdk-browser` 8.9.0 / `@turnkey/solana` 1.1.52 / `@turnkey/iframe-stamper` 2.11.1 Apache-2.0 (L13–L15); candidate stack cannot be accepted without MIT-only dependency closure. |
| Dynamic | V9–V13: MPC shares and backup/recovery options; some flows deliver recovery share or delegated encrypted share and wallet-specific API credential to developer. Reject these flows under no Bark share custody. Export can be blocked by policy; the docs describe unresolved ALT-loaded accounts and case-insensitive address matching; these are incompatible with assuming exact Solana account matching, so no delegation on those policies without independent verified byte-equality enforcement. Require user-controlled recovery/export and no Bark-controlled share. | `@dynamic-labs/sdk-react-core`, `@dynamic-labs/solana`, `@dynamic-labs/waas-svm`, `@dynamic-labs/embedded-wallet-solana` each 5.23.1 MIT (L16–L19); legacy stack dependency `@dynamic-labs-sdk/client` 1.55.0 lacks verified licence (L20). Current headless candidate pair `@dynamic-labs-sdk/client` and `@dynamic-labs-sdk/solana` 1.59.0 each MIT (L24–L25, V13); blocked pending full audit. |
| Para | V14–V16: describes distributed signing, device vs enclave-held user share, user-held credential and export through separate UI, permission types. Do not accept app-owned wallet/implicit approval semantics. Guest/unclaimed-wallet export restriction requires qualification before provisioning. | `@getpara/react-sdk`, `@getpara/web-sdk`, `@getpara/solana-web3.js-v1-integration` 3.31.0 (L21–L23) licence **OPEN** (metadata/archive lacks verified licence); no installation. |

**OPEN (O9):** no embedded dependency stack yet approved; full transitive licence/notice and version-compatibility audit, no copying even if examples are accessible. Both MIT Solana candidates listed above declare Node >=20.18.0, whereas the prompt baseline permits >=20.11; keep current baseline and no added SDK unless stack/runtime decision explicitly approves a compatible exact version. External wallet host discovery may be clean-room from documented interfaces, not vendor code; exact wallet/OS/device support and supported signature features remain O2. The published Standard permits some wallet transformations; F9 deliberately does not support these (see W1–W7).

## 4. Interfaces and data flow

### 4.1 Existing contracts and ownership

The prompt specs are the source of truth. The build-loop ref inspected with `git show` on 2026-12-03 was `origin/build/recon-goal-loop-2026-12` at `c79a0b4729cd18a2c2c2a146f4b04b2297ca9b43`. Re-diff current handoffs before implementation, especially if F3/F4/F6 are now implemented. Do not copy branches or merge repositories. File names below distinguish existing files from proposed additions.

| Package/file (prompt) | Existing type/interface and F9 boundary |
|---|---|
| `packages/server/src/routes/launchpad/identity.ts` (07) | `IdentityProvider.authenticate(authorization: string \| undefined, now: number): LaunchpadIdentity \| null`; `LaunchpadIdentity extends AccountContext` adds `principalId`, `scopes`. `KeyIdentityProvider` authenticates existing `@bark/auth` key and explicit out-of-band `KeyBinding`. Extend via separate identity/session port; keep legacy method compatibility; API keys never gain signer authority. Adapt HTTP credential extraction if cookie sessions added, not a fictional new method on current interface. |
| `packages/server/src/routes/launchpad/ports.ts`, `http.ts`, `body.ts`, `frontier.ts`, `idempotency.ts`, `view.ts` (07) | `AccountContext {account, beneficiaryId}`, `LaunchpadOptions.identity`; scoped thin routes, mode validates against session/account; `IdempotencyStore.begin/complete` (`started`, `conflict`, `pending`, `completed`), `InMemoryIdempotencyStore` simulation only. `validateFrontierBody` allows quote/beneficiary instruction opaque references; `frontierPending` returns `501 frontier-pending`. `readBody` rejects forbidden secret and signed/raw/serialized transaction field names, including normalized nested/duplicate keys. Preserve strict checks, bounded/closed schemas, redacted views; extend with narrowly scoped opaque-reference endpoints only once reviewed. Pending/unknown -> `409 reconciliation-required`; HTTP idempotency is not the financial nonce store. |
| `packages/api/src/launchpad.ts` (07) | `LaunchpadScope` values `launchpad:read`, `launchpad:draft`, `launchpad:consent`, `launchpad:claim`; `LaunchpadMode`, `LaunchpadAmount`, `LaunchpadEvidence<T>`. Existing key `read/trade/admin` implies none. Explicit additive signing/identity/recovery scopes below, not reuse `trade` or `admin`. Mode always included in account-scoped response; amounts decimal strings, evidence with provenance/coverage. |
| `packages/project/src/types.ts` (01) | `AccountReference` discriminates paper/demo/live and event+eventId; `WalletAssociation`, `Account`, `Creator`, `Evidence<T>`, `Amount`, `Receipt`. Keep stable Bark account/beneficiary IDs, wallet association private by default and evidence-backed. Cluster/environment is extra, not inferred from mode. |
| `packages/quote/src/types.ts`, `hash.ts`, `disclosure.ts`, `stubs.ts`, `interfaces.ts` (03) | `Quote`, `Disclosure`, `Consent`, `ConsentScope`, `AggregateRetryBound`, `AssetAmount`, `FeeWaterfall`, `CostSplit`, `canonicalJson`, `quoteHash`, `validateDisclosure`, `ConsentContext`, `consumeConsent`, `isConsentValid`, `QuoteSource`. Base ConsentScope lacks environment/payer/session generation; F3 defines its richer reviewed envelope/authority/effect cap. Use F3 `BoundConsentScope`/`ConsentRecord` design after review, not duplicate consent validation or silently change hash semantics. `isConsentValid=false`, consumption throws in scaffold; deny until F3 replaces them. Unknown amounts/attempt history never pass. |
| `packages/lifecycle/src/provider.ts`, `states.ts`, `reconciliation.ts`, `guards.ts`, `events.ts`, `log.ts` (04) | `ProviderAdapter.draft/plan/observe`, `UnsignedProviderPlan` is **metadata-only** (`unsigned:true`, `broadcastable:false`, `execution:"TODO(frontier)"`). No casting to signable plan. `LifecycleStepRecord` confirmation/finality separate; `ReconciliationRecord` difference as Evidence and verdict matched/mismatched/unresolved. F4 owns effect journal/reconciliation; F6 owns qualified plan and byte verification. Guard stub denies and reconcile throws, so F9 does not enable by itself. |
| `packages/ledger/src/types.ts`, `status.ts` (06), prompt 09 support | `ClaimRequest`, `ClaimReceipt`, `BeneficiaryInstruction`, read-only claims status and distinct fund classes. Claim scope is request authority, not payout authorization; support case cannot sign or reassign a beneficiary. Preserve receipts and entitlements during recovery; no journal changes from signature. |
| Prompt 13 harness `src/mock-provider.ts` and `scenarios/*.json` (planned, verify handoff) | Synthetic unsigned non-broadcastable plans and scripted receipts; use for state-model tests only. Cases: quote expiry, changed recipient, replay, unknown-outcome block, interruption, double claim. Report uncovered signer/provider cases `not-covered` not passed. |
| `packages/wallet/src/standard.ts` (baseline) | `WalletAccount`, `WalletCapabilities`, `Compatibility`, `validateWallet`, `checkCompatibility`, `selectWallet`. Declarations only; explicitly pass chain (current default mainnet!), strengthen base58 regex with strict decode+canonical round-trip, account public key consistency and account-specific feature checks. Distinguish `solana:signIn` from `solana:signMessage`. Preference is not authorization. |
| `packages/auth/src/keys.ts`, `wallet-proof.ts`, `telegram-binding.ts`, `binding-store-file.ts` (baseline) | `KeyStore`, `Scope`, `BindingChallenge`, `createBindingChallenge`, `bindingMessage`, `verifyBindingProof`, `TelegramBindingStore`. Existing proof is a Telegram-specific nonce, lacks signed origin and signed time; do not repurpose it as login or consent. Existing stores are not durable concurrent authority journal (file recovery can reset); reuse public-key validation/verification after review only. Existing Telegram binding is read-only for F9. |
| `packages/embedded/src/providers.ts`, `cost.ts`; `packages/costs/src/costs.ts` (baseline) | `ProviderProfile`, `Assessment`, `CostTerms`, `Usage`, `CostEstimate` and ranking functions: procurement inputs, not authorization or assertions of user control. Historical prices remain labelled; exact integer estimates with unknown costs in new evidence shape. |
| `packages/orderentry/src/entry.ts`, `packages/execution/src/gates.ts`, `order-state.ts`, `settlement.ts` (baseline) | Reuse `OrderEntry`, preview/gate result types and `OrderReconciler` concept only; legacy `markSigned` and terminal `landed/expired` aren't proof of durable permit, finalized payment or safe retry. Existing slippage preview floors bps; F9 review cannot display understated worst-case loss. F3 authoritative all-in economics, F4 authoritative finality. |
| `packages/txbuilder/src/message.ts`, `signer.ts`, `packages/solana/src/tx-version.ts`, `rpc.ts` (baseline) | `CompiledMessage`, `compileMessage` legacy-only, limited compact encoding; `verifySignature`, `assembleTransaction`, `detectTransactionVersion` are helpers not security gates. `LocalKeypair`, `keypairFromSeed` **never** invoked by F9 or fixtures. Existing assembler doesn't refuse every future version; add strict version/parser qualification in F6. Do not assume v0 builder from detector. Preserve raw bytes, check lengths, bounds, signer count, index validity, canonical wire encoding, and no trailing bytes. |

### 4.2 Proposed ports and data

Suggested additions to `@bark/auth` (`src/session.ts`, `src/wallet-identity.ts`), `@bark/wallet` (`src/host.ts`, `src/signing-request.ts`, `src/signing-policy.ts`, `src/signing-journal.ts`), `@bark/embedded` (`src/embedded-port.ts`, `src/qualification.ts`), and thin additions to `@bark/api`/`@bark/server` launchpad routes. Names in sketches are proposals, not reported SDK methods. Do not fork F3's effect caps or F4's effect/attempt journal; reference the same transactional boundary. Illustrative types deliberately omit implementation. `Evidence` and `AccountReference` are from project; `AssetAmount`, `QuoteAction`, `ConsentScope` from quote; `LaunchpadScope` from api. New domain times are bigint UTC epoch seconds, heights/slots/counters bigint; protocol version discriminants and byte arrays are not amounts. Validate existing `number` metadata fields for exact safe integers at adapters, reject fraction/unsafe/negative and convert once; amounts never pass through Number. Parse chain u64 values losslessly from raw RPC lexemes or a verified lossless codec. Money display decimals are checked against actual mint and asset identity. All bigint wire values are canonical decimal strings, including times/counters where new schema uses bigint; no silent conversions in hashes.

```ts
// Proposed types in @bark/auth; import existing domain types at implementation.
type UnixSeconds = bigint;
type HexDigest = string;
type WalletChain = "solana:devnet" | "solana:localnet";
type SigningVersion = "legacy" | 0;
type ProofPurpose = "sign-in" | "link-wallet" | "step-up" | "recover-account";
interface EnvironmentBinding {
  readonly environmentId: string;
  readonly chain: WalletChain;
  readonly genesisHash: string;
  readonly rpcPolicyRef: string;
  readonly configVersion: string;
}
interface WalletBinding {
  readonly bindingId: string;
  readonly principalId: string;
  readonly account: AccountReference;
  readonly environment: EnvironmentBinding;
  readonly address: string;
  readonly providerKind: "external" | "embedded";
  readonly providerWalletRef?: string;
  readonly generation: bigint;
  readonly controlProof: Evidence<HexDigest>;
}
type F9Scope = "wallet:bind" | "wallet:review" | "wallet:sign-request"
  | "wallet:revoke" | "wallet:recover" | "wallet:delegate-request";
interface SessionIdentity {
  readonly principalId: string;
  readonly account: AccountReference;
  readonly beneficiaryId: string;
  readonly sessionId: string;
  readonly authorityGeneration: bigint;
  readonly bindingId?: string;
  readonly bindingGeneration?: bigint;
  readonly environment: EnvironmentBinding;
  readonly scopes: readonly (LaunchpadScope | F9Scope)[];
  readonly authenticationMethod: "wallet-proof" | "embedded-idp" | "api-key";
  readonly authenticatedAt: UnixSeconds;
  readonly lastStepUpAt: Evidence<UnixSeconds>;
  readonly idleExpiresAt: UnixSeconds;
  readonly absoluteExpiresAt: UnixSeconds;
  readonly status: "active" | "revoked" | "recovery-hold";
}
interface WalletChallenge {
  readonly challengeId: string;
  readonly purpose: ProofPurpose;
  readonly nonce: string;
  readonly origin: string;
  readonly uri: string;
  readonly environment: EnvironmentBinding;
  readonly expectedAddress: string;
  readonly targetAccount: AccountReference | null;
  readonly preAuthContextId: string;
  readonly issuedAt: UnixSeconds;
  readonly expiresAt: UnixSeconds;
  readonly messageFormat: "siws-v1" | "bark-login-v1";
}
interface LoginProof {
  readonly challengeId: string;
  readonly address: string;
  readonly signedMessage: Uint8Array;
  readonly messageSignature: Uint8Array;
}
interface SessionPort {
  issueChallenge(purpose: ProofPurpose, contextRef: string, address: string): Promise<WalletChallenge>;
  verifyAndConsumeChallenge(proof: LoginProof, contextRef: string): Promise<SessionIdentity>;
  authenticateSession(credential: unknown, environment: EnvironmentBinding): Promise<SessionIdentity | null>;
  revokeSession(sessionId: string, expectedGeneration: bigint): Promise<void>;
}
```

`SessionIdentity` is a trusted internal projection, not a credential or client-editable record. `SessionPort` resolves authenticated transport context server-side; raw input `credential` is bounded and never stored/logged in a domain record. Authentication failure returns only generic typed denial; storage/evidence unavailability never becomes a logged-in principal. `verifyAndConsumeChallenge` must atomically consume the challenge and establish only the intended login/bind/step-up/recovery state; bind/recovery cannot inherit scopes from a previous account based on address match. HTTP integration projects only `LaunchpadIdentity` fields to prompt 07 routes. Sessions and provider records use private stable identifiers, never email/username as wallet identity.

```ts
// Proposed types in @bark/wallet; host only, not a server arbitrary-sign API.
interface HostAccount {
  readonly walletInstanceRef: string;
  readonly accountHandleRef: string;
  readonly address: string;
  readonly publicKey: Uint8Array;
  readonly chains: readonly string[];
  readonly accountFeatures: readonly string[];
  readonly signableVersions: readonly SigningVersion[];
  readonly connectionGeneration: bigint;
}
interface WalletHostSnapshot {
  readonly connectionGeneration: bigint;
  readonly accounts: readonly HostAccount[];
  readonly walletFeatures: readonly string[];
  readonly status: "disconnected" | "connecting" | "connected" | "unavailable";
}
interface WalletHost {
  connect(instanceRef: string, environment: EnvironmentBinding): Promise<WalletHostSnapshot>;
  observe(onChange: (snapshot: WalletHostSnapshot) => void): () => void;
  disconnect(instanceRef: string): Promise<void>;
  signLogin(challenge: WalletChallenge, account: HostAccount): Promise<LoginProof>;
  signReviewed(request: ClientSigningRequest, account: HostAccount): Promise<HostSignResult>;
}
interface SignerRequirement {
  readonly address: string;
  readonly role: "user" | "payer" | "other-reviewed-authority";
  readonly index: bigint;
}
interface ProgramEvidenceRef {
  readonly programAddress: string;
  readonly deployedVersionRef: string;
  readonly decoderDigest: HexDigest;
  readonly evidenceRef: string;
}
interface BindingContent {
  readonly schema: "bark-signing-v1";
  readonly requestId: string;
  readonly operationId: string;
  readonly effectId: string;
  readonly attemptId: string;
  readonly quoteId: string;
  readonly reviewedQuoteHash: HexDigest;
  readonly consentId: string;
  readonly reviewContentDigest: HexDigest;
  readonly baseScope: ConsentScope;
  readonly idempotencyKey: string;
  readonly principalId: string;
  readonly account: AccountReference;
  readonly beneficiaryId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly authorityGeneration: bigint;
  readonly bindingId: string;
  readonly bindingGeneration: bigint;
  readonly connectionGeneration: bigint;
  readonly hostContextRef: string;
  readonly environment: EnvironmentBinding;
  readonly action: QuoteAction;
  readonly planDigest: HexDigest;
  readonly routeId: string;
  readonly signerPolicyRef: string;
  readonly expectedSigners: readonly SignerRequirement[];
  readonly payer: string;
  readonly version: SigningVersion;
  readonly messageDigest: HexDigest;
  readonly resolvedAccountsDigest: HexDigest;
  readonly programs: readonly ProgramEvidenceRef[];
  readonly recentBlockhash: string;
  readonly lastValidBlockHeight: bigint;
  readonly simulationRef: string;
  readonly simulationDigest: HexDigest;
  readonly minimumReceipts: readonly AssetAmount[];
  readonly attemptDebitCaps: readonly AssetAmount[];
  readonly aggregateDebitCaps: readonly AssetAmount[];
  readonly maxAttempts: bigint;
  readonly budgetVersion: bigint;
  readonly issuedAt: UnixSeconds;
  readonly expiresAt: UnixSeconds;
  readonly synthetic: boolean;
}
interface SigningRequest {
  readonly binding: BindingContent;
  readonly requestDigest: HexDigest;
  readonly status: "consented" | "reserved" | "sign-started" | "signed-verified"
    | "dispatch-started" | "awaiting-reconciliation" | "settled" | "closed-no-dispatch";
}
interface SigningReview {
  readonly requestId: string;
  readonly quoteId: string;
  readonly reviewedQuoteHash: HexDigest;
  readonly reviewContentDigest: HexDigest;
  readonly messageDigest: HexDigest;
  readonly canonicalReviewRef: string;
  readonly expiresAt: UnixSeconds;
}
interface ClientSigningRequest {
  readonly request: SigningRequest;
  readonly unsignedWire: Uint8Array;
  readonly canonicalReviewRef: string;
}
type HostSignResult =
  | { readonly kind: "returned"; readonly wire: Uint8Array }
  | { readonly kind: "declined"; readonly evidenceRef?: string }
  | { readonly kind: "unavailable" | "unknown"; readonly reasonCode: string };
interface PublicSubmissionReference {
  readonly requestId: string;
  readonly attemptId: string;
  readonly transactionId: string;
}
type SigningDenial = "feature-unavailable" | "wrong-account" | "wrong-environment"
  | "session-stale" | "scope-denied" | "consent-invalid" | "policy-unqualified"
  | "review-changed" | "expired" | "unknown-evidence" | "budget-exceeded"
  | "reconciliation-required" | "unsupported-message" | "signature-invalid";
type GateResult<T> = { readonly kind: "allowed"; readonly value: T }
  | { readonly kind: "denied"; readonly reasons: readonly SigningDenial[] };
interface SigningCoordinator {
  prepare(quoteRef: string, sessionRef: string): Promise<GateResult<SigningReview>>;
  reserveForSigning(requestId: string, reviewRef: string, sessionRef: string): Promise<GateResult<SigningRequest>>;
  takeHandoff(requestId: string, sessionRef: string, hostContextRef: string): Promise<GateResult<ClientSigningRequest>>;
  recordSubmission(ref: PublicSubmissionReference, sessionRef: string): Promise<void>;
  observeRequest(requestId: string, sessionRef: string): Promise<SigningRequest>;
}
```

`prepare` returns only review content/references and candidate message digest after F6 qualification, not a usable wire or permit. Construct the final consent-bound request after F3 grants the reviewed consent; issue the prepared unsigned wire only to the elected host through the single-use `takeHandoff` after step 3 below. The host verifies returned wire against the exact reviewed digest before invocation. Synthetic plans carry `synthetic:true`, cannot enter `WalletHost.signReviewed` or RPC send. `reserveForSigning` transactionally grants an opaque reservation and records the chosen host context; `takeHandoff` atomically consumes that one-use delivery right and durably records possible signing before returning usable wire. Only the elected session/host context receives it, never after revocation, expiry or a failed/uncertain store write. A replay of reservation returns the original redacted result, not a second reservation; a handoff replay returns already-issued status/reconciliation-required, never usable bytes. A handoff response lost after commit is possible signing, not a repeatable read. This is not a general transaction-delivery API. A separate data-only review view is safe to read repeatedly by the same authorized account. `HostSignResult.wire` is transient in trusted wallet host memory; never serialized to the Bark API, persisted or logged. `PublicSubmissionReference.transactionId` is a public chain lookup handle (first signature), not a proof of landing or authority. Server stores digest and normalized evidence; never cache or log complete signed wire. Prefer not retaining reconstructible message bytes alongside transaction signature; treat even a pre-broadcast txid and unsigned message as broadcast-capable material. Return no pre-broadcast signature to the server. **OPEN (O10):** integration of client-only sending, server receipt/effect observation and durable one-client reservation with F3/F4/F6; if provider requires raw signed transaction back to Bark, or client cannot submit to verified endpoint, don't enable that adapter. Server-side submission would require a separately reviewed change to the no-signed-body architecture; not a bypass by renaming fields.

Proposed HTTP surface (paths/names are design suggestions, **OPEN** O2/O10; keep current prompt 07 routes and 501 behavior until authority gates implemented). Always derive account/principal/beneficiary/mode from authentication, with explicit matching `mode` and event namespace for account-scoped operations. All guarded mutations use one `Idempotency-Key`, a bounded closed schema and server fingerprint. Auth proof consumes a challenge atomically independently of HTTP idempotency; the pre-auth cookie/context is required before issuing a challenge. Do not store credentials or handoff bytes in `StoredResponse`.

| Proposed operation | Request/response contract and guard |
|---|---|
| `POST /identity/challenges` and `POST /identity/proofs` | Closed purpose + exact address / challenge ID + nonfinancial signed-message proof; server derives origin, context and purpose-specific authority; response sets a session credential only on single successful proof, stores no bearer in idempotency result. Replay of proof never issues another session. Login challenge namespace distinct from financial routes. |
| `POST /identity/sessions/revoke`, `POST /identity/wallets/link` and `/recover` | Own scoped session and fresh purpose-specific proof/reference; only permitted fields, no wallet key or new grant. Record generation change and redacted status, not recovery blob. |
| Existing project quote read and consent mutation | Preserve read-only quote view and explicit F3 consent route; new review reference/digest validated from server state, not client economics. `501 frontier-pending` until F3/07 reviewed changes; no wallet signature on read. |
| `POST /launchpad/projects/:projectId/signing-requests` | `wallet:sign-request` plus F3 consent and F4/F6 proof; accept only quote/consent/review refs. Returns immutable redacted request/attempt/reservation ID and status; replay returns same status snapshot. |
| One-shot authenticated host handoff for that reservation | Internal host boundary, separately scoped one-use delivery. Returns only verified candidate unsigned wire and binding to matching host context once, after state commit. Replays retire delivery and report current status; never persist signed bytes or usable permits in HTTP replay cache. If HTTP is the transport, formally separate handoff from generic idempotent mutation reply and review one-use delivery semantics at O10. |
| `POST /launchpad/projects/:projectId/signing-requests/:requestId/receipt` | Existing reservation and current account scope required; closed `PublicSubmissionReference` only, public transaction ID strict canonical decode; after-send claim is untrusted, no signed blob and no outcome assertion. Store as observation candidate and reconcile independently. A revoked session may regain read/receipt association via verified reauthentication; does not mint a new permit. |
| `GET /launchpad/projects/:projectId/signing-requests/:requestId` | Same account/mode and read scope, redacted progress and evidence references. No data sufficient to reconstruct a signed tx; unknown -> reconciliation-required, not permission to retry. |

### 4.3 Wallet host, explicit login and session lifecycle

1. Load wallet instances via documented discovery/registration contract (W1–W7). Treat names, icons, URLs, claimed features and accounts as untrusted. Do not load arbitrary wallet-origin script/image markup or use name as identity. Sanitize UI metadata; isolate wallet objects in host, keep actual account handle for feature call, and don't synthesize a handle from a base58 string. Only offer capability and chain combinations the selected account declares. `standard:connect`, `standard:disconnect`, `standard:events`, `solana:signTransaction` needed by present Bark trading model. `solana:signMessage` and `solana:signIn` are separate proof features; connection can be silent for read display only, never for fresh authorization. Match the decoded 32-byte address to returned public key and compare exact case-sensitive canonical encodings. Require explicit chain, test RPC genesis hash and wallet-supported transaction version. Preselect suggested wallet without calling connect/sign. Display disabled states as unsupported/unavailable, not wrong chain assumed usable.
2. User chooses a wallet instance and account; listen to account/chain/feature changes, disconnect, navigation, session/consent/grant changes. Increment local connection generation; discard older async results, re-run compatibility; server invalidates the wallet binding/authority generation for a security-relevant change reported through authenticated channel. Events are helpful hints, not sole evidence of wallet control; recheck account and proof before signing. Concurrent tabs may share session identity but each request binds selected wallet and generation. Disconnect is host cleanup, not provider authorization revocation (W4). Do not silently re-connect, auto-switch account or accept a newly returned address.
3. Issue single-use server challenge with CSPRNG nonce (proposed minimum 128 bits of entropy), exact configured HTTPS origin/authority + intended URI, purpose, address, audience, explicit chain/genesis, issued/expiry time, request ID, and browser pre-auth context; bind account/mode/event/beneficiary when linking. All are stored immutable with challenge ID and used flag. Live origin is Q08 **OPEN**; dev/test hosts explicitly allowlisted. Never derive audience from untrusted Host/forwarding headers. Distinct purpose namespace: a proof for login cannot link, recover, delegate or review an effect. Use SIWS when approved: domain, address, URI, chain ID, nonce, issued at, expiry, request ID and distinct purpose/context (with explicit statement/resources if supported) must match expected challenge according to official SIWS format (W6, W7). Nonstandard extra fields are not assumed supported; server challenge record ties chain/genesis/context to signed unique request ID/nonce. For fallback, design fixed UTF-8 domain-separated `bark-login-v1` schema using canonical data and visibly label “sign in only, no transaction, no spending”. Include all challenge fields in signed message; no arbitrary bytes, tx hash or unlabelled text. Use strict parsing, exact expected returned bytes or a specifically verified permitted SIWS encoding; Wallet Standard output may differ from input or selected account, so never just verify caller-reconstructed input. No acceptance of unexpected wrapper/prefix, signer change or field normalization; unknown encoding denied. Algorithm is Ed25519; verify the actual returned bytes with expected public key, not signature presence nor provider assertion. Use a separately typed message-proof endpoint, not generic signing endpoint; validate nonce, signature length/encoding, origin, context, time, intended account and full message schema. This signed login proof is not a signed transaction field and has a separate non-financial parser; do not weaken `readBody` rejection.
4. Atomic CAS on challenge unused/not expired, expected purpose/context and generation; one accepted proof produces one session/link/step-up event. Consume even when response lost; replay cannot create another session. If storage uncertain, require recovery of the transaction outcome, not bypass. Time validity half-open `[issuedAt, expiresAt)`; refuse untrusted clock, future-issued data, no expiry, or unknown generation. Rate-limit by pre-auth context, principal and origin; generic non-enumerating failures. Preserve only challenge ID, necessary signed fields/digest, provenance, used time and proof verdict in protected audit; discard raw signature/message after verification unless Q05 specifically requires a secured artifact. No login signature cached as transaction authorization.
5. Embedded onboarding (if selected) authenticates through provider's verified channel, then prove exact wallet address under same session/challenge model. Validate token issuer, audience/app/environment, signature against trusted provider verification material, expiry and revocation/freshness; unknown token scheme/kid denied. Never believe client email, wallet ID, provider subject or “is recovered” flag. Link a newly proven wallet to a Bark account only under an authenticated owner action plus fresh independent proof and uniqueness check. Duplicate provider subject/address association triggers explicit conflict review; do not merge accounts by email or overwrite old associations. Audit association history and generation; don't reassign claims.
6. Issue opaque high-entropy Bark session credential; prefer same-origin HTTPS Secure/HttpOnly/SameSite cookie, rotate on login, privilege or association change, protect state-changing calls with strict Origin and CSRF checks; no session/bearer in URL, localStorage, browser telemetry or logs. If Q08 requires native host, use platform secure storage and reviewed transport; no embedded token reused as unrestricted Bark session. Store only credential hash and session record, compare in constant time; absolute and idle deadlines, step-up freshness, audience/environment and account generations on every sensitive check. Logout revokes session server-side, not just cookie clear; rotate/expire refresh, deny stale tab/cached JWT. Provider tokens remain inside approved boundary and never grant authorization outside explicitly mapped scopes. Time/refresh/step-up policy values are **OPEN** O2/O3; config must supply approved positive finite limits or deny. Clock injected in tests; no hardcoded permissive fallback.

Permission matrix (initial proposal, exact scope naming O2):

| Authority | Permitted | Explicitly not permitted |
|---|---|---|
| Anonymous or connected-only | Public discovery; local wallet address preview | Account-scoped reads, login-derived rights, signing |
| API-key adapter | Explicit account/mode read/draft scopes as in 07, access to stub consent/claim route by configured scope | Wallet proof, signing, export, recovery, delegated grant; legacy admin/trade grants no shortcut |
| Active Bark session + account-scoped read/draft | Own private views/draft; read receipts | Sign, move funds, attach a different wallet without proof |
| `wallet:bind` + fresh proof/step-up | Link exact user-controlled wallet; revoke earlier generation | Reassign any entitlement or authority to unrelated wallet |
| `launchpad:consent` + `wallet:review` | Read/review and explicitly grant F3 consent for own quote | Dispatch or consume an unrelated consent; arbitrary message signing |
| `wallet:sign-request` + active binding/step-up + valid F3 consent + F4/F6 gates | Reserve one exact reviewed effect and allow one interactive signer action | Another quote, off-chain delegation, raw provider calls, mainnet, cross-mode, user funds without signature |
| `launchpad:claim` | Own claim request/status; required F5/F10 effect authority separately | Pay another beneficiary, spend treasury/held liabilities, claim replay |
| `wallet:revoke` or `wallet:recover` + approved re-proof | Suspend future authorization, manage own session/binding lifecycle | Reverse already dispatched transaction, transfer wallet funds, create trade consent |
| `wallet:delegate-request` + separate approved grant | Request only (default denied); if enabled, policy-limited signing | Root policy changes, arbitrary program/signature, export, scope escalation |
| Support/operators/creator unrelated to wallet | Case records, alert, disable new Bark signing; audit access as approved | User impersonation, restore a wallet via support action, approve trade, redirect balances or liabilities |

Session-authenticated account/mode/beneficiary is authoritative, not request body. Event account binds event ID. Paper/demo cannot have any network transaction signer; event-mode remains non-broadcastable unless a distinct eligible live effect type is approved (initial deny). Testing real transaction flow uses explicitly labelled devnet live-mode test accounts, not production live IDs. Session scopes alone never allow effect; separate `wallet:sign-request` remains deny-until-Q02/F3/F4/F6 review. Read-only login can exist without proven wallet.

### 4.4 Signing request: exact binding, review and spend gates

F3 owns the economic and consent envelope; F6 supplies the reviewed compiled transaction plus semantic manifest. F9 is not a second builder. Resolve the server's current account and wallet binding, mode, cluster, action/project/operation, quote, fee-sheet/provider/decoder/program deployment and eligibility versions. Obtain proof the route is allowed and all signer roles, account owners, instruction discriminators/arguments, writable accounts, token mints, amounts, recipients, payer, authority effects and CPI constraints match F6's qualified manifest. No opaque wallet/vendor-built route, blanket allowlist of program ID only, externally supplied unsigned transaction, or transaction chosen by the client. For initial release use one verified user signer who is also payer; other roles (mint creation signer, sponsorship, multisig) remain **OPEN** O11. If a route needs more than one signer, keep it disabled until exact signer provenance, custody and partial-signing path pass qualification. Do not add an arbitrary local signer to satisfy a transaction's missing signatures.

Strict positive proof before review: supported message version, full decode/canonical wire, expected signer set/order/permissions (reject unexpected writable or signer), actual program/account identities, resolved recipient addresses/authorities, expected chain genesis and current blockhash pair, fee caps and minimum net receipt. For v0 bind lookup table address, selected indices, resolved ordered addresses and writable/read-only roles from a fresh, verified table observation with context; verify it again at handoff and send. Reject unresolved table, unsupported/different extension, unknown program/update, unknown instruction/CPI, durable nonce, overlong input, unsupported transaction version, unexpected approve/revoke/set-authority/close/burn, arbitrary message or token account owner change. Permit an authority change only as an explicit, separately approved effect with F6 manifest, not incidentally in trade. No ALT-enabled signing until reviewed parser and all lookups independently verified (**OPEN** O11). Do not copy the old compiler's unsupported-version assumptions.

Prepare exact unsigned serialization with newest valid blockhash and chosen fee payer, obtain `getFeeForMessage`, current balances and account evidence, simulate the exact transaction with `sigVerify:false`, `replaceRecentBlockhash:false` and appropriate known minimum context/commitment. Estimates using replacement blockhash may inform preparation only; recompile and re-simulate before review. Bind full exact-message digest and all required evidence/digests to review. Use simulated pre/post account observations and returned inner instructions as evidence if supported; require all material debit/credit/authority facts to be covered by F6 semantics and simulation. A successful simulation is not a guarantee (different slots/state, upgrades, concurrent effects); simulation error, lack of reliable simulation, unsupported return shape or incomplete required coverage denies. No test RPC responses as live observations. Re-read program/config/ALT/authority/quote inputs at a declared evidence freshness bound; if changed/unknown, freeze and requalify. All freshness policies **OPEN** O8/O11.

Required review projection (F12 must render these, including on small devices and with assistive tech; no default acceptance, hidden fee, biometric auto-approval or ambiguous “continue” button):

| Field group | Shown and bound |
|---|---|
| Context | “Sign one Sell/Buy/Create/Claim/Transfer …”, environment visibly “DEVNET — TEST ASSETS” for this build, account mode/event/project, selected account and full public address (copyable; don't rely on truncated match), actual source accounts, wallet/provider and payer/signers. Show if more than one independent action, one confirmation per effect. No generic “connect” prompt for funds. |
| Route and destination | Venue/route and pool/mint identities, asset name as secondary untrusted metadata, exact asset identity and verified decimals, all payment and fee recipient addresses/roles, destination owner/control proof or explicit unknown, instruction/authority effects (including any new account/rent and authority retained/revoked). Show program provenance and technical-details digest; signing is denied if applicable identities are unknown. |
| Economics | Requested gross debit, expected output (estimate), minimum **net** receipt enforced by F6 or explicit no valid signing, each maximum gross debit per payer/asset, all-in F3 fee waterfall service/creator/restricted support/venue-LP/provider/gas/bridge/spread-impact/financing, actual vs potential expense vs recoverable reserve, minimum funds including rent and gas, provider/priority/other route charges. Clearly distinguish included allocations from extra charges; do not add same fee twice. Curve creator never pays buyer-funded graduation reserve up front. |
| Limits and risks | Price impact/slippage, deadline (both quote wall time and block height; approximate clock estimate labelled), simulation result, slot, observation freshness/commitment/coverage, potential failure fees and remaining worst-case aggregate retry bound/attempt count. Cancellation and recovery conditions, uncertainty and non-refundability, signing cannot promise landing/settlement. For any future delegation show all policy constraints and revocation delay separately. |
| Identity and review integrity | Request reference and review version/digest; view normalized from exact verified manifest and F3 disclosure, not raw provider text or client-editable fields. Explicit accept action distinct from wallet confirmation. Changing blockhash, payer, instruction, recipient, account role, lookup result, expiry, fees, authority or other material evidence triggers fresh request/review/simulation/consent; no silent “refresh and sign”. |

Economics are calculated by F3/F6, not JavaScript display floats. Show exact decimal rendering of base units for all caps and minimum receipts; if a secondary compact display must round, round debit/cost up, minimum receipt down, retain exact amount in primary review or expanded always-available view, never substitute rounded for signed amount. For expected output E>0 and min M with 0≤M≤E, explicit worst slippage bps = ceil((E−M)×10,000/E) if expressed in whole bps. E=0/unknown or inconsistent M>E: refuse this trade review, not “0 bps safe”; `E=3,M=2` yields 3,334 bps, not 3,333. For nonnegative rational n/d with d>0, ceil = quotient plus one iff remainder nonzero. Priority fee formula in §3; e.g. synthetic CU price=1 micro-lamport/CU, CU limit=1 gives 1 lamport, not zero. Compare observed full network fee to applicable approved total cap, do not add priority to an already inclusive fee estimate. Keep quote wallet debits denominated by `(payer, asset.chain, asset.assetId)` with validated decimals, sum only same asset/same payer and disjoint debit legs. For each such key, require known current available balance ≥ full maximum debit incl. locked reserve/fee where applicable, known pending holds and aggregate cap. Let `C` be approved aggregate gross debit cap, `S` reconciled gross debit from completed attempts, `H` sum of maximum remaining debit reservations for potentially issued attempts, `A` cap for new attempt. Require `S+H+A≤C` and `attemptsUsed+1≤maxAttempts` atomically across all assets/payers and semantic effect/operation/resource fences. Do not credit expected rent recovery, refunds or positive output against gross retry budget; reserve failed execution fees. F3/F4 own authoritative accounting; no local cached counter is trusted. A competing request with a different idempotency key is still subject to same operation/resource fence. Any missing leg, source, count, balance, authority, cap or unresolved prior effect denies. F3 must decide bounded variable cost support; initial F9 deny unknown necessary economic fields.

Binding construction: schema-validate exact field set, no duplicate JSON keys, unknown enum/fields, ambiguous decimals or untrusted object prototypes. Hash raw serialized message bytes `messageDigest = SHA-256(message bytes)` (not encoded transaction including signature array). Use F3's canonical reviewed quote hash + served review content digest + consent ID + scope and the entire `BindingContent`; `requestDigest = SHA-256(UTF8("bark-signing-v1:") || UTF8(canonicalJson(binding)))`, digest hex lowercase. `canonicalJson` uses sorted keys, ordered arrays, schema-mandated canonical decimal strings for bigint. No self-reference: F6 reviewed plan binds message digest/manifest; F3 reviewed quote binds plan and disclosure view digest; F9 review includes F3 refs + wallet context; consent granted against review and request lineage; final `BindingContent` includes the resulting consent ID. If candidate view/digest differs from granted view, deny instead of rebuilding it. Compute `resolvedAccountsDigest` and simulation/content digests from versioned canonical normalized objects, retain immutable referenced evidence; quote hash alone is insufficient. A `BindingContent` digest is server-side integrity binding and audit identifier, not an on-chain signature. The chain commits only to actual message bytes. Outer request binds to those bytes and server checks; for external wallets, user or a malicious signer could independently authorize its own transaction outside Bark. No claim that an off-chain expiry/revocation prevents independently holding/broadcasting already signed bytes. Never ask wallet to sign just a quote hash or arbitrary raw bytes for a transaction.

### 4.5 One-use transaction pipeline, persistence and failure states

The following is an authorization sequence, not a new chain lifecycle. F4 is sole authority for effect outcome and finality; F9 status is a projection plus wallet-local progress. Use an append-only authorization journal linked to F3 consent and F4 effect records. Compare-and-set on session/association generations, request state, consent state and budget/fence in one serializable reservation transaction; a second atomic transition consumes the one-use host handoff right and rechecks revocation/expiry/fences before any possible invocation outside the trusted store. HTTP `IdempotencyStore` only gives response semantics; it cannot replace a durable effect reservation.

| Step | Action and verification | Persist / expose on failure |
|---|---|---|
| 1. Prepare/read | Authenticate session, scope, mode/event, wallet control, eligibility and gate policy; F4 has no unresolved predecessor; select approved route; F3/F6 assemble manifest/quote, exact bytes, fee and simulation. | Immutable quote/plan evidence refs, review digest and unique expiring request ID/nonce. Incomplete data allows read-only unknown state, no signer. |
| 2. Explicit review | Present exact view; user confirms; F3 grants its one-use consent to matching quote/plan/session/action. Record F9 binding to consent, exact message digest and chosen account. | Store only reviewed content/ref, grant/expiry and context. Denial/expiry before handing signing authorization can close without effect only with definitive durable evidence no handoff/dispatch was possible; revocation must invalidate stale request. |
| 3. Reserve and hand off | Revalidate all identities, current time (`issuedAt ≤ now < expiresAt`, also every policy/evidence/quote/consent deadline), height (`currentBlockHeight ≤ lastValidBlockHeight` with known current valid hash), route & payer authority, exact bytes/evidence/user-selected account, step-up, budget & operation/resource fence. Check once before reservation and again before calling host. Consume consent, reserve gross bound and attempt, record winner/host context durably; then CAS the one-use handoff with current gates, record possible signing durably; **commit before returning usable signing permission**. | `reserved` then `sign-started` before handing off, not after callback. If store response lost, only lookup read; no second permit even with different key/tab. Once handoff possible retain hold until F4 reconciliation. `409 reconciliation-required` for pending/unknown; already completed returns original redacted result. |
| 4. Wallet sign | Host verifies current selected account, chain/genesis, epoch, deadline, expected exact bytes, consent/digest and allowed version from authenticated server. Call only signature-returning capability with a single transaction and explicit chain; `solana:signTransaction` output can differ (W1) so parse independently. No hidden sign-and-send fallback or provider automatic re-sign. | No keys; unsigned and returned wire only short-lived in host. Clicking cancel while wallet prompt open is not proof no signature. Explicit refusal prior to any possible invocation can close; otherwise hold/unknown unless definitive qualified no-sign/no-dispatch evidence. |
| 5. Verify return | Decode raw returned wire strictly; message bytes must exactly equal original, not just same “intent”. Re-resolve roles/indices/ALT and check signature count and Ed25519 verification of required signer(s) on exact raw message; no missing/zero/extra/duplicate signer, wrong signer/order, changed prior partial signature, trailing bytes or altered blockhash/payer/CU/recipient/authority/anything. Re-read current context and permission; stale result dropped, no send. | Local `signed-verified` is not submitted. Provider may rewrite, sign and send, or return ambiguous output; treat as incompatible or unknown, never repair signed message or re-sign automatically. Persist only safe status/evidence and digest, not signature bytes or complete transaction. |
| 6. Final gate/simulation | Recheck environment, exact fee, account/program/lookup/simulation dependencies, current generation & active session/attempt permit and expiry; perform exact-message signed simulation with `sigVerify:true`, `replaceRecentBlockhash:false` via approved isolated devnet RPC (signed simulation already hands broadcast-capable material to RPC, hence outstanding hold). Enforce F6 semantics plus observed deltas; reject changed material preconditions, insufficient funds, fee/receipt/authority mismatch, timeout or partial result. No changing message after signatures. | Remain reserved/unknown if signed bytes may exist outside Bark. Return typed denial; user sees “not submitted by Bark; outcome may be unknown” where appropriate. No preflight skip on error even if old repo scripts did it. |
| 7. Dispatch | At final boundary re-read permit/identity/time/height/environment and evidence. In host only, record local attempt/dispatch intent and txid before approved RPC call, with correlation to server's existing hold. Send identical fully verified bytes directly; preflight enabled, no automatic retry with new message/hash or alternate route. Treat RPC-provided txid as untrusted until equals locally derived txid; report public receipt reference after dispatch attempt only. | Durable coordinator already records one possible dispatch; local metadata only (request/attempt/digest, txid, no raw bytes). If failure transporting receipt, lookup pending state and attach evidence via same account/scoped reference; lost txid -> unresolved, investigate qualified transaction history/effect evidence. Do not regenerate request. Once wire handed to external wallet/RPC cannot undo. |
| 8. Reconcile | F4 observes `getSignatureStatuses`, `getTransaction` and expected account/receipt evidence from approved chain; verify observed raw message digest/version, signers, program and exact expected effects on same genesis, account and attempt. Check provenance and completeness, independent finality. A public txid claimed by client cannot establish that it matches; never trust client “success”. | Public-reference+private association, source/context/commitment/coverage, observed deltas, fee, finality & reconciliation references. Confirmation/progress only; finalized matched effects -> settle, failed finalized execution -> account for consumed fee and actual verified effects. Mismatch/unresolved -> hold. No ledger or beneficiary mutation solely from signature. |

At each failure, use typed safe states: rejected/unsupported (no possible sign or dispatch with proof), cancelled (only pre-handoff definitive), expired (authorization expired, not necessarily effect absent), wallet unavailable/declined, unknown (ambiguous sign, possible send, RPC error/pruning, inconsistent evidence), awaiting-reconciliation, observed progress, finalized reconciled. Do not conflate expired authorization with never landed. A null recent status or current height past hash expiry alone cannot prove an earlier transaction didn't land. Use F4 qualified historical coverage and negative evidence (and actual fee movement) before release. For unknown before txid known, search only by bound project/source/payer/time/slot history if complete enough to match exact message; do not infer safe from not finding it. If no proof, retain hold and escalate with redacted evidence; manual support cannot unilaterally reset budget. A user disconnect, logout, export, policy revoke, app crash or expired quote while signer prompt open fences **new** authority, not historical effects. Race after final gate remains possible; disclose this limitation, reconcile rather than promise atomic cancellation across an external wallet/chain. Revocation cannot force a user-owned wallet to discard a signature.

Retain durable immutable IDs, account/session/binding/authority generations, nonce consumed record, review/consent/plan/fingerprint/digests, environment, reservation/budget and version snapshots, deadlines, normalized observation/evidence references, safe state transitions, public receipt ref, revocation/recovery events and redacted error code. Persist the possible-effect hold before any external signer/RPC invocation. Do not store reusable signed transactions, raw provider responses, secrets, bearer tokens, recovery blobs, share backups, raw request bodies, screenshots or sensitive device data. Signed wire remains only transient host data; clear references promptly, no promise of secure memory wiping in JS. Wallet-association metadata is private and authorization-filtered; logs contain opaque IDs and error categories, not raw signed messages, signatures or addresses unless required in protected evidence store. Store historical audit references with separate access controls and Q05 retention policy; preserve earned entitlements/receipts even when session data is deleted. Never reset a corrupt/missing authority or effect journal to empty, and never replay the journal by dispatching. Restart replays state/evidence only. For production, durable atomic backing/restore/failover semantics **OPEN** Q08/O6. Until resolved, no effectful multi-process service; devnet integration in isolated owner-controlled test setup with demonstrated durable reservation semantics only.

### 4.6 Embedded exit, recovery and optional delegation

An embedded provider is a host signer behind `WalletHost`, not a source of privileged financial policies or trusted accounting. No key/share/account export callback into Bark, even if encrypted. Provide a user-facing provider-direct exit route with clear boundary, even when Bark is unavailable or account is suspended. User must be able to export/recover and use wallet independently without Bark approving the operation, authenticating to Bark or being subscribed; demonstrate in provider qualification, don't promise for undocumented outage recovery. Export is high-risk; user must be warned not to paste secrets into Bark, chat, URLs or support. Provider-native export/recovery ceremony must be isolated and reviewed; Bark only receives public re-proof or status reference. Where provider requires an export blob in Bark app process or developer custody, exclude adapter. After user export, show original and recovered address association state; do not imply export revoked access or rotated existing on-chain authority. Confirm same address with fresh proof; any change creates new association, never edits history or redirects existing claims. Independent exit can mean signing using an independently controlled wallet, not arbitrary release of locked liquidity. No operational “emergency withdrawal” authority in Bark.

Recovery is a separate state machine: requested → recovery-hold → provider/user factor proof pending → independent wallet control re-proof → approved association/session rotation → read-only restored → explicit new grants/reviews. Invalid/expired proof, mismatch, conflicting event or missing evidence stays recovery-hold or unavailable. At hold revoke active Bark signing/refresh/consent requests and delegation grants for affected authority generation, notify previously enrolled channel when allowed, preserve existing in-flight holds and receipts, permit read-only status only via safe reauthentication. Revocation requests to provider must have evidence; timeout = `revocation-unknown` not revoked. On recovery, verified same stable subject and wallet address with approved factor policy yields new session and generation, not old money authority. Different address needs explicit linking under new verified control; beneficiary/ledger migration is separately reviewed by F5/F10/counsel. Loss of all factors may be unrecoverable; support can't ask for seed/phrase, bypass proof, reset provider root ownership or move assets on user's behalf. Reject delayed/replayed provider webhook/credential; verify provider signature and bind event ID, tenant/app/environment, subject/wallet, generation and event freshness, dedupe, corroborate current provider state. A webhook is an observation, not a spending permit. Provider verification endpoints/semantics **OPEN** O4/O12.

Proposed pure data contract for `@bark/embedded/src/qualification.ts` and optional `@bark/wallet/src/delegation.ts`:

```ts
interface ControlQualification {
  readonly providerRef: string;
  readonly versionRef: string;
  readonly environment: EnvironmentBinding;
  readonly userOnlyRoot: Evidence<boolean>;
  readonly barkCannotSignOrExportUnilaterally: Evidence<boolean>;
  readonly independentExit: Evidence<boolean>;
  readonly supportedRecovery: Evidence<boolean>;
  readonly exactSignatureReturn: Evidence<boolean>;
  readonly noShareToBark: Evidence<boolean>;
  readonly licenceApproved: Evidence<boolean>;
  readonly scopedPolicyQualified: Evidence<boolean>;
  readonly validUntil: UnixSeconds;
}
interface DelegatedGrant {
  readonly grantId: string;
  readonly account: AccountReference;
  readonly environment: EnvironmentBinding;
  readonly bindingId: string;
  readonly bindingGeneration: bigint;
  readonly authorityGeneration: bigint;
  readonly userAddress: string;
  readonly providerPolicyRef: string;
  readonly policyDigest: HexDigest;
  readonly approvalEvidenceRef: string;
  readonly purposeRef: string;
  readonly permittedActions: readonly QuoteAction[];
  readonly routeIds: readonly string[];
  readonly programs: readonly ProgramEvidenceRef[];
  readonly sourceAccountRefs: readonly string[];
  readonly recipientRefs: readonly string[];
  readonly debitCapsPerAttempt: readonly AssetAmount[];
  readonly grossAggregateCaps: readonly AssetAmount[];
  readonly minimumReceiptPolicyRef: string;
  readonly maxAttempts: bigint;
  readonly validFrom: UnixSeconds;
  readonly expiresAt: UnixSeconds;
  readonly status: "proposed" | "active" | "suspended" | "revocation-pending"
    | "revoked" | "revocation-unknown" | "expired";
}
interface DelegationPolicyPort {
  qualify(control: ControlQualification, grant: DelegatedGrant): Promise<GateResult<DelegatedGrant>>;
  requestUserGrant(grant: DelegatedGrant, sessionRef: string): Promise<GateResult<DelegatedGrant>>;
  verifyForEffect(grantId: string, request: SigningRequest): Promise<GateResult<DelegatedGrant>>;
  requestRevocation(grantId: string, expectedGeneration: bigint): Promise<Evidence<DelegatedGrant>>;
}
```

Initial implementation always denies active delegation; it has no invocation that produces a signature. [IDEA] Future rules, not a release decision: user grants explicit limited purpose, assets/amounts, source accounts, recipients, routes and approved programs/exact semantic instructions, per-attempt and aggregate gross/debit & fee caps, minimum receipt policy, expiry, maximum attempts and risk controls. Disallow wildcard program/recipient, indefinite grants, withdrawals, export, policy mutation, grant onward, signer/owner authority changes or arbitrary raw message signing. Scope is separate from Bark session and provider authentication; login or refresh doesn't mint a grant. Reauth and new user review needed to raise a cap, change a recipient or expand route scope, not a background policy edit. Display provider's actual effective rules (intersection of layers) and all restrictions, not desired UI-only rules. Confirm independently enforced semantics even if Bark worker, backend credential or UI is compromised; a database check in Bark alone is not a safe money authority. Underlying signer must enforce whole decoded transaction including CPI/ALT/fee payer/assets/amounts/control and aggregate quota atomically at issuance, replay and expiry/fencing; prove actual deployed behavior. If vendor cannot express these exact rules, do not delegate. Native SPL token allowance alone lacks these constraints. Some provider delegation designs require key shares, privileged policy credential or developer-held key; do not integrate those. Any non-user signer or policy service must be within independently reviewed custody boundary with no Bark-held wallet key/share and no root privileges. An approved conditional workflow would need F3 authorization for policy-constrained per-attempt review rather than reusing an old consent; F3/F4 still isolate/reconcile every effect. No unattended execution just because a vendor offers the feature.

Revoke future grant use at both Bark and provider boundary, immediately fence outstanding local permission generation, record provider acknowledgment and verify actual effective status with fresh evidence. An expiry counter or “revoked” display cannot prove a previously signed transaction will not land or a native token delegate was revoked. In-flight budget stays held until F4 proves outcome. Provide independent user-direct revoke/exit path, including provider outage/credential loss scenarios. External security review must test root/owner bypass, ability to weaken policies, provider signer/multisig role, nonce/idempotency, race between revoke and issuance, capped aggregate under concurrent workers, recovery and exit. **OPEN (O12, Q02):** owner-approved delegated use case, effective policy language/ownership, transaction and cumulative limits, expiry/renewal/revocation proof, provider-independent enforcement and external audit; until all resolved no delegated signer or actual token delegate instruction.

## 5. Invariants and property tests

Use `node:test`, existing prompt 02 property-test tooling if approved (check current handoff and licence), deterministic injected clock, model-only fake wallet/signer/verifier and RPC, synthetic fixtures `.synthetic.` with `synthetic:true`. No real or static private keys, mnemonic, provider credentials, usable key shares, funded wallet data or valid broadcastable signing fixture in code/tests. Verification unit vectors may use public-key/message/signature-only non-financial public verification vectors (not a transaction and no private material), malformed synthetic bytes and injected fake verifier; separate fake acceptance cannot qualify crypto code. Localnet/LiteSVM model/unsigned simulation for semantics and F6 verification; manual devnet-only signer conformance with isolated owner-approved external test wallet or isolated provider test environment controlled outside Bark code/tests, not a generated/stored fixture key. No mainnet signing, even a harmless message under mainnet-bound context. Any actual wallet integration requiring a real key in test code or absent approved external devnet signer must remain **OPEN** O13 and report `not-covered`. Devnet scenario records capture public sanitized evidence, not raw signed transactions. No automatic production or permission escalation based on synthetic passes.

| # / test name | Invariant (precise) | Generator | Expected shrunk counterexample if violated | Layer |
|---|---|---|---|---|
| 1 `feature_and_account_not_wallet_name` | Connect/sign only for explicit instance, matching exact canonical 32-byte account public key, chain and account-specific feature and version. | Duplicate names, random malformed base58/byte lengths, mismatch bytes/case, absent chain/account feature, capability changes. | Wallet has signTransaction globally but selected account lacks it; request still invokes signer. | unit/property/host fake |
| 2 `environment_fence_never_sign_mainnet` | Every signature invocation/signed RPC call requires allowlisted test environment and observed matching genesis; no paper/demo or synthetic sign permission. | All modes/event IDs, unknown/wrong genesis, swapped RPC target/config, mainnet label, supported versions, synthetic flags. | Mainnet default from `checkCompatibility()` reaches host or paper quote reaches RPC. | property/model-based, isolated devnet harness |
| 3 `nonce_one_use_exact_purpose` | For a challenge, at most one accepted state change, only expected address/context/purpose/domain/chain/time; no other proof accepted as login. | Concurrent proof submissions, copied nonce, altered statement/address/genesis/URI/times with same signature, SIWS output variation and malformed signatures. | Two sessions created with same nonce or Telegram binding proof authorizes wallet login. | unit/property/model-based |
| 4 `session_scope_not_money_authority` | No sign permission unless active current authenticated session and distinct scope, binding proof, F3 consent, F4/F6 gates and approved policy. | Cartesian boolean/unknown predicates incl. admin/trade API keys, support cases, grant-less claims, old sessions/account-mode substitutions. | Authenticated admin + quote object signs without consent. | exhaustive small model/property/API |
| 5 `session_revocation_fences_delayed_response` | After session/binding/connection generation changes, no stale result can initiate new signature/send; outstanding possible effects remain held. | Tab races, logout/recover/account switch while prompt pending, delayed callback, token refresh/replay, idle/absolute expiry boundaries. | Wallet A callback lands after switching to B, host dispatches A; or logout drops hold. | scheduled model-based/host fake |
| 6 `every_review_field_committed` | A mutation of any bound semantic field or exact byte changes digest and invalidates previous review/consent/permit; identical typed content serializes deterministically. | Schema-guided single-field mutation including recipient, payer, amount, fee, policy version, route, message, ALT, genesis, mode, expiry, signer index; object-key permutation/decimal edge cases. | Changed blockhash or recipient accepted under original digest/consent. | property/unit (golden hash vectors) |
| 7 `returned_message_equality_and_all_signers` | Every permitted dispatch uses byte-identical message and expected fully verified signature set; no trailing/unsupported encoding. | Mutate one message byte, truncate/append, wrong signature order/signature count/version, zero/missing/extra signature, altered preexisting partial signature. | Wallet returns signed altered compute price; accepted because instruction count unchanged; missing payer signature accepted. | unit/property/parser cross-check; manual devnet external signer |
| 8 `sign_gate_requires_simulation_of_same_message` | Review and send require qualified exact-message simulation, known material evidence, matching manifest; signed simulation must not replace hash. | Simulation success/err/null/partial/different message/context/commitment, new CPI/authority, stale deployment/lookup. | Successful simulation of old hash reused for different message, unknown token owner treated safe. | property/LiteSVM or localnet unsigned simulation |
| 9 `expiry_half_open_and_height_inclusive` | No handoff/send at `now >= expiresAt` or `height > lastValidBlockHeight`; unknown height/hash/clock denies; equality at height bound allowed only if all other gates pass. | Times and heights deadline−1/deadline/deadline+1, delayed signing, future issuedAt, mismatch hash, unknown. | Request approved after time expiry because blockheight still valid, or stale blockhash silently refreshed. | unit/property/model-based |
| 10 `reserve_and_consume_before_external_call` | One permit per consent/request/effect; durable CAS and gross cap hold committed before possible signer call, no new effect while unresolved. | Two workers/tabs, concurrent replay same/different key, injected store failures before/after reserve and response, restart/crash. | Both callers get sign permits with same consent or crash after wallet invocation leaves no hold. | scheduled model/store fault injection |
| 11 `asset_payer_gross_budget_and_round_up` | For each payer+asset, attempts and `S+H+A≤C`; exact integer arithmetic, min net floor/cost cap ceil, no offsets from expected refunds. | bigint 0,1, u64-edge and >2^53, mixed asset/decimals, fee dust, partial failure and refund, retry counts. | 1 micro-lamport ×1 CU displays zero; sum across different mints; released refund lowers gross used count so second debit exceeds cap. | property/F3 independent rational oracle |
| 12 `unknown_not_zero_not_retry` | Unobserved/partial/contradictory sign/dispatch/finality/amount/authority or late outcome cannot release hold or be displayed as no effect; release only F4 qualified evidence. | Lost signer response, browser close, RPC timeout/null/pruned status, expired hash, late success/failure, missing receipt ref. | Send timeout then height expiry marks failed zero fee and permits replacement despite late finalized trade. | model-based/store failure tests, devnet observation |
| 13 `txid_is_not_receipt` | RPC acceptance/client txid/confirmed status cannot settle, journal claim or mark graduated; observed exact message and finalized verified deltas required. | Fabricated/wrong txid, correct txid but wrong cluster/projection/finality, confirmed then fork, successful simulation only. | Client posts unrelated public txid and receives paid status, or confirmed progress burns liability. | property/F4 harness/localnet or devnet read evidence |
| 14 `no_secret_or_wire_crosses_bark_boundary` | No private/recovery/share material, usable signed wire or bearer token stored, logged or accepted in public API; only approved nonfinancial proof schema/public receipt refs. | Nested aliases, duplicate/escaped fields, arbitrary error objects, provider export callback, synthetic fake share and encoded transaction field, secret marker redaction probe. | Nested forbidden field or provider raw error leaks into telemetry; server accepts signed wire renamed as receipt. | API/unit/property/log snapshot, review |
| 15 `recovery_never_restores_grants` | Recovery leaves entitlements/receipts unchanged; fresh proof and new generation/session, no prior signer or delegation permission. | Lost factor, compromised mailbox simulation, unrelated subject wallet, duplicated stale webhook, support staff action, concurrent revoke/recover. | Password reset or support case restores old active grant or transfers creator beneficiary ID. | model-based/API |
| 16 `exit_without_bark_login_or_support` | Qualified embedded wallet user can exit independently, prove same address and use assets without Bark-held material/permission; export alone doesn't revoke old authority. | Provider fake unavailable/Bark suspended, missing export feature, revoked session, wrong derivation, delayed signature after export. | Exit requires Bark root vote or exports to developer, old in-flight effect treated cancelled. | contract/model; manual devnet provider qualification (required, not fake) |
| 17 `delegate_default_deny_and_policy_no_bypass` | Without qualified user-approved grant and independently enforced current exact policy, zero delegated signatures; root privilege, policy widening, key/share egress, unexpected programs/recipients disallowed. | Unknown provider capability/ownership, policy version, caps, mismatched grant expiry, broad wildcard, unsupported lookup/CPI, attempted scope escalation. | Provider allows bare arbitrary signing under app credential and Bark approves because UI cap checked. | property/model for disabled path; future external provider conformance and review |
| 18 `delegate_budget_unknown_is_reserved` | If future grant active, every permitted attempt fits independently enforced caps, one use per nonce, revoke fences new issuance but stale possible signature hold remains. | Concurrent attempts near cap, provider outage/replay, revoke and sign interleaving, delayed confirmation and partial failure. | Two requests each fit remaining cap individually but exceed it together; revoke resets aggregate counter. | model-based now; actual provider concurrency qualification **OPEN** O12 |
| 19 `upgrade_or_provider_drift_freezes_route` | Program/IDL/SDK/policy/custody config mismatch or missing evidence disables new requests, preserves existing journal and exit. | Changed deployment evidence, feature version, provider policy/owner, revoked SDK approval, mismatched ALT data. | Same program address with new code bypasses allowlist and continues signing. | property/LiteSVM/localnet evidence fake |
| 20 `price_estimate_unknown_not_free` | Procurement model cannot turn unknown rate/allowance/throughput into zero total or authoritative fee; exact rational estimates labelled. | M/N boundary, vendor-specific definitions, missing rate/enterprise term, peak cap, huge counts. | 600,000 signatures priced at uncontracted floor as billed total; unsupported vendor “$0”. | unit/property |

Test both positive and negative paths with independent state model, not a harness where everything denies. For small exhaustive model use two tabs, two principals/accounts, one effect/consent and two attempts, tiny budgets {0,1,2}, known/unknown evidence, generations and states; enumerate reachable states/interleavings to fixpoint. Compare every prefix including revocation, late observations, restart, unknown and recovery. Run at least 10,000 generated commands/sequences over at least ten recorded seeds plus scheduled async/fault cases at each external/store boundary; record seed, shrink path, model/SUT state and failing invariant, never raw provider/wallet material. Separate parser byte fuzz and signature verification public-vector tests. Mutation-test missing proof checks (e.g. remove consent CAS, allow changed wire, map unknown to zero, omit genesis, release on logout, assume confirmed settled); harness must distinguish each. Offline signed verification vectors limited to nonfinancial public test messages. Devnet manual cases: wallet connect/account switch/cancel, SIWS/fallback per approved compatibility matrix, exact-message signature return and approved test submission, expired review, maliciously changed mock return, partial/unknown receipt and later reconcilable evidence, embedded exit/recovery with Bark absent. Review actual provider terms/constraints and detect any unqualified scenario as `not-covered`; no mainnet fixtures, credentials or signing. Add prompt 13 scenario expectations rather than claiming mock metadata is signable.

## 6. Failure modes and security risks

Qualitative threat priorities below, not estimates of live incident probability. Adversaries/faults include a malicious extension/site, compromised browser/session or Bark API/service credential, malicious provider tenant/admin, attacker controlling an email/social account, support abuse, duplicate clients/workers, RPC fault/compromise and upstream changes. No claim Bark can stop a user or compromised external wallet signing independently. Authority design goal: compromise of Bark alone cannot redirect user funds, widen delegated policy, become root or extract a key; enforcement depends on the chosen signer and verified on-chain semantics. Keep external user-visible signer review and provider boundary independent of Bark origin; compromised Bark UI is an explicit residual risk (not solved by TLS, SIWS or hashes). Compromise of the actual user wallet or service threshold/TEE remains key-loss risk; require provider threat model and incident response before using funds.

| Threat or failure | Impact | Likelihood (design priority) | Mitigation | Detection |
|---|---|---|---|---|
| Malicious wallet discovery/metadata, account-chain spoof or wrong wallet instance | Wrong account, phishing or unintended network | High | Strict runtime capability/account-key and genesis validation, explicit selection, sanitize URLs/icons, no automatic connect | Mismatched account/feature/generation refusal, host conformance cases |
| Login challenge theft/replay, cross-origin or link-purpose confusion | Account/session takeover | High | Exact domain/URI, context, nonce and time binding, one-use atomic proof, strict parser/signature checks, no transaction login | Replay and proof mismatch counters, rate limiting, audit of association mutations |
| XSS, injected third-party script, CSRF, stolen browser session or provider access token | Unauthorized prompt, account linking, possible unwanted signing | High | Origin isolation, restrictive content policy, no arbitrary scripts/HTML, secure cookie/CSRF, step-up, short finite approved session, independent wallet confirmation and user-root provider, no ambient money grant | Security review and browser harness, CSP reports, unexpected session/action anomalies |
| Session/authorization generation ABA or stale account change race | Old wallet signs after switch, logout or recovery | High | Monotonic generations plus durable fences, recheck at callback and dispatch, no pending effect release | Scheduler/fault tests, out-of-generation events and unknown holds |
| Quote/review/recipient/message tampering including wallet rewrite | Higher fees, wrong recipient, additional authority | High | Exact typed hash/digest and raw message comparison, all signers/roles/account effects verified; fresh review after any change | Digest/signature failures; cross-parser/model tests; safe typed refusal |
| Integer rounding, JS unsafe RPC numeric parse or understated worst-case fee | Spend cap breach/false affordability | High | bigint base units, conservative ceil/floor, denominated payer/asset caps, verified actual fee and no netting/refund shortcut | Boundary/one-unit vectors, F3 oracle, quote vs observed delta mismatch |
| Duplicate request, multi-tab/concurrent process, replay under new idempotency key | Double effect, retries exceed cap | High | Single-use consent+attempt reservation atomically, semantic resource fence, no second invocation while unknown | Unique constraint/CAS rejection, hold alarms, scheduled model tests |
| Blockhash expiry, stale RPC, dropped return, provider “submitted” timeout, unknown receipt | Signed bytes may still land, second send duplicates | High | Persist before handoff, no automatic rebuild/fallback, block-height and time gates, F4 verified coverage before release | Expired auth vs effect-state discrepancy, unresolved age, evidence source conflicts |
| Partial signatures or multi-step partial failure | Fees lost, stuck launch, unintended completion | Medium | Initially one signer/effect; separately reviewed co-signers, verify all signatures and matching prior ones, reconcile before next effect; no signing partial/unreviewed step | Missing signer, receipt or effect mismatch; F4 interrupted flow tests |
| Signed bytes/txid+message leak through API, logs, crash, analytics or untrusted RPC | Unauthorized broadcast before expiry; privacy loss | High | Transient client-only bytes, no raw request/response logs or reconstructible tx storage; approved endpoint, hold before possible disclosure, safe public receipt refs | Redaction/schema and secret-marker tests, audit and unresolved send monitor |
| Key/authority risk: provider owner/root or recovery role controlled by Bark, unrestricted delegated signer/share | Effective custody, unauthorized spend/export | High | User-only root, no Bark wallet shares/key export, strict provider qualification; deny unsupported delegation, external review including failure of policy enforcement | Role/owner/policy drift, failed independence and recovery drills, provider access evidence |
| Recovery mailbox/passkey/social takeover, support impersonation, duplicate webhook | Account re-link, unauthorized grants or claim reroute | High | Independent proof + approved recovery factor/step-up, versioned event verification, preserve entitlements, no support signing/export/admin role | Association conflict, unusual recovery events, revocation/generation alerts |
| Export blocked by lock-in, provider down, incompatible derivation or lost recovery factors | User unable to exit/access funds | Medium | Demonstrate provider-direct exit before activation; recovery alternatives, clear unknown/unrecoverable semantics, no subscription dependency | Regular independent exit drills, SLA and recovery-failure monitor |
| Unintended token delegate allowance/authority program effect, CPI or ALT ambiguity | Permission beyond intended trade / principal withdrawal | High | Only F6-approved manifests, deny unexpected authority changes, fully resolve exact account set, no blanket allowlist or SPL approve as generic session | Decoder/manifest/poststate mismatch, authority and policy checks in simulation & observed transactions |
| Program upgrade, SDK/provider behavior change or compromised integration supply chain | Previously reviewed proof/decoder or custody model invalid | High | Exact MIT pin + SBOM/review, lock compatible runtime, qualify deployment/program/policy versions and signer capabilities, route freeze on drift | Package provenance/deployment digest/authority/config changes, requalification failure |
| Provider billing abuse, signature prompting loops, rate limiting | Cost spike, outage and user pressure to bypass review | Medium | Rate/cost quotas, per-action one-time generation and no hidden retry; fail closed under throttling, publish terms as estimates | Meter billable requests/success and peak/error rates; cost reconciliation |
| Account/mode association privacy leak | Doxing, linked trading histories or cross-user access | High | Private association by default, exact account + mode/event+environment scopes, allowlisted output, minimization and approved retention | Authorization/redaction tests, access/audit review F13/F14 |

Incident containment: server-side kill switch blocks **new** signing and grant issuance per environment/provider/route, invalidates pending review grants and fences generations. Preserve evidence, budgets, in-flight status and independent user exit; never erase transaction history, auto-refund/debit, take a key or assume outstanding signatures revoked. Advise affected user through approved support path to use provider/external wallet's independent controls, with no credential collection; F4 reconciles possible effects and F14/Q06 designated owners manage incident/recovery communication. Owner must approve re-enable after root cause, regression tests and external review. No webhook or admin override can grant money authority.

## 7. Build plan for the Opus implementer

1. **Reconfirm contracts and blockers (0.5–1 day).** Read prompt handoffs 01,03,04,06,07,09,13 and current F3/F4/F6 designs/implementation; compare exact files from §4.1. Baseline `npm run build`, `npm test`, `npm run test:system`, `node scripts/e2e.mjs`, `npm run typecheck`. Inventory legacy routes and existing tests to preserve. Record Q02/Q08/Q05/Q01/Q03 blockers; open issues for all O-items. Use current package versions and licence record; no new SDK or service until qualified.
2. **Model before integrating (2–3 days).** Specify versioned schema/signing binding, review-projection contract, permissions, auth generations, one-use challenge/consent reservation and attempt state model with independent oracle. Pure model + fake signer/RPC and transactional store contract; all money-moving routes remain 501. Implement nonfinancial proof validation and closed parsing, evidence handling, denial mapping. Establish account/mode/environment boundary and existing API-key compatibility. Implement F3/F4 shared reservation interface rather than parallel store. Exercise replay, expired/change-of-fields, recovery and race invariants. No real keys in fixture. Threat model including browser and provider root roles; reviewer independently checks domain separation, canonical bytes, nonce, cache/cookie and atomic state semantics.
3. **Host capability and user review (2–4 days).** After Q02 wallet/host decision, qualify external wallet features for approved platforms; adapter calls actual documented features with explicit account/chain/version. Maintain no in-repo SDK dependencies unless MIT/version/runtime approved. Add exact review projection and accessibility requirements handoff to F12, no broad front-end build. Session linking/revocation/step-up, fake host and conformance harness. Session storage beyond in-memory needs Q08. No arbitrary-sign endpoint or debt to unsupported feature. Review server route API additions and immutable digest vectors with F13.
4. **Transaction handoff (3–5 days plus F3/F4/F6).** Wait on reviewed quote/consent, transaction qualification and effect reconciliation. Extend only verified plan port; independently compare parser/signature results and raw bytes, exact simulation and signed return. Wire shared durable CAS/outstanding budget before external handoff, client-only send + public receipt transport, safe status. Keep unsupported routes/versions/other signer roles/ALT/unknowns denied. Localnet/LiteSVM model/unsigned simulations then manual devnet-only conformance using externally controlled test wallet and explicitly approved RPC; negative/late/partial and crash tests. No mainnet RPC for sign/send. If actual signed test route unavailable, report not-covered, not pass. Prove false result or callback cannot settle; external reviewer verifies cross-boundary assumptions.
5. **Embedded evaluation (2–5 days per candidate plus procurement/review, OPEN Q02).** Measure actual workload model and qualify provider SDK licence/versions and transitive deps, admin/share/export/recovery/policy roles, tenant and token validation. Reject disallowed configurations. Provider sandbox/devnet-only demonstration: user proof/sign, recovery, export/exit without Bark, revoked session and provider outage. Capture public evidence only; vendor integration remains disabled if any mandatory evidence absent. Owner selects or declines embedded. Do not implement service-controlled root or key share path.
6. **Optional delegation design qualification (separate milestone, OPEN Q02/O12).** Keep stub deny and property model; develop actual path only after user-purpose/policy/cap/enforcement review, independent provider proof and F3/F4 changes. Demonstrate no bypass/root credentials, replay and concurrent aggregate limits, expiry/revoke and recovery, independent exit. External security review mandatory. If no MIT/licence-qualified, independently constrained provider, leave feature explicitly unavailable. This is not required to enable interactive-only release if owner consciously defers it.
7. **Acceptance and external review (1–2 days preparation; external review duration OPEN).** Run baseline plus new unit/property/model/fault/integration suites, record exact seeds/minimized failures, qualification status/counts and public devnet evidence. Run F13 API/security/privacy review and G8 external review of wallet/key-custody boundaries; Q05 counsel release gate and Q08 before Core merge. Reviewer gets threat model/data flow/authority graph, version-pinned docs/licence/SBOM, state transition and CAS/nonce proof, canonical hash vectors, review screenshots or schema (F12), parser cross-checks, test reports (incl. not-covered), cost/rate assumptions, exit/recovery proof, and list of residual risks and owner decisions. No credentials, signed payload or private wallet association in review packet. Fix and re-run findings; owner signs off before any funded usage. Mainnet signing/funds need separate explicit approval, not implied by Q02 or G8.

Rough size of interactive core: ~1,500–3,000 lines of TS/schema and ~2,000–4,000 lines of tests/models (estimate, not target), 8–14 engineering days excluding upstream blocked work, vendor procurement and external review. Each embedded adapter increases code/review surface; delegation is not an estimate until Q02. Keep packages narrow, reuse and avoid duplicating authoritative accounting. Owner decides staffing, schedule and spend; no production date claimed.

Definition of done for F9: Q02 recorded; chosen compatible wallet matrix and, if selected, custody/exit/recovery/terms/SDK qualification documented; no secrets touched; deterministic auth and signing gate contracts match F3/F4/F6; every invariant satisfied under positive and negative tests, including no possible second effect while unknown, no permission transfer on recovery, byte equality and signature validity; no unsupported sign capability can dispatch; review always exposes bound all-in costs/minimums/limits and provenance; devnet-only end-to-end observed exact transaction reviewed and reconciled with finality separated; manual exit/recovery and revocation exercised for selected embedded provider; threat model and independent external review complete with findings fixed or explicitly accepted without violating decided requirements. Unresolved optional capabilities explicitly disabled; Q02 hard blocker cannot be waved through by mocks. Existing tests and API contract preserved, no production/mainnet enablement or repository merge authorized. This design document is complete even though F9 implementation remains blocked on owner decisions.

## 8. OPEN items and sources

### Decision and qualification register

Every item below is **OPEN**. Recommendations in §2 and proposed interface names, policies and UX in §4 are not owner decisions. Until a required item is resolved, keep its path denied or synthetic; read-only unaffected paths may proceed. An approved devnet experiment is not a production qualification.

| ID / Q | Question to resolve | Resolver; evidence/decision required |
|---|---|---|
| O1 / vision | Full `BARK-VISION-2026-12-03.md` not supplied here; confirm no additional decisions and exact tags. | Owner; current vision and signed decision record. Use only stated frontier/prompt rules until available. |
| O2 / Q02 | Choose sign-in, external/embedded support, native clients/browser/device/wallet list, origins, account/link policy, proof fallback, scopes, time/refresh/step-up policy and per-action UX; recommendation A then optionally B. | Owner + F9/F12 security implementer. Actual documented feature/version matrix and user/device devnet conformance; policy config with positive finite limits. |
| O3 / Q02 | Which recovery factors, factor enrollment/replacement, notification/hold policy, account-loss path and step-up semantics? Can user re-prove same wallet without Bark or compromised email? | Owner + security/counsel/support policy owners; tested independent recovery and no support bypass. |
| O4 / Q02 | Which embedded provider/configuration, exact user-only root/quorum/share/effective permissions, independent export/exit incl. subscription cancellation/provider outage, Solana devnet compatibility, policy limits, performance/SLA and recovery proof? | Owner/procurement and providers plus external security reviewer; evidence per `ControlQualification`, provider-direct conformance, no Bark-held share/key/root. If unqualified, external-only. |
| O5 / Q02 | Commercial terms, exact billable requests/MAUs/volume and wallet count, quota/throughput/retry charge, tier interactions/minima, enterprise pricing/availability, any ancillary cost and cost ceiling. | Procurement/finance + providers; written quotes and measured devnet/synthetic workload, exact rational estimate. No historical rates assumed. |
| O6 / Q08 | Canonical repos/stack/host and durable authority/effect/session storage; origin and credential transport, transactional store/recovery/HA and merge decision. | Owner/infra/security; atomic store conformance, migrations, backup/restore/failover tests; no Core merge before approval. |
| O7 / Q05/Q06 | Eligibility matrix, terms, privacy and retention of session/wallet-link/sign/recovery evidence; support/escalation/payment owner. | F14/counsel + owner/support; versioned policy and explicit approved response to unknowns; no legal assertions by code. |
| O8 / Q01/Q03; F3/F4/F6 | Approved route, quote sheet, consent & attempt-bound manifest, deployed program identities/decoder/IDL/instructions/authority semantics, current evidence/freshness and finality/reconciliation proofs. | Owners of F2/F3/F4/F6 (and F5/F7/F8/F10 as applicable); review their own blocking options and handoffs. F9 can't choose provider/fees or assume missing evidence. |
| O9 / Q02/Q08 | External wallet/service host method, exact dependency versions, transitive MIT licence and notice/compatibility audit, approval of runtime bump if needed; wallet-standard/adapter and blocked vendor SDKs cannot be imported under current MIT-only constraint. | Owner + licence/security review; pinned package contents, full SBOM and qualified runtime. Para licences, older Dynamic transitive licence, alternative Privy/Turnkey stacks all unresolved. No inferred licence exception. |
| O10 / Q02/Q08 | Can approved wallet/client return exact bytes and dispatch only to verified RPC while exposing only public response refs to Bark, with shared durable F3/F4 reservation and traceability after lost receipt? | F9/F3/F4/F6 + owner/infra reviewer; conformance and restart/race tests. Alternative signed-payload server API not authorized. |
| O11 / Q01/Q02 | Initial legacy-only vs qualified v0 and lookup resolution support; actual co-signer requirements for create/mint/sponsorship/multisig, compatible external authorities and exact program/fee/expiry evidence policy; v1, future versions and nonce transactions out of scope. | F6/F9 + owner and reviewer; decoder/manifest cross-check and local simulation corpus, devnet wallet feature matrix. No unsupported signer or program guessed. |
| O12 / Q02 | Whether to support delegated use cases; independently enforced semantic policy, replay/fencing/budget, policy mutation/root/revocation/expiry/exit and risk limits; actual provider event verification and recovery behavior. | Owner + provider engineer, F3/F4/F9 and external custody/security reviewer. No active delegation before proof, no share to Bark; app-only policy insufficient. |
| O13 / G8 | Approved externally controlled test-only devnet signer/tenant and test window, no key material in code/tests; specific sign/return/recovery/exit proof, integration coverage and external auditor/date. | Owner + reviewer; actual devnet evidence with sanitized test references and independent report. If missing, report not-covered. No mainnet sign/send or funded use until distinct owner authorization. |

### Local inputs (read 2026-12-03)

- `/home/bark/code/recon-prompts/FRONTIER-WORK.md` (F9 and recommended gates), `BLOCKING-QUESTIONS.md` (Q02, Q08, Q05, related Q01/Q03), `README.md`, prompts `01-project-domain-and-persistence.md`, `03-quote-and-disclosure-types.md`, `04-lifecycle-types-and-transition-table.md`, `06-ledger-schema-and-claims-status.md`, `07-api-scaffolding.md`, `09-support-trail.md`, `11-token-marketplace.md`, `12-paper-account.md`, `13-harness-and-seed.md`; limitations repeated in prompts 00–13.
- Checkout `docs/wallet-standard.md`, `docs/embedded-wallets.md`, `docs/embedded-wallet-cost.md` (historical), `docs/order-entry.md`, `docs/execution-gates.md`, `docs/write-path.md` (prior local evidence, not approval); corresponding package manifests and files in §4.1; `docs/frontier/fees-and-consent.md`, `reconciliation.md`, `meteora-raydium-transactions.md` (adjacent design contracts, not verified current implementation).
- Read-only `git show origin/build/recon-goal-loop-2026-12:<path>` at c79a0b4729cd18a2c2c2a146f4b04b2297ca9b43 for exact prompt 01/03/04/05/06/07 contracts and observed support scaffold. Verify latest handoff for prompt 13 before integration; no assertion that all prompts are built. Repository licence and in-checkout manifests verified locally.

### Official Solana runtime, program and RPC sources

All URLs below checked **2026-12-03**. No example keys, signatures or addresses copied. The documentation describes protocol interfaces; exact route/program deployment and provider qualification remain O8/O11. Feature-specific behavior can depend on deployed validator version; pin/test relevant versions, do not infer cluster activation from a docs page.

- S1: [Transaction structure](https://solana.com/developers/docs/core/transactions/transaction-structure) — checked 2026-12-03; message contents, signatures and fee payer, system transfer semantics.
- S2: [Versioned transactions](https://solana.com/uk/developers/docs/core/transactions/versioned-transactions) — checked 2026-12-03; legacy/v0 addresses and lookup-table behavior. [Partial signing](https://solana.com/id/developers/docs/core/transactions/partial-signing) — checked 2026-12-03; co-signer pipeline reference only, no role authorized.
- S3: [Fee structure](https://solana.com/developers/docs/core/fees/fee-structure) — checked 2026-12-03; priority fee rounding and charged-on-failure distinction.
- S4: [Compute budget instructions](https://solana.com/developers/docs/core/fees/compute-budget) — checked 2026-12-03; legacy/v0 CU price and requested limit. No fixed fee numbers used as owner policy.
- S5: [Approve delegate](https://solana.com/developers/docs/tokens/basics/approve-delegate) — checked 2026-12-03; token-account owner approval, `ApproveChecked` and amount scope.
- S6: [Revoke delegate](https://solana.com/developers/docs/tokens/basics/revoke-delegate) — checked 2026-12-03; clearing allowance, runtime variant caveat.
- S7: [Token Program official instruction interface](https://github.com/solana-program/token/blob/main/interface/src/instruction.rs) — checked 2026-12-03; reference instruction enum and account definitions linked from S5/S6, not copied.
- S8: [Program deployment & upgrade](https://solana.com/developers/docs/core/programs/program-deployment) — checked 2026-12-03; loader-v3 authority/version evidence.
- S9: [RPC HTTP methods](https://solana.com/developers/docs/rpc/http) — checked 2026-12-03; method names. [getGenesisHash](https://solana.com/developers/docs/rpc/http/getgenesishash), [getLatestBlockhash](https://solana.com/developers/docs/rpc/http/getlatestblockhash), [getFeeForMessage](https://solana.com/developers/docs/rpc/http/getfeeformessage) — each checked 2026-12-03; network identity, block height expiry and fee observation/null.
- S10: [simulateTransaction](https://solana.com/developers/docs/rpc/http/simulatetransaction), [RPC JSON structures](https://solana.com/developers/docs/rpc/json-structures) — each checked 2026-12-03; optional signature verification and hash replacement, context/inner instructions/accounts and result coverage.
- S11: [sendTransaction](https://solana.com/developers/docs/rpc/http/sendtransaction) — checked 2026-12-03; preflight, first signature and RPC acceptance only; no guarantee of processing.
- S12: [getTransaction](https://solana.com/developers/docs/rpc/http/gettransaction), [getSignatureStatuses](https://solana.com/developers/docs/rpc/http/getsignaturestatuses), [Transaction confirmation and expiration](https://solana.com/developers/cookbook/transactions/confirmation) — each checked 2026-12-03; recent status-cache limits, blockhash lifetimes and separate outcome. Product rule: confirmed is never finalized settlement.

### Wallet capability and sign-in specifications (reference only)

- W1: [Solana Wallet Standard signTransaction feature](https://raw.githubusercontent.com/anza-xyz/wallet-standard/master/packages/core/features/src/signTransaction.ts) — checked 2026-12-03; account input, serialized transaction output, supported versions and permitted message transformations; F9 rejects any altered message. [Pinned 1.5.0 features package](https://registry.npmjs.org/@solana/wallet-standard-features/-/wallet-standard-features-1.5.0.tgz) — checked 2026-12-03; corroborating release, not installed.
- W2: [signMessage feature](https://raw.githubusercontent.com/anza-xyz/wallet-standard/master/packages/core/features/src/signMessage.ts) — checked 2026-12-03; returned signed message and signature may differ in encoding, not a transaction interface.
- W3: [Wallet / WalletAccount contract](https://raw.githubusercontent.com/wallet-standard/wallet-standard/master/packages/core/base/src/wallet.ts), [Solana chain labels](https://raw.githubusercontent.com/anza-xyz/wallet-standard/master/packages/core/chains/src/index.ts) — each checked 2026-12-03; account-specific features, chain/public key.
- W4: [disconnect](https://raw.githubusercontent.com/wallet-standard/wallet-standard/master/packages/core/features/src/disconnect.ts) — checked 2026-12-03; disconnection is not revocation of authorization.
- W5: [connect](https://raw.githubusercontent.com/wallet-standard/wallet-standard/master/packages/core/features/src/connect.ts), [events](https://raw.githubusercontent.com/wallet-standard/wallet-standard/master/packages/core/features/src/events.ts) — each checked 2026-12-03; silent connection advisory, change events and cleanup. [Wallet Standard repo](https://github.com/wallet-standard/wallet-standard) — checked 2026-12-03; public registration/capability contracts.
- W6: [signIn feature](https://raw.githubusercontent.com/anza-xyz/wallet-standard/master/packages/core/features/src/signIn.ts) — checked 2026-12-03; SIWS input/output, returned account and signed message.
- W7: [Sign-In With Solana specification](https://github.com/phantom/sign-in-with-solana/blob/main/README.md) — checked 2026-12-03; domain, address, nonce, chain, URI, issued/expiry and request-ID grammar; exact Bark requirements stronger than optional spec fields. No copying of reference implementation or assertion of support by a specific wallet.

### Vendor official custody/permission and pricing documentation

- V1: [Privy wallet architecture](https://docs.privy.io/security/wallet-infrastructure/architecture.md) — checked 2026-12-03; vendor architecture statement, not external audit.
- V2: [Privy user-device architecture and recovery](https://docs.privy.io/security/wallet-infrastructure/advanced/user-device.md) — checked 2026-12-03; share/credential recovery models.
- V3: [Privy delegation](https://docs.privy.io/controls/common-use-cases/delegation.md), [policy and controls](https://docs.privy.io/security/wallet-infrastructure/policy-and-controls) — each checked 2026-12-03; owner/additional signer distinction, enforcement caveats.
- V4: [Privy Solana policy examples](https://docs.privy.io/controls/policies/example-policies/solana.md) — checked 2026-12-03; candidate policy semantics not independent trade-limit proof.
- V5: [Turnkey key management](https://docs.turnkey.com/security/non-custodial-key-mgmt.md) — checked 2026-12-03; enclave/suborganization model.
- V6: [Turnkey root quorum](https://docs.turnkey.com/features/users/root-quorum.md) — checked 2026-12-03; root privilege exception to policy.
- V7: [Turnkey wallet export](https://docs.turnkey.com/features/wallets/export-wallets.md) — checked 2026-12-03; export does not itself delete wallet.
- V8: [Turnkey policy language](https://docs.turnkey.com/features/policies/language.md) — checked 2026-12-03; policy parsing basis, actual program coverage OPEN.
- V9: [Dynamic MPC overview](https://www.dynamic.xyz/docs/embedded-wallets/mpc/overview), [backup](https://www.dynamic.xyz/docs/embedded-wallets/mpc/backup) — each checked 2026-12-03; share/recovery configuration. Never implement developer-held share option.
- V10: [Dynamic offline recovery](https://www.dynamic.xyz/docs/embedded-wallets/mpc/offline-recovery) — checked 2026-12-03; developer webhook share flow is prohibited for Bark.
- V11: [Dynamic delegated access](https://www.dynamic.xyz/docs/embedded-wallets/mpc/delegated-access/overview) — checked 2026-12-03; documented share/credential-to-developer model incompatible with this design.
- V12: [Dynamic policies](https://www.dynamic.xyz/docs/embedded-wallets/mpc/policies/overview), [policy layers](https://www.dynamic.xyz/docs/embedded-wallets/mpc/policies/policy-layers) — each checked 2026-12-03; limitations and effective policy intersection; verify exact-address semantics/lookup support and user exit.
- V13: [Dynamic current JavaScript quickstart](https://www.dynamic.xyz/docs/javascript/reference/quickstart), [documentation index](https://www.dynamic.xyz/docs/llms.txt) — each checked 2026-12-03; legacy SDK vs current headless client distinction.
- V14: [Para key management](https://docs.getpara.com/v3/concepts/key-management.md) — checked 2026-12-03; distributed signing/device and enclave share configurations.
- V15: [Para wallet export](https://docs.getpara.com/v3/react/guides/customization/export-private-key.md) — checked 2026-12-03; user reauthentication and isolated export, guest/unclaimed constraints.
- V16: [Para permissions](https://docs.getpara.com/v3/concepts/permissions.md) — checked 2026-12-03; app-owned vs user-owned approval and delegation; no assumption actual venue policies pass.
- P1: [Privy pricing](https://www.privy.io/pricing) — checked 2026-12-03; FAQ and public tiers, enterprise floor not binding.
- P2: [Turnkey pricing](https://www.turnkey.com/pricing) — checked 2026-12-03; signature meter, wallet limits, Pro minimum and enterprise caveat.
- P3: [Para pricing](https://www.getpara.com/pricing) — checked 2026-12-03; MAU and API quota, no total guarantee from absence of signature price.
- P4: [Dynamic pricing](https://www.dynamic.xyz/pricing) (redirects to [Fireblocks Dynamic pricing](https://www.fireblocks.com/dynamic-pricing)) — checked 2026-12-03; growth/enterprise schedule, sandbox and rate limits.

### Exact npm package metadata and licence sources

Every pinned registry URL below checked 2026-12-03. Version-specific records plus reviewed tarball/licence evidence where available; the full transitive closure remains **OPEN** O9. Registry `license` alone does not satisfy a final supply-chain audit. None of these are installed or selected by this pass.

| Ref | Official registry URL | Version/licence as checked 2026-12-03 |
|---|---|---|
| L1 | https://registry.npmjs.org/@solana%2Fkit/8.6.0 | 8.6.0 MIT; Node >=20.18.0 |
| L2 | https://registry.npmjs.org/@solana%2Fweb3.js/3.2.1 | 3.2.1 MIT; Node >=20.18.0 |
| L3 | https://registry.npmjs.org/@solana%2Fwallet-standard-features/1.5.0 | 1.5.0 Apache-2.0 |
| L4 | https://registry.npmjs.org/@wallet-standard%2Fcore/1.1.2 | 1.1.2 Apache-2.0 |
| L5 | https://registry.npmjs.org/@solana%2Fwallet-standard-util/1.2.0 | 1.2.0 Apache-2.0 |
| L6 | https://registry.npmjs.org/@solana%2Fwallet-standard-chains/1.1.2 | 1.1.2 Apache-2.0 |
| L7 | https://registry.npmjs.org/@solana%2Fwallet-adapter-base/0.9.28 | 0.9.28 Apache-2.0 |
| L8 | https://registry.npmjs.org/@solana%2Fwallet-adapter-react/0.15.40 | 0.15.40 Apache-2.0 |
| L9 | https://registry.npmjs.org/@privy-io/react-auth/3.52.2 | 3.52.2 Apache-2.0 |
| L10 | https://registry.npmjs.org/@privy-io/node/0.42.0 | 0.42.0 Apache-2.0 |
| L11 | https://registry.npmjs.org/@turnkey/react-wallet-kit/2.9.0 | 2.9.0 MIT |
| L12 | https://registry.npmjs.org/@turnkey/core/2.15.0 | 2.15.0 MIT |
| L13 | https://registry.npmjs.org/@turnkey/sdk-browser/8.9.0 | 8.9.0 Apache-2.0 |
| L14 | https://registry.npmjs.org/@turnkey/solana/1.1.52 | 1.1.52 Apache-2.0 |
| L15 | https://registry.npmjs.org/@turnkey/iframe-stamper/2.11.1 | 2.11.1 Apache-2.0 |
| L16 | https://registry.npmjs.org/@dynamic-labs/sdk-react-core/5.23.1 | 5.23.1 MIT (legacy SDK) |
| L17 | https://registry.npmjs.org/@dynamic-labs/solana/5.23.1 | 5.23.1 MIT (legacy SDK) |
| L18 | https://registry.npmjs.org/@dynamic-labs/waas-svm/5.23.1 | 5.23.1 MIT |
| L19 | https://registry.npmjs.org/@dynamic-labs/embedded-wallet-solana/5.23.1 | 5.23.1 MIT |
| L20 | https://registry.npmjs.org/@dynamic-labs-sdk/client/1.55.0 | 1.55.0 **OPEN** licence (metadata/archive no verified licence) |
| L21 | https://registry.npmjs.org/@getpara/react-sdk/3.31.0 | 3.31.0 **OPEN** licence |
| L22 | https://registry.npmjs.org/@getpara/web-sdk/3.31.0 | 3.31.0 **OPEN** licence |
| L23 | https://registry.npmjs.org/@getpara/solana-web3.js-v1-integration/3.31.0 | 3.31.0 **OPEN** licence |
| L24 | https://registry.npmjs.org/@dynamic-labs-sdk/client/1.59.0 | 1.59.0 MIT (current headless candidate) |
| L25 | https://registry.npmjs.org/@dynamic-labs-sdk/solana/1.59.0 | 1.59.0 MIT (paired current headless candidate) |

The V13 headless Dynamic SDK pair L24/L25 is a possible MIT candidate for interactive evaluation in lieu of the legacy packages; **OPEN** O9 dependency/compatibility audit, not permission to use the MPC share/delegation path. Para [service terms](https://www.getpara.com/terms-of-service) checked 2026-12-03 are a commercial contract, not evidence that its SDK licence is MIT. For F6 licence-specific program integrations see the separate F6 design and its dated evidence, do not add venue SDKs here.
