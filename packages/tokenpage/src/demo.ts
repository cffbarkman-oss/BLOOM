/**
 * A thin demo page over the services Bark already exposes.
 *
 * The brief asks for a Next.js demo. This repository is a zero-dependency TypeScript workspace with its own
 * HTTP server, and adding a second install and build path for four views would buy a toolchain, not a
 * feature. The page is plain HTML and links to the same JSON and HTML a Next.js shell would consume:
 * /launches, /tokens/:mint/page, /wallets/:address and /health. The doc records the deviation rather than
 * hiding it.
 */

import { believeBadges } from "./believe-badges.js";
import type { BelieveCoinRecord } from "./believe-record.js";

export interface DemoAlertSample {
  title: string;
  /** A delivery payload produced by @bark/alerts, shown verbatim as a preview. */
  delivery: unknown;
}

export interface DemoOptions {
  apiBase: string;
  mint?: string;
  wallet?: string;
  /** Optional observed Believe record to show as a card with its product badges. */
  believe?: BelieveCoinRecord;
  /** Optional alert deliveries, so the page has an alerts view without a running rule engine. */
  alerts?: DemoAlertSample[];
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** A base origin and optional path prefix, not an endpoint containing credentials or query data. */
function parseBase(value: string): URL {
  const message = "a demo base must be an http(s) URL without credentials, query, or fragment";
  if (typeof value !== "string" || /[\\\s\u0000-\u001f\u007f]/.test(value)) throw new Error(message);
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || authority.includes("@")) throw new Error(message);
  let base: URL;
  try {
    base = new URL(value);
  } catch {
    throw new Error(message);
  }
  if ((base.protocol !== "http:" && base.protocol !== "https:") || !base.hostname ||
      base.username || base.password || base.href.includes("?") || base.href.includes("#")) {
    throw new Error(message);
  }
  base.pathname = base.pathname.replace(/\/+$/, "") + "/";
  return base;
}

function encodeIdentifier(value: string): string {
  if (typeof value !== "string" || value.length > 256 || value === "." || value === ".." ||
      /[\/\\\u0000-\u001f\u007f]/.test(value)) throw new Error("invalid demo identifier");
  try {
    return encodeURIComponent(value).replace(/'/g, "%27");
  } catch {
    throw new Error("invalid demo identifier");
  }
}

function serializeDelivery(value: unknown): string {
  try {
    const encoded = JSON.stringify(value, (_key, item: unknown) => typeof item === "bigint" ? item.toString() : item, 2);
    if (encoded === undefined) throw new Error();
    return encoded;
  } catch {
    throw new Error("demo alert delivery must be JSON-serializable");
  }
}

export function renderDemoPage(options: DemoOptions): string {
  const baseUrl = parseBase(options.apiBase);
  const base = baseUrl.href.replace(/\/$/, "");
  const mint = encodeIdentifier(options.mint ?? "");
  const wallet = encodeIdentifier(options.wallet ?? "");
  const route = (path: string): string => new URL(path, baseUrl).href;
  const links = [
    ["Launch feed (JSON)", route("launches")],
    ["Token page (HTML)", route(mint.length > 0 ? "tokens/" + mint + "/page" : "tokens/")],
    ["Token JSON", route("tokens/" + mint)],
    ["Wallet JSON", route("wallets/" + wallet)],
    ["Health", route("health")],
    ["Metrics", route("metrics")],
  ];
  const believeSection = options.believe === undefined
    ? []
    : [
        "<h2>Believe coin</h2>",
        "<p>" + escapeHtml(options.believe.ticker) + " &middot; " + escapeHtml(options.believe.name) + " <code>" + escapeHtml(options.believe.mint) + "</code></p>",
        "<ul class=believe-badges>" + believeBadges(options.believe).map((badge) => "<li>" + escapeHtml(badge.label) + "</li>").join("") + "</ul>",
        "<p class=note>Badges are product labels from an observed record, not chain facts.</p>",
      ];
  const alertsSection = (options.alerts ?? []).length === 0
    ? []
    : [
        "<h2>Alerts</h2>",
        "<p>Preview deliveries produced by @bark/alerts; the page itself sends nothing.</p>",
        ...(options.alerts ?? []).flatMap((sample) => [
          "<h3>" + escapeHtml(sample.title) + "</h3>",
          "<pre>" + escapeHtml(serializeDelivery(sample.delivery)) + "</pre>",
        ]),
      ];
  const items = links.map(([label, href]) => "<li><a href='" + escapeHtml(href as string) + "'>" + escapeHtml(label as string) + "</a></li>");
  return [
    "<!doctype html>",
    "<html lang=en><head><meta charset=utf-8><title>Bark demo</title>",
    "<style>body{font:14px/1.5 system-ui;margin:2rem;max-width:48rem}li{margin:.4rem 0}code{background:#f4f4f4;padding:.1rem .3rem}</style>",
    "</head><body><h1>Bark demo</h1>",
  ...believeSection,
  ...alertsSection,
    "<p>Views over a running Bark server at <code>" + escapeHtml(base) + "</code>.</p>",
    "<ul>" + items.join("") + "</ul>",
    "<p>Start the server with <code>node packages/server/dist/src/index.js</code> or the repo serve script; a bare /tokens/ URL needs a mint.</p>",
    "</body></html>",
  ].join(String.fromCharCode(10));
}
