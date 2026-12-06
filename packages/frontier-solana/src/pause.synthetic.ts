import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
requireAssumption("DECISION-Q01-VENUE-QUALIFICATION");

export interface PauseLayout {
  executableHash: string;
  idlVersion: string;
  owner: string;
  account: string;
  length: number;
  actionOffset: number;
  discriminator: number;
  actionMask: number;
  maxAgeSlots: bigint;
}

interface Observation {
  synthetic: true; profile: "test"; executableHash: string; idlVersion: string;
  owner: string; account: string; slot: bigint; bytes: Uint8Array;
}

// No deployed layout is registered. The artificial format exists only
// to exercise account binding and action-specific decoding before G7.
export function pauseLayoutRegistry(registry: readonly PauseLayout[] = []) {
  const layouts = registry.map(layout => Object.freeze({ ...layout }));
  for (const layout of layouts) {
    if (!/^[a-f0-9]{64}$/.test(layout.executableHash) || !layout.idlVersion.trim() ||
        !layout.owner.trim() || !layout.account.trim() || typeof layout.maxAgeSlots !== "bigint" ||
        !Number.isSafeInteger(layout.length) || layout.length < 2 || layout.length > 1024 ||
        !Number.isSafeInteger(layout.actionOffset) || layout.actionOffset < 1 || layout.actionOffset >= layout.length ||
        layout.maxAgeSlots < 0n || !Number.isInteger(layout.discriminator) ||
        layout.discriminator < 0 || layout.discriminator > 255 ||
        ![1, 2, 4, 8, 16, 32, 64, 128].includes(layout.actionMask) ||
        layouts.some(other => other !== layout && other.executableHash === layout.executableHash &&
          other.idlVersion === layout.idlVersion)) throw Error("Invalid or ambiguous pause layout");
  }
  return (evidence: Observation, currentSlot: bigint) => {
    const layout = layouts.find(row => row.executableHash === evidence.executableHash &&
      row.idlVersion === evidence.idlVersion);
    let state: "pause-state-unknown" | "paused" | "unpaused" = "pause-state-unknown";
    if (layout && evidence.synthetic === true && evidence.profile === "test" &&
        evidence.owner === layout.owner && evidence.account === layout.account &&
        typeof evidence.slot === "bigint" && typeof currentSlot === "bigint" &&
        evidence.slot >= 0n && currentSlot >= evidence.slot && currentSlot - evidence.slot <= layout.maxAgeSlots &&
        evidence.bytes instanceof Uint8Array && evidence.bytes.length === layout.length &&
        evidence.bytes[0] === layout.discriminator && (evidence.bytes[layout.actionOffset] & ~layout.actionMask) === 0) {
      state = evidence.bytes[layout.actionOffset] === 0 ? "unpaused" : "paused";
    }
    return { synthetic: true, profile: "test", label: "unqualified-synthetic", state } as const;
  };
}
