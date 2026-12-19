/**
 * Receipt replay (rehearsal D9) tested on recorded devnet replies and on synthetic getTransaction JSON.
 *
 * RECORDED is the full history of one devnet wallet that launched and traded a token on Raydium
 * LaunchLab, read on 18 Dec 2026 from the public Solana devnet RPC endpoint (read-only, no key).
 * getSignaturesForAddress listed five signatures, and getTransaction returned each at finalized
 * commitment ("json" encoding, maxSupportedTransactionVersion 0). getBalance then read 2006065310
 * lamports at slot 534224063 (CLOSING). The first transaction's pre-balance is 0 and nothing came
 * before it, so OPENING is 0 lamports one slot earlier.
 *
 * Each reply keeps, verbatim, every field the replay reads: slot, version, account keys, address
 * table lookups, each instruction's programIdIndex, err, fee, lamport and token balances (index,
 * mint, owner, amount), inner instructions (programIdIndex only), logs, loaded addresses and
 * rewards. Dropped: instruction accounts and data, the message header, blockhash, block time,
 * compute units and event payloads ("Program data:" lines keep their byte length). Signatures are
 * stand-ins made at run time; each entry keeps the real one's first and last 8 characters and its
 * block position.
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { encodeBase58 } from "../src/base58.js";
import {
  RECEIPT_READ_CONFIG, replayReceipts,
  type ReceiptReadConfig, type ReceiptReason, type ReceiptReplayInput, type ReceiptRow, type ReceiptTransactionReader,
} from "../src/receipt-replay.js";

interface InstructionJson {
  programIdIndex: number;
}

interface TokenBalanceJson {
  accountIndex: number;
  mint: string;
  owner?: string | null;
  uiTokenAmount: { amount: string };
}

/** The getTransaction fields the replay reads ("json" encoding). */
interface ReplyJson {
  slot: number;
  version: "legacy" | 0;
  transaction: {
    signatures?: string[];
    message: {
      accountKeys: string[];
      instructions: InstructionJson[];
      addressTableLookups?: Array<{ accountKey: string; writableIndexes: number[]; readonlyIndexes: number[] }>;
    };
  };
  meta: {
    err: unknown;
    fee: number;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances: TokenBalanceJson[] | null;
    postTokenBalances: TokenBalanceJson[] | null;
    innerInstructions: Array<{ index: number; instructions: InstructionJson[] }> | null;
    logMessages: string[] | null;
    loadedAddresses: { writable: string[]; readonly: string[] };
    rewards: unknown[];
  };
}

interface Recorded {
  /** First and last 8 characters of the real signature. */
  short: string;
  /** Position in the block, for provenance. */
  transactionIndex: number;
  signers: number;
  reply: ReplyJson;
}

const SYSTEM = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ATA = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const ED25519 = "Ed25519SigVerify111111111111111111111111111";
const LAUNCHLAB = "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6";
const CPMM = "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb";
const METAPLEX = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const WSOL = "So11111111111111111111111111111111111111112";
/** The rehearsal's S2 allowlist for LaunchLab (scripts/frontier/devnet-e2e-rehearsal.mjs:51-66). */
const LAUNCHLAB_PLAN = [SYSTEM, TOKEN, TOKEN_2022, ATA, COMPUTE_BUDGET, LAUNCHLAB, CPMM];

// Accounts of the recorded history.
const TRADER = "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz";
const FUNDER = "GHxfp2ELRb3VR9j5VRpHmVpogz7sDVh3rnGz94WkeaZx";
const LOOKUP_TABLE = "EFhMuDw1PKEuckuFRW9PavNfTH4LKP5uKHgyXDmWpFCq";
const TOKEN_MINT = "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH";
const TRADER_TOKENS = "F9oHMLCLTiBD9sf7N96uT28Emzt6VU9rwQhs7z4ZWda8";
const POOL_AUTHORITY = "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq";
const POOL_BASE_VAULT = "HThrpGeA4tGDUbLoyE7Arp7ddEpfJMhZwVFHnGdrpYmH";
const POOL_QUOTE_VAULT = "AUavPUsr59tECnH6h3mvZdTu3CkmhzoAPCm9HxJ9KjA1";
/** Owner of a wSOL account that every recorded trade pays (0.25% of the quote). */
const FEE_OWNER = "AnWhtzWn6RxXXYAJW3UCMYvyvC7hGNWHUJzVWKfT2GBX";
const FEE_ACCOUNT = "MT7urLk8fQeCtEAyw5g88u3VRzYuzjFHmtq737q5GL4";
const FEE_ACCOUNT_2 = "EAAwvGUMxRnhjoguD1aus7aWQe5L7XFzjhyMcLzh7QLc";
const OTHER_FEE_OWNER = "9JkxvRLjBnnjxmdQQ8iZVP3GUFfe4xtXNRigkPPZ8wyd";
const OTHER_FEE_ACCOUNT = "AzuWNRVzQPtmeVPHCuKpFXn7HtdDsrCVvbino71Mcv7V";

