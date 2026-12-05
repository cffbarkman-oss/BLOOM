import { profile } from "./profile.js";

// Snapshot only the known, non-secret names. Flags name their intended profile.
const enabled = new Set<string>();
// Literal property reads (not a computed key) so the review-surface gate can list every environment key.
const FLAG_VALUES: Readonly<Record<string, string | undefined>> = {
  F01: process.env.BARK_FRONTIER_F01,
  F02: process.env.BARK_FRONTIER_F02,
  F03: process.env.BARK_FRONTIER_F03,
  F04: process.env.BARK_FRONTIER_F04,
  F05: process.env.BARK_FRONTIER_F05,
  F06: process.env.BARK_FRONTIER_F06,
  F07: process.env.BARK_FRONTIER_F07,
  F08: process.env.BARK_FRONTIER_F08,
  F09: process.env.BARK_FRONTIER_F09,
  F10: process.env.BARK_FRONTIER_F10,
  F11: process.env.BARK_FRONTIER_F11,
  F12: process.env.BARK_FRONTIER_F12,
  F13: process.env.BARK_FRONTIER_F13,
  F14: process.env.BARK_FRONTIER_F14,
  F15: process.env.BARK_FRONTIER_F15,
  F16: process.env.BARK_FRONTIER_F16,
  F17: process.env.BARK_FRONTIER_F17,
};
for (const [item, value] of Object.entries(FLAG_VALUES)) {
  if (value === profile) enabled.add(item);
  else if (value !== undefined && value !== "off") throw new Error("Invalid flag for " + item);
}
export function flagEnabled(item: string): boolean {
  if (!/^F(?:0[1-9]|1[0-7])$/.test(item)) throw new Error("Unknown frontier item");
  return enabled.has(item);
}
export const anyFlagEnabled = enabled.size > 0;
