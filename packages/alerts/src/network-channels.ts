import type { Channel } from "./alerts.js";
import type { AlertChannel, Delivery, DeliveryResult } from "./delivery.js";

/**
 * Network alert channels: Telegram, Discord and a generic webhook.
 *
 * Payloads are built by pure functions so they can be asserted without a token, and the HTTP call is
 * injected so a test can prove both the success and the failure path. No credentials are read here and
 * no message is sent by this module on its own.
 *
 * Limits that are part of the platforms, not preferences: Telegram caps a message at 4096 characters,
 * Discord at 2000, and Telegram MarkdownV2 requires sixteen characters to be escaped. Truncating
 * instead of failing is deliberate - a trimmed alert beats a silent one.
 */

export const TELEGRAM_MAX = 4096;
export const DISCORD_MAX = 2000;

export function escapeTelegramMarkdownV2(text: string): string {
  return text.replace(/[_*[\]()~`>#+\-=|{}.!\\]/g, (match) => "\\" + match);
}

export function clampMessage(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)) + "…";
}

export interface TelegramRequest {
  method: "sendMessage";
  chatId: string;
  body: { chat_id: string; text: string; parse_mode: "MarkdownV2"; disable_web_page_preview: true };
}

export function telegramRequest(chatId: string, delivery: Delivery): TelegramRequest {
  if (chatId.trim().length === 0) throw new Error("a Telegram channel needs a chat id");
  const text = clampMessage(escapeTelegramMarkdownV2(delivery.message), TELEGRAM_MAX);
  return { method: "sendMessage", chatId, body: { chat_id: chatId, text, parse_mode: "MarkdownV2", disable_web_page_preview: true } };
}

export interface DiscordRequest {
  url: string;
  body: { content: string; allowed_mentions: { parse: [] } };
}

export function discordRequest(webhookUrl: string, delivery: Delivery): DiscordRequest {
  if (!/^https:\/\/discord(app)?\.com\/api\/webhooks\//.test(webhookUrl)) throw new Error("not a Discord webhook URL");
  return { url: webhookUrl, body: { content: clampMessage(delivery.message, DISCORD_MAX), allowed_mentions: { parse: [] } } };
}

export interface WebhookRequest {
  url: string;
  body: { ruleId: string; mint: string; message: string; at: number; channels: Channel[] };
}

export function webhookRequest(url: string, delivery: Delivery): WebhookRequest {
  if (!/^https:\/\//.test(url)) throw new Error("a webhook needs an https URL");
  return { url, body: { ruleId: delivery.ruleId, mint: delivery.mint, message: delivery.message, at: delivery.at, channels: delivery.channels } };
}

export type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ status: number; text(): Promise<string> }>;

export interface HttpChannelOptions {
  /** Where the JSON body is posted. */
  url: string;
  /** Optional channel-specific transform, e.g. a Telegram bot URL. */
  build?: (delivery: Delivery) => { url: string; body: unknown };
  fetch: FetchLike;
}

/**
 * A channel that POSTs JSON and reports the status it got. The response body is included on failure,
 * trimmed, because "failed with 403" without the platform's sentence is a support ticket, not a report.
 */
export function httpChannel(channel: Channel, options: HttpChannelOptions): AlertChannel {
  return {
    channel,
    async send(delivery: Delivery): Promise<DeliveryResult> {
      let request: { url: string; body: unknown };
      try {
        request = options.build ? options.build(delivery) : { url: options.url, body: delivery };
      } catch (error) {
        return { channel, ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      try {
        const response = await options.fetch(request.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(request.body),
        });
        if (response.status >= 200 && response.status < 300) return { channel, ok: true, error: null };
        const text = await response.text();
        return { channel, ok: false, error: "HTTP " + response.status + ": " + clampMessage(text, 200) };
      } catch (error) {
        return { channel, ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}