const RECORDED: readonly Recorded[] = [
  {
    short: "2YrGdsH3...GE4BaMND", transactionIndex: 2, signers: 1,
    reply: {
      slot: 534165725,
      version: "legacy",
      transaction: {
        message: {
          accountKeys: [
            "GHxfp2ELRb3VR9j5VRpHmVpogz7sDVh3rnGz94WkeaZx",
            "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            "11111111111111111111111111111111",
          ],
          instructions: [{ programIdIndex: 2 }],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [26478471452, 0, 1],
        postBalances: [23978466452, 2500000000, 1],
        preTokenBalances: [],
        postTokenBalances: [],
        innerInstructions: [],
        logMessages: ["Program 11111111111111111111111111111111 invoke [1]", "Program 11111111111111111111111111111111 success"],
        loadedAddresses: { readonly: [], writable: [] },
        rewards: [],
      },
    },
  },
  {
    short: "uQWk7SAg...vpTu5Ebf", transactionIndex: 6, signers: 2,
    reply: {
      slot: 534188678,
      version: 0,
      transaction: {
        message: {
          accountKeys: [
            "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            "51GYWBkBGVqiYsFA4Eoefdra1n9Ug7VHc5RFQxEUutcD",
            "HThrpGeA4tGDUbLoyE7Arp7ddEpfJMhZwVFHnGdrpYmH",
            "AUavPUsr59tECnH6h3mvZdTu3CkmhzoAPCm9HxJ9KjA1",
            "7BjLHAuHCe2HJWBajRhExS5V2PNg9L33ABUdvH7bTErY",
            "F9oHMLCLTiBD9sf7N96uT28Emzt6VU9rwQhs7z4ZWda8",
            "DtZ2Z6Z1ZvBfZAqDZ8ffKLCqDNKJKDS7mnGAV7sHnqUV",
            "AzuWNRVzQPtmeVPHCuKpFXn7HtdDsrCVvbino71Mcv7V",
            "MT7urLk8fQeCtEAyw5g88u3VRzYuzjFHmtq737q5GL4",
            "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
            "2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a",
            "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
            "11111111111111111111111111111111",
            "4uAB7seenFJKPUXqYewAdfra2u6baBgjiXU8x1SC7Ycz",
            "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
          ],
          instructions: [
            { programIdIndex: 10 }, { programIdIndex: 15 }, { programIdIndex: 15 }, { programIdIndex: 13 },
            { programIdIndex: 12 }, { programIdIndex: 10 },
          ],
          addressTableLookups: [
            {
              accountKey: LOOKUP_TABLE,
              readonlyIndexes: [37, 38, 29, 28, 25],
              writableIndexes: [],
            },
          ],
        },
      },
      meta: {
        err: null,
        fee: 10000,
        preBalances: [
          2500000000, 0, 0, 0, 0, 0, 0, 0, 33440539, 0, 3141440, 7461120, 20518277857, 1, 0, 5938070540, 3473040, 0,
          1512439952450, 5201174270, 1009200,
        ],
        postBalances: [
          1982349975, 540750, 1434275, 754475, 498254475, 11892625, 754475, 754475, 34690539, 2004475, 3141440,
          7461120, 20518277857, 1, 0, 5938070540, 3473040, 0, 1512439952450, 5201174270, 1009200,
        ],
        preTokenBalances: [
          {
            accountIndex: 8,
            mint: "So11111111111111111111111111111111111111112",
            owner: "9JkxvRLjBnnjxmdQQ8iZVP3GUFfe4xtXNRigkPPZ8wyd",
            uiTokenAmount: { amount: "32686064" },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 3,
            mint: "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "982539687207905" },
          },
          {
            accountIndex: 4,
            mint: "So11111111111111111111111111111111111111112",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "497500000" },
          },
          {
            accountIndex: 6,
            mint: "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            owner: "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            uiTokenAmount: { amount: "17460312792095" },
          },
          {
            accountIndex: 7,
            mint: "So11111111111111111111111111111111111111112",
            owner: "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            uiTokenAmount: { amount: "0" },
          },
          {
            accountIndex: 8,
            mint: "So11111111111111111111111111111111111111112",
            owner: "9JkxvRLjBnnjxmdQQ8iZVP3GUFfe4xtXNRigkPPZ8wyd",
            uiTokenAmount: { amount: "33936064" },
          },
          {
            accountIndex: 9,
            mint: "So11111111111111111111111111111111111111112",
            owner: "AnWhtzWn6RxXXYAJW3UCMYvyvC7hGNWHUJzVWKfT2GBX",
            uiTokenAmount: { amount: "1250000" },
          },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              { programIdIndex: 13 }, { programIdIndex: 13 }, { programIdIndex: 12 }, { programIdIndex: 13 },
              { programIdIndex: 12 }, { programIdIndex: 13 }, { programIdIndex: 12 }, { programIdIndex: 10 },
              { programIdIndex: 19 }, { programIdIndex: 13 }, { programIdIndex: 13 }, { programIdIndex: 13 },
              { programIdIndex: 12 }, { programIdIndex: 12 },
            ],
          },
          {
            index: 1,
            instructions: [{ programIdIndex: 12 }, { programIdIndex: 13 }, { programIdIndex: 12 }, { programIdIndex: 12 }],
          },
          {
            index: 2,
            instructions: [{ programIdIndex: 12 }, { programIdIndex: 13 }, { programIdIndex: 12 }, { programIdIndex: 12 }],
          },
          {
            index: 5,
            instructions: [
              { programIdIndex: 10 }, { programIdIndex: 12 }, { programIdIndex: 12 }, { programIdIndex: 13 },
              { programIdIndex: 12 }, { programIdIndex: 12 }, { programIdIndex: 12 }, { programIdIndex: 12 },
            ],
          },
        ],
        logMessages: [
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 invoke [1]",
          "Program log: Instruction: InitializeV2",
          "Program 11111111111111111111111111111111 invoke [2]",
          "Program 11111111111111111111111111111111 success",
          "Program 11111111111111111111111111111111 invoke [2]",
          "Program 11111111111111111111111111111111 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 202 of 985720 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program 11111111111111111111111111111111 invoke [2]",
          "Program 11111111111111111111111111111111 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 233 of 977603 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program 11111111111111111111111111111111 invoke [2]",
          "Program 11111111111111111111111111111111 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 229 of 970818 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 invoke [2]",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 consumed 423 of 964221 compute units",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 success",
          "Program data: (235 bytes, not kept)",
          "Program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s invoke [2]",
          "Program log: IX: Create Metadata Accounts v3",
          "Program 11111111111111111111111111111111 invoke [3]",
          "Program 11111111111111111111111111111111 success",
          "Program log: Allocate space for the account",
          "Program 11111111111111111111111111111111 invoke [3]",
          "Program 11111111111111111111111111111111 success",
          "Program log: Assign the account to the owning program",
          "Program 11111111111111111111111111111111 invoke [3]",
          "Program 11111111111111111111111111111111 success",
          "Program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s consumed 49243 of 948418 compute units",
          "Program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 120 of 897286 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 115 of 895523 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 consumed 109853 of 1003000 compute units",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 success",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL invoke [1]",
          "Program log: CreateIdempotent",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 179 of 884800 compute units",
          "Program return: TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA pQAAAAAAAAA=",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program 11111111111111111111111111111111 invoke [2]",
          "Program 11111111111111111111111111111111 success",
          "Program log: Initialize the associated token account",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 37 of 879711 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 233 of 877252 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL consumed 16411 of 893147 compute units",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL success",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL invoke [1]",
          "Program log: CreateIdempotent",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 179 of 865385 compute units",
          "Program return: TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA pQAAAAAAAAA=",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program 11111111111111111111111111111111 invoke [2]",
          "Program 11111111111111111111111111111111 success",
          "Program log: Initialize the associated token account",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 37 of 860296 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 229 of 857835 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL consumed 19413 of 876736 compute units",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL success",
          "Program 11111111111111111111111111111111 invoke [1]",
          "Program 11111111111111111111111111111111 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [1]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 201 of 857173 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 invoke [1]",
          "Program log: Instruction: BuyExactIn",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 invoke [2]",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 consumed 423 of 837719 compute units",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 success",
          "Program data: (147 bytes, not kept)",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 112 of 834877 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 105 of 832756 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program 11111111111111111111111111111111 invoke [2]",
          "Program 11111111111111111111111111111111 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 229 of 818252 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 120 of 814773 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 112 of 812617 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 112 of 810498 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 consumed 48946 of 856972 compute units",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 success",
        ],
        loadedAddresses: {
          readonly: [
            "7ZR4zD7PYfY2XxoG1Gxcy2EgEeGYrpxrwzPuwdUBssEt",
            "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            "So11111111111111111111111111111111111111112",
            "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
            "SysvarRent111111111111111111111111111111111",
          ],
          writable: [],
        },
        rewards: [],
      },
    },
  },
  {
    short: "52uvXCu8...ryLVJhfC", transactionIndex: 0, signers: 1,
    reply: {
      slot: 534188796,
      version: 0,
      transaction: {
        message: {
          accountKeys: [
            "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            "F9oHMLCLTiBD9sf7N96uT28Emzt6VU9rwQhs7z4ZWda8",
            "Bd3cyWUsfjt7RfV3r4pccboxs931TxRgSM9NNnm9ZDpZ",
            "51GYWBkBGVqiYsFA4Eoefdra1n9Ug7VHc5RFQxEUutcD",
            "HThrpGeA4tGDUbLoyE7Arp7ddEpfJMhZwVFHnGdrpYmH",
            "AUavPUsr59tECnH6h3mvZdTu3CkmhzoAPCm9HxJ9KjA1",
            "AzuWNRVzQPtmeVPHCuKpFXn7HtdDsrCVvbino71Mcv7V",
            "MT7urLk8fQeCtEAyw5g88u3VRzYuzjFHmtq737q5GL4",
            "ComputeBudget111111111111111111111111111111",
            "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
            "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            "11111111111111111111111111111111",
            "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
            "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
            "2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a",
            "4uAB7seenFJKPUXqYewAdfra2u6baBgjiXU8x1SC7Ycz",
          ],
          instructions: [
            { programIdIndex: 8 }, { programIdIndex: 8 }, { programIdIndex: 9 }, { programIdIndex: 11 },
            { programIdIndex: 12 }, { programIdIndex: 13 }, { programIdIndex: 12 },
          ],
          addressTableLookups: [
            {
              accountKey: LOOKUP_TABLE,
              readonlyIndexes: [29, 25, 38, 37],
              writableIndexes: [],
            },
          ],
        },
      },
      meta: {
        err: null,
        fee: 80000,
        preBalances: [
          1982349975, 754475, 0, 1434275, 754475, 498254475, 34690539, 2004475, 1, 5938070540, 540750, 1, 20518277857,
          3141440, 7461120, 0, 1512439952450, 1009200, 0, 3473040,
        ],
        postBalances: [
          1882269975, 754475, 0, 1434275, 754475, 597754475, 34940539, 2254475, 1, 5938070540, 540750, 1, 20518277857,
          3141440, 7461120, 0, 1512439952450, 1009200, 0, 3473040,
        ],
        preTokenBalances: [
          {
            accountIndex: 1,
            mint: "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            owner: "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            uiTokenAmount: { amount: "17460312792095" },
          },
          {
            accountIndex: 4,
            mint: "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "982539687207905" },
          },
          {
            accountIndex: 5,
            mint: "So11111111111111111111111111111111111111112",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "497500000" },
          },
          {
            accountIndex: 6,
            mint: "So11111111111111111111111111111111111111112",
            owner: "9JkxvRLjBnnjxmdQQ8iZVP3GUFfe4xtXNRigkPPZ8wyd",
            uiTokenAmount: { amount: "33936064" },
          },
          {
            accountIndex: 7,
            mint: "So11111111111111111111111111111111111111112",
            owner: "AnWhtzWn6RxXXYAJW3UCMYvyvC7hGNWHUJzVWKfT2GBX",
            uiTokenAmount: { amount: "1250000" },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            owner: "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            uiTokenAmount: { amount: "20884408973708" },
          },
          {
            accountIndex: 4,
            mint: "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "979115591026292" },
          },
          {
            accountIndex: 5,
            mint: "So11111111111111111111111111111111111111112",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "597000000" },
          },
          {
            accountIndex: 6,
            mint: "So11111111111111111111111111111111111111112",
            owner: "9JkxvRLjBnnjxmdQQ8iZVP3GUFfe4xtXNRigkPPZ8wyd",
            uiTokenAmount: { amount: "34186064" },
          },
          {
            accountIndex: 7,
            mint: "So11111111111111111111111111111111111111112",
            owner: "AnWhtzWn6RxXXYAJW3UCMYvyvC7hGNWHUJzVWKfT2GBX",
            uiTokenAmount: { amount: "1500000" },
          },
        ],
        innerInstructions: [
          {
            index: 5,
            instructions: [
              { programIdIndex: 13 }, { programIdIndex: 12 }, { programIdIndex: 12 }, { programIdIndex: 12 },
              { programIdIndex: 12 },
            ],
          },
        ],
        logMessages: [
          "Program ComputeBudget111111111111111111111111111111 invoke [1]",
          "Program ComputeBudget111111111111111111111111111111 success",
          "Program ComputeBudget111111111111111111111111111111 invoke [1]",
          "Program ComputeBudget111111111111111111111111111111 success",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL invoke [1]",
          "Program log: CreateIdempotent",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL consumed 7338 of 199700 compute units",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL success",
          "Program 11111111111111111111111111111111 invoke [1]",
          "Program 11111111111111111111111111111111 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [1]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 145 of 192212 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 invoke [1]",
          "Program log: Instruction: BuyExactIn",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 invoke [2]",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 consumed 423 of 172811 compute units",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 success",
          "Program data: (147 bytes, not kept)",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 112 of 169969 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 105 of 167848 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 112 of 155802 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 112 of 153683 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 consumed 40856 of 192067 compute units",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [1]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 118 of 151211 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
        ],
        loadedAddresses: {
          readonly: [
            "So11111111111111111111111111111111111111112",
            "SysvarRent111111111111111111111111111111111",
            "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            "7ZR4zD7PYfY2XxoG1Gxcy2EgEeGYrpxrwzPuwdUBssEt",
          ],
          writable: [],
        },
        rewards: [],
      },
    },
  },
  {
    short: "3w5aLMd3...7iMybAdF", transactionIndex: 0, signers: 1,
    reply: {
      slot: 534190359,
      version: 0,
      transaction: {
        message: {
          accountKeys: [
            "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            "Ept8Gbr9UJHPa8qcMN4GMmp2ghmDbzrTUQtypJKfCKYa",
            "51GYWBkBGVqiYsFA4Eoefdra1n9Ug7VHc5RFQxEUutcD",
            "F9oHMLCLTiBD9sf7N96uT28Emzt6VU9rwQhs7z4ZWda8",
            "HThrpGeA4tGDUbLoyE7Arp7ddEpfJMhZwVFHnGdrpYmH",
            "AUavPUsr59tECnH6h3mvZdTu3CkmhzoAPCm9HxJ9KjA1",
            "AzuWNRVzQPtmeVPHCuKpFXn7HtdDsrCVvbino71Mcv7V",
            "MT7urLk8fQeCtEAyw5g88u3VRzYuzjFHmtq737q5GL4",
            "ComputeBudget111111111111111111111111111111",
            "11111111111111111111111111111111",
            "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
            "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
            "2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a",
            "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            "4uAB7seenFJKPUXqYewAdfra2u6baBgjiXU8x1SC7Ycz",
          ],
          instructions: [
            { programIdIndex: 8 }, { programIdIndex: 8 }, { programIdIndex: 9 }, { programIdIndex: 10 },
            { programIdIndex: 11 }, { programIdIndex: 10 },
          ],
          addressTableLookups: [
            {
              accountKey: LOOKUP_TABLE,
              readonlyIndexes: [29, 25, 38, 37],
              writableIndexes: [],
            },
          ],
        },
      },
      meta: {
        err: null,
        fee: 80000,
        preBalances: [
          1882269975, 0, 1434275, 754475, 754475, 597754475, 34940539, 2254475, 1, 1, 20518277857, 3141440, 7461120,
          540750, 0, 1512439952450, 1009200, 0, 3473040,
        ],
        postBalances: [
          2007654262, 0, 1434275, 754475, 754475, 471658126, 35256570, 2570506, 1, 1, 20518277857, 3141440, 7461120,
          540750, 0, 1512439952450, 1009200, 0, 3473040,
        ],
        preTokenBalances: [
          {
            accountIndex: 3,
            mint: "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            owner: "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            uiTokenAmount: { amount: "20884408973708" },
          },
          {
            accountIndex: 4,
            mint: "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "979115591026292" },
          },
          {
            accountIndex: 5,
            mint: "So11111111111111111111111111111111111111112",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "597000000" },
          },
          {
            accountIndex: 6,
            mint: "So11111111111111111111111111111111111111112",
            owner: "9JkxvRLjBnnjxmdQQ8iZVP3GUFfe4xtXNRigkPPZ8wyd",
            uiTokenAmount: { amount: "34186064" },
          },
          {
            accountIndex: 7,
            mint: "So11111111111111111111111111111111111111112",
            owner: "AnWhtzWn6RxXXYAJW3UCMYvyvC7hGNWHUJzVWKfT2GBX",
            uiTokenAmount: { amount: "1500000" },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 3,
            mint: "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            owner: "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            uiTokenAmount: { amount: "16519330775685" },
          },
          {
            accountIndex: 4,
            mint: "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "983480669224315" },
          },
          {
            accountIndex: 5,
            mint: "So11111111111111111111111111111111111111112",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "470903651" },
          },
          {
            accountIndex: 6,
            mint: "So11111111111111111111111111111111111111112",
            owner: "9JkxvRLjBnnjxmdQQ8iZVP3GUFfe4xtXNRigkPPZ8wyd",
            uiTokenAmount: { amount: "34502095" },
          },
          {
            accountIndex: 7,
            mint: "So11111111111111111111111111111111111111112",
            owner: "AnWhtzWn6RxXXYAJW3UCMYvyvC7hGNWHUJzVWKfT2GBX",
            uiTokenAmount: { amount: "1816031" },
          },
        ],
        innerInstructions: [
          {
            index: 4,
            instructions: [
              { programIdIndex: 11 }, { programIdIndex: 10 }, { programIdIndex: 10 }, { programIdIndex: 10 },
              { programIdIndex: 10 },
            ],
          },
        ],
        logMessages: [
          "Program ComputeBudget111111111111111111111111111111 invoke [1]",
          "Program ComputeBudget111111111111111111111111111111 success",
          "Program ComputeBudget111111111111111111111111111111 invoke [1]",
          "Program ComputeBudget111111111111111111111111111111 success",
          "Program 11111111111111111111111111111111 invoke [1]",
          "Program 11111111111111111111111111111111 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [1]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 145 of 199550 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 invoke [1]",
          "Program log: Instruction: SellExactIn",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 invoke [2]",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 consumed 423 of 180460 compute units",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 success",
          "Program data: (147 bytes, not kept)",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 105 of 177562 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 112 of 175449 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 112 of 163455 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 112 of 161336 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 consumed 40522 of 199405 compute units",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [1]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 118 of 158883 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
        ],
        loadedAddresses: {
          readonly: [
            "So11111111111111111111111111111111111111112",
            "SysvarRent111111111111111111111111111111111",
            "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            "7ZR4zD7PYfY2XxoG1Gxcy2EgEeGYrpxrwzPuwdUBssEt",
          ],
          writable: [],
        },
        rewards: [],
      },
    },
  },
  {
    short: "3py7Xpi1...ToCzEYHM", transactionIndex: 18, signers: 1,
    reply: {
      slot: 534192548,
      version: 0,
      transaction: {
        message: {
          accountKeys: [
            "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            "DDmRjmgFPy6AmMbuA1yJbc2AKV3jabPJCo71TYXxzpvt",
            "7k5Jm6F8aVgG5SHT8Sd5VUhH1xu9ZiLoyhNTjojBB4fv",
            "GFGHi8yTH24WQSBeh9uKMfW9hPhiSb2URDnwJuEzrWZc",
            "513kcM3ce8WAjrYZm2qSzGLJHoSUWzyNNMVqS8Dp8oTW",
            "3Mjpsa78j8vX3pa3eAw3f8YtWkn4gubXVzjYcNdGDxb7",
            "AzuWNRVzQPtmeVPHCuKpFXn7HtdDsrCVvbino71Mcv7V",
            "EAAwvGUMxRnhjoguD1aus7aWQe5L7XFzjhyMcLzh7QLc",
            "ComputeBudget111111111111111111111111111111",
            "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
            "7h5JawhUHXvAv1EtJFhA5W9aiCfzkJvmzQCfPpBGXji2",
            "11111111111111111111111111111111",
            "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
            "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
            "2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a",
            "4uAB7seenFJKPUXqYewAdfra2u6baBgjiXU8x1SC7Ycz",
          ],
          instructions: [
            { programIdIndex: 8 }, { programIdIndex: 8 }, { programIdIndex: 9 }, { programIdIndex: 11 },
            { programIdIndex: 12 }, { programIdIndex: 13 }, { programIdIndex: 12 },
          ],
          addressTableLookups: [
            {
              accountKey: LOOKUP_TABLE,
              readonlyIndexes: [29, 25, 38, 37],
              writableIndexes: [],
            },
          ],
        },
      },
      meta: {
        err: null,
        fee: 80000,
        preBalances: [
          2007654262, 0, 0, 3876720, 2039280, 30305268599, 35256570, 0, 1, 5938070540, 1461600, 1, 20518277857,
          3141440, 7461120, 0, 1512439952450, 1009200, 0, 3473040,
        ],
        postBalances: [
          2006065310, 754475, 0, 3876720, 2039280, 30305268601, 35256570, 754475, 1, 5938070540, 1461600, 1,
          20518277857, 3141440, 7461120, 0, 1512439952450, 1009200, 0, 3473040,
        ],
        preTokenBalances: [
          {
            accountIndex: 4,
            mint: "7h5JawhUHXvAv1EtJFhA5W9aiCfzkJvmzQCfPpBGXji2",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "200000000000001" },
          },
          {
            accountIndex: 5,
            mint: "So11111111111111111111111111111111111111112",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "30303229319" },
          },
          {
            accountIndex: 6,
            mint: "So11111111111111111111111111111111111111112",
            owner: "9JkxvRLjBnnjxmdQQ8iZVP3GUFfe4xtXNRigkPPZ8wyd",
            uiTokenAmount: { amount: "34502095" },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint: "7h5JawhUHXvAv1EtJFhA5W9aiCfzkJvmzQCfPpBGXji2",
            owner: "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
            uiTokenAmount: { amount: "1" },
          },
          {
            accountIndex: 4,
            mint: "7h5JawhUHXvAv1EtJFhA5W9aiCfzkJvmzQCfPpBGXji2",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "200000000000000" },
          },
          {
            accountIndex: 5,
            mint: "So11111111111111111111111111111111111111112",
            owner: "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            uiTokenAmount: { amount: "30303229321" },
          },
          {
            accountIndex: 6,
            mint: "So11111111111111111111111111111111111111112",
            owner: "9JkxvRLjBnnjxmdQQ8iZVP3GUFfe4xtXNRigkPPZ8wyd",
            uiTokenAmount: { amount: "34502095" },
          },
          {
            accountIndex: 7,
            mint: "So11111111111111111111111111111111111111112",
            owner: "AnWhtzWn6RxXXYAJW3UCMYvyvC7hGNWHUJzVWKfT2GBX",
            uiTokenAmount: { amount: "0" },
          },
        ],
        innerInstructions: [
          {
            index: 2,
            instructions: [{ programIdIndex: 12 }, { programIdIndex: 11 }, { programIdIndex: 12 }, { programIdIndex: 12 }],
          },
          {
            index: 5,
            instructions: [
              { programIdIndex: 13 }, { programIdIndex: 12 }, { programIdIndex: 12 }, { programIdIndex: 11 },
              { programIdIndex: 12 }, { programIdIndex: 12 },
            ],
          },
        ],
        logMessages: [
          "Program ComputeBudget111111111111111111111111111111 invoke [1]",
          "Program ComputeBudget111111111111111111111111111111 success",
          "Program ComputeBudget111111111111111111111111111111 invoke [1]",
          "Program ComputeBudget111111111111111111111111111111 success",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL invoke [1]",
          "Program log: CreateIdempotent",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 179 of 194349 compute units",
          "Program return: TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA pQAAAAAAAAA=",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program 11111111111111111111111111111111 invoke [2]",
          "Program 11111111111111111111111111111111 success",
          "Program log: Initialize the associated token account",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 37 of 189260 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 233 of 186799 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL consumed 13417 of 199700 compute units",
          "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL success",
          "Program 11111111111111111111111111111111 invoke [1]",
          "Program 11111111111111111111111111111111 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [1]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 145 of 186133 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 invoke [1]",
          "Program log: Instruction: BuyExactIn",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 invoke [2]",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 consumed 423 of 166266 compute units",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 success",
          "Program data: (147 bytes, not kept)",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 112 of 163424 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 105 of 161303 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program 11111111111111111111111111111111 invoke [2]",
          "Program 11111111111111111111111111111111 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 229 of 148337 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 120 of 144858 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 consumed 44193 of 185988 compute units",
          "Program DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 success",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [1]",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA consumed 118 of 141795 compute units",
          "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
        ],
        loadedAddresses: {
          readonly: [
            "So11111111111111111111111111111111111111112",
            "SysvarRent111111111111111111111111111111111",
            "5xqNaZXX5eUi4p5HU4oz9i5QnwRNT2y6oN7yyn4qENeq",
            "7ZR4zD7PYfY2XxoG1Gxcy2EgEeGYrpxrwzPuwdUBssEt",
          ],
          writable: [],
        },
        rewards: [],
      },
    },
  },
];

