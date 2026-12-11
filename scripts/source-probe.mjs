/** Network policy for the manually invoked public bibliography status checker.
 *
 * Only the reviewed HTTPS origins below may be contacted. A new origin or a
 * cross-origin redirect requires a source-list review. We need status headers
 * only: response bodies are cancelled, never buffered or parsed.
 */
const reviewedHosts = new Set([
  "aka.fun", "api-v3.raydium.io", "api.backpack.exchange", "api.dexscreener.com",
  "arxiv.org", "bags.fm", "bloom.trade", "bubblemaps.io", "bullx.io", "crt.sh",
  "docs.axiom.trade", "docs.backpack.exchange", "docs.bonkbot.io", "docs.gmgn.ai",
  "docs.gopluslabs.io", "docs.jito.wtf", "docs.maestrobots.com", "docs.meteora.ag",
  "docs.padre.gg", "docs.raydium.io", "dynamic.xyz", "github.com", "helius.dev",
  "jito.wtf", "jup.ag", "kolscan.io", "letsbonk.fun", "lunarcrush.com",
  "maestrobots.com", "padre.gg", "privy.io", "pump.fun", "tierzero.dev",
  "trade.padre.gg", "turnkey.com", "web.archive.org", "www.tradingview.com",
]);

function approvedUrl(value, base) {
  try {
    const url = new URL(value, base);
    if (url.protocol !== "https:" || !reviewedHosts.has(url.hostname) || url.port ||
        url.username || url.password || url.search || url.hash) return null;
    if (base && url.origin !== base.origin) return null;
    return url;
  } catch { return null; }
}

export function sourceDisplay(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.protocol + "//" + url.host + "/…" : "unapproved source";
  } catch { return "unapproved source"; }
}

const unavailable = (error) => ({ outcome: "dead", status: 0, error });
const redirects = new Set([301, 302, 303, 307, 308]);
const maxRedirects = 3;

export async function probeSource(value, { fetcher = fetch } = {}) {
  let url = approvedUrl(value);
  if (url === null) return unavailable("source destination not approved");
  const signal = AbortSignal.timeout(15_000);
  for (let followed = 0; ; followed += 1) {
    const response = await fetcher(url.href, {
      method: "GET",
      redirect: "manual",
      signal,
      headers: { "user-agent": "bark-recon source check" },
    });
    // A status check has a zero-body-byte budget; do not retain a stream even
    // when the remote response does not declare its length.
    await response.body?.cancel();
    const status = response.status;
    if (redirects.has(status)) {
      const location = response.headers.get("location");
      const next = location === null ? null : approvedUrl(location, url);
      if (next === null || followed === maxRedirects) return unavailable("redirect requires review");
      url = next;
      continue;
    }
    if (status >= 200 && status < 300) return { outcome: "ok", status };
    if (status === 401 || status === 403 || status === 429) return { outcome: "gated", status };
    if (status >= 300 && status < 400) return unavailable("unexpected redirect status");
    return { outcome: "dead", status };
  }
}
