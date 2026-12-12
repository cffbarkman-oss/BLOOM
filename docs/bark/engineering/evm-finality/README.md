# EVM finality and the unknown-outcome flow on Base and BNB Smart Chain

Queue item `spec-evm-finality-outcome`, written 9 Dec 2026. **Spec only.** It changes no code in BLOOM or bark-recon and no fee amount, rate or split (7 Dec 17:22; F-all). Same-model AI work, not an audit. Nothing here is cleared for signing, mainnet or real funds.

| Fact | Value |
| --- | --- |
| Builds on | The order contract [../order-contract/SPEC.md](../order-contract/SPEC.md) (§1.4 states and the B2 flow; §7 Q1–Q3) and the chain identity spec [../multichain/CHAIN-IDENTITY.md](../multichain/CHAIN-IDENTITY.md) (§4 finality vocabulary, FN-1 to FN-8; §5.2 here is the FN-8 nonce proof), both on `main` at `eeb5aa55`. |
| Owner decisions applied | 6 Dec #7 (unknown outcome: prove it cannot still land **and** did not execute; expiry alone is not enough); 8 Dec B1 (no custody) and B2 (wallet never answers); 6 Dec #4 (keep finality and observation date; minimise unrelated wallet history); 9 Dec evening D1 (a detected EVM venue change pauses quotes and trading); P6 (BNB testnet rehearsals need a plan and Charlie's sign-off); F2, F5, F-all; VISION (missing evidence never means safe). |
| What it adds | Per-chain finality stages and their user wording; the EVM form of the two B2 proofs; token approvals; replacement and cancel handling; timing bounds; the mapping to the order contract's states; acceptance cases. |
| Where code lands | BLOOM, after the bark-recon import (7 Dec 23:15 Q6 b; B8). It needs the EVM read client (`evm-02-finality-reads` in CHAIN-IDENTITY §5.2) and the order contract's `attempt-wallet-handoff` and `attempt-close-proof` work. Any EVM signing needs its own owner decision first (CHAIN-IDENTITY CI-4; survey Q1). |
| Review tier when built | CRITICAL (wallet outcome, recovery, money path): Fable 5.2 implements, two reviewers from different Claude models, separate test-only checks, Charlie's merge is the sign-off. |

## 0. Sources and marks

All web pages and RPC probes were read on **2026-12-09** (UTC). Pages were fetched with `curl -sL`; no web-search tool, no sign-ups, no keys. RPC probes used public keyless endpoints on the **testnets only**. No mainnet endpoint was queried and no transaction was sent. The Etherscan key was not used.

| Key | Source |
| --- | --- |
| BF | Base, "Transaction Finality": https://docs.base.org/base-chain/network-information/transaction-finality.md (same text at `/specifications/transactions/transaction-finality.md`) |
| BD | Base, "200ms Native Blocks" (Denim): https://docs.base.org/upgrades/denim/200ms-blocks.md |
| BO | Base, "Transaction Ordering": https://docs.base.org/specifications/transactions/transaction-ordering.md |
| BN | Base, `eth_getTransactionCount`: https://docs.base.org/base-chain/api-reference/ethereum-json-rpc-api/eth_getTransactionCount.md |
| BS | Base, `base_transactionStatus`: https://docs.base.org/base-chain/api-reference/base-api/base_transactionStatus.md |
| BT | Base, "Base Transactions" (EIP-8430): https://docs.base.org/specifications/base-transactions.md |
| BE | Base, "Everest": https://docs.base.org/upgrades/everest/overview.md |
| BV | Base, "Validity Transactions" and "Predicates and Safety": https://docs.base.org/specifications/build-transaction/validity-transactions.md, https://docs.base.org/specifications/build-transaction/predicates-and-safety.md |
| BI | Base, "Isthmus": https://docs.base.org/upgrades/isthmus/overview.md |
| OD | OP Stack spec, deposits: https://raw.githubusercontent.com/ethereum-optimism/specs/main/specs/protocol/deposits.md. Same caveat as OV. |
| OV | OP Stack spec, derivation: https://raw.githubusercontent.com/ethereum-optimism/specs/main/specs/protocol/derivation.md. Base runs its own clients (`base-reth-node`, `base-consensus`, per BD). That they follow these OP rules is **unverified**. |
| BA | BNB Chain, "BSC API list" (Finality API): https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/bsc-api-list/ |
| B126 | BEP-126 Fast Finality: https://raw.githubusercontent.com/bnb-chain/BEPs/master/BEPs/BEP126.md |
| B520 | BEP-520 (millisecond block time): https://raw.githubusercontent.com/bnb-chain/BEPs/master/BEPs/BEP-520.md |
| B619 | BEP-619 (0.45 s blocks, status "Enabled"): https://raw.githubusercontent.com/bnb-chain/BEPs/master/BEPs/BEP-619.md |
| BFm | BNB Chain, "Fermi" hardfork: https://docs.bnbchain.org/announce/fermi-bsc/ |
| BP | BNB Chain, "Pascal" hardfork: https://docs.bnbchain.org/announce/pascal-bsc/ |
| EA | Ethereum execution APIs, block tags: https://raw.githubusercontent.com/ethereum/execution-apis/main/src/schemas/block.yaml |
| ES | Ethereum execution APIs, `eth_sendTransaction` ("Signs and submits a transaction", returns a 32-byte hash): https://raw.githubusercontent.com/ethereum/execution-apis/main/src/eth/submit.yaml |
| XS | Ethereum execution specs, Prague `fork.py`, branch `master`: a transaction is invalid unless its nonce equals the sender's nonce ("nonce too low" / "nonce too high"); the nonce is raised before execution; an L1 header timestamp must be greater than its parent's. https://raw.githubusercontent.com/ethereum/execution-specs/master/src/ethereum/forks/prague/fork.py |
| E1898 | EIP-1898 (block hash parameter, `requireCanonical`), status Final: https://raw.githubusercontent.com/ethereum/EIPs/master/EIPS/eip-1898.md |
| E7702 | EIP-7702 (set EOA code), status Final: https://raw.githubusercontent.com/ethereum/EIPs/master/EIPS/eip-7702.md |
| E1193 | EIP-1193 (wallet provider errors), status Final: https://raw.githubusercontent.com/ethereum/EIPs/master/EIPS/eip-1193.md |
| E5792 | EIP-5792 (`wallet_sendCalls`): https://eips.ethereum.org/EIPS/eip-5792 |
| EO | ethereum.org, "Transactions" (nonce): https://raw.githubusercontent.com/ethereum/ethereum-org-website/dev/public/content/developers/docs/transactions/index.md |
| GE | go-ethereum, `core/txpool/legacypool/legacypool.go` (`PriceBump: 10`) and `cmd/utils/flags.go` (`txpool.pricebump`), branch `master` |
| UR | Uniswap Universal Router source, `contracts/UniversalRouter.sol`, branch `main`: https://raw.githubusercontent.com/Uniswap/universal-router/main/contracts/UniversalRouter.sol; token payments in `contracts/modules/Permit2Payments.sol` (`payOrPermit2Transfer` calls Permit2 `transferFrom` from the caller) and `contracts/base/Dispatcher.sol` (`PERMIT2_PERMIT` command), same branch (GPL-3.0-or-later; described here, not copied) |
| PV2 | PancakeSwap v2 router source, `contracts/PancakeRouter.sol`, branch `master`: https://raw.githubusercontent.com/pancakeswap/pancake-swap-periphery/master/contracts/PancakeRouter.sol (GPL; described only, P7). Its token swaps pull the input with `safeTransferFrom(path[0], msg.sender, …)`. |
| E20 | ERC-20 token standard, status Final: https://raw.githubusercontent.com/ethereum/ercs/master/ERCS/erc-20.md (`approve` "overwrites the current allowance with `_value`"; `allowance`; `Approval` event) |
| P2A | Uniswap Permit2, `src/AllowanceTransfer.sol`, branch `main`: https://raw.githubusercontent.com/Uniswap/permit2/main/src/AllowanceTransfer.sol (`approve(token, spender, amount, expiration)` set by `msg.sender`; `permit` by signature; `transferFrom` spends the caller's allowance; described, not copied) |
| TS | Queue report `res-evm-testnet-survey` (`/home/bark/code/bark-queue/reports/2026-12-09/`, netcup, not in git), probes 01:16–01:21 UTC |
| DV | Queue report `res-base-venue-dossiers` (same folder), DV-16 and "Base finality and RPC" |
| BD-D | Queue report `res-bnb-venue-dossiers` (same folder), §1.4 and D11 |
| BRP | Queue report `res-bsc-testnet-read-path` (same folder), probes 2026-12-09 12:29–12:45 UTC, R1 and R2 |
| P | Testnet probes by this item, 2026-12-09 14:54–14:56 UTC (§2.4) |
| OC, CI | This repo: the order contract and chain identity specs named above |
| DEC | Owner decisions, `docs/bark/context/DECISIONS.md` and the live copy on netcup |