const OPENING = { lamports: 0n, slot: 534165724 };
const CLOSING = { lamports: 2006065310n, slot: 534224063 };

/** A canonical 64-byte stand-in signature, made at run time. */
function standIn(seed: number): string {
  return encodeBase58(new Uint8Array(64).fill(seed));
}

/** A canonical 32-byte stand-in address, made at run time. */
function address(seed: number): string {
  return encodeBase58(new Uint8Array(32).fill(seed));
}

const RECORDED_SIGNATURES = RECORDED.map((_, at) => standIn(at + 1));
/** A Bark fee wallet that no recorded transaction touches. */
const BARK_WALLET = address(66);

// Accounts of the synthetic replies.
const WALLET = address(1);
const OTHER = address(2);
const BARK = address(3);
/** A program outside every allowlist. */
const STRANGER = address(4);
const MINT = address(5);
const WALLET_TOKENS = address(6);
const POOL_TOKENS = address(7);
const BARK_TOKENS = address(8);
const ROUTER = address(9);
const HELPER = address(10);
const PAYER = address(11);
const TABLE = address(12);
const NEIGHBOUR = address(13);
const ADMITTED = [SYSTEM, TOKEN, ROUTER, HELPER];

function loose(value: object): Record<string, unknown> {
  return value as Record<string, unknown>;
}

