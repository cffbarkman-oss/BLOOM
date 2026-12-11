import assert from "node:assert/strict";
import test from "node:test";
import { localFeeDestination, type LocalSettlementReceipt } from "../src/destination.localnet.js";

test("F10 refuses an incomplete or unbalanced synthetic localnet receipt", () => {
  const receipt: LocalSettlementReceipt = {synthetic:true,cluster:"localnet",profile:"test",genesis:"g",
    collections:["c1","c2"],project:"p",settlement:"s",controller:"c",source:"f",collector:"a",intake:"i",vault:"v",mint:"m",
    tokenProgram:"token",decimals:0,journal:"1".repeat(64),destination:"d",checkpoint:"slot",
    occurrence:"tx",liabilities:10n,vaultUnits:5n,recipientCredit:4n,paid:5n};
  const previous = process.env.BARK_LOCALNET;
  process.env.BARK_LOCALNET = "1";
  try {
    for (const patch of [{},{paid:4n},{journal:""},{cluster:"devnet"}]) {
      const port = localFeeDestination({...receipt,...patch} as LocalSettlementReceipt,"localnet");
      assert.equal(port.constructor.name,"DenyByDefaultFeeDestination");
    }
  } finally {
    if (previous === undefined) delete process.env.BARK_LOCALNET;
    else process.env.BARK_LOCALNET = previous;
  }
});
