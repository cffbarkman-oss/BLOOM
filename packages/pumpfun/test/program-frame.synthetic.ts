import { PUMP_PROGRAM_ID } from "../src/programs.js";

/** Synthetic framing for payload-only historical captures, not a claim about the original RPC invocation trace. */
export const syntheticPumpTrace = {
  synthetic: true,
  frame: (...lines: string[]): string[] => {
    const program = PUMP_PROGRAM_ID.toBase58();
    return [`Program ${program} invoke [1]`, ...lines, `Program ${program} success`];
  },
} as const;