interface FakeNode {
  read: ReceiptTransactionReader;
}

/** A node that serves each reply by its first signature (a copy per read) and null for anything else. */
function nodeWith(replies: readonly ReplyJson[]): FakeNode {
  return {
    read: async (signature) => {
      const found = replies.find((reply) => reply.transaction.signatures?.[0] === signature);
      return found === undefined ? null : structuredClone(found);
    },
  };
}

/** A node that holds each reply at a commitment level and answers the way getTransaction does. */
function nodeAt(levels: ReadonlyArray<[ReplyJson, "confirmed" | "finalized"]>): ReceiptTransactionReader {
  return async (signature, config) => {
    const found = levels.find(([reply]) => reply.transaction.signatures?.[0] === signature);
    if (found === undefined) return null;
    const [reply, level] = found;
    const visible = level === "finalized" || config.commitment !== "finalized";
    return visible ? structuredClone(reply) : null;
  };
}

function recordedReplies(): ReplyJson[] {
  return RECORDED.map((entry, at) => {
    const reply = structuredClone(entry.reply);
    const others = Array.from({ length: entry.signers - 1 }, (_, extra) => standIn(100 + extra));
    reply.transaction.signatures = [RECORDED_SIGNATURES[at]!, ...others];
    return reply;
  });
}

function recordedInput(changes: Partial<ReceiptReplayInput> = {}, replies: readonly ReplyJson[] = recordedReplies()): ReceiptReplayInput {
  return {
    account: TRADER, opening: OPENING, closing: CLOSING, signatures: RECORDED_SIGNATURES,
    programs: [...LAUNCHLAB_PLAN, METAPLEX], barkFeeAccounts: [BARK_WALLET], getTransaction: nodeWith(replies).read,
    ...changes,
  };
}

function syntheticInput(replies: readonly ReplyJson[], closing: bigint, changes: Partial<ReceiptReplayInput> = {}): ReceiptReplayInput {
  return {
    account: WALLET, opening: { lamports: 1_000_000_000n, slot: 100 }, closing: { lamports: closing, slot: 200 },
    signatures: replies.map((reply) => reply.transaction.signatures![0]!), programs: ADMITTED, barkFeeAccounts: [BARK],
    getTransaction: nodeWith(replies).read, ...changes,
  };
}

function tokenAt(accountIndex: number, mint: string, owner: string | undefined, amount: string): TokenBalanceJson {
  return { accountIndex, mint, ...(owner === undefined ? {} : { owner }), uiTokenAmount: { amount } };
}

interface Spec {
  signature: string;
  slot: number;
  /** [address, pre lamports, post lamports]; the first is the fee payer. */
  accounts: Array<[string, number, number]>;
  /** Program of each top-level instruction. */
  outer: string[];
  /** Programs of each top-level instruction's inner instructions. */
  inner?: string[][];
  tokens?: { pre: TokenBalanceJson[]; post: TokenBalanceJson[] };
  err?: unknown;
}

/** A legacy reply whose logs agree with its instruction trace. */
function build(spec: Spec): ReplyJson {
  const keys = spec.accounts.map(([key]) => key);
  const at = (program: string): number => {
    assert.ok(keys.includes(program), "a program must be one of the account keys");
    return keys.indexOf(program);
  };
  const inner = spec.inner ?? [];
  const lines: string[] = [];
  spec.outer.forEach((program, index) => {
    lines.push("Program " + program + " invoke [1]");
    for (const call of inner[index] ?? []) lines.push("Program " + call + " invoke [2]", "Program " + call + " success");
    lines.push("Program " + program + " success");
  });
  return {
    slot: spec.slot,
    version: "legacy",
    transaction: {
      signatures: [spec.signature],
      message: { accountKeys: keys, instructions: spec.outer.map((program) => ({ programIdIndex: at(program) })) },
    },
    meta: {
      err: spec.err ?? null,
      fee: 5000,
      preBalances: spec.accounts.map(([, pre]) => pre),
      postBalances: spec.accounts.map(([, , post]) => post),
      preTokenBalances: spec.tokens?.pre ?? [],
      postTokenBalances: spec.tokens?.post ?? [],
      innerInstructions: inner.flatMap((calls, index) => calls.length === 0 ? []
        : [{ index, instructions: calls.map((call) => ({ programIdIndex: at(call) })) }]),
      logMessages: lines,
      loadedAddresses: { writable: [], readonly: [] },
      rewards: [],
    },
  };
}

/** WALLET pays the 5000 fee and sends `lamports` to OTHER. */
function send(signature: string, slot: number, before: number, lamports: number, otherBefore = 0): ReplyJson {
  return build({ signature, slot, outer: [SYSTEM], accounts: [
    [WALLET, before, before - lamports - 5000], [OTHER, otherBefore, otherBefore + lamports], [SYSTEM, 1, 1],
  ] });
}

/** OTHER pays the 5000 fee and sends `lamports` to WALLET. */
function receive(signature: string, slot: number, before: number, lamports: number, otherBefore: number): ReplyJson {
  return build({ signature, slot, outer: [SYSTEM], accounts: [
    [OTHER, otherBefore, otherBefore - lamports - 5000], [WALLET, before, before + lamports], [SYSTEM, 1, 1],
  ] });
}

/**
 * A v0 reply: static keys PAYER, SYSTEM, ROUTER; loaded writable WALLET; loaded readonly HELPER.
 * ROUTER calls SYSTEM and HELPER; PAYER pays the fee and sends WALLET 1000 lamports.
 */
function v0Reply(signature: string, slot: number): ReplyJson {
  return {
    slot,
    version: 0,
    transaction: {
      signatures: [signature],
      message: {
        accountKeys: [PAYER, SYSTEM, ROUTER],
        instructions: [{ programIdIndex: 2 }],
        addressTableLookups: [{ accountKey: TABLE, writableIndexes: [7], readonlyIndexes: [9] }],
      },
    },
    meta: {
      err: null,
      fee: 5000,
      preBalances: [10_000_000, 1, 1, 500, 1],
      postBalances: [9_994_000, 1, 1, 1_500, 1],
      preTokenBalances: [],
      postTokenBalances: [],
      innerInstructions: [{ index: 0, instructions: [{ programIdIndex: 1 }, { programIdIndex: 4 }] }],
      logMessages: [
        "Program " + ROUTER + " invoke [1]",
        "Program " + SYSTEM + " invoke [2]",
        "Program " + SYSTEM + " success",
        "Program " + HELPER + " invoke [2]",
        "Program " + HELPER + " success",
        "Program " + ROUTER + " success",
      ],
      loadedAddresses: { writable: [WALLET], readonly: [HELPER] },
      rewards: [],
    },
  };
}

function unknownReason(text: string): ReceiptReason {
  return { disposition: "unknown", stop: null, text };
}

function unmatchedReason(text: string, stop: "S2" | "S11" | null = null): ReceiptReason {
  return { disposition: "unmatched", stop, text };
}

function unknownRow(signature: string, text: string): ReceiptRow {
  return {
    signature, disposition: "unknown", finality: null, slot: null, outcome: null, fee: null, balance: null,
    lamportDeltas: null, tokenDeltas: null, programs: null, barkFeeLeg: null, reasons: [unknownReason(text)],
  };
}

function gap(expects: bigint, starts: bigint): string {
  const difference = starts - expects;
  return "balance gap before this operation: the replay expects " + expects + " lamports and the transaction starts at "
    + starts + " (" + (difference < 0n ? "" : "+") + difference + ")";
}

test("recorded devnet history replays from 0 lamports to the closing read, every row matched", async () => {
  const result = await replayReceipts(recordedInput());
  assert.equal(result.disposition, "matched");
  assert.deepEqual(result.reasons, []);
  assert.equal(result.replayedClosing, CLOSING.lamports);
  assert.deepEqual(result.rows.map((row) => row.signature), RECORDED_SIGNATURES);
  assert.deepEqual(result.rows.map((row) => [row.disposition, row.finality, row.outcome, row.slot, row.fee, row.balance]), [
    ["matched", "finalized", "succeeded", 534165725, 5000n, { pre: 0n, post: 2500000000n }],
    ["matched", "finalized", "succeeded", 534188678, 10000n, { pre: 2500000000n, post: 1982349975n }],
    ["matched", "finalized", "succeeded", 534188796, 80000n, { pre: 1982349975n, post: 1882269975n }],
    ["matched", "finalized", "succeeded", 534190359, 80000n, { pre: 1882269975n, post: 2007654262n }],
    ["matched", "finalized", "succeeded", 534192548, 80000n, { pre: 2007654262n, post: 2006065310n }],
  ]);
  for (const row of result.rows) {
    assert.deepEqual(row.reasons, []);
    assert.deepEqual(row.barkFeeLeg, []);
  }
  assert.deepEqual(result.rows.map((row) => row.programs), [
    [SYSTEM],
    [LAUNCHLAB, SYSTEM, TOKEN, METAPLEX, ATA],
    [COMPUTE_BUDGET, ATA, SYSTEM, TOKEN, LAUNCHLAB],
    [COMPUTE_BUDGET, SYSTEM, TOKEN, LAUNCHLAB],
    [COMPUTE_BUDGET, ATA, TOKEN, SYSTEM, LAUNCHLAB],
  ]);
  // The funding transfer: another wallet pays the fee, so the trader's delta is the amount alone.
  assert.deepEqual(result.rows[0]!.lamportDeltas, [{ account: FUNDER, delta: -2500005000n }, { account: TRADER, delta: 2500000000n }]);
  // A buy: 0.1 SOL to the pool's quote vault (less two 0.25% fees), tokens out of the base vault.
  assert.deepEqual(result.rows[2]!.lamportDeltas, [
    { account: TRADER, delta: -100080000n },
    { account: POOL_QUOTE_VAULT, delta: 99500000n },
    { account: OTHER_FEE_ACCOUNT, delta: 250000n },
    { account: FEE_ACCOUNT, delta: 250000n },
  ]);
  assert.deepEqual(result.rows[2]!.tokenDeltas, [
    { account: TRADER_TOKENS, mint: TOKEN_MINT, owner: TRADER, delta: 3424096181613n },
    { account: POOL_BASE_VAULT, mint: TOKEN_MINT, owner: POOL_AUTHORITY, delta: -3424096181613n },
    { account: POOL_QUOTE_VAULT, mint: WSOL, owner: POOL_AUTHORITY, delta: 99500000n },
    { account: OTHER_FEE_ACCOUNT, mint: WSOL, owner: OTHER_FEE_OWNER, delta: 250000n },
    { account: FEE_ACCOUNT, mint: WSOL, owner: FEE_OWNER, delta: 250000n },
  ]);
});

