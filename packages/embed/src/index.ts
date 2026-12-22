/**
 * @bark/embed - the signed embed contract for the Bark chart widget.
 *
 * The widget is a distribution lever: it puts Bark's chart, and its cost and schedule
 * transparency, on pages Bark does not own. The signature, allowlist, expiry and kill switch are
 * what make that safe rather than a phishing vector.
 */

export * from "./embed.js";
export * from "./policy-audit.js";
