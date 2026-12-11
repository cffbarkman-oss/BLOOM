import { DISCRIMINATORS } from "../../src/programs.js";

// Arbitrary synthetic byte payloads, not derived from captured accounts.
// Explicit offsets/lengths from BR-2026-12-01-015 are independent of decoder constants.
const oldCurve = Buffer.alloc(166);
oldCurve.set(Buffer.from(DISCRIMINATORS.bondingCurveAccount, "hex"));
oldCurve.writeBigUInt64LE(123_456n, 8);
oldCurve.fill(0x55, 49, 81);
oldCurve.writeBigUInt64LE(432_100n, 158);

const newCurve = Buffer.alloc(206);
oldCurve.copy(newCurve);
newCurve.writeBigUInt64LE(9_007_199_254_740_993n, 166);
newCurve.fill(0x5a, 174, 206);

const oldGlobal = Buffer.alloc(1088);
oldGlobal.set(Buffer.from(DISCRIMINATORS.globalAccount, "hex"));
oldGlobal[8] = 1;
oldGlobal[1087] = 9;

const newGlobal = Buffer.alloc(1104);
oldGlobal.copy(newGlobal);
newGlobal.writeBigUInt64LE(101n, 1088);
newGlobal.writeBigUInt64LE(202n, 1096);

// A synthetic sell with a shareholder so the event tail isn't at the
// constant offset of the no-shareholder historical captures.
const eventPrefix = Buffer.alloc(8 + 375 + 34);
eventPrefix.set(Buffer.from(DISCRIMINATORS.tradeEvent, "hex"));
eventPrefix.writeUInt32LE(4, 8 + 250);
eventPrefix.write("sell", 8 + 254, "utf8");
eventPrefix.writeUInt32LE(1, 8 + 291);
eventPrefix.fill(0x57, 8 + 295, 8 + 327);
eventPrefix.writeUInt16LE(321, 8 + 327);
eventPrefix.writeBigUInt64LE(123n, 8 + 367 + 34);

const oldEvent = Buffer.alloc(eventPrefix.length + 8);
eventPrefix.copy(oldEvent);
oldEvent.writeBigUInt64LE(19n, eventPrefix.length);

const newEvent = Buffer.alloc(oldEvent.length + 8);
oldEvent.copy(newEvent);
newEvent.writeBigUInt64LE(41n, oldEvent.length);

export const DRIFT_FIXTURES = {
  "synthetic": true,
  address: new Uint8Array(32).fill(0x37),
  oldCurve,
  newCurve,
  oldGlobal,
  newGlobal,
  eventPrefix,
  oldEvent,
  newEvent,
} as const;