test("v0: a CPI program reached only through a loaded address is outside the plan allowlist (S2)", async () => {
  const launch = RECORDED[1]!.reply;
  assert.equal(launch.version, 0);
  assert.ok(!launch.transaction.message.accountKeys.includes(METAPLEX));
  assert.ok(launch.meta.loadedAddresses.readonly.includes(METAPLEX));
  assert.deepEqual(launch.transaction.message.addressTableLookups?.map((lookup) => lookup.accountKey), [LOOKUP_TABLE]);

  const result = await replayReceipts(recordedInput({ programs: LAUNCHLAB_PLAN }));
  assert.equal(result.disposition, "unmatched");
  assert.deepEqual(result.rows.map((row) => row.disposition), ["matched", "unmatched", "matched", "matched", "matched"]);
  assert.deepEqual(result.rows[1]!.reasons, [unmatchedReason("program not in the allowlist: " + METAPLEX, "S2")]);
  // The row keeps its facts; only the disposition changes.
  assert.deepEqual(result.rows[1]!.programs, [LAUNCHLAB, SYSTEM, TOKEN, METAPLEX, ATA]);
  assert.deepEqual(result.rows[1]!.balance, { pre: 2500000000n, post: 1982349975n });
  assert.equal(result.replayedClosing, CLOSING.lamports);
  assert.deepEqual(result.reasons, []);
});

test("recorded gap: leaving out one landed operation is unmatched with the exact missing amount", async () => {
  const signatures = RECORDED_SIGNATURES.filter((_, at) => at !== 2);
  const result = await replayReceipts(recordedInput({ signatures }));
  assert.equal(result.disposition, "unmatched");
  assert.deepEqual(result.rows.map((row) => row.disposition), ["matched", "matched", "unmatched", "matched"]);
  // The gap is exactly the left-out trade's effect on the trader: -100080000 lamports.
  assert.deepEqual(result.rows[2]!.reasons, [unmatchedReason(gap(1982349975n, 1882269975n))]);
  assert.equal(result.rows[2]!.reasons[0]!.text,
    "balance gap before this operation: the replay expects 1982349975 lamports and the transaction starts at 1882269975 (-100080000)");
  // The chain resumes from that row; the closing read agrees, so the gap is the only reason.
  assert.deepEqual(result.reasons, []);
  assert.equal(result.replayedClosing, CLOSING.lamports);
});

test("recorded S11: a declared Bark owner of the trades' wSOL fee account stops each trade with its exact leg", async () => {
  const result = await replayReceipts(recordedInput({ barkFeeAccounts: [FEE_OWNER] }));
  assert.equal(result.disposition, "unmatched");
  assert.deepEqual(result.rows.map((row) => row.disposition), ["matched", "unmatched", "unmatched", "unmatched", "unmatched"]);
  assert.deepEqual(result.rows.map((row) => row.barkFeeLeg), [
    [],
    // The launch creates the fee account: its rent counts as lamports, its first fee as wSOL.
    [{ account: FEE_ACCOUNT, mint: null, delta: 2004475n }, { account: FEE_ACCOUNT, mint: WSOL, delta: 1250000n }],
    [{ account: FEE_ACCOUNT, mint: null, delta: 250000n }, { account: FEE_ACCOUNT, mint: WSOL, delta: 250000n }],
    [{ account: FEE_ACCOUNT, mint: null, delta: 316031n }, { account: FEE_ACCOUNT, mint: WSOL, delta: 316031n }],
    // A new, empty wSOL account for the same owner: only the rent moves.
    [{ account: FEE_ACCOUNT_2, mint: null, delta: 754475n }],
  ]);
  assert.deepEqual(result.rows[2]!.reasons, [
    unmatchedReason("non-zero Bark fee leg: " + FEE_ACCOUNT + " lamports +250000", "S11"),
    unmatchedReason("non-zero Bark fee leg: " + FEE_ACCOUNT + " mint " + WSOL + " +250000", "S11"),
  ]);
  assert.ok(result.rows.every((row) => row.reasons.every((reason) => reason.stop === "S11")));
  assert.equal(result.replayedClosing, CLOSING.lamports);
  assert.deepEqual(result.reasons, []);
});

test("recorded order: two swapped operations are out of order and leave balance gaps", async () => {
  const signatures = [0, 1, 3, 2, 4].map((at) => RECORDED_SIGNATURES[at]!);
  const result = await replayReceipts(recordedInput({ signatures }));
  assert.equal(result.disposition, "unmatched");
  assert.deepEqual(result.rows.map((row) => row.reasons.map((reason) => reason.text)), [
    [],
    [],
    [gap(1982349975n, 1882269975n)],
    ["out of order: slot 534188796 follows an operation at slot 534190359", gap(2007654262n, 1982349975n)],
    [gap(1882269975n, 2007654262n)],
  ]);
});

test("truncated logs make the row unknown yet cannot hide an outside program from S2", async () => {
  const replies = recordedReplies();
  const launch = replies[1]!;
  launch.meta.logMessages = [...launch.meta.logMessages!.slice(0, 20), "Log truncated"];
  // The cut removes Metaplex's invoke line, while the inner instructions still name the program.
  assert.ok(!launch.meta.logMessages.some((line) => line.includes(METAPLEX)));

  const admitted = await replayReceipts(recordedInput({}, replies));
  assert.equal(admitted.disposition, "unknown");
  assert.deepEqual(admitted.rows.map((row) => row.disposition), ["matched", "unknown", "matched", "matched", "matched"]);
  assert.deepEqual(admitted.rows[1]!.reasons, [unknownReason("program logs truncated, so the invoked programs are unknown")]);
  assert.equal(admitted.rows[1]!.programs, null);
  // Facts that do not come from the logs stay known.
  assert.equal(admitted.rows[1]!.fee, 10000n);
  assert.deepEqual(admitted.rows[1]!.balance, { pre: 2500000000n, post: 1982349975n });

  const plan = await replayReceipts(recordedInput({ programs: LAUNCHLAB_PLAN }, replies));
  assert.equal(plan.disposition, "unmatched");
  assert.deepEqual(plan.rows[1]!.reasons, [
    unknownReason("program logs truncated, so the invoked programs are unknown"),
    unmatchedReason("program not in the allowlist: " + METAPLEX, "S2"),
  ]);
  assert.equal(plan.rows[1]!.disposition, "unmatched");
});

test("a missing transaction is unknown with every fact null, never matched and never 0", async () => {
  const served = recordedReplies().filter((_, at) => at !== 2);
  const result = await replayReceipts(recordedInput({}, served));
  assert.deepEqual(result.rows[2], unknownRow(RECORDED_SIGNATURES[2]!,
    "no transaction at finalized commitment: missing, not landed or not finalized"));
  // No gap is charged to the next row: the missing operation could explain it.
  assert.deepEqual(result.rows[3]!.reasons, []);
  assert.equal(result.disposition, "unknown");
  assert.deepEqual(result.reasons, []);

  const lastMissing = await replayReceipts(recordedInput({}, recordedReplies().slice(0, 4)));
  assert.equal(lastMissing.disposition, "unknown");
  assert.equal(lastMissing.replayedClosing, null);
  assert.deepEqual(lastMissing.reasons, [unknownReason("the last operation is unknown, so the replay cannot reach the closing balance")]);
});

test("a transaction that is not finalized yet comes back unknown", async () => {
  const replies = recordedReplies();
  const levels = replies.map((reply, at): [ReplyJson, "confirmed" | "finalized"] => [reply, at === 4 ? "confirmed" : "finalized"]);
  const read = nodeAt(levels);
  // The node has it at confirmed commitment; the replay only ever asks for finalized.
  const confirmed = { ...RECEIPT_READ_CONFIG, commitment: "confirmed" } as unknown as ReceiptReadConfig;
  assert.notEqual(await read(RECORDED_SIGNATURES[4]!, confirmed), null);

  const result = await replayReceipts(recordedInput({ getTransaction: read }));
  assert.deepEqual(result.rows[4], unknownRow(RECORDED_SIGNATURES[4]!,
    "no transaction at finalized commitment: missing, not landed or not finalized"));
  assert.deepEqual(result.rows.slice(0, 4).map((row) => row.disposition), ["matched", "matched", "matched", "matched"]);
  assert.equal(result.disposition, "unknown");
  assert.equal(result.replayedClosing, null);
});

test("a reader that throws gives an unknown row without copying its error text", async () => {
  const providerText = "Transaction version (1) is not supported by the requesting client";
  const served = nodeWith(recordedReplies());
  const throwing: ReceiptTransactionReader = async (signature, config) => {
    if (signature === RECORDED_SIGNATURES[3]) throw new Error("RPC error -32015: " + providerText);
    return served.read(signature, config);
  };
  const throwingAtOnce: ReceiptTransactionReader = (signature, config) => {
    if (signature === RECORDED_SIGNATURES[3]) throw new TypeError(providerText);
    return served.read(signature, config);
  };
  for (const getTransaction of [throwing, throwingAtOnce]) {
    const result = await replayReceipts(recordedInput({ getTransaction }));
    assert.deepEqual(result.rows[3], unknownRow(RECORDED_SIGNATURES[3]!, "the read failed; a failed read is never an empty result"));
    assert.equal(result.disposition, "unknown");
    const text = JSON.stringify(result, (_, value: unknown) => typeof value === "bigint" ? value.toString() : value);
    assert.ok(!text.includes("32015") && !text.includes("requesting client"));
  }
});

test("synthetic chain: two transfers replay exactly to the closing read", async () => {
  const first = send(standIn(1), 101, 1_000_000_000, 100_000_000);
  const second = receive(standIn(2), 102, 899_995_000, 50_000_000, 100_000_000);
  const result = await replayReceipts(syntheticInput([first, second], 949_995_000n));
  assert.equal(result.disposition, "matched");
  assert.equal(result.replayedClosing, 949_995_000n);
  assert.deepEqual(result.rows.map((row) => row.balance), [
    { pre: 1_000_000_000n, post: 899_995_000n },
    { pre: 899_995_000n, post: 949_995_000n },
  ]);
  assert.deepEqual(result.rows[0]!.lamportDeltas, [{ account: WALLET, delta: -100_005_000n }, { account: OTHER, delta: 100_000_000n }]);
  assert.deepEqual(result.rows[1]!.lamportDeltas, [{ account: OTHER, delta: -50_005_000n }, { account: WALLET, delta: 50_000_000n }]);
  assert.deepEqual(result.rows.map((row) => [row.tokenDeltas, row.programs, row.barkFeeLeg]), [[[], [SYSTEM], []], [[], [SYSTEM], []]]);
});