Marks used below:

- **doc**: a vendor or protocol document says so. It was read, not tested.
- **spec**: a final EIP or an enabled BEP. Normative text, not a test.
- **observed**: seen in a testnet probe (P or TS). Testnet only. Mainnet may differ.
- **unverified**: not established. The text says what was looked at. Unverified never means "works" or "safe".

## 1. Why EVM is different from Solana

The B2 flow in OC §1.4 was written for Solana. Its two proofs rest on Solana facts that EVM chains do not have.

| Need | Solana (OC §1.4) | EVM (Base, BNB) |
| --- | --- | --- |
| Validity window | The blockhash. After `lastValidBlockHeight` the transaction cannot land at all and costs nothing. | **None in the protocol** for normal transactions. A swap router checks a `deadline` against `block.timestamp` (UR, PV2). After the deadline the transaction can still be **included and fail**: it uses its nonce and charges a network fee. (spec/doc; UR, PV2 read 2026-12-09) |
| One sender, one slot | none | The account **nonce**: "a sequentially incrementing counter which indicates the transaction number from the account" (EO). A transaction is valid only when its nonce equals the sender's current nonce, and the nonce rises even if the call then fails (XS). So each nonce is used once. |
| List the user's transactions | `getSignaturesForAddress`, page by page | **No standard RPC lists an account's transactions.** The nonce gives the count of transactions an externally owned account (EOA) sent; identifying each one needs a block scan or an indexer (§6.4). |
| Commitment | `processed`, `confirmed`, `finalized` | Block tags `latest`, `safe`, `finalized` (EA). Their meaning and timing differ per chain (§2). |
| Replacement | Not possible: a new blockhash makes a new transaction | A second transaction with the **same sender and nonce** and a higher fee replaces a pending one ("speed up", "cancel" in wallets). (BV "Replacement"; GE) |
| Who can act for the account | Only the key holder | Also code: a smart-contract account, or an EOA with an EIP-7702 delegation, can be called by others without moving the account nonce (E7702; §6.2). |
| Token allowance | No separate step in OC §1.4: the trade transaction itself carries the owner's signature | Paying with an ERC-20 (every sell; a buy paid in a token) needs an allowance for the venue's spender first, set by its **own transaction** with its own nonce. The PancakeSwap v2 router pulls the input from the caller with `transferFrom` (PV2); the Universal Router pulls it through Permit2, which needs an ERC-20 allowance to Permit2 and a Permit2 allowance to the router (UR, P2A). So a first sell is two or three wallet requests (§4.1). (spec: E20; source: PV2, UR, P2A, read 2026-12-09) |

So the EVM form of B2 needs a deadline that the contract enforces, a finalized block to read it at, nonce accounting for proof 2, and approvals kept outside the trade's nonce window (§4.1). A missing piece means the proof is `unavailable` and the attempt stays unknown.

## 2. Finality stages per chain and their wording

### 2.1 Base (chain id 8453; Base Sepolia 84532)

| Stage | Block tag | What it means | Timing | Source |
| --- | --- | --- | --- | --- |
| Sent | none (no receipt) | The wallet returned a hash. Bark has not seen it in a block. Base has **no public mempool**, and the public endpoints do not serve `txpool` methods or `base_transactionStatus`. "Not seen" never means "dropped". | — | doc: BO "Mempool Visibility"; BS |
| Included | `latest` (unsafe) | In an L2 block built by the sequencer. "Near 0% probability of a reorg" (less than 0.00000002% of mainnet transactions ever reorged). An unsafe block can still be replaced when L1 data does not match. | about 200 ms | doc: BF stage 1; BD; OV "Processing unsafe payload attributes" |
| Posted to Ethereum | `safe` | The batch with this block is on Ethereum L1. "Effectively 0%" reorg; the safe head moves back only after an L1 reorg. | about 2 min (doc); 91 s observed 14:54 UTC; about 180 s observed 01:17 UTC | doc: BF stage 2; OV; observed: P1, TS §4 |
| Final | `finalized` | The L1 batch is older than 2 epochs (64 L1 blocks). "In practice impossible to reverse." | about 20 min (doc); 19.3 min observed 14:54 UTC; 20.7 min observed 01:17 UTC | doc: BF stage 3; observed: P1, TS §4 |

Base produces one block every 200 ms since Denim (Base Sepolia 2026-10-21 18:00 UTC, mainnet 2026-11-05 18:00 UTC). Each block has its own unsafe, safe and finalized lifecycle. `block.timestamp` stays in **whole seconds**, so five blocks share one second; the full time is in the RPC field `timestampMs` (doc: BD; observed: P2).

### 2.2 BNB Smart Chain (chain id 56; BSC testnet 97)

| Stage | Block tag | What it means | Timing | Source |
| --- | --- | --- | --- | --- |
| Sent | none | The wallet returned a hash. Not seen in a block. | — | — |
| Included | `latest` | In a block. Can still be reorged. | 0.45 s blocks since Fermi (testnet 2025-11-10, mainnet 2026-01-14) | spec: B619; doc: BFm; observed: TS §4 (0.453 s) |
| Justified | `safe` | "The latest justified head block": the next block carries a 2/3 validator attestation for it. | about one block | doc: BA; spec: B126 |
| Final | `finalized` | Fast finality: two consecutive justified blocks finalize the earlier one; "block n achieves economic finality by block n+2". Reverting it needs at least 1/3 of validators to break voting rules. | about 1.1 s (B619); `latest − finalized` = 2 blocks in 5 of 5 samples (TS) | spec: B126, B619; doc: BA; observed: TS §4 |

