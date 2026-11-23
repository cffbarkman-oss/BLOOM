import assert from "node:assert/strict";
import { test } from "node:test";
import { isSolanaAddress, parseTelegramCommand } from "../src/telegram-commands.js";

const MINT = "AbCYsiWBRxk4JpU1mveQ231pUjE2YgTrqGxaRE5cpump";

test("a buy command carries an amount and a mint, with the bot suffix stripped", () => {
  assert.deepEqual(parseTelegramCommand("/buy@BarkBot 0.5 " + MINT), { name: "buy", args: ["0.5", MINT] });
  assert.deepEqual(parseTelegramCommand("  /help  "), { name: "help", args: [] });
});

test("wrong arity, unknown commands and non-command text are refused with a reason", () => {
  assert.match((parseTelegramCommand("/buy 1") as { error: string }).error, /takes 2/);
  assert.match((parseTelegramCommand("/rug " + MINT) as { error: string }).error, /unknown command rug/);
  assert.match((parseTelegramCommand("hello") as { error: string }).error, /not a command/);
});

test("amounts and addresses are validated, not passed through", () => {
  assert.match((parseTelegramCommand("/buy 0 " + MINT) as { error: string }).error, /positive decimal/);
  assert.match((parseTelegramCommand("/buy 1.1234567891 " + MINT) as { error: string }).error, /9 places/);
  assert.match((parseTelegramCommand("/buy 1 not-an-address") as { error: string }).error, /Solana address/);
  assert.equal(isSolanaAddress(MINT), true);
  assert.equal(isSolanaAddress("Mint111"), false);
});
