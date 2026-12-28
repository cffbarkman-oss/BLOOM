import { PublicKey } from "@bark/solana";

/**
 * Instruction encoding.
 *
 * The layouts here are the SPL Token and System program layouts, written out rather than pulled
 * from an SDK so that the repository can prove what it sends. Every encoder returns bytes plus the
 * account metas a caller must supply, and every one refuses inputs that would produce a
 * malformed instruction.
 *
 * What is NOT verified: none of this has been executed against a validator. The encodings follow
 * the published layouts, but "matches the spec" and "works on chain" are different claims and this
 * file only makes the first.
 */

export interface AccountMeta {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

export interface Instruction {
  programId: string;
  keys: AccountMeta[];
  data: Uint8Array;
}

export const SYSTEM_PROGRAM = "11111111111111111111111111111111";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";

const MINT_SIZE = 82;

/**
 * Encodes a u64 little-endian.
 *
 * Only a primitive bigint is accepted. An object is converted at each use, so it could pass
 * the range check as one value and be encoded as another.
 */
export function u64(value: bigint): Uint8Array {
  if (typeof value !== "bigint") {
    throw new Error("u64 value must be a bigint, received " + typeof value);
  }
  if (value < 0n || value > 0xffff_ffff_ffff_ffffn) {
    throw new Error("u64 out of range");
  }
  const out = new Uint8Array(8);
  let remaining = value;
  for (let i = 0; i < 8; i += 1) {
    out[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return out;
}

/**
 * Decodes a base58 public key into 32 bytes.
 *
 * Only a primitive string is accepted. PublicKey also takes raw bytes, and it would
 * read the bare object { length: 32 } as the all-zero key, which is the System program.
 */
export function pubkeyBytes(value: string): Uint8Array {
  try {
    if (typeof value !== "string" || value.length > 44) throw new Error();
    return new PublicKey(value).toBytes();
  } catch {
    throw new Error("invalid base58 public key: expected 32 bytes");
  }
}

/** System program: create a new account owned by a program. */
export function createAccount(
  from: string,
  newAccount: string,
  lamports: bigint,
  space: bigint,
  owner: string,
): Instruction {
  const data = new Uint8Array(4 + 8 + 8 + 32);
  new DataView(data.buffer).setUint32(0, 0, true); // CreateAccount
  data.set(u64(lamports), 4);
  data.set(u64(space), 12);
  data.set(pubkeyBytes(owner), 20);
  return {
    programId: SYSTEM_PROGRAM,
    keys: [
      { pubkey: from, isSigner: true, isWritable: true },
      { pubkey: newAccount, isSigner: true, isWritable: true },
    ],
    data,
  };
}

/**
 * SPL Token: initialize a mint.
 *
 * Layout: tag 0, decimals u8, mint authority 32 bytes, freeze authority option (0 or 1 + 32).
 * Passing no freeze authority is the safer default and the one a launch should use.
 */
export function initializeMint(
  mint: string,
  decimals: number,
  mintAuthority: string,
  freezeAuthority: string | null,
): Instruction {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 9) {
    throw new Error("decimals must be an integer within 0..9");
  }
  const data = new Uint8Array(1 + 1 + 32 + 1 + (freezeAuthority === null ? 0 : 32));
  data[0] = 0;
  data[1] = decimals;
  data.set(pubkeyBytes(mintAuthority), 2);
  if (freezeAuthority === null) {
    data[34] = 0;
  } else {
    data[34] = 1;
    data.set(pubkeyBytes(freezeAuthority), 35);
  }
  return {
    programId: TOKEN_PROGRAM,
    keys: [
      { pubkey: mint, isSigner: false, isWritable: true },
      { pubkey: "SysvarRent111111111111111111111111111111111", isSigner: false, isWritable: false },
    ],
    data,
  };
}

export type AuthorityType = "mintTokens" | "freezeAccount" | "accountOwner" | "closeAccount";

const AUTHORITY_TYPE: Record<AuthorityType, number> = {
  mintTokens: 0,
  freezeAccount: 1,
  accountOwner: 2,
  closeAccount: 3,
};

/**
 * SPL Token: set or clear an authority.
 *
 * Passing null as the new authority revokes it, which is the only irreversible operation in this
 * file and the one every launch should perform on mint and freeze authority before trading opens.
 *
 * An authority type outside the four listed is refused. Without this, a type-bypassing value would
 * encode as byte 0 (MintTokens) and, with a null new authority, irreversibly revoke minting.
 */
export function setAuthority(
  account: string,
  currentAuthority: string,
  authorityType: AuthorityType,
  newAuthority: string | null,
): Instruction {
  if (typeof authorityType !== "string" || !Object.hasOwn(AUTHORITY_TYPE, authorityType)) {
    throw new Error("unknown authority type: " + String(authorityType).slice(0, 40));
  }
  const data = new Uint8Array(1 + 1 + 1 + (newAuthority === null ? 0 : 32));
  data[0] = 6;
  data[1] = AUTHORITY_TYPE[authorityType];
  if (newAuthority === null) {
    data[2] = 0;
  } else {
    data[2] = 1;
    data.set(pubkeyBytes(newAuthority), 3);
  }
  return {
    programId: TOKEN_PROGRAM,
    keys: [
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: currentAuthority, isSigner: true, isWritable: false },
    ],
    data,
  };
}

/** SPL Token: mint tokens to an account. */
export function mintTo(mint: string, destination: string, authority: string, amount: bigint): Instruction {
  const data = new Uint8Array(9);
  data[0] = 7;
  data.set(u64(amount), 1);
  return {
    programId: TOKEN_PROGRAM,
    keys: [
      { pubkey: mint, isSigner: false, isWritable: true },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
    ],
    data,
  };
}

/** Associated Token Account program: create the ATA for (owner, mint). */
export function createAta(payer: string, owner: string, mint: string, ata: string): Instruction {
  return {
    programId: ATA_PROGRAM,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
    ],
    data: new Uint8Array(0),
  };
}

export { MINT_SIZE };