test("an extra debit between two operations is an unmatched gap with its amount", async () => {
  const first = send(standIn(1), 101, 1_000_000_000, 100_000_000);
  // 7 lamports left the wallet between the two operations, in no listed transaction.
  const second = receive(standIn(2), 102, 899_994_993, 50_000_000, 100_000_000);
  const result = await replayReceipts(syntheticInput([first, second], 949_994_993n));
  assert.equal(result.disposition, "unmatched");
  assert.deepEqual(result.rows[0]!.reasons, []);
  assert.deepEqual(result.rows[1]!.reasons, [unmatchedReason(
    "balance gap before this operation: the replay expects 899995000 lamports and the transaction starts at 899994993 (-7)")]);
  assert.deepEqual(result.reasons, []);
});

test("a closing read above or below the replay is an unmatched closing gap", async () => {
  const first = send(standIn(1), 101, 1_000_000_000, 100_000_000);
  const second = receive(standIn(2), 102, 899_995_000, 50_000_000, 100_000_000);
  const cases: Array<[bigint, string]> = [
    [949_994_999n, "closing gap: the replay ends at 949995000 lamports, the closing read shows 949994999 (-1)"],
    [949_995_001n, "closing gap: the replay ends at 949995000 lamports, the closing read shows 949995001 (+1)"],
  ];
  for (const [closing, text] of cases) {
    const result = await replayReceipts(syntheticInput([first, second], closing));
    assert.equal(result.disposition, "unmatched");
    assert.deepEqual(result.rows.map((row) => row.disposition), ["matched", "matched"]);
    assert.deepEqual(result.reasons, [unmatchedReason(text)]);
    assert.equal(result.replayedClosing, 949_995_000n);
  }
});

test("an unknown program is unmatched (S2), as a top-level program or only through CPI", async () => {
  const direct = build({ signature: standIn(1), slot: 101, outer: [STRANGER], accounts: [
    [WALLET, 1_000_000_000, 999_995_000], [STRANGER, 1, 1],
  ] });
  const throughCpi = build({ signature: standIn(2), slot: 102, outer: [ROUTER], inner: [[STRANGER]], accounts: [
    [WALLET, 999_995_000, 999_990_000], [ROUTER, 1, 1], [STRANGER, 1, 1],
  ] });
  const result = await replayReceipts(syntheticInput([direct, throughCpi], 999_990_000n));
  assert.equal(result.disposition, "unmatched");
  assert.deepEqual(result.rows.map((row) => row.reasons), [
    [unmatchedReason("program not in the allowlist: " + STRANGER, "S2")],
    [unmatchedReason("program not in the allowlist: " + STRANGER, "S2")],
  ]);
  assert.deepEqual(result.rows.map((row) => row.programs), [[STRANGER], [ROUTER, STRANGER]]);

  const admitted = await replayReceipts(syntheticInput([direct, throughCpi], 999_990_000n, { programs: [...ADMITTED, STRANGER] }));
  assert.equal(admitted.disposition, "matched");
});

test("a precompile logs no invoke line, yet its program is still checked (S2)", async () => {
  const reply = build({ signature: standIn(1), slot: 101, outer: [ED25519, SYSTEM], accounts: [
    [WALLET, 1_000_000_000, 899_995_000], [OTHER, 0, 100_000_000], [SYSTEM, 1, 1], [ED25519, 1, 1],
  ] });
  reply.meta.logMessages = reply.meta.logMessages!.filter((line) => !line.includes(ED25519));
  assert.deepEqual(reply.meta.logMessages, ["Program " + SYSTEM + " invoke [1]", "Program " + SYSTEM + " success"]);

  const outside = await replayReceipts(syntheticInput([reply], 899_995_000n));
  assert.deepEqual(outside.rows[0]!.reasons, [unmatchedReason("program not in the allowlist: " + ED25519, "S2")]);
  const admitted = await replayReceipts(syntheticInput([reply], 899_995_000n, { programs: [...ADMITTED, ED25519] }));
  assert.equal(admitted.disposition, "matched");
  assert.deepEqual(admitted.rows[0]!.programs, [ED25519, SYSTEM]);
});

test("v0 key order: loaded writable addresses come before loaded readonly ones", async () => {
  const opening = { lamports: 500n, slot: 100 };
  const result = await replayReceipts(syntheticInput([v0Reply(standIn(1), 101)], 1_500n, { opening }));
  assert.equal(result.disposition, "matched");
  // Readonly first would put HELPER's 1 lamport where WALLET's 500 is.
  assert.deepEqual(result.rows[0]!.balance, { pre: 500n, post: 1_500n });
  assert.deepEqual(result.rows[0]!.lamportDeltas, [{ account: PAYER, delta: -6_000n }, { account: WALLET, delta: 1_000n }]);
  assert.deepEqual(result.rows[0]!.programs, [ROUTER, SYSTEM, HELPER]);

  const outside = await replayReceipts(syntheticInput([v0Reply(standIn(1), 101)], 1_500n, { opening, programs: [SYSTEM, ROUTER] }));
  assert.deepEqual(outside.rows[0]!.reasons, [unmatchedReason("program not in the allowlist: " + HELPER, "S2")]);
});

test("a failed transaction that only paid its fee replays as failed and matched", async () => {
  const failed = build({ signature: standIn(1), slot: 101, outer: [SYSTEM], err: { InstructionError: [0, { Custom: 6001 }] },
    accounts: [[WALLET, 1_000_000_000, 999_995_000], [OTHER, 7, 7], [SYSTEM, 1, 1]] });
  failed.meta.logMessages = ["Program " + SYSTEM + " invoke [1]", "Program " + SYSTEM + " failed: custom program error: 0x1771"];
  const result = await replayReceipts(syntheticInput([failed], 999_995_000n));
  assert.equal(result.disposition, "matched");
  assert.equal(result.rows[0]!.outcome, "failed");
  assert.equal(result.rows[0]!.fee, 5000n);
  assert.deepEqual(result.rows[0]!.lamportDeltas, [{ account: WALLET, delta: -5_000n }]);
});

test("a reply that contradicts itself or is malformed is unknown, with every fact null", async () => {
  const legacy = (): ReplyJson => send(standIn(1), 101, 1_000_000_000, 100_000_000);
  const v0 = (): ReplyJson => v0Reply(standIn(1), 101);
  const manyKeys = (): ReplyJson => {
    const reply = legacy();
    const extra = Array.from({ length: 254 }, (_, at) => encodeBase58(Uint8Array.from({ length: 32 }, (_, byte) => byte === 0 ? at + 1 : 7)));
    reply.transaction.message.accountKeys.push(...extra);
    reply.meta.preBalances.push(...extra.map(() => 1));
    reply.meta.postBalances.push(...extra.map(() => 1));
    return reply;
  };
  const cases: Array<[string, () => unknown, string]> = [
    ["not an object", () => "reply", "unreadable reply: not a transaction object"],
    ["a list", () => [legacy()], "unreadable reply: not a transaction object"],
    ["no slot", () => { const reply = legacy(); delete loose(reply).slot; return reply; }, "unreadable reply: no slot"],
    ["negative slot", () => ({ ...legacy(), slot: -1 }), "unreadable reply: no slot"],
    ["version 1", () => ({ ...legacy(), version: 1 }), "transaction version missing or not legacy or 0"],
    ["no version", () => { const reply = legacy(); delete loose(reply).version; return reply; }, "transaction version missing or not legacy or 0"],
    ["another transaction", () => { const reply = legacy(); reply.transaction.signatures = [standIn(9)]; return reply; },
      "the reply is not the requested transaction"],
    ["no message", () => { const reply = legacy(); delete loose(reply.transaction).message; return reply; }, "unreadable reply: no message"],
    ["no metadata", () => ({ ...legacy(), meta: null }), "no status metadata: the node did not record the outcome"],
    ["metadata not an object", () => ({ ...legacy(), meta: "ok" }), "unreadable status metadata"],
    ["no err field", () => { const reply = legacy(); delete loose(reply.meta).err; return reply; },
      "the status has no err field; success is never assumed"],
    ["fee as text", () => { const reply = legacy(); loose(reply.meta).fee = "5000"; return reply; }, "unreadable fee"],
    ["fee past 2^53", () => { const reply = legacy(); reply.meta.fee = 2 ** 53; return reply; }, "unreadable fee"],
    ["key not canonical", () => { const reply = legacy(); reply.transaction.message.accountKeys[1] = "1" + OTHER; return reply; },
      "unreadable account keys"],
    ["parsed keys", () => {
      const reply = legacy();
      loose(reply.transaction.message).accountKeys = reply.transaction.message.accountKeys.map((pubkey) => ({ pubkey, signer: false }));
      return reply;
    }, "unreadable account keys"],
    ["key twice", () => { const reply = legacy(); reply.transaction.message.accountKeys[1] = WALLET; return reply; },
      "an account key appears twice"],
    ["more than 256 keys", manyKeys, "more than 256 account keys"],
    ["legacy with lookups", () => { const reply = legacy(); reply.transaction.message.addressTableLookups = []; return reply; },
      "a legacy message cannot use address lookup tables"],
    ["legacy loading addresses", () => { const reply = legacy(); reply.meta.loadedAddresses.writable = [NEIGHBOUR]; return reply; },
      "a legacy message cannot load addresses"],
    ["v0 loaded addresses missing", () => { const reply = v0(); delete loose(reply.meta).loadedAddresses; return reply; },
      "loaded addresses not recorded or unreadable"],
    ["v0 loaded count", () => { const reply = v0(); reply.meta.loadedAddresses.readonly = []; return reply; },
      "the loaded addresses do not match the lookup table indexes"],
    ["v0 lookup index past a byte", () => { const reply = v0(); reply.transaction.message.addressTableLookups![0]!.readonlyIndexes = [256]; return reply; },
      "unreadable address table lookups"],
    ["v0 top-level program at a loaded address", () => { const reply = v0(); reply.transaction.message.instructions[0]!.programIdIndex = 4; return reply; },
      "unreadable instructions"],
    ["short balances", () => { const reply = legacy(); reply.meta.preBalances.pop(); return reply; }, "unreadable lamport balances"],
    ["balance past 2^53", () => { const reply = legacy(); reply.meta.postBalances[1] = 2 ** 53; return reply; }, "unreadable lamport balances"],
    ["lamports not conserved", () => { const reply = legacy(); reply.meta.postBalances[1]! += 1; return reply; },
      "lamports not conserved: the deltas sum to -4999 and the fee is 5000"],
    ["rewards", () => { const reply = legacy(); reply.meta.rewards = [{ pubkey: WALLET, lamports: 1, rewardType: "Rent" }]; return reply; },
      "the node reports rewards inside the transaction"],
    ["program index past the keys", () => { const reply = legacy(); reply.transaction.message.instructions[0]!.programIdIndex = 3; return reply; },
      "unreadable instructions"],
    ["inner group past the instructions", () => { const reply = legacy(); reply.meta.innerInstructions = [{ index: 1, instructions: [] }]; return reply; },
      "unreadable inner instructions"],
    ["token amount with a leading zero", () => {
      const reply = legacy();
      reply.meta.preTokenBalances = [tokenAt(1, MINT, OTHER, "01")];
      reply.meta.postTokenBalances = [tokenAt(1, MINT, OTHER, "01")];
      return reply;
    }, "unreadable token balances"],
    ["token amount past u64", () => {
      const reply = legacy();
      reply.meta.preTokenBalances = [tokenAt(1, MINT, OTHER, "18446744073709551616")];
      reply.meta.postTokenBalances = [tokenAt(1, MINT, OTHER, "18446744073709551616")];
      return reply;
    }, "unreadable token balances"],
    ["token index twice", () => {
      const reply = legacy();
      reply.meta.preTokenBalances = [tokenAt(1, MINT, OTHER, "5"), tokenAt(1, MINT, OTHER, "5")];
      return reply;
    }, "unreadable token balances"],
    ["one token side unrecorded", () => { const reply = legacy(); reply.meta.preTokenBalances = null; return reply; },
      "unreadable token balances"],
    ["logs not a list", () => { const reply = legacy(); loose(reply.meta).logMessages = "Program log"; return reply; }, "unreadable program logs"],
    ["log line not text", () => { const reply = legacy(); loose(reply.meta).logMessages = [42]; return reply; }, "unreadable program logs"],
    ["invoke line naming no address", () => {
      const reply = legacy();
      reply.meta.logMessages = ["Program " + "1".repeat(40) + " invoke [1]", "Program " + SYSTEM + " success"];
      return reply;
    }, "unreadable program logs"],
    ["logs name a call the trace lacks", () => {
      const reply = legacy();
      reply.meta.logMessages!.splice(1, 0, "Program " + TOKEN + " invoke [2]", "Program " + TOKEN + " success");
      return reply;
    }, "the program logs and the instruction trace disagree"],
    ["logs name another top-level program", () => {
      const reply = legacy();
      reply.meta.logMessages![0] = "Program " + TOKEN + " invoke [1]";
      return reply;
    }, "the program logs and the instruction trace disagree"],
    ["failed but the transfer moved", () => ({ ...legacy(), meta: { ...legacy().meta, err: { InstructionError: [0, "Custom"] } } }),
      "a failed transaction shows changes beyond its fee"],
    ["failed but tokens moved", () => {
      const reply = legacy();
      reply.meta.err = { InstructionError: [0, { Custom: 1 }] };
      reply.meta.postBalances = [999_995_000, 0, 1];
      reply.meta.preTokenBalances = [tokenAt(1, MINT, OTHER, "5")];
      reply.meta.postTokenBalances = [tokenAt(1, MINT, OTHER, "6")];
      return reply;
    }, "a failed transaction shows changes beyond its fee"],
  ];
  for (const [label, served, text] of cases) {
    const reply = served();
    const result = await replayReceipts({
      account: WALLET, opening: { lamports: 1_000_000_000n, slot: 100 }, closing: { lamports: 899_995_000n, slot: 200 },
      signatures: [standIn(1)], programs: ADMITTED, barkFeeAccounts: [BARK], getTransaction: async () => reply,
    });
    assert.deepEqual(result.rows, [unknownRow(standIn(1), text)], label);
    assert.equal(result.disposition, "unknown", label);
    assert.equal(result.replayedClosing, null, label);
  }
  // Every case starts from a reply the replay accepts.
  for (const [base, opening, closing] of [[legacy(), 1_000_000_000n, 899_995_000n], [v0(), 500n, 1_500n]] as const) {
    const result = await replayReceipts(syntheticInput([base], closing, { opening: { lamports: opening, slot: 100 } }));
    assert.equal(result.disposition, "matched");
  }
});

