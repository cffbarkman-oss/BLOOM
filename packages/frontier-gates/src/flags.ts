import { profile } from "./profile.js";

// Snapshot only the known, non-secret names. Flags name their intended profile.
const enabled = new Set<string>();
for (let n = 1; n <= 17; n++) {
  const item = "F" + String(n).padStart(2, "0");
  const value = process.env[`BARK_FRONTIER_${item}`];
  if (value === profile) enabled.add(item);
  else if (value !== undefined && value !== "off") throw new Error("Invalid flag for " + item);
}
export function flagEnabled(item: string): boolean {
  if (!/^F(?:0[1-9]|1[0-7])$/.test(item)) throw new Error("Unknown frontier item");
  return enabled.has(item);
}
export const anyFlagEnabled = enabled.size > 0;