If fast finality stops, the `finalized` tag stops moving and the chain falls back to probabilistic finality. After Fermi that is 176 blocks (about 79 s) for more than 1/2 of validators and 240 blocks (about 108 s) for more than 2/3 (spec: B619 §6.3). The BA page still gives the pre-Fermi figures (1.5 s blocks, TurnLength 8, 88 and 120 blocks). The two disagree, so **Bark hard-codes no depth** (CI §4.1; BD-D D11). `block.timestamp` stays in seconds; the millisecond part sits in the header's `MixDigest`, and consecutive blocks can share a second (spec: B520; observed: P4).

### 2.3 Wording rules

| Rule | Basis |
| --- | --- |
| W-1. Every "final" label names the chain and the stage. Bark never shows "Confirmed" alone, and never calls `latest` or `safe` final. | DV-16; OC §1.4 ("Do not call `confirmed` finalized"); CI FN-1 |
| W-2. Only a read at the `finalized` tag counts as final. A block count or "N confirmations" never does. | CI FN-1, FN-5 |
| W-3. Every text shown before `finalized`, and every unknown-outcome text, ends with "Don't retry." | DEC 6 Dec #7 |
| W-4. An unknown fee or time is shown as "unknown", never as 0. | F5; VISION |

User text per stage (proposed wording; the internal state is the CI §4.1 vocabulary):

| Internal state (CI §4.1) | Base | BNB Smart Chain |
| --- | --- | --- |
| `pending`, no receipt | "Sent. Not in a block yet. Don't retry." | same |
| `pending`, receipt at `latest` | "Included on Base. Not final yet. Usually final in about 20 minutes. Don't retry." | "Included on BNB Chain. Not final yet. Don't retry." |
| `confirmed` (`safe`) | "Posted to Ethereum. Not final yet. Don't retry." | Not shown. The stage lasts about one block; the user keeps seeing "Included". |
| `finalized` | "Final on Base." | "Final on BNB Chain." |
| `reorged` | "Outcome unknown. Don't retry." plus "The block with this transaction was replaced." | same |
| `unavailable` | "Outcome unknown. Don't retry." plus "Bark cannot check right now. It will try again." | same |
| finality delayed (§8) | "Base finality is delayed. Bark keeps checking. Don't retry." | "BNB Chain finality is delayed. Bark keeps checking. Don't retry." |

Whether the `confirmed` track of the projection uses `safe` is CI Q3 (open). This table does not depend on that answer: it names the tag the user is shown.

### 2.4 What this item observed (probe P, testnets only)

| # | Probe (2026-12-09, UTC) | Result |
| --- | --- | --- |
| P1 | Base Sepolia `https://sepolia.base.org`, `eth_chainId` and blocks at `latest`, `safe`, `finalized`, 14:54 | chain id `0x14a34`. latest 69,531,046; safe −452 blocks (−91 s); finalized −5,794 blocks (−1,159 s, about 19.3 min). |
| P2 | Base Sepolia, six consecutive blocks below finalized | `timestamp` 1796826918 four times, then 1796826919 twice; `timestampMs` rises by exactly 200 per block. Seconds never went backwards. |
| P3 | Base Sepolia nonce and receipt reads | `eth_getTransactionCount` answered at tag `finalized` and at `{blockHash, requireCanonical: true}` (E1898). It also answered 200,000 blocks below finalized; the address used has a fixed nonce, so this does not show real historical state (**unverified**). `eth_getTransactionReceipt` for an unused hash returned `null`, with no error. |
| P4 | BSC testnet `https://bsc-testnet-dataseed.bnbchain.org`, 14:55–14:56 | chain id `0x61`. Consecutive blocks share whole-second timestamps; `milliTimestamp` is present. `eth_getTransactionCount` at tag `finalized` failed with `-32000 missing trie node` **4 of 4 times**, but the same read at the finalized block's hash answered. Numeric blocks 10 and 100 below `latest` answered; 1,000, 10,000, 50,000 and 200,000 below failed with `missing trie node`. |

What follows from P: a proof read must name one block by hash, not a tag; old state is often unavailable on free endpoints, so Bark reads the starting nonce at handoff (§4); a `null` receipt is not evidence of anything.

## 3. Rules for every proof read

| ID | Rule | Basis |
| --- | --- | --- |
| R-1 | **One block, by hash.** Each proof is read against one finalized block `F`: read the block at the `finalized` tag once, then do every state read at `{blockHash: F.hash, requireCanonical: true}` (E1898). Never combine answers from separate tag reads. | E1898; P3, P4 (tag reads fail or move between calls) |
| R-2 | **Right chain.** Each RPC source is checked by `eth_chainId` and genesis block hash against the chain registry before use, and again when a proof is completed. A mismatch makes every read from it `unavailable`. | CI §1.1; devnet rule pattern (AGENTS.md) |
| R-3 | **Errors are unavailable.** An HTTP error, rate limit (403, 413, 429), timeout, `missing trie node`, an unknown tag or a malformed answer makes that proof `unavailable`. It is never read as "nothing found". | VISION; CI FN-5, FN-6; TS T2, T3; P4 |
| R-4 | **`null` proves nothing.** A `null` from `eth_getTransactionReceipt` or `eth_getTransactionByHash` means "this node did not return it". It never means "did not land" or "was dropped". | P3; BO (no public mempool); BS |
| R-5 | **No fallback.** If `finalized` cannot be read, Bark does not use `latest`, `safe`, a block depth, or BNB's `eth_getFinalizedHeader` (which mixes in probabilistic finality, BA). Using it would need its own owner decision. | CI FN-1, FN-5; B2 ("checked at finality") |
| R-6 | **Proofs do not depend on `eth_getLogs`.** Free endpoints refuse or cap it, per endpoint (BSC testnet: `bsc-testnet-dataseed.bnbchain.org` and `bsc-testnet.bnbchain.org` refuse it with `-32005`, `bsc-prebsc-dataseed.bnbchain.org` returns logs, BRP R1, R2 of 2026-12-09; Base Sepolia: 200-block cap; TS T2, T3). Proofs use block, nonce, code and receipt reads only. | TS; BRP |
| R-7 | **Time compare is strict.** The deadline has passed only when `F.timestamp > deadline`, in whole seconds. Equal is not enough: both routers still execute when `block.timestamp == deadline`, and on Base five blocks share that second. | UR (`block.timestamp > deadline` reverts); PV2 (`deadline >= block.timestamp` passes); BD; P2 |
| R-8 | **Keep little.** For transactions of the owner that do not match (§6.5), keep only hash, nonce, block, `to`, the 4-byte selector and the reason. No other wallet history is stored. | DEC 6 Dec #4 ("minimise unrelated wallet history") |
| R-9 | **Evidence is saved** with the attempt: chain key, RPC source name (never a URL that carries a key), block numbers, hashes and timestamps of `S`, `Sf`, `D`, `D+1` (§6.1) and `F`, the nonces read, the approval records (§4.1), each identified transaction and its match reason, and the time of each read. | OC §1.4; DEC 6 Dec #4 |

## 4. What Bark records before the wallet handoff

The order contract saves `handed-off` before the wallet is called (OC §1.4). For EVM the same save also holds:

