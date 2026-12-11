import { translate, type Locale } from "@bark/i18n";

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

// TODO(frontier: F16): bind locale to a trusted chat preference in the protected
// execution Telegram flow and separately review its reply/refusal/confirmation
// copy. Its existing parser call and all effectful behavior remain unchanged.
export function parseTelegramCommand(text: string, locale: Locale = "en"): TelegramCommand | TelegramCommandError {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return { error: translate("alert.telegram.not-command", {}, locale) };
  const parts = trimmed.split(/\s+/);
  const rawName = (parts[0] ?? "").slice(1).split("@")[0]!.toLowerCase();
  if (!(rawName in ARITY)) return { error: translate("alert.telegram.unknown-command", { command: rawName }, locale) };
  const name = rawName as TelegramCommandName;
  const args = parts.slice(1);
  if (args.length !== ARITY[name]) return { error: translate("alert.telegram.arity", { name, required: String(ARITY[name]), actual: String(args.length) }, locale) };
  if (name === "price" || name === "watch" || name === "unwatch") {
    if (!isSolanaAddress(args[0] as string)) return { error: translate("alert.telegram.invalid-address", {}, locale) };
  }
  if (name === "buy" || name === "sell") {
    if (!isAmount(args[0] as string)) return { error: translate("alert.telegram.invalid-amount", {}, locale) };
    if (!isSolanaAddress(args[1] as string)) return { error: translate("alert.telegram.invalid-address", {}, locale) };
  }
  return { name, args };
}