test("unrecorded logs, inner instructions or token balances make only those facts unknown (null)", async () => {
  const cases: Array<[string, (reply: ReplyJson) => void, string]> = [
    ["inner instructions null", (reply) => { reply.meta.innerInstructions = null; },
      "inner instructions not recorded, so the invoked programs are unknown"],
    ["logs null", (reply) => { reply.meta.logMessages = null; }, "program logs not recorded, so the invoked programs are unknown"],
    ["logs absent", (reply) => { delete loose(reply.meta).logMessages; }, "program logs not recorded, so the invoked programs are unknown"],
    ["token balances null", (reply) => { reply.meta.preTokenBalances = null; reply.meta.postTokenBalances = null; },
      "token balances not recorded, so token deltas and the Bark fee leg are unknown"],
  ];
  for (const [label, change, text] of cases) {
    const reply = send(standIn(1), 101, 1_000_000_000, 100_000_000);
    change(reply);
    const result = await replayReceipts(syntheticInput([reply], 899_995_000n));
    const row = result.rows[0]!;
    assert.equal(result.disposition, "unknown", label);
    assert.deepEqual(row.reasons, [unknownReason(text)], label);
    assert.deepEqual(result.reasons, [], label);
    assert.deepEqual([row.finality, row.slot, row.outcome, row.fee, row.balance], ["finalized", 101, "succeeded", 5000n,
      { pre: 1_000_000_000n, post: 899_995_000n }], label);
    const tokensKnown = !label.startsWith("token");
    assert.deepEqual([row.programs, row.tokenDeltas, row.barkFeeLeg], tokensKnown ? [null, [], []] : [[SYSTEM], null, null], label);
  }
});

test("Bark fee leg: lamports to a declared Bark wallet raise S11 with the amount", async () => {
  const reply = build({ signature: standIn(1), slot: 101, outer: [SYSTEM, SYSTEM], accounts: [
    [WALLET, 1_000_000_000, 998_992_500], [OTHER, 0, 1_000_000], [BARK, 7, 2_507], [SYSTEM, 1, 1],
  ] });
  const result = await replayReceipts(syntheticInput([reply], 998_992_500n));
  assert.equal(result.disposition, "unmatched");
  assert.deepEqual(result.rows[0]!.barkFeeLeg, [{ account: BARK, mint: null, delta: 2_500n }]);
  assert.deepEqual(result.rows[0]!.reasons, [unmatchedReason("non-zero Bark fee leg: " + BARK + " lamports +2500", "S11")]);
  assert.deepEqual(result.reasons, []);
});

test("Bark fee leg: tokens into an account a declared Bark owner holds raise S11", async () => {
  const reply = build({
    signature: standIn(1), slot: 101, outer: [TOKEN, TOKEN],
    accounts: [[WALLET, 1_000_000_000, 999_995_000], [WALLET_TOKENS, 2_039_280, 2_039_280], [POOL_TOKENS, 2_039_280, 2_039_280],
      [BARK_TOKENS, 2_039_280, 2_039_280], [TOKEN, 1, 1]],
    tokens: {
      pre: [tokenAt(1, MINT, WALLET, "1000"), tokenAt(2, MINT, OTHER, "50"), tokenAt(3, MINT, BARK, "0")],
      post: [tokenAt(1, MINT, WALLET, "989"), tokenAt(2, MINT, OTHER, "60"), tokenAt(3, MINT, BARK, "1")],
    },
  });
  const result = await replayReceipts(syntheticInput([reply], 999_995_000n));
  assert.deepEqual(result.rows[0]!.tokenDeltas, [
    { account: WALLET_TOKENS, mint: MINT, owner: WALLET, delta: -11n },
    { account: POOL_TOKENS, mint: MINT, owner: OTHER, delta: 10n },
    { account: BARK_TOKENS, mint: MINT, owner: BARK, delta: 1n },
  ]);
  assert.deepEqual(result.rows[0]!.barkFeeLeg, [{ account: BARK_TOKENS, mint: MINT, delta: 1n }]);
  assert.deepEqual(result.rows[0]!.reasons, [unmatchedReason("non-zero Bark fee leg: " + BARK_TOKENS + " mint " + MINT + " +1", "S11")]);
  assert.equal(result.disposition, "unmatched");
});

test("Bark fee leg: an owner change to or from Bark counts the whole balance", async () => {
  const owned = (signature: string, slot: number, before: number, from: string, to: string): ReplyJson => build({
    signature, slot, outer: [TOKEN],
    accounts: [[WALLET, before, before - 5000], [POOL_TOKENS, 2_039_280, 2_039_280], [TOKEN, 1, 1]],
    tokens: { pre: [tokenAt(1, MINT, from, "500")], post: [tokenAt(1, MINT, to, "500")] },
  });
  const toBark = owned(standIn(1), 101, 1_000_000_000, OTHER, BARK);
  const awayFromBark = owned(standIn(2), 102, 999_995_000, BARK, OTHER);
  const result = await replayReceipts(syntheticInput([toBark, awayFromBark], 999_990_000n));
  // The amount is unchanged, so there is no token delta; the Bark leg still sees the move.
  assert.deepEqual(result.rows.map((row) => row.tokenDeltas), [[], []]);
  assert.deepEqual(result.rows.map((row) => row.barkFeeLeg), [
    [{ account: POOL_TOKENS, mint: null, delta: 2_039_280n }, { account: POOL_TOKENS, mint: MINT, delta: 500n }],
    [{ account: POOL_TOKENS, mint: null, delta: -2_039_280n }, { account: POOL_TOKENS, mint: MINT, delta: -500n }],
  ]);
  assert.deepEqual(result.rows.map((row) => row.reasons.map((reason) => reason.stop)), [["S11", "S11"], ["S11", "S11"]]);
});

test("Bark fee leg: a Bark account the transaction leaves unchanged is a checked zero", async () => {
  const reply = build({
    signature: standIn(1), slot: 101, outer: [SYSTEM, TOKEN],
    accounts: [[WALLET, 1_000_000_000, 899_995_000], [OTHER, 0, 100_000_000], [BARK, 7, 7], [BARK_TOKENS, 2_039_280, 2_039_280],
      [SYSTEM, 1, 1], [TOKEN, 1, 1]],
    tokens: { pre: [tokenAt(3, MINT, BARK, "40")], post: [tokenAt(3, MINT, BARK, "40")] },
  });
  const result = await replayReceipts(syntheticInput([reply], 899_995_000n));
  assert.equal(result.disposition, "matched");
  assert.deepEqual(result.rows[0]!.barkFeeLeg, []);
});