| Field | Read | Why |
| --- | --- | --- |
| `chainKey`, chain id, genesis hash | registry and R-2 check | R-2 |
| `owner` and `ownerCodeAtS` | `eth_getCode(owner, S.hash)` | §6.2: proofs need a plain EOA |
| `S` = number, hash, timestamp of the `latest` block | `eth_getBlockByNumber("latest")` | start of the proof 2 window |
| `n0` = account nonce at `S` | `eth_getTransactionCount(owner, {blockHash: S.hash})` | §6.3. Read now, because old state is often gone later (P4). |
| `Sf` = number, hash of the `finalized` block, and `n0f` = nonce at `Sf` | same reads at `Sf` | fallback window start if `S` is later reorged out (§6.1) |
| `call` = `{chainId, from: owner, to, value, data}` exactly as Bark built it | built by Bark | defines "the exact transaction Bark built" (§6.5) |
| `deadline` (Unix seconds) and the router entry point | built by Bark | proof 1 (§5.1) |
| `approvals` | each spender on the path with its allowance read at `{blockHash: S.hash}`; each approval Bark built for this order (§4.1) with its `call`, and its hash, nonce and block once known | §4.1 rule A-2; §6.5 |
| wallet method | `eth_sendTransaction` through the wallet provider ("signs and submits", returns a hash; ES, E1193) | §9: other methods, such as `wallet_sendCalls` (E5792, returns a batch id), are not qualified |

If any read fails, Bark does not hand the transaction to the wallet. The attempt stays `quoted` and then expires as in OC §1.4. Nothing was sent, so nothing is unknown.

### 4.1 Token approvals

A Solana trade needs no approval step, so OC does not cover it. On EVM it sits before the trade (§1) and must stay out of the trade's proof window.

- **Rule A-1. An approval is its own wallet request.** Bark builds it as ERC-20 `approve(spender, amount)` on the input token (E20) or as Permit2 `approve(token, spender, amount, expiration)` (P2A). `spender` is the venue contract on the pinned path (the router, or Permit2), never a Bark address: the keeper holds no token approval (OC §3). It is shown and consented to as its own step (token, spender, amount). Before the wallet call Bark saves the approval's `call` `{chainId, from, to, value, data}`; its hash, nonce and block are added when known. An approval is not an order attempt: it moves no tokens and never makes an order `done` or `closed-not-executed`.
- **Rule A-2. The trade waits until the approvals are in.** Bark hands off the trade only when, at `S` (§4), the allowance read at `{blockHash: S.hash}` covers the trade's input amount for every spender on the path, and every approval of this order whose hash Bark knows has its receipt in a block at or below `S` and a nonce below `n0`. So §6.3 never counts it. Bark never requests the approval and the trade back to back: a wallet that queued both would put the approval at `n0`, inside the window, where its `to` (the token contract) makes it a §6.5 match, and the attempt could never close.
- **Approval not in.** While A-2 does not hold (for example the approval has no hash, timed out, or has no receipt at or below `S`), the trade is not handed off. The trade attempt stays `quoted` and expires as in §4: no trade was sent, so no trade outcome is unknown. The approval shows the §2.3 stage text ("Sent. Not in a block yet. Don't retry."). It needs no B2 proof: it moves no tokens, and a repeat of the same call sets the same allowance again (E20 "overwrites the current allowance").
- **Approval inside the window.** An approval of this order can still lie inside the window: after the fallback to `Sf` (§6.1), or when its hash never arrived and an older allowance already covered the trade. §6.5 records it as "this order's approval, not a match" when its call equals a recorded approval `call` and its receipt shows no `Transfer` of `assetMint` or `outputMint` to or from `owner`. An approval whose amount the user changed in the wallet differs from the recorded `call` and counts as a match there (fails safe; which wallets allow that is **unverified**, §12).
- **Signed permits.** An allowance given by an off-chain signature (Permit2 `permit`, the Universal Router `PERMIT2_PERMIT` command; P2A, UR) uses another wallet method, which §4 does not qualify. Not used in v1.

## 5. Proof 1: it can no longer trade

### 5.1 Deadline passed at a finalized block (required)

- **Rule D-1.** Bark builds an EVM trade only through an entry point that checks a deadline on chain. Today that means:
  - Uniswap Universal Router: the three-argument `execute(commands, inputs, deadline)`, which reverts when `block.timestamp > deadline`. The two-argument `execute(commands, inputs)` has **no** deadline and is never used. `executeSigned` takes an off-chain route signature and is never used (B1: no relayed or unattended execution). (UR `main`, read 2026-12-09. That the deployed Base and BNB routers have the same code is **unverified**; pin per CI PK-7.)
  - PancakeSwap v2 router: every swap function takes a `deadline` and requires `deadline >= block.timestamp` (PV2 `master`, read 2026-12-09; the deployed BSC router is not on Sourcify, TS T10: **unverified**).
  - PancakeSwap Infinity, Clanker v5 (trades through the Universal Router per DV), Four.meme and Aerodrome: the deadline check is **unverified** (not read, 2026-12-09). Until a venue path is verified, Bark builds nothing for it.
  - This is the EVM twin of OC §1.4 "Bark never builds a durable-nonce transaction": without an on-chain deadline, proof 1 could never hold.
- **Proof.** Read `F` at the `finalized` tag (R-1). Proof 1 holds when `F.timestamp > deadline` (R-7).
- **Why it works.** Whole-second timestamps never go backwards. On Base a block's second may not be earlier than its parent's (doc: BD "Validation"). On BNB the second stays in `Header.Time` and only the millisecond part is new (spec: B520); that a child's time is never below its parent's is the Ethereum header rule (XS, which even requires "greater" on L1) and was seen in P4, but BNB's own header check was not read (**unverified**). So every block after `F` has `timestamp ≥ F.timestamp > deadline`, and the router reverts in all of them, whatever nonce, fee or hash the wallet used.
- **What it does not prove.** The transaction itself can still be included later and fail. Then it uses a nonce (raised before execution, XS) and charges a network fee, and moves no tokens (UR, PV2 revert the whole call). Bark cannot bound that fee; the wallet set it. It is shown as "unknown" (W-4).
- **Known deadline.** The deadline counts only if Bark knows the calldata that was signed. Bark knows it when the wallet returned a hash and the transaction read by that hash has `to`, `value` and `data` equal to `call`, or when the wallet path is qualified as never changing `to`, `value` or `data`. Which wallets change calldata is **unverified** (2026-12-09). This is OC §7 Q1 A applied to EVM: until a path is qualified, proof 1 is not available and the attempt stays unknown.

### 5.2 Nonce used at a finalized block (when the nonce is known)

