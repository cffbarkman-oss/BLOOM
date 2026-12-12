# Embedded and linked wallet port

Q02 sets the pilot order. The external wallet pilot comes first. The public-release direction includes both linked and embedded wallets. Custody and public release each require separate approval.

## Authority at the port

Both wallet kinds take an unsigned request and the exact text shown for approval. The port loads consumed consent from a reservation supplied by trusted composition. The caller cannot supply a grant. For the supported synthetic transfer, the port parses the unsigned bytes, renders the payer, recipient, amount and limits in integer lamports, and includes the network, message digest, session, attempt, quote and validity window. It checks both the exact text and the digest committed with consent. The existing F9 rehearsal rechecks the selected account, signature, eligibility, scope and validity at successive stages. A retry encounters the consumed reservation.

The package exports the contract as types. Signing stays behind the existing decision gate. An internal selector defaults to DenyEmbeddedWallet. Only contract tests supply the synthetic devnet fixture, which holds a fresh ephemeral key in memory. Signing requires the test profile and a fixed non-landable blockhash. Simulation and delivery use in-process recorders. Session keys, recovery and export are optional capability declarations. Both wallet kinds advertise an empty set.

## Threats and review questions

| Threat | Control in the rehearsal | Evidence still needed |
| --- | --- | --- |
| A caller substitutes a recipient, amount or displayed text after consent | Recompute the display from copied wire bytes and verify the stored review digest. Verify the signed message against the original. | A53 display packet and human inspection of the actual approval surface for each supported request |
| An old session survives account switching or recovery | Recheck the selected account and session before each effect. Recovery invalidates the session. | Demonstrate revocation of old devices, credentials, outstanding grants and delegated keys across recovery |
| A retry, copied grant or concurrent request signs twice | Advance the original reservation before signing. An ambiguous outcome consumes the attempt. | A53 shared authorization and crash-recovery evidence across processes |
| A compromised host, delegate or recovery operator gains signing authority | The fixture provides no delegation, recovery or export operation. Public signing stays gated. | Specify who can authorize, co-sign, revoke and recover, and how independent consent survives host or operator compromise |

Custody approval must establish who controls generation and storage, who can access backups or export material, what happens on device loss, and who can initiate, challenge or cancel recovery. Provider selection requires evidence of these controls, deletion and incident response. No provider has been selected.

G8 (F9 design) is **pending external reviewer**. N7 requires two reviewers from different Claude models for critical work, and qualified human review of authority, recovery and fund-moving boundaries (owner decisions of 7 Dec 2026 16:14 and 8 Dec 2026 evening, section C, which dropped the earlier different-model-family requirement). Sol and Astra together count as at most one reviewer. Synthetic evidence exercises the contract only.
