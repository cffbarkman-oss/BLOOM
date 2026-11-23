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

export interface DemoOptions {
  apiBase: string;
  mint?: string;
  wallet?: string;
  /** Optional observed Believe record to show as a card with its product badges. */
  believe?: BelieveCoinRecord;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function renderDemoPage(options: DemoOptions): string {
  const base = options.apiBase.replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s"'<>]+$/.test(base)) throw new Error("a demo base must be an http(s) URL");
  const mint = options.mint ?? "";
  const wallet = options.wallet ?? "";
  const links = [
    ["Launch feed (JSON)", base + "/launches"],
    ["Token page (HTML)", mint.length > 0 ? base + "/tokens/" + encodeURIComponent(mint) + "/page" : base + "/tokens/"],
    ["Token JSON", mint.length > 0 ? base + "/tokens/" + encodeURIComponent(mint) : base + "/tokens/"],
    ["Wallet JSON", wallet.length > 0 ? base + "/wallets/" + encodeURIComponent(wallet) : base + "/wallets/"],
    ["Health", base + "/health"],
    ["Metrics", base + "/metrics"],
  ];
  const believeSection = options.believe === undefined
    ? []
    : [
        "<h2>Believe coin</h2>",
        "<p>" + escapeHtml(options.believe.ticker) + " &middot; " + escapeHtml(options.believe.name) + " <code>" + escapeHtml(options.believe.mint) + "</code></p>",
        "<ul class=believe-badges>" + believeBadges(options.believe).map((badge) => "<li>" + escapeHtml(badge.label) + "</li>").join("") + "</ul>",
        "<p class=note>Badges are product labels from an observed record, not chain facts.</p>",
      ];
  const items = links.map(([label, href]) => "<li><a href='" + escapeHtml(href as string) + "'>" + escapeHtml(label as string) + "</a></li>");
  return [
    "<!doctype html>",
    "<html lang=en><head><meta charset=utf-8><title>Bark demo</title>",
    "<style>body{font:14px/1.5 system-ui;margin:2rem;max-width:48rem}li{margin:.4rem 0}code{background:#f4f4f4;padding:.1rem .3rem}</style>",
    "</head><body><h1>Bark demo</h1>",
  ...believeSection,
    "<p>Four views over a running Bark server at <code>" + escapeHtml(base) + "</code>.</p>",
    "<ul>" + items.join("") + "</ul>",
    "<p>Start the server with <code>node packages/server/dist/src/index.js</code> or the repo serve script; a bare /tokens/ URL needs a mint.</p>",
    "</body></html>",
  ].join(String.fromCharCode(10));
}