- This is CI FN-8: for EVM, "cannot still land" is proved by the account nonce at a `finalized` block being past the transaction's nonce, with no receipt for its hash. Q1 (§11) option A would amend FN-8.
- Bark knows the attempt's nonce `n` only from the wallet's answer, on time or late: the hash, looked up with `eth_getTransactionByHash` (R-4: a `null` gives nothing), or a signed transaction.
- **Rule N-1. Read the hash at once.** As soon as a hash arrives, Bark reads the transaction by hash and saves its `nonce`, `to`, `value` and `data` with the attempt (R-9), and keeps trying until it has them. The same read gives the calldata for §5.1 "Known deadline". A transaction that a wallet "cancel" replaced never lands in a block, so after the cancel is included its nonce and calldata can come only from a source that saw it while it was pending. Candidate sources, all **unverified** (not tested, 2026-12-09): `eth_getTransactionByHash` sent through the wallet's own EIP-1193 provider (`request`, E1193), since the submission path "still sees your transaction" (BO "Mempool Visibility"); on BNB Smart Chain, a public node that the pending transaction reached (not read or tested).
- **Base.** Base nodes do not gossip pending transactions: a node that is not the sequencer only forwards what it receives (BO "Mempool Visibility"). The public endpoints serve neither the `txpool` methods nor `base_transactionStatus` (BO; BS). So a Base endpoint that the wallet did not submit through does not hold the pending transaction. If the user cancels before Bark has read the hash, `n` and the calldata are never learned from such an endpoint: proof 5.2 is `unavailable`, and proof 5.1 holds only on a wallet path qualified as keeping `to`, `value` and `data` (§5.1).
- **Proof.** At `F`, `eth_getTransactionCount(owner, {blockHash: F.hash}) > n`. Then nonce `n` is used in final history, and no transaction from `owner` with nonce `n` can ever be included ("nonce too low", XS).
- Which transaction used `n` is found by §6.4. If it is the exact transaction or a speed-up of it (§6.5), chain status decides (landed or failed). If it is a different transaction (for example a wallet "cancel"), this attempt's transaction can never be included.
- It adds to §5.1; it does not replace it. A copy of the same calldata signed with another nonce is not covered by `n`. Whether any wallet does that is **unverified**; the deadline covers it either way.

### 5.3 What the user may be told

| Proofs held | Bark may say | Residual risk |
| --- | --- | --- |
| Neither | "Outcome unknown. Don't retry." | open |
| 5.1 only | "This order can no longer trade." | A late copy can still be included and fail, charging an unknown network fee. |
| 5.1 and 5.2 | "This order can no longer trade, and this transaction can no longer be included." | none known for this nonce |
| 5.2 only | Not enough. Without the deadline, a copy at another nonce is not excluded. | open |

Whether "5.1 only" is enough for a close is **Q1** (§11). Until Charlie answers, the strict option applies: a close needs 5.1 **and** 5.2. In practice a wallet that never answers gives no nonce, and neither does a hash that a cancel replaced before Bark read it (§5.2 N-1), so on EVM such an attempt stays unknown until Q1 is answered.

## 6. Proof 2: it did not execute

### 6.1 The window

- Proof 2 is read only once proof 1 holds at a finalized block `F` (§5.1). Its window is then fixed and does not grow.
- Start: block `S` from §4. If `S` is no longer canonical when the proof is read (the block at `S.number` under `F` has another hash), the start falls back to `Sf` and `n0f`. `Sf` was already final, so it cannot move. If `Sf` data is missing, proof 2 is `unavailable`.
- End: block `D`, the last block with `timestamp ≤ deadline`. Bark finds it from block headers read by number between the start and `F` (for example by bisection on `timestamp`). It checks `D.timestamp ≤ deadline < (D+1).timestamp` and `(D+1).parentHash = D.hash`, and that `F` is still the block at `F.number` after these reads (R-1). `F.timestamp > deadline`, so `D` lies below `F` and is final.
- Why `D` is enough: proof 1 needs the signed calldata to be known (§5.1 "Known deadline"), and every block after `D` has `timestamp > deadline` (§5.1 "Why it works"), so this attempt's transaction reverts in all of them, whatever its nonce, fee or hash. An owner transaction in a later block cannot be this attempt's trade. It is recorded as "after deadline, not a match" (§6.5). A user who trades the same token after the deadline can still close.
- At close: OC §1.4 re-reads both proofs when the user closes. On EVM that re-read takes a new finalized block `F'` and confirms R-2, `F'.number ≥ F.number`, `F'.timestamp > deadline`, the §5.2 nonce if it was used, and that every evidence block (the start block, `D`, `D+1`, the block of each identified transaction; R-9) still has its recorded hash at its height under `F'`. A changed hash is a finality fault: halt and report (CI FN-4). The window is not extended to `F'`, and owner transactions after `D` are not searched again.

### 6.2 Only a plain EOA can be proven

- `owner` must have **no code** at `S` and at `F` (`eth_getCode` returns `0x`). Otherwise proof 2 is `unavailable`.
- Why: a smart-contract account (ERC-4337 account, Safe) sends its trades through someone else's transaction, so the owner's own nonce shows nothing. An EOA with an EIP-7702 delegation (code `0xef0100 || address`) runs that code when others call it, also without a nonce change (E7702). EIP-7702 is live on Base since Isthmus (mainnet 2025-05-09, doc: BI) and on BNB since Pascal (mainnet 2025-03-20, BEP-441, doc: BP).
- A delegation set and cleared inside the window still shows: processing a 7702 authorization raises the account nonce by one (E7702 step 9), so the accounting in §6.3 fails and the proof is `unavailable`.
- Whether Bark accepts smart accounts at all is **Q2** (§11).

### 6.3 Nonce accounting

Read `nF = eth_getTransactionCount(owner, {blockHash: F.hash})`. Let `k = nF − n0`.

- **`k = 0`.** The plain EOA sent no transaction that was included between `S` and `F`. Proof 2 holds for the window. This needs only reads at `S` (done at handoff) and `F`.
- **`k > 0`.** Nonces are used in order: nonce `m + 1` can only be included after nonce `m` (XS). Bark matches the nonces `n0`, `n0 + 1`, … in that order, each to **exactly one** identified, final transaction whose sender is `owner`, until all `k` are matched or one is matched to a transaction in a block after `D`. That nonce and every higher one were used after the deadline and need no further search. Base deposit transactions (type `0x7e`) count: they raise the sender's nonce (OD "Nonce Handling"). If a nonce before that point has no identified transaction, or the source failed (R-3), proof 2 is `unavailable`. Where the source serves state at `D`, the nonce read at `D.hash` (as in the §6.4 nonce bisection) gives the window's count directly: every nonce from `n0` to that value minus one must be matched. This check is what makes the list complete; it does not depend on trusting one source.
- **`k < 0`**, or `nF` below a nonce recorded earlier, cannot happen once the §6.1 check has passed (the start block is canonical under `F`). If it is seen, it is a fault: halt the attempt and report (CI FN-4).

### 6.4 Finding the owner's transactions when `k > 0`

| Source | Works when | Limits (2026-12-09) |
| --- | --- | --- |
| Late answer | the wallet returned a hash | covers only that transaction |
| Block scan: `eth_getBlockByNumber(n, true)` for every block in the window, keep transactions whose `from` is `owner` | the endpoint allows the call volume | The window runs from the start to `D`, about deadline minus handoff. With the §8 deadline of at most 10 minutes that is up to about 3,000 Base blocks or about 1,300 BSC blocks, one call each. To place the first nonce after `D` (§6.3), the scan may go on past `D`, at most to `F`. Base: the public endpoint returned HTTP 403 after about 40 quick calls (TS T3). BSC: 10K requests per 5 min (TS §3). Feasibility on free endpoints is **unverified**. |
| Nonce bisection: `eth_getTransactionCount` at block numbers inside the window to find where each nonce moved, then read that one block | the endpoint serves historical state for the whole window | BSC testnet public endpoint: no state 1,000 blocks back (P4). Base Sepolia answered a deep read, but that did not prove real history (P3). **Unverified** for mainnet. |
| An indexer listing the owner's transactions | a qualified free source exists | None qualified. Per the queue's Etherscan note for this item (owner pick B3), the free Etherscan v2 plan answers only contract source and ABI calls for chains 8453 and 56 (not tested by this item). |

