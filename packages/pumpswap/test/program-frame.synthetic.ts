import { PUMPSWAP_PROGRAM_ID } from "../src/programs.js";

/** Synthetic framing for captured event bytes; the invocation context is a test input, not historical evidence. */
export const syntheticAmmTrace = {
  synthetic: true,
  frame: (...lines: string[]): string[] => {
    const program = PUMPSWAP_PROGRAM_ID.toBase58();
    return [`Program ${program} invoke [1]`, ...lines, `Program ${program} success`];
  },
} as const;
