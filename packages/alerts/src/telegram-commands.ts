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

/**
 * Every base58 string that decodes to exactly 32 bytes is 32 to 44 characters long: 32 zero bytes are 32 "1"s and
 * 2^256 - 1 is the longest encoding. A shorter string decodes to at most one byte per character, and a longer one
 * to at least 33 bytes, so bounding the length first changes no answer.
 */
const ADDRESS_MIN_LENGTH = 32;
const ADDRESS_MAX_LENGTH = 44;

/**
 * True only for a string that base58-decodes to exactly 32 bytes. Any other value, including a non-string, is
 * false. The length is checked before decoding, so an oversized input never reaches the quadratic BigInt loop.
 */
export function isSolanaAddress(value: unknown): boolean {
  if (typeof value !== "string" || value.length < ADDRESS_MIN_LENGTH || value.length > ADDRESS_MAX_LENGTH) return false;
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
  // A caller bug, not a chat message: refuse it rather than run a trim() the value carries.
  if (typeof text !== "string") throw new TypeError("telegram command text must be a string");
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return { error: translate("alert.telegram.not-command", {}, locale) };
  const parts = trimmed.split(/\s+/);
  const rawName = (parts[0] ?? "").slice(1).split("@")[0]!.toLowerCase();
  // Own keys only: `in` would also match Object.prototype members such as "constructor" and "__proto__".
  if (!Object.hasOwn(ARITY, rawName)) return { error: translate("alert.telegram.unknown-command", { command: rawName }, locale) };
  const name = rawName as TelegramCommandName;
  const args = parts.slice(1);
  if (args.length !== ARITY[name]) return { error: translate("alert.telegram.arity", { name, required: String(ARITY[name]), actual: String(args.length) }, locale) };
  if (name === "price" || name === "watch" || name === "unwatch") {
    if (!isSolanaAddress(args[0])) return { error: translate("alert.telegram.invalid-address", {}, locale) };
  }
  if (name === "buy" || name === "sell") {
    if (!isAmount(args[0] as string)) return { error: translate("alert.telegram.invalid-amount", {}, locale) };
    if (!isSolanaAddress(args[1])) return { error: translate("alert.telegram.invalid-address", {}, locale) };
  }
  return { name, args };
}