Until a source is qualified for a chain, the `k > 0` case is `unavailable` there and the attempt stays unknown. That is safe and may be slow. A research item to qualify a source is proposed in §13.

### 6.5 What counts as a match on EVM

OC §7 Q2 A (broad) applies, translated to EVM. The first row that fits decides:

| Identified final transaction from `owner` in the window (start to `D`) | Result |
| --- | --- |
| Its `{chainId, from, to, value, data}` equals `call` (it may differ in nonce, gas and fee fields, which the wallet sets) | It is this attempt's transaction, also after a "speed up". Record its hash. Chain status at `finalized` decides `landed` or `failed`; settlement decides the fill. Never closable. |
| Its `{chainId, from, to, value, data}` equals the recorded `call` of an approval of this order (§4.1), and its receipt shows no `Transfer` of `assetMint` or `outputMint` to or from `owner` | Not a match: "this order's approval". Keep only the R-8 fields. |
| Its `to` is a contract on the venue path in `allowedVenues` (router, pool manager, Permit2), or the token contract of `assetMint` or `outputMint` | **Match.** The attempt stays unknown; the match is shown. |
| Its receipt shows an ERC-20 `Transfer` of `assetMint` or `outputMint` to or from `owner` | **Match.** |
| Bark cannot decode it, or its type is unknown (for example a future type `0x79`, §6.6) | **Match.** |
| A zero-value transaction to `owner` itself with empty data (a wallet "cancel") | Not a match. It is evidence for §5.2. |
| Anything else, decoded, touching neither token nor venue | Not a match. Keep only the R-8 fields. |

Owner transactions in blocks after `D` are outside the window (§6.1). The nonce accounting may identify some of them (§6.3). Each is recorded as "after deadline, not a match", with the R-8 fields only. One whose `{chainId, from, to, value, data}` equals `call` is this attempt's transaction: chain status decides, and it must have failed; `status` 1 is a severe fault (§9).

Transactions sent to the owner by others are not the owner's and are not checked, as in OC §1.4.

### 6.6 Chain upgrades that change the nonce model

- Base plans "Base Transactions" (type `0x79`, EIP-8430) in the Everest upgrade. They add **parallel nonce lanes** held by a Nonce Manager precompile and a **nonce-free** mode. Neither moves the account nonce that `eth_getTransactionCount` returns by default (doc: BT "Nonces", "Receipts and RPC"). After Everest, `k = 0` would no longer prove that the owner sent nothing.
- Everest status on 2026-12-09: "Planning", dates TBD on Sepolia and mainnet (doc: BE).
- **Rule U-1.** Each chain row in the registry names the nonce model the proofs assume (for Base and BNB today: "account nonce only"). When a chain activates an upgrade that changes it, EVM close proofs on that chain pause: the attempt stays unknown and nothing is closed until this spec and the code are updated in a reviewed PR. This follows D1 (9 Dec evening: a detected EVM venue change pauses trading until a reviewed re-baseline). How the code detects the activation (a pinned activation time, a seen `0x79` transaction) is decided in the implementing item; an unknown transaction type already counts as a match (§6.5).

## 7. Replacement and cancel

| Topic | Rule | Basis |
| --- | --- | --- |
| Bark builds no replacement or cancel | v1 keeps `replacement: "none"` (OC §1.1, §1.4). A Bark-built cancel (a zero-value self-transfer at nonce `n`) would be a new signing path and needs its own owner decision. | OC; B1, B2 |
| The user may speed up or cancel in the wallet | Both reuse nonce `n` with a higher fee. A speed-up keeps `to`, `value` and `data`, so §6.5 records it as this attempt's transaction. A cancel uses `n` for a self-transfer, so §5.2 holds once it is final, **if** Bark read `n` by hash before the cancel replaced the transaction (§5.2 N-1). The cancelled transaction never lands. On Base a read endpoint the wallet did not submit through does not hold it (doc: BO, BS), so a cancel before Bark's read leaves `n` and the calldata unknown, and the attempt stays unknown under the strict default (EF-30). | BT, BV ("A later transaction with the same sender and nonce can replace a pending transaction"); BO; BS |
| Fee bump needed to replace | go-ethereum's default is 10% (`PriceBump: 10`). Base runs `base-reth-node` and BNB runs its own client; their values are **unverified**. Bark does not depend on the number. | GE; BD |
| A replaced transaction is not "dropped" | Until a final block uses its nonce, any signed copy may still be included. Bark never treats "not found" as dropped (R-4). | R-4 |
| Base validity transactions | Base lets a sender submit a signed transaction with predicates, including a required `block_number` upper bound within 60 s, through `base_sendRawTransactionValidity`. The bound is held off chain ("validity criteria are not recorded onchain"). A copy of the same signed transaction sent another way would, by inference, carry no bound (**unverified**). Not a B2 proof; not used in v1. | BV |
| Base Transactions `valid_before` | Type `0x79` carries a protocol-checked `valid_before` time. That would be a real "cannot land" window. Not live (Everest TBD) and no wallet support known; a later item may qualify it. | BT, BE |

## 8. Timing bounds

| | Base | BNB Smart Chain | Source |
| --- | --- | --- | --- |
| Block time | 200 ms | 0.45 s | doc: BD; spec: B619; observed: TS |
| `block.timestamp` unit | seconds; 5 blocks per second | seconds; often 2 blocks per second | BD, B520; observed: P2, P4 |
| `latest` → `safe` | about 2 min | about 1 block | BF; BA; observed: P1, TS |
| `latest` → `finalized` (normal) | about 20 min | about 2 blocks, about 1.1 s | BF, B619; observed: P1, TS |
| What stops finality | L1 batch posting or Ethereum finality stalls (inference from BF, OV; no published bound found, **unverified**) | fast finality loses its 2/3 vote; the `finalized` tag stops (B126) | |
| Fallback Bark uses | none (R-5) | none (R-5); the 176/240-block natural finality (B619) is not used | |
| Earliest B2 close | `deadline` + about 20 min, plus scan time if `k > 0` | `deadline` + about 2 s, plus scan time if `k > 0` | §5, §6 |
| "Finality delayed" notice (proposal) | `finalized` head older than 40 min by its `timestampMs` | `finalized` head older than 60 s | proposal; tune with measured data |

Proposed deadline for EVM trades: at most **10 minutes** after the quote, shown before consent as the transaction's expiry (OC §1.5 "Expiry"). A shorter deadline closes unknown outcomes sooner but makes slow wallet confirmations fail more often. The exact default is set and measured in the implementing item. It is not an owner question.

## 9. Mapping to the order contract's states

Order states (OC §1.4) are unchanged. Attempt states, EVM meaning:

| Attempt state (OC §1.4) | EVM meaning | User sees |
| --- | --- | --- |
| quoted | Calldata with a deadline built (D-1); §4 reads not yet done or failed, or an approval not yet in (§4.1 A-2) | "Quote ready" |
| handed-off | §4 saved, then `eth_sendTransaction` called (E1193) | "Waiting for your wallet. Don't retry." |
| rejected | The wallet rejected with code `4001` "User Rejected Request" and no hash ever arrived (E1193). A late hash still counts (OC §1.4). Which wallets return `4001` only when nothing was signed is **unverified** (wallet qualification, §13). | as OC |
| signed | Only if the wallet returns a signed transaction. `eth_sendTransaction` signs and sends in one step and returns a hash (ES), so most attempts go straight to `submitted`. Behaviour per wallet is **unverified**. | In progress |
| submitted | The wallet returned a hash; Bark reads it by hash at once (§5.2 N-1) | "Sent. Not in a block yet. Don't retry." |
| pending | Receipt seen at `latest` or `safe`, not yet `finalized` | §2.3 stage text |
| landed / failed | Receipt in a block at or below `finalized`, canonical; `status` 1 or 0. Only then. | "Final on Base." / "Final on BNB Chain." plus the result. `failed`: show the network fee paid. |
| unknown-pending-reconciliation | Wallet timeout, error code `4100`, `4900` or anything unclear, a restart, the deadline passed at `latest` with no hash, or a non-final receipt whose block was reorged out | **"Outcome unknown. Don't retry."** |
| closed-not-executed | §5 and §6 hold (per Q1), confirmed at close (§6.1), and the user closes | "Closed. Nothing was executed." |
| expired | Quote ran out before the handoff | as OC |

Added transitions for EVM:

| From | Event | To |
| --- | --- | --- |
| pending | the block holding the receipt is no longer canonical, and the hash has no receipt in a canonical block | unknown-pending-reconciliation (the hash and nonce stay recorded) |
| unknown-pending-reconciliation | a receipt for the hash, or for a §6.5 speed-up, appears in a canonical block | pending, then landed or failed at `finalized` |
| unknown-pending-reconciliation | §5.1 holds, §6 holds, Q1 rule met, user closes | closed-not-executed; the order goes to needs-consent |
| unknown-pending-reconciliation | §6.5 finds a match that is not this attempt | stays unknown; the match is shown |
| any | a recorded `finalized` block hash changes, or `k < 0` | halt and report (CI FN-4); nothing closes |
| closed-not-executed | a late hash arrives | record it, raise a fault, read chain status, tell the user (OC §1.4). A receipt with `status` 1 for this trade is a severe fault: §5.1 says it cannot happen. |

Wording at close (EVM version of the OC §1.4 text):

- Both 5.1 and 5.2: "This order can no longer trade. Its deadline <time> passed in a final <chain> block (<block>, source <rpc>), and your wallet has used this transaction's slot. Bark found no transaction from your wallet between <start> and the deadline (<end>) that touched this token. You can close it. A new order needs your consent again."
- 5.1 only (only if Q1 = A): the same first and third sentences, then: "If your wallet still sends the old transaction, it will fail and may charge a network fee (amount unknown)."

The B1 rules (OC §3) are unchanged: the keeper holds no key, approval or signed transaction, and nothing executes without the user's signature.

## 10. Acceptance cases for the implementation

All run on localnet, a local fork, or a testnet under the devnet rule and P6. No mainnet sends. Each is a test the implementing item must pass.

