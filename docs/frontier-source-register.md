# Frontier source register

Recorded from the existing frontier design ref on 2026-12-04, before its documents landed
on this branch. Source ref: `origin/docs/frontier-design-2026-12` at `c6c3544b3aea0eb6c1a8850133ce4857d1bd6de8`.
The examples below are exact citations found in that snapshot, not new web probes or
adoption/qualification decisions. They account for additional hosts in the design source
trail while keeping Appendix B about the research map and its measured liveness.
The cited frontier filenames are provenance in that separate ref, not local paths.

Each host has an explicit reasoned exception in `docs/url-allowlist.json`. No wildcard
or scheme/domain collapsing is used. New hosts outside this snapshot still need a source
row or a reasoned exception. Remove an exception and its source-register row together when
its citation is retired. The base privy.io and turnkey.com hosts are already cited in Appendix B.

| Source (one observed citation per host) | Frontier document in the ref | Record date | Reason |
| --- | --- | --- | --- |
| <https://api.github.com/repos/pump-fun/pump-public-docs> | `docs/frontier/anti-snipe-mev.md` | 2026-12-04 | GitHub repository, commit and license metadata citations |
| <https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html> | `docs/frontier/fees-and-consent.md` | 2026-12-04 | OWASP defensive transaction authorization and session security guidance |
| <https://crates.io/api/v1/crates/anchor-lang/1.2.2> | `docs/frontier/onchain-settlement.md` | 2026-12-04 | Rust crate registry metadata and artifact provenance |
| <https://datatracker.ietf.org/doc/html/rfc9700> | `docs/frontier/wallet-signing.md` | 2026-12-04 | IETF protocol security guidance citation |
| <https://docs.anza.xyz/cli/examples/test-validator> | `docs/frontier/meteora-raydium-transactions.md` | 2026-12-04 | Anza local test validator documentation |
| <https://docs.getpara.com/v3/concepts/key-management.md> | `docs/frontier/wallet-signing.md` | 2026-12-04 | Para vendor key-management documentation; qualification remains open |
| <https://docs.privy.io/security/wallet-infrastructure/architecture.md> | `docs/frontier/wallet-signing.md` | 2026-12-04 | Privy vendor wallet architecture and security documentation; qualification remains open |
| <https://docs.pyth.network/pro/best-practices> | `docs/frontier/meteora-raydium-transactions.md` | 2026-12-04 | Pyth provider documentation cited for qualification and evidence design |
| <https://docs.rs/crate/solana-clock/4.0.0/source/src/lib.rs> | `docs/frontier/anti-snipe-mev.md` | 2026-12-04 | Versioned Rust library documentation and metadata |
| <https://docs.turnkey.com/security/non-custodial-key-mgmt.md> | `docs/frontier/wallet-signing.md` | 2026-12-04 | Turnkey vendor key-management and policy documentation; qualification remains open |
| <https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=CELEX%3A32023R1114> | `docs/frontier/compliance.md` | 2026-12-04 | EU legislation references for counsel review |
| <https://fast-check.dev/docs/api/interfaces/Parameters/> | `docs/frontier/claims-ledger.md` | 2026-12-04 | Property-based test configuration and API documentation |
| <https://finance.ec.europa.eu/eu-and-world/sanctions-restrictive-measures/overview-sanctions-and-related-resources_en> | `docs/frontier/compliance.md` | 2026-12-04 | European Commission sanctions references for counsel review |
| <https://html.spec.whatwg.org/multipage/nav-history-apis.html#the-pagetransitionevent-interface> | `docs/frontier/ui.md` | 2026-12-04 | WHATWG HTML and browser messaging standard citations |
| <https://nodejs.org/docs/latest-v20.x/api/test.html> | `docs/frontier/claims-ledger.md` | 2026-12-04 | Node.js standard-library and test-runner API documentation |
| <https://ofac.treasury.gov/system/files/126/virtual_currency_guidance_brochure.pdf> | `docs/frontier/compliance.md` | 2026-12-04 | OFAC sanctions guidance and list references for counsel review |
| <https://playwright.dev/docs/test-snapshots> | `docs/frontier/ui.md` | 2026-12-04 | Playwright browser testing documentation |
| <https://react.dev/learn> | `docs/frontier/ui.md` | 2026-12-04 | React public documentation cited as a candidate framework |
| <https://registry.npmjs.org/@meteora-ag%2fcp-amm-sdk/1.5.1> | `docs/frontier/README.md` | 2026-12-04 | Package metadata, versions and artifact provenance cited by frontier designs |
| <https://svelte.dev/docs/svelte/overview> | `docs/frontier/ui.md` | 2026-12-04 | Svelte public documentation cited as a candidate framework |
| <https://tradingview.github.io/lightweight-charts/docs> | `docs/frontier/ui.md` | 2026-12-04 | Lightweight Charts documentation |
| <https://v4.fast-check.dev/docs/advanced/model-based-testing/> | `docs/frontier/reconciliation.md` | 2026-12-04 | Versioned fast-check model-based testing documentation |
| <https://vite.dev/guide/> | `docs/frontier/ui.md` | 2026-12-04 | Vite public tooling documentation |
| <https://vuejs.org/guide/introduction.html> | `docs/frontier/ui.md` | 2026-12-04 | Vue public documentation cited as a candidate framework |
| <https://web.dev/articles/vitals> | `docs/frontier/ui.md` | 2026-12-04 | Web platform performance measurement documentation |
| <https://www.anchor-lang.com/docs/clients/typescript> | `docs/frontier/onchain-settlement.md` | 2026-12-04 | Anchor reference and test tooling documentation |
| <https://www.dynamic.xyz/docs/embedded-wallets/mpc/overview> | `docs/frontier/wallet-signing.md` | 2026-12-04 | Dynamic vendor wallet documentation and pricing; qualification remains open |
| <https://www.eba.europa.eu/activities/single-rulebook/regulatory-activities/anti-money-laundering-and-countering-financing-terrorism/guidelines-information-requirements-relation-transfers-funds-and-certain-crypto-assets-transfers> | `docs/frontier/compliance.md` | 2026-12-04 | EBA regulatory guidance references for counsel review |
| <https://www.edpb.europa.eu/documents/guideline/guidelines-022025-on-processing-of-personal-data-through-blockchain_en> | `docs/frontier/compliance.md` | 2026-12-04 | EDPB guidance reference for privacy review |
| <https://www.esma.europa.eu/publications-and-data/interactive-single-rulebook/mica> | `docs/frontier/compliance.md` | 2026-12-04 | ESMA regulatory references for counsel review |
| <https://www.fatf-gafi.org/en/publications/fatfrecommendations/documents/guidance-rba-virtual-assets-2021.html> | `docs/frontier/compliance.md` | 2026-12-04 | FATF guidance references for counsel review |
| <https://www.fca.org.uk/firms/cryptoassets/marketing-uk-consumers> | `docs/frontier/compliance.md` | 2026-12-04 | UK FCA regulatory guidance references for counsel review |
| <https://www.fi.se/en/apply-for-authorisation/hitta-tillstand/betalningar/crypto-assets-and-crypto-asset-services/cryptoasset-services/?language=en> | `docs/frontier/compliance.md` | 2026-12-04 | Swedish Financial Supervisory Authority guidance reference for counsel review |
| <https://www.fincen.gov/resources/statutes-regulations/guidance/application-fincens-regulations-certain-business-models> | `docs/frontier/compliance.md` | 2026-12-04 | FinCEN guidance reference for counsel review |
| <https://www.fireblocks.com/dynamic-pricing> | `docs/frontier/wallet-signing.md` | 2026-12-04 | Fireblocks Dynamic pricing redirect citation; not a binding quote or qualification |
| <https://www.getpara.com/pricing> | `docs/frontier/wallet-signing.md` | 2026-12-04 | Para pricing and terms citations; not binding qualification |
| <https://www.gov.uk/government/publications/charity-fundraising-a-guide-to-trustee-duties-cc20/charities-and-fundraising> | `docs/frontier/compliance.md` | 2026-12-04 | UK government guidance reference for counsel review |
| <https://www.helius.dev/sender> | `docs/frontier/anti-snipe-mev.md` | 2026-12-04 | Helius public provider documentation cited for frontier qualification |
| <https://www.irs.gov/taxtopics/tc506> | `docs/frontier/compliance.md` | 2026-12-04 | IRS guidance and registry references for counsel review |
| <https://www.metaplex.com/docs/smart-contracts/token-metadata/update> | `docs/frontier/meteora-raydium-transactions.md` | 2026-12-04 | Metaplex public token metadata documentation |
| <https://www.privy.io/pricing> | `docs/frontier/wallet-signing.md` | 2026-12-04 | Privy pricing citation; not a binding quote or qualification |
| <https://www.sec.gov/rules-regulations/2026/03/s7-2026-09> | `docs/frontier/compliance.md` | 2026-12-04 | SEC regulatory references for counsel review |
| <https://www.turnkey.com/pricing> | `docs/frontier/wallet-signing.md` | 2026-12-04 | Turnkey pricing citation; not a binding quote or qualification |
| <https://www.unicode.org/reports/tr39/tr39-34.html> | `docs/frontier/ui.md` | 2026-12-04 | Unicode security standard citation |
| <https://www.w3.org/TR/WCAG22/> | `docs/frontier/README.md` | 2026-12-04 | W3C accessibility and web standards citations in frontier designs |
