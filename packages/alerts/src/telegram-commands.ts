/**
 * Parsing the commands a Telegram trading bot receives.
 *
 * The bot command sets this project read - BonkBot, Trojan, Maestro - all share the same shape: a slash command,
 * an optional amount, a mint or wallet, and an error message when the arguments are wrong. This module is the
 * parser only: it validates and normalises, and deliberately does not sign, send or hold state.
 */

export type TelegramCommandName = "start" | "help" | "price" | "buy" | "sell" | "positions" | "alerts" | "watch" | "unwatch";

export interface TelegramCommand {
  name: TelegramCommandName;
  args: string[];
}

export interface TelegramCommandError {
  error: string;
}

const ARITY: Record<TelegramCommandName, number> = {
  start: 0, help: 0, positions: 0, alerts: 0,
  price: 1, watch: 1, unwatch: 1,
  buy: 2, sell: 2,
};

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function isSolanaAddress(value: string): boolean {
  let n = 0n;
  for (const character of value) {
    const digit = ALPHABET.indexOf(character);
    if (digit < 0) return false;
    n = n * 58n + BigInt(digit);
  }
  const hex = n === 0n ? "" : n.toString(16);
  const bytes = hex.length === 0 ? 0 : Math.ceil(hex.length / 2);
  const leadingZeros = value.length - value.replace(/^1+/, "").length;
  return bytes + leadingZeros === 32;
}

function isAmount(value: string): boolean {
  return /^[0-9]+(\.[0-9]{1,9})?$/.test(value) && !/^0+(\.0+)?$/.test(value);
}

export function parseTelegramCommand(text: string): TelegramCommand | TelegramCommandError {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return { error: "not a command" };
  const parts = trimmed.split(/\s+/);
  const rawName = (parts[0] ?? "").slice(1).split("@")[0]!.toLowerCase();
  if (!(rawName in ARITY)) return { error: "unknown command " + rawName };
  const name = rawName as TelegramCommandName;
  const args = parts.slice(1);
  if (args.length !== ARITY[name]) return { error: name + " takes " + ARITY[name] + " argument(s), got " + args.length };
  if (name === "price" || name === "watch" || name === "unwatch") {
    if (!isSolanaAddress(args[0] as string)) return { error: "not a Solana address" };
  }
  if (name === "buy" || name === "sell") {
    if (!isAmount(args[0] as string)) return { error: "amount must be a positive decimal with at most 9 places" };
    if (!isSolanaAddress(args[1] as string)) return { error: "not a Solana address" };
  }
  return { name, args };
}