| ID | Given | Then |
| --- | --- | --- |
| EF-1 | The deadline has passed at `latest` but not at `finalized` | Proof 1 does not hold. "Outcome unknown. Don't retry." |
| EF-2 | `F.timestamp == deadline` | Proof 1 does not hold (R-7). |
| EF-3 | No hash ever arrived; the wallet path is qualified as keeping `to`, `value` and `data`; `F.timestamp > deadline`; plain EOA; `k = 0`; all reads at one finalized hash | Strict default: stays unknown. With Q1 = A: closable, with the network-fee sentence. If the wallet path is not qualified: stays unknown under any answer (§5.1 "Known deadline"). |
| EF-4 | Hash known, and `n` and the calldata were read by hash and saved before the cancel (§5.2 N-1); a wallet cancel used `n` and is final; `F.timestamp > deadline`; every nonce in the window matched | Closable without the fee sentence. |
| EF-5 | A speed-up (same `to`, `value`, `data`; new hash and fees) is final | Recorded as this attempt's transaction; landed or failed by its receipt; never closable. |
| EF-6 | `k > 0` and one block or receipt read returns 403, 429, timeout or `missing trie node` | Proof 2 `unavailable`; stays unknown; "Bark cannot check right now." |
| EF-7 | `k > 0`; an owner transaction in a block at or before `D` calls the venue router with `assetMint` but other calldata | Match; stays unknown; the match is shown. |
| EF-8 | `k > 0` and a nonce has no identified owner-sent transaction before one is placed after `D` (for example a sponsor's EIP-7702 authorization used a nonce in the window) | Proof 2 `unavailable`. |
| EF-9 | `owner` has code at `S` or `F` (Safe, ERC-4337 account, `0xef0100…` delegation) | Proofs `unavailable`. Under Q2 = A, consent is refused before any handoff. |
| EF-10 | The RPC source's chain id or genesis hash differs from the registry | Every read from it is `unavailable`. |
| EF-11 | The node cannot resolve `finalized`, or errors on it | `unavailable`. No use of `latest`, `safe`, a depth or `eth_getFinalizedHeader`. |
| EF-12 | `eth_getTransactionReceipt(hash)` returns `null` | Never read as "did not land". |
| EF-13 | `S` is no longer canonical at proof time | Window starts at `Sf` with `n0f`. If those are missing: `unavailable`. |
| EF-14 | A receipt was seen at `latest`, then its block was reorged out and the hash is not found | Attempt goes to unknown; "Outcome unknown. Don't retry."; the order is not `done`. |
| EF-15 | A Base trade is included and not yet final | The order stays `fired`; the user sees the stage text; `done` only at `finalized`. |
| EF-16 | A block recorded as final later has another hash at that height | Halt and report; nothing moves to closed. |
| EF-17 | The chain's nonce model changed (for example Everest is active on Base) | Close proofs pause on that chain (U-1); attempts stay unknown. |
| EF-18 | The only route uses an entry point without an on-chain deadline (Universal Router two-argument `execute`, or an unverified venue) | Consent refused; nothing built. |
| EF-19 | A late hash arrives after `closed-not-executed` | Recorded; fault raised; chain status read; the user is told. |
| EF-20 | At close, `F'` is older than `F`, the R-2 check fails, or an evidence block (start, `D`, `D+1`, an identified transaction's block) has another hash under `F'` | Older `F'` or a failed check: stays unknown and is tried again. A changed hash: halt and report (EF-16). The window is not extended to `F'`. |
| EF-21 | Wallet error `4001` and no hash | `rejected`. Error `4100`, `4900`, timeout or an unclear error: unknown. |
| EF-22 | The `finalized` head is older than the §8 threshold | "Finality is delayed" text; still unknown; no fallback. |
| EF-23 | The network fee of a late failed copy is unknown | Shown as "unknown", never 0. |
| EF-24 | A Base deposit transaction (type `0x7e`) from `owner` is in the window | Counted in the nonce accounting and checked by §6.5. |
| EF-25 | Proof evidence is saved | It holds every R-9 field and no unrelated wallet history beyond R-8; no RPC URL with a key. |
| EF-26 | Any diff of the implementing items | Touches no fee amount, rate, split or fee test (F-all). |
| EF-27 | Proof 1 holds with known calldata; after `D` and before the close, the owner sends a final transaction that trades the same token on the same venue | Recorded as "after deadline, not a match"; the close is allowed when the other proofs hold. |
| EF-28 | A first sell needs an approval. The wallet returned the approval's hash, but its receipt is not yet in a block at or below `S`, or the allowance read at `S.hash` is short | The trade is not handed off (A-2): no approval and trade back to back. The attempt stays `quoted` and expires; no trade outcome is unknown. |
| EF-29 | An approval of this order lies inside the window (after the fallback to `Sf`, or its hash never arrived); its call equals the recorded approval `call` and its receipt has no `Transfer` of either token | Not a match: "this order's approval". With a changed amount, or with such a `Transfer`, it is a match and the attempt stays unknown. |
| EF-30 | Base. The wallet returned hash `h`; the user cancelled in the wallet before Bark's read by hash returned the transaction; the cancel is final; Bark's endpoints do not hold pending transactions | `n` and the calldata are never learned. Proof 5.2 `unavailable`. Q1 = B (strict default): stays unknown. Q1 = A: closable with the fee sentence only on a qualified wallet path (§5.1 "Known deadline"), otherwise stays unknown. `h` is never treated as dropped. |

## 11. Questions for Charlie

Two genuine decisions. Until answered, the strict option applies.

**Q1. On Base and BNB, may the user close an unknown attempt when the deadline has passed at finality but Bark never learned the transaction's nonce?** (§5.3)

| Option | Meaning | Cost |
| --- | --- | --- |
| **A. Yes, with a fee notice** | Close after §5.1 and §6 hold. Tell the user that a late copy can still be included and fail, charging a network fee. No trade can happen. A changes "cannot still land" (6 Dec #7, B2) to "cannot still trade" on EVM, and amends CI FN-8, which proves "cannot still land" by the nonce (§5.2). | The user may later pay one network fee for a failed transaction. |
| B. No: the nonce proof is needed too | Close only after §5.1, §5.2 and §6. B keeps 6 Dec #7, B2 and CI FN-8 as written. | A wallet that never answered gives no nonce, and neither does a Base transaction cancelled before Bark read it (EF-30), so such attempts stay "Outcome unknown" for good on EVM. |
| C. Yes, without the notice | As A, but silent about the fee. | Hides a real, if small, cost. Against VISION. |

**Recommendation: A.** 6 Dec #7 and B2 ask for proof that the transaction can no longer land and did not execute. Under A it can still land and fail, so A reads "land" as "trade"; that is the decision asked for here. On EVM the deadline is the only validity window there is, and it stops the trade in every later block. A keeps the "no double trade" guarantee and says plainly what is left. **Strict default until answered: B.**

**Q2. Which wallets may trade on Base and BNB in v1?** (§6.2)

| Option | Meaning | Cost |
| --- | --- | --- |
| **A. Plain EOAs only** | Refuse consent when the owner address has code (smart-contract account, Safe, EIP-7702 delegation). Such wallets get read-only views until a later spec covers their proofs. | Some Base users with smart wallets cannot trade through Bark at first. |
| B. Allow all | Smart accounts may trade; their unknown outcomes can never be closed until a later spec. | A user can be stuck with "Outcome unknown" with no way out. |
| C. Treat every account as an EOA | Use the nonce proof for all. | Wrong: a smart account's trades do not move its nonce. A wrong close could allow a double trade. |

**Recommendation: A.** Recovery is part of the core promise (VISION module G), and only for plain EOAs can Bark prove anything today. **Strict default until answered: A.**

Already asked elsewhere and not repeated here: whether EVM testnets count as devnet, and how a test wallet is funded (TS Q1, Q2); the `safe` tag for the projection's `confirmed` track (CI Q3).

## 12. What stays unverified

| Item | Looked at (2026-12-09) |
| --- | --- |
| Deployed Universal Router (Base, BNB) and PancakeSwap v2 router (BSC) have the deadline checks read in source | UR `main`, PV2 `master` source only; bytecode not compared |
| Deadline checks of PancakeSwap Infinity, Four.meme, Aerodrome | not read |
| Which wallets change `to`, `value` or `data`, re-sign at another nonce, return `4001` only when nothing was signed, or return a signed transaction | no wallet tested; no EVM signing authority exists |
| How `wallet_sendCalls` (E5792, returns a batch id, not a hash) and smart accounts could be proven | not designed (Q2) |
| Mainnet timings for Base and BNB | docs only; probes were testnet only |
| Whether free endpoints allow the §6.4 block scan or serve historical state on mainnet | testnet probes only (P3, P4; TS) |
| Which sources return a pending transaction by hash (the wallet's own EIP-1193 provider; public BSC nodes), and that a Base endpoint the wallet did not submit through never does | BO and BS docs only; nothing tested (§5.2 N-1) |
| Which spender each deployed venue path needs (router or Permit2), and that venue tokens' `approve` behaves as ERC-20 | PV2, UR and P2A source only; deployed bytecode and tokens not read |
| Which wallets let the user change an approval's amount | no wallet tested (§4.1) |
| Base clients follow the OP Stack rules for unsafe reorgs and deposit nonces | OP spec read, Base clients not |
| BNB block timestamps never go below the parent's | Ethereum rule (XS) and P4 only; BNB header check not read |
| A published bound for how long Base finality can stall | none found in BF |
| Replacement fee bump on `base-reth-node` and the BNB client | only go-ethereum read |
| Whether a Base validity transaction's raw copy can land without its bound | inference from BV |
| Base Sepolia deep-state read (P3) was real historical state | address with fixed nonce; not shown |
| Everest activation dates | "TBD" (BE) |

## 13. Proposed follow-up items (proposals only; nothing is queued by this document)

| id | repo | what | tier | depends on |
| --- | --- | --- | --- | --- |
| `evm-attempt-proofs` | BLOOM, after the import | §4 records and §4.1 approval rules, §5 and §6 proofs, §9 states and transitions, EF-1 to EF-30; reads only, no signing or send | CRITICAL; Fable 5.2 plus a second reviewer from another Claude model | `evm-02-finality-reads` (CI §5.2), `attempt-wallet-handoff`, `attempt-close-proof` (OC §5); Q1, Q2 |
| `res-evm-owner-tx-source` | BLOOM (report only) | Qualify a free way to list an owner's final transactions in a window (§6.4) on Base Sepolia and BSC testnet: block-scan cost, historical-state depth, keyless indexers. No sign-ups, no keys, no spend (B7, K8). | research, standard | none |
| `res-evm-wallet-qualification` | BLOOM (report only) | Which wallets keep calldata, never re-sign at a new nonce, return a hash, and what `4001` means; whether the wallet's provider returns a pending transaction by hash (§5.2 N-1); whether it lets the user change an approval's amount (§4.1). Read-only where possible; any send waits for the EVM testnet decision (TS Q1) and a P6-style plan. | research, standard | TS Q1 |
| `res-evm-venue-deadlines` | BLOOM (report only) | Verify the deadline check (D-1) in the deployed bytecode of each Base and BNB venue entry point, with artefact hashes (CI PK-7). | research, standard | none |
