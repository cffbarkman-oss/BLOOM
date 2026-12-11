/**
 * A registry of program ids this repository has already verified.
 *
 * origin prints program addresses; without names, an unknown executable and a known launcher look the same in
 * the output. The map is deliberately small and hand-checked: every id here was confirmed by a decoder, an
 * official IDL, or a recorded transaction. Anything absent is reported as unknown rather than guessed at.
 */

export interface ProgramLabel {
  id: string;
  label: string;
  /** Where the id was confirmed. */
  source: string;
}

export const PROGRAM_LABELS: ProgramLabel[] = [
  { id: "11111111111111111111111111111111", label: "system program", source: "core" },
  { id: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", label: "SPL token program", source: "core" },
  { id: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", label: "Token-2022 program", source: "core" },
  { id: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", label: "associated token account", source: "core" },
  { id: "ComputeBudget111111111111111111111111111111", label: "compute budget", source: "core" },
  { id: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", label: "pump.fun", source: "decoder + origin creation walk" },
  { id: "pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ", label: "pump fee program", source: "decoder + creation walk" },
  { id: "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", label: "PumpSwap", source: "pumpswap fixture" },
  { id: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", label: "Raydium AMM v4", source: "program source" },
  { id: "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK", label: "Raydium CLMM", source: "program source" },
  { id: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", label: "Raydium CPMM", source: "program source" },
  { id: "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj", label: "Raydium LaunchLab", source: "IDL + live pool" },
  { id: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", label: "Orca Whirlpools", source: "program source" },
  { id: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", label: "Meteora DLMM", source: "IDL + live pool" },
  { id: "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG", label: "Meteora DAMM v2", source: "IDL + live pool" },
  { id: "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN", label: "Meteora DBC", source: "IDL + live pool" },
  { id: "boop8hVGQGqehUK2iVEMEnMrL5RbjywRzHKBmBE7ry4", label: "Boop bonding curve", source: "IDL + live curve" },
  { id: "MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagDL3qcqUQTrG", label: "Moonshot", source: "decoder sources + live curve" },
  { id: "BSwp6bEBihVLdqJRKGgzjcGLHkcTuzmSo1TQkHepzH8p", label: "BonkSwap", source: "Carbon decoder + live pool" },
];

const BY_ID = new Map(PROGRAM_LABELS.map((entry) => [entry.id, entry]));

export interface LabelledProgram {
  id: string;
  label: string | null;
  known: boolean;
}

export function labelProgram(id: string): LabelledProgram {
  const known = BY_ID.get(id);
  return { id, label: known?.label ?? null, known: known !== undefined };
}

export function labelPrograms(ids: string[]): LabelledProgram[] {
  return ids.map(labelProgram);
}