test("Bark fee leg: a token balance without an owner is unknown unless the account is declared", async () => {
  const reply = build({
    signature: standIn(1), slot: 101, outer: [TOKEN],
    accounts: [[WALLET, 1_000_000_000, 999_995_000], [POOL_TOKENS, 2_039_280, 2_039_280], [WALLET_TOKENS, 2_039_280, 2_039_280], [TOKEN, 1, 1]],
    tokens: {
      pre: [tokenAt(1, MINT, undefined, "50"), tokenAt(2, MINT, WALLET, "10")],
      post: [tokenAt(1, MINT, undefined, "60"), tokenAt(2, MINT, WALLET, "0")],
    },
  });
  const ownerUnknown = await replayReceipts(syntheticInput([reply], 999_995_000n));
  assert.equal(ownerUnknown.disposition, "unknown");
  assert.equal(ownerUnknown.rows[0]!.barkFeeLeg, null);
  assert.deepEqual(ownerUnknown.rows[0]!.reasons, [unknownReason("a token balance has no owner, so the Bark fee leg is unknown")]);
  assert.deepEqual(ownerUnknown.rows[0]!.tokenDeltas, [
    { account: POOL_TOKENS, mint: MINT, owner: null, delta: 10n },
    { account: WALLET_TOKENS, mint: MINT, owner: WALLET, delta: -10n },
  ]);

  const declared = await replayReceipts(syntheticInput([reply], 999_995_000n, { barkFeeAccounts: [BARK, POOL_TOKENS] }));
  assert.deepEqual(declared.rows[0]!.barkFeeLeg, [{ account: POOL_TOKENS, mint: MINT, delta: 10n }]);
  assert.deepEqual(declared.rows[0]!.reasons, [unmatchedReason("non-zero Bark fee leg: " + POOL_TOKENS + " mint " + MINT + " +10", "S11")]);
});

test("a transaction without the replayed account is unmatched and keeps the chain unchanged", async () => {
  const first = send(standIn(1), 101, 1_000_000_000, 100_000_000);
  const elsewhere = build({ signature: standIn(2), slot: 102, outer: [SYSTEM], accounts: [
    [OTHER, 100_000_000, 49_995_000], [NEIGHBOUR, 0, 50_000_000], [SYSTEM, 1, 1],
  ] });
  const third = send(standIn(3), 103, 899_995_000, 1_000, 49_995_000);
  const result = await replayReceipts(syntheticInput([first, elsewhere, third], 899_989_000n));
  assert.deepEqual(result.rows.map((row) => row.disposition), ["matched", "unmatched", "matched"]);
  assert.deepEqual(result.rows[1]!.reasons, [unmatchedReason("the replayed account is not in this transaction")]);
  assert.equal(result.rows[1]!.balance, null);
  assert.deepEqual(result.rows[1]!.lamportDeltas, [{ account: OTHER, delta: -50_005_000n }, { account: NEIGHBOUR, delta: 50_000_000n }]);
  // No gap on the third row: the chain kept the first row's closing balance.
  assert.deepEqual(result.rows[2]!.reasons, []);
  assert.deepEqual(result.reasons, []);
  assert.equal(result.disposition, "unmatched");
});

test("window: an operation at or before the opening slot is unmatched; after the closing slot, unknown", async () => {
  const early = send(standIn(1), 100, 1_000_000_000, 100_000_000);
  const late = receive(standIn(2), 201, 899_995_000, 50_000_000, 100_000_000);
  // The closing lamports disagree with the replay, but a read that misses an operation is never compared.
  const result = await replayReceipts(syntheticInput([early, late], 0n));
  assert.deepEqual(result.rows.map((row) => row.reasons), [
    [unmatchedReason("slot 100 is not after the opening read at slot 100")],
    [unknownReason("the closing read at slot 200 does not include slot 201")],
  ]);
  assert.deepEqual(result.reasons, [unknownReason("the closing read misses an operation, so the closing balance is not compared")]);
  assert.equal(result.disposition, "unmatched");

  const onlyLate = await replayReceipts(syntheticInput([send(standIn(3), 201, 1_000_000_000, 100_000_000)], 0n));
  assert.equal(onlyLate.disposition, "unknown");
  assert.deepEqual(onlyLate.rows.map((row) => row.disposition), ["unknown"]);
});

test("operations that share one slot replay in the listed order", async () => {
  const first = send(standIn(1), 101, 1_000_000_000, 100_000_000);
  const second = receive(standIn(2), 101, 899_995_000, 50_000_000, 100_000_000);
  const result = await replayReceipts(syntheticInput([first, second], 949_995_000n));
  assert.equal(result.disposition, "matched");
  const swapped = await replayReceipts(syntheticInput([second, first], 949_995_000n));
  assert.equal(swapped.disposition, "unmatched");
});

test("unmatched outranks unknown, in a row and in the whole replay", async () => {
  const first = send(standIn(1), 101, 1_000_000_000, 100_000_000);
  const strange = build({ signature: standIn(2), slot: 103, outer: [STRANGER], accounts: [
    [WALLET, 899_995_000, 899_990_000], [STRANGER, 1, 1],
  ] });
  strange.meta.logMessages = null;
  const signatures = [standIn(1), standIn(9), standIn(2)];
  const result = await replayReceipts(syntheticInput([first, strange], 899_990_000n, { signatures }));
  assert.deepEqual(result.rows.map((row) => row.disposition), ["matched", "unknown", "unmatched"]);
  assert.deepEqual(result.rows[2]!.reasons, [
    unknownReason("program logs not recorded, so the invoked programs are unknown"),
    unmatchedReason("program not in the allowlist: " + STRANGER, "S2"),
  ]);
  assert.equal(result.disposition, "unmatched");
});

test("an empty run is matched only when the opening and closing balances agree", async () => {
  const same = await replayReceipts(syntheticInput([], 1_000_000_000n));
  assert.equal(same.disposition, "matched");
  assert.deepEqual(same.rows, []);
  assert.equal(same.replayedClosing, 1_000_000_000n);
  const differ = await replayReceipts(syntheticInput([], 999_999_999n));
  assert.equal(differ.disposition, "unmatched");
  assert.deepEqual(differ.reasons, [
    unmatchedReason("closing gap: the replay ends at 1000000000 lamports, the closing read shows 999999999 (-1)"),
  ]);
});

test("reads go one at a time, in order, with the frozen finalized json config", async () => {
  const served = nodeWith(recordedReplies());
  const requests: Array<[string, ReceiptReadConfig]> = [];
  let active = 0;
  let most = 0;
  const result = await replayReceipts(recordedInput({
    getTransaction: async (signature, config) => {
      active += 1;
      most = Math.max(most, active);
      requests.push([signature, config]);
      await Promise.resolve();
      const reply = await served.read(signature, config);
      active -= 1;
      return reply;
    },
  }));
  assert.equal(result.disposition, "matched");
  assert.equal(most, 1);
  assert.deepEqual(requests.map(([signature]) => signature), RECORDED_SIGNATURES);
  assert.ok(requests.every(([, config]) => config === RECEIPT_READ_CONFIG));
  assert.ok(Object.isFrozen(RECEIPT_READ_CONFIG));
  assert.deepEqual({ ...RECEIPT_READ_CONFIG }, { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 0 });
});

test("input lists are copied at entry, so the reader cannot change them mid-replay", async () => {
  const served = nodeWith(recordedReplies());
  const signatures = [...RECORDED_SIGNATURES];
  const programs = [...LAUNCHLAB_PLAN];
  const barkFeeAccounts = [BARK_WALLET];
  const opening = { ...OPENING };
  const result = await replayReceipts(recordedInput({
    signatures, programs, barkFeeAccounts, opening,
    getTransaction: async (signature, config) => {
      signatures.length = 1;
      programs.push(METAPLEX);
      barkFeeAccounts.push(FEE_OWNER);
      opening.lamports = 5n;
      return served.read(signature, config);
    },
  }));
  assert.equal(result.rows.length, 5);
  assert.deepEqual(result.rows[1]!.reasons, [unmatchedReason("program not in the allowlist: " + METAPLEX, "S2")]);
  assert.ok(result.rows.every((row) => row.reasons.every((reason) => reason.stop !== "S11")));
  assert.deepEqual(result.opening, OPENING);
  assert.deepEqual(result.rows[0]!.reasons, []);
});

test("malformed input throws before any read", async () => {
  let reads = 0;
  const counting: ReceiptTransactionReader = async () => {
    reads += 1;
    return null;
  };
  const good = recordedInput({ getTransaction: counting });
  const cases: Array<[string, Record<string, unknown>, typeof TypeError | typeof RangeError]> = [
    ["account not an address", { account: "wallet" }, TypeError],
    ["account not canonical", { account: "1" + TRADER }, TypeError],
    ["opening lamports as a number", { opening: { lamports: 0, slot: 1 } }, TypeError],
    ["opening lamports below 0", { opening: { lamports: -1n, slot: 1 } }, TypeError],
    ["opening lamports past u64", { opening: { lamports: 1n << 64n, slot: 1 } }, TypeError],
    ["closing slot not an integer", { closing: { lamports: 1n, slot: 1.5 } }, TypeError],
    ["closing read older than the opening read", { closing: { lamports: 1n, slot: OPENING.slot - 1 } }, RangeError],
    ["signature not base58", { signatures: ["abc"] }, TypeError],
    ["signature of 63 bytes", { signatures: [encodeBase58(new Uint8Array(63).fill(1))] }, TypeError],
    ["signatures not a list", { signatures: standIn(1) }, TypeError],
    ["signature twice", { signatures: [standIn(1), standIn(1)] }, RangeError],
    ["no programs", { programs: [] }, TypeError],
    ["program twice", { programs: [SYSTEM, SYSTEM] }, RangeError],
    ["program not an address", { programs: ["System"] }, TypeError],
    ["no Bark fee accounts", { barkFeeAccounts: [] }, TypeError],
    ["the account as a Bark fee account", { barkFeeAccounts: [TRADER] }, RangeError],
    ["reader not a function", { getTransaction: "reader" }, TypeError],
  ];
  for (const [label, change, kind] of cases) {
    await assert.rejects(replayReceipts({ ...good, ...change } as ReceiptReplayInput), kind, label);
  }
  await assert.rejects(replayReceipts(null as unknown as ReceiptReplayInput), TypeError);
  assert.equal(reads, 0);
  // The same input with nothing changed reads every signature.
  await replayReceipts(good);
  assert.equal(reads, RECORDED_SIGNATURES.length);
});

test("the module has no send path, no network call and no URL literal", async () => {
  const source = await readFile(new URL("../../src/receipt-replay.ts", import.meta.url), "utf8");
  for (const pattern of [/\bsend[A-Z]\w*\(/u, /\bfetch\(/u, /WebSocket/u, /https?:\/\//u, /process\.env/u, /from "node:/u, /"\.\/rpc\.js"/u]) {
    assert.doesNotMatch(source, pattern);
  }
});
