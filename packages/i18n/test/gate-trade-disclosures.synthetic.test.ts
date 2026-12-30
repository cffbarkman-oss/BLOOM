// Synthetic, offline checks for the confirmation disclosures. No address here belongs to a real user.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  confirmationDisclosure, formatAmount, formatSpokenAmount, validateCatalogues, withLocale, type BridgeTransferTerms,
  type ConfirmationDisclosure, type ConfirmationTerms, type DisclosureField, type DisclosureLine, type Locale, type MarketTradeTerms,
  type PerpOrderTerms,
} from "../src/index.js";
import { DISCLOSURE_CATALOGUES } from "../src/gate-trade-disclosures.js";

const LOCALES = ["en", "sv"] as const;
const LANTERN = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R";
const WRAPPED_SOL = "So11111111111111111111111111111111111111112";
const TRADER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
// Mixed case on purpose: the exact spelling has to survive.
const EVM_USER = "0x52908400098527886E0F7030069857D2E4169EE7";
const EVM_USDC = "0xde709f2102306220921060314715629080e2fb77";
const U256_MAX = 2n ** 256n - 1n;

const lantern = { chain: "solana:devnet", assetId: LANTERN, decimals: 6, name: "LNTN" };
const wrappedSol = { chain: "solana:devnet", assetId: WRAPPED_SOL, decimals: 9 };
const devnetSol = { chain: "solana:devnet", assetId: "native", decimals: 9 };

const buy: MarketTradeTerms = {
  kind: "market-trade", side: "buy",
  pays: { asset: wrappedSol, units: 1_500_000_000n },
  maximumDebit: [{ asset: wrappedSol, units: 1_500_000_000n }, { asset: devnetSol, units: 2_054_280n }],
  minimumReceived: { asset: lantern, units: 47_728_828_125n },
  recipient: TRADER, barkFeeBps: 0n, venueFeeBps: 25, expiresAt: 1_798_534_830,
};

// A `BridgeTransfer` of @bark/lifecycle, spread as a consumer would. The disclosure ignores its transferId.
const transfer = {
  provider: "debridge-dln", transferId: "synthetic-order-1", sender: TRADER, recipient: EVM_USER,
  sent: { asset: { kind: "chainAsset", chain: "solana:devnet", assetId: LANTERN, decimals: 6 }, units: 25_000_001n },
  minimumReceived: { asset: { kind: "chainAsset", chain: "eip155:84532", assetId: EVM_USDC, decimals: 6 }, units: 24_900_000n },
  deadline: null,
} as const;
const bridge: BridgeTransferTerms = {
  kind: "bridge-transfer", ...transfer, maximumDebit: [transfer.sent], barkFeeBps: 0n,
  control: { escrow: "provider", recipient: "user", refund: "user" },
};

// A `HyperliquidOrderPreview` of @bark/orderentry, with the parts that it does not have.
const preview = {
  network: "testnet", coin: "BTC", side: "buy", size: "0.25", limitPrice: "48239.6", orderValue: "12059.9", markPrice: "48239.5",
  venueFee: { status: "estimated", taker: "5.426955", maker: "-0.12" }, barkFeeBps: 0n, quotedAtMs: 1, freshUntilMs: 2,
} as const;
const perp: PerpOrderTerms = {
  kind: "perp-order", ...preview, account: EVM_USER, margin: "1205.99", marginMode: "isolated",
  liquidationPrice: { state: "observed", price: "39120.50" },
};
const ALL: readonly ConfirmationTerms[] = [buy, bridge, perp];

const cast = (value: unknown): ConfirmationTerms => value as ConfirmationTerms;
/** The terms with some of them replaced by unchecked values. */
const change = (terms: ConfirmationTerms, changes: Readonly<Record<string, unknown>>) => cast({ ...terms, ...changes });
const without = (terms: ConfirmationTerms, field: string) =>
  cast(Object.fromEntries(Object.entries(terms).filter(([name]) => name !== field)));
const linesOf = (shown: ConfirmationDisclosure, field: DisclosureField): readonly DisclosureLine[] =>
  shown.lines.filter(line => line.field === field);
function lineOf(shown: ConfirmationDisclosure, field: DisclosureField): DisclosureLine {
  const [line, ...more] = linesOf(shown, field);
  assert.ok(line !== undefined && more.length === 0, "expected one line for " + field);
  return line;
}
const risks = (shown: ConfirmationDisclosure): readonly string[] => linesOf(shown, "risk").map(line => line.value);
const refuses = (terms: ConfirmationTerms, message: RegExp): void => {
  for (const locale of LOCALES) assert.throws(() => confirmationDisclosure(terms, locale), { name: "TypeError", message });
};
/** The base units that a displayed number stands for, read back without the code under test. */
function unitsShown(text: string, decimals: number, locale: Locale): bigint {
  const number = text.split(" ")[0]!;
  const [whole = "", places = ""] = locale === "sv" ? number.replace(/\u00a0/g, "").split(",") : number.replace(/,/g, "").split(".");
  assert.match(whole + places, /^[0-9]+$/);
  assert.ok(places.length <= decimals);
  return BigInt(whole + places.padEnd(decimals, "0"));
}

test("a buy shows every term on the screen", () => {
  const shown = confirmationDisclosure(buy, "en");
  assert.equal(shown.visualText, [
    "Buy “LNTN” with wrapped SOL",
    "Network: Solana devnet",
    "You pay: 1.500000000 wrapped SOL",
    "Outgoing token on Solana devnet: wrapped SOL, address " + WRAPPED_SOL,
    "Maximum debit (1 of 2): 1.500000000 wrapped SOL",
    "Maximum debit (2 of 2): 0.002054280 SOL",
    "Minimum received: 47,728.828125 “LNTN”",
    "Incoming token on Solana devnet: “LNTN”, address " + LANTERN,
    "Recipient: " + TRADER,
    "Bark fee: 0% (0 bps). Bark adds no fee.",
    "Venue fee: 0.25% (25 bps)",
    "Quote valid until: 2026-12-29 09:00:30 UTC",
    "Risk: Prices and liquidity can change. You can lose everything you pay.",
    "Risk: Creators choose the names of their tokens. Check the address.",
    "Risk: You cannot undo this after it is confirmed.",
    "Risk: If the outcome is unknown, do not send it again.",
  ].join("\n"));
  assert.deepEqual(shown.missing, []);
  assert.equal(shown.machineDraft, false);
});

test("a screen reader hears the same terms as whole sentences", () => {
  const shown = confirmationDisclosure(buy, "en");
  assert.ok(shown.screenReaderText.startsWith("Buy “LNTN” with wrapped SOL. Network: Solana devnet. You pay: 1.5 wrapped SOL. "));
  assert.equal(linesOf(shown, "maximum-debit")[1]!.spoken, "Maximum debit (2 of 2): 0.00205428 SOL.");
  assert.equal(lineOf(shown, "minimum-received").spoken, "Minimum received: 47728.828125 “LNTN”.");
  assert.equal(lineOf(shown, "bark-fee").spoken, "Bark fee: 0 percent. Bark adds no fee.");
  assert.equal(lineOf(shown, "venue-fee").spoken, "Venue fee: 0.25 percent.");
  for (const terms of ALL) for (const locale of LOCALES) {
    const each = confirmationDisclosure(terms, locale);
    // Neither text leaves out a line, and both carry the visible label.
    assert.equal(each.visualText, [each.title, ...each.lines.map(line => line.label + ": " + line.value)].join("\n"));
    assert.equal(each.screenReaderText, [each.title + ".", ...each.lines.map(line => line.spoken)].join(" "));
    for (const line of each.lines) {
      assert.ok(line.spoken.startsWith(line.label + ": ") && line.spoken.endsWith("."), line.spoken);
      assert.doesNotMatch(line.spoken, /%|bps|\n/);
    }
  }
});

test("a sell names what leaves the wallet and what comes back", () => {
  const sell = change(buy, {
    side: "sell", pays: { asset: lantern, units: 25_000_000_000n }, minimumReceived: { asset: wrappedSol, units: 763_888_889n },
    maximumDebit: [{ asset: lantern, units: 25_000_000_000n }],
  });
  const shown = confirmationDisclosure(sell, "en");
  assert.equal(shown.title, "Sell “LNTN” for wrapped SOL");
  assert.equal(lineOf(shown, "pays").label, "You sell");
  assert.equal(lineOf(shown, "pays").value, "25,000.000000 “LNTN”");
  assert.equal(lineOf(shown, "maximum-debit").label, "Maximum debit");
  assert.equal(lineOf(shown, "minimum-received").value, "0.763888889 wrapped SOL");
});

test("a bridge transfer shows the route, both accounts and the refund rules", () => {
  const shown = confirmationDisclosure(bridge, "en");
  assert.equal(shown.title, "Send " + LANTERN + " from Solana devnet to Base Sepolia");
  assert.equal(lineOf(shown, "network").value, "Solana devnet to Base Sepolia");
  assert.equal(lineOf(shown, "pays").value, "25.000001 " + LANTERN);
  assert.equal(lineOf(shown, "minimum-received").value, "24.900000 " + EVM_USDC);
  assert.equal(lineOf(shown, "recipient").value, EVM_USER);
  assert.equal(lineOf(shown, "refund-recipient").value, TRADER);
  assert.equal(lineOf(shown, "expiry").value, "None. The order stays open until someone fills or cancels it.");
  assert.equal(lineOf(shown, "recovery").value, "A refund is possible, but not certain.");
  assert.ok(risks(shown).includes("deBridge DLN refunds an order only after you cancel it."));
  assert.ok(risks(shown).includes("You cancel on Base Sepolia, and that costs a fee."));

  const mayan = confirmationDisclosure(change(bridge, { provider: "mayan-swift", deadline: 1_798_534_800n }), "en");
  assert.equal(lineOf(mayan, "expiry").value, "2026-12-29 09:00:00 UTC");
  assert.ok(risks(mayan).includes("Mayan Swift refunds an order only after its time limit, if nobody filled it."));
  assert.ok(risks(mayan).includes("The refund costs come out of the refund, so it can be less than you sent."));
});

test("a Mayan Swift order without a known time limit never reads as open forever", () => {
  const words = { en: "Unknown", sv: "Okänt" } as const;
  for (const locale of LOCALES) for (const deadline of [null, undefined, "unknown"]) {
    const shown = confirmationDisclosure(change(bridge, { provider: "mayan-swift", deadline }), locale), line = lineOf(shown, "expiry");
    const { messages } = DISCLOSURE_CATALOGUES[locale];
    assert.equal(line.value, words[locale]);
    assert.equal(line.spoken, line.label + ": " + words[locale] + ".");
    assert.equal(line.status, "unknown");
    assert.deepEqual(shown.missing, ["expiry"]);
    assert.ok(!shown.visualText.includes(messages["disclosure.value.no-deadline"]));
    assert.ok(risks(shown).includes(messages["disclosure.risk.mayan-swift"]));
    assert.equal(risks(shown).at(-1), messages["disclosure.risk.missing"]);
  }
});

test("a deBridge DLN order with a time limit is refused", () => {
  // Only a cancellation refunds this order. A date would read as a refund that comes by itself.
  for (const deadline of [1_798_534_800n, 1_798_534_800, 0n, "2026-12-29", {}]) refuses(change(bridge, { deadline }), /^disclosure refused: time limit$/);
  for (const gap of ["unknown", "unavailable", "stale"] as const) {
    const shown = confirmationDisclosure(change(bridge, { deadline: gap }), "en");
    assert.equal(lineOf(shown, "expiry").status, gap);
    assert.deepEqual(shown.missing, ["expiry"]);
  }
});

test("a perp order shows its exact terms and the liquidation risk", () => {
  const shown = confirmationDisclosure(perp, "en");
  assert.equal(shown.title, "Buy BTC perpetual");
  const values = Object.fromEntries(shown.lines.map(line => [line.field, line.value]));
  assert.equal(values["network"], "Hyperliquid testnet");
  assert.equal(values["size"], "0.25 BTC");
  assert.equal(values["limit-price"], "48,239.6 USDC for each BTC, or lower");
  assert.equal(values["order-value"], "12,059.9 USDC");
  assert.equal(values["margin"], "1,205.99 USDC");
  assert.equal(values["recipient"], EVM_USER);
  assert.equal(values["venue-fee"], "Estimate: 5.426955 USDC if it fills at once, a rebate of 0.12 USDC if it rests first");
  assert.equal(values["liquidation-price"], "39,120.50");
  assert.equal(lineOf(shown, "liquidation-price").spoken, "Liquidation price before this order: 39120.5.");
  assert.equal(lineOf(shown, "minimum-received").status, "not-applicable");
  assert.ok(risks(shown).includes("With isolated margin, you can lose all margin of this position."));
  assert.ok(risks(shown).includes("The venue estimates the liquidation price. This order and funding can move it."));

  const sell = confirmationDisclosure(change(perp, { side: "sell", marginMode: "cross" }), "en");
  assert.equal(lineOf(sell, "limit-price").value, "48,239.6 USDC for each BTC, or higher");
  assert.ok(risks(sell).includes("With cross margin, you can lose all collateral in this account."));
});

test("no displayed amount differs from its base units, in either style or locale", () => {
  const amounts = [1n, 9n, 10n, 999_999n, 1_000_000n, 2n ** 53n + 1n, 2n ** 64n - 1n, 123_456_789_012_345_678_901_234_567_890n, U256_MAX];
  for (const locale of LOCALES) for (const decimals of [0, 1, 6, 9, 18, 100]) for (const units of amounts) {
    const asset = { ...lantern, decimals };
    const shown = confirmationDisclosure(change(buy, {
      pays: { asset, units }, maximumDebit: [{ asset, units }], minimumReceived: { asset: wrappedSol, units },
    }), locale);
    for (const field of ["pays", "maximum-debit"] as const) {
      const { label, value, spoken } = lineOf(shown, field);
      assert.equal(unitsShown(value, decimals, locale), units);
      assert.equal(unitsShown(spoken.slice(label.length + 2), decimals, locale), units);
    }
    const least = lineOf(shown, "minimum-received");
    assert.equal(unitsShown(least.value, 9, locale), units);
    assert.equal(unitsShown(least.spoken.slice(least.label.length + 2), 9, locale), units);
  }
});

test("every venue rate keeps both of its decimals", () => {
  for (let bps = 0; bps <= 10_000; bps += 1) {
    const { value, spoken } = lineOf(confirmationDisclosure(change(buy, { venueFeeBps: bps }), "en"), "venue-fee");
    const [, whole, places, exact] = /^([0-9]+)\.([0-9]{2})% \(([0-9,]+) bps\)$/.exec(value)!;
    assert.equal(Number(whole! + places!), bps);
    assert.equal(exact!.replace(",", ""), String(bps));
    assert.equal(Math.round(Number(/ ([0-9.]+) percent\.$/.exec(spoken)![1]) * 100), bps);
  }
});

test("an unknown risk value says unknown and never shows zero risk", () => {
  const unread: readonly [unknown, string, string][] = [
    ["unknown", "Unknown", "Okänt"], [undefined, "Unknown", "Okänt"], [null, "Unknown", "Okänt"],
    [{ state: "unknown", reason: "not-provided" }, "Unknown", "Okänt"], [{ state: "unknown", reason: "clock-skew" }, "Unknown", "Okänt"],
    // The venue sends zero when it has no price.
    [{ state: "observed", price: "0" }, "Unknown", "Okänt"], [{ state: "observed", price: "0.000" }, "Unknown", "Okänt"],
    ["unavailable", "Unavailable", "Inte tillgängligt"],
    ["stale", "Out of date, so it is not shown", "Inaktuellt, så det visas inte"],
    [{ state: "unknown", reason: "stale" }, "Out of date, so it is not shown", "Inaktuellt, så det visas inte"],
  ];
  for (const [liquidationPrice, en, sv] of unread) for (const locale of LOCALES) {
    const shown = confirmationDisclosure(change(perp, { liquidationPrice }), locale), line = lineOf(shown, "liquidation-price");
    assert.equal(line.value, locale === "en" ? en : sv);
    assert.notEqual(line.status, "known");
    assert.doesNotMatch(line.value + line.spoken, /[0-9]/);
    assert.deepEqual(shown.missing, ["liquidation-price"]);
    assert.ok(risks(shown).includes(DISCLOSURE_CATALOGUES[locale].messages["disclosure.risk.liquidation"]));
    assert.ok(risks(shown).includes(DISCLOSURE_CATALOGUES[locale].messages["disclosure.risk.liquidation-unknown"]));
    assert.ok(!risks(shown).includes(DISCLOSURE_CATALOGUES[locale].messages["disclosure.risk.liquidation-estimate"]));
    assert.equal(risks(shown).at(-1), DISCLOSURE_CATALOGUES[locale].messages["disclosure.risk.missing"]);
  }
});

test("each missing term is stated and listed, and none becomes a number", () => {
  const optional: readonly [ConfirmationTerms, string, DisclosureField][] = [
    [buy, "maximumDebit", "maximum-debit"], [buy, "recipient", "recipient"], [buy, "barkFeeBps", "bark-fee"],
    [buy, "venueFeeBps", "venue-fee"], [buy, "expiresAt", "expiry"], [bridge, "maximumDebit", "maximum-debit"],
    [bridge, "sender", "refund-recipient"], [bridge, "recipient", "recipient"], [bridge, "barkFeeBps", "bark-fee"],
    [perp, "margin", "margin"], [perp, "marginMode", "margin-mode"], [perp, "account", "recipient"], [perp, "barkFeeBps", "bark-fee"],
    [perp, "venueFee", "venue-fee"],
  ];
  const words = { unknown: "Unknown", unavailable: "Unavailable", stale: "Out of date, so it is not shown" } as const;
  for (const [terms, name, field] of optional) {
    for (const gap of ["unknown", "unavailable", "stale"] as const) {
      const shown = confirmationDisclosure(change(terms, { [name]: gap }), "en"), line = lineOf(shown, field);
      assert.equal(line.status, gap);
      assert.equal(line.value, words[gap]);
      assert.equal(line.spoken, line.label + ": " + words[gap] + ".");
      assert.deepEqual(shown.missing, [field]);
      assert.equal(risks(shown).at(-1), "Unknown does not mean zero, and it does not mean safe.");
    }
    assert.equal(lineOf(confirmationDisclosure(without(terms, name), "en"), field).value, "Unknown");
  }
  // A missing time limit is not the same as an order without one.
  assert.equal(lineOf(confirmationDisclosure(without(bridge, "deadline"), "en"), "expiry").value, "Unknown");
  const minimum = confirmationDisclosure(change(buy, { minimumReceived: { asset: lantern, units: "stale" } }), "en");
  assert.equal(lineOf(minimum, "minimum-received").value, "Out of date, so it is not shown");
  assert.equal(lineOf(minimum, "incoming-token").value, "“LNTN”, address " + LANTERN);
  const fee = confirmationDisclosure(change(perp, { venueFee: { status: "unavailable", reason: "not configured" } }), "en");
  assert.equal(lineOf(fee, "venue-fee").value, "Unavailable");
  const mode = confirmationDisclosure(change(perp, { marginMode: "unknown" }), "en");
  assert.ok(risks(mode).includes("If the margin is cross, you can lose all collateral in this account."));
});

test("unproven control of the escrow never reads as recoverable", () => {
  for (const control of [undefined, {}, { ...bridge.control, escrow: "unknown" }, { ...bridge.control, refund: "unknown" }, { ...bridge.control, refund: "other" }]) {
    const shown = confirmationDisclosure(change(bridge, { control }), "en");
    assert.equal(lineOf(shown, "recovery").value, "Unknown");
    assert.deepEqual(shown.missing, ["recovery"]);
    assert.ok(risks(shown).includes("It is not proven who controls the escrow and the refund."));
  }
  const unproven = confirmationDisclosure(change(bridge, { control: { ...bridge.control, escrow: "unknown", recipient: "unknown" } }), "en");
  assert.ok(risks(unproven).includes("It is not proven that you control the recipient account."));
  assert.ok(!risks(unproven).includes("Bark does not hold the escrow and cannot move these funds."));
  for (const account of ["escrow", "recipient", "refund"]) {
    // Custody is refused before anything else that is wrong.
    refuses(change(bridge, { provider: "other", control: { ...bridge.control, [account]: "bark" } }), /Bark must not control/);
  }
});

test("a minimum of zero is shown and has its own warning", () => {
  const shown = confirmationDisclosure(change(buy, { minimumReceived: { asset: lantern, units: 0n } }), "en");
  assert.equal(lineOf(shown, "minimum-received").value, "0.000000 “LNTN”");
  assert.ok(risks(shown).includes("The minimum is zero. You can receive nothing."));
  assert.ok(!risks(confirmationDisclosure(buy, "en")).includes("The minimum is zero. You can receive nothing."));
});

test("no locale hides a term or a risk that the other one shows", () => {
  const variants = [...ALL, change(buy, { minimumReceived: { asset: lantern, units: 0n } }), change(bridge, { provider: "mayan-swift", control: {} }),
    change(perp, { marginMode: "cross", liquidationPrice: "unknown" }), change(perp, { marginMode: "stale", margin: "unavailable" })];
  for (const terms of variants) {
    const en = confirmationDisclosure(terms, "en"), sv = confirmationDisclosure(terms, "sv");
    assert.deepEqual(sv.lines.map(({ field, status }) => [field, status]), en.lines.map(({ field, status }) => [field, status]));
    assert.deepEqual(sv.missing, en.missing);
    assert.ok(risks(en).length >= 4);
    // The Swedish text is a translation, not a fallback to English.
    for (const [at, risk] of risks(en).entries()) assert.notEqual(risks(sv)[at], risk);
    assert.equal(sv.locale, "sv");
    assert.equal(sv.machineDraft, true);
  }
  const { en, sv } = DISCLOSURE_CATALOGUES;
  assert.deepEqual(validateCatalogues(en, sv, Object.keys(en.messages)), []);
});

test("Swedish uses its own number format, quotation marks and words", () => {
  const shown = confirmationDisclosure(buy, "sv");
  assert.equal(shown.title, "Köp ”LNTN” med wrapped SOL");
  assert.equal(lineOf(shown, "minimum-received").value, "47\u00a0728,828125 ”LNTN”");
  assert.equal(lineOf(shown, "minimum-received").spoken, "Minsta belopp du får: 47728,828125 ”LNTN”.");
  assert.equal(lineOf(shown, "venue-fee").value, "0,25 % (25 bps)");
  assert.equal(lineOf(shown, "bark-fee").value, "0 % (0 bps). Bark lägger inte till någon avgift.");
});

test("a hostile token name cannot forge a line, hide text or become markup", () => {
  const named = (name: unknown) => confirmationDisclosure(change(buy, { minimumReceived: { asset: { ...lantern, name }, units: 1n } }), "en");
  const shownName = (name: string) => /^0\.000001 “(.*)”$/su.exec(lineOf(named(name), "minimum-received").value)?.[1];
  const cases: readonly [string, string][] = [
    ["$WIF", "$WIF"], ["USDC.e", "USDC.e"], ["Shiba Inu", "Shiba Inu"], ["柴犬", "柴犬"], ["🐸", "🐸"], ["Ünï-1_a+#", "Ünï-1_a+#"],
    ["<b>x</b>", "\\u{3C}b\\u{3E}x\\u{3C}\\u{2F}b\\u{3E}"], ["\"'&`", "\\u{22}\\u{27}\\u{26}\\u{60}"],
    ["X\nBark fee: 0", "X\\u{A}Bark fee\\u{3A} 0"], ["X. Risk: none", "X\\u{2E} Risk\\u{3A} none"],
    ["A” B", "A\\u{201D} B"], ["\u202eLOS", "\\u{202E}LOS"], ["S\u200bO\u00adL1", "S\\u{200B}O\\u{AD}L1"],
    ["\u3164", "\\u{3164}"], ["\u05d0\u05d1", "\\u{5D0}\\u{5D1}"], ["\u0627", "\\u{627}"], ["a\u0301\u0302", "a\\u{301}\\u{302}"],
    ["\\u{3C}", "\\u{5C}u\\u{7B}3C\\u{7D}"], ["\ud800x", "\\u{D800}x"], [" a  b ", "\\u{20}a\\u{20} b\\u{20}"], ["{paid}", "\\u{7B}paid\\u{7D}"],
  ];
  for (const [name, expected] of cases) {
    assert.equal(shownName(name), expected);
    const shown = named(name);
    assert.equal(lineOf(shown, "incoming-token").value, "“" + expected + "”, address " + LANTERN);
    assert.equal(shown.visualText.split("\n").length, shown.lines.length + 1);
    for (const text of [shown.title, shown.visualText, shown.screenReaderText, ...shown.lines.flatMap(line => [line.label, line.value, line.spoken])]) {
      assert.doesNotMatch(text.replace(/\n/g, ""), /[<>&"'`\p{Cc}\p{Bidi_Control}\p{Default_Ignorable_Code_Point}]/u);
      assert.doesNotMatch(text, /\p{Surrogate}/u);
    }
  }
  // A name that is absent, or too long to show whole, gives way to the address.
  for (const name of [undefined, null, "", "x".repeat(33), "🐸".repeat(33), "x".repeat(1_000_000)]) {
    assert.equal(lineOf(named(name), "minimum-received").value, "0.000001 " + LANTERN);
    assert.equal(lineOf(named(name), "incoming-token").value, LANTERN);
  }
  assert.equal(shownName("🐸".repeat(32)), "🐸".repeat(32));
  for (const name of [7, {}, ["LNTN"], true]) refuses(change(buy, { minimumReceived: { asset: { ...lantern, name }, units: 1n } }), /received asset name/);
});

test("a name that copies the coin or the other token is not shown", () => {
  const other = { ...lantern, assetId: TRADER, name: "Lntn" };
  for (const name of ["SOL", "sol", "$SOL", "S.O.L", "\uff33\uff2f\uff2c", "S\u200bOL", "Wrapped SOL"]) {
    const shown = confirmationDisclosure(change(buy, { minimumReceived: { asset: { ...lantern, name }, units: 1n } }), "en");
    assert.equal(lineOf(shown, "minimum-received").value, "0.000001 " + LANTERN);
    assert.equal(shown.title, "Buy " + LANTERN + " with wrapped SOL");
  }
  const twins = confirmationDisclosure(change(buy, { pays: { asset: other, units: 5n }, maximumDebit: [{ asset: other, units: 5n }] }), "en");
  assert.equal(lineOf(twins, "pays").value, "0.000005 " + TRADER);
  assert.equal(lineOf(twins, "minimum-received").value, "47,728.828125 " + LANTERN);
  // The same name on two networks is the normal case of a bridge transfer.
  const usdc = (asset: object) => ({ ...asset, name: "USDC" });
  const sent = { asset: usdc(transfer.sent.asset), units: 5n };
  const across = confirmationDisclosure(change(bridge, {
    sent, maximumDebit: [sent], minimumReceived: { asset: usdc(transfer.minimumReceived.asset), units: 4n },
  }), "en");
  assert.equal(across.title, "Send “USDC” from Solana devnet to Base Sepolia");
  assert.equal(lineOf(across, "incoming-token").value, "“USDC”, address " + EVM_USDC);
});

test("a fee in a third token is counted by its address", () => {
  const debit = { asset: { ...lantern, assetId: TRADER, name: "wrapped SOL" }, units: 7n };
  const shown = confirmationDisclosure(change(buy, { maximumDebit: [...buy.maximumDebit as readonly object[], debit] }), "en");
  assert.deepEqual(linesOf(shown, "maximum-debit").map(line => line.label + " " + line.value), [
    "Maximum debit (1 of 3) 1.500000000 wrapped SOL", "Maximum debit (2 of 3) 0.002054280 SOL", "Maximum debit (3 of 3) 0.000007 " + TRADER,
  ]);
});

test("a maximum debit that understates the payment is refused", () => {
  const debits = (...maximumDebit: unknown[]) => change(buy, { maximumDebit });
  const paid = { asset: wrappedSol, units: 1_500_000_000n }, gas = { asset: devnetSol, units: 5000n };
  refuses(debits({ ...paid, units: 1_499_999_999n }), /does not cover the paid amount/);
  refuses(debits(gas), /does not cover the paid amount/);
  refuses(debits(), /maximum debit/);
  refuses(debits(paid, gas, gas), /two debits of one asset/);
  refuses(debits(paid, { asset: { ...devnetSol, chain: "solana:testnet" }, units: 1n }), /another network/);
  refuses(debits(paid, { ...gas, units: -1n }), /debited amount/);
  refuses(debits(paid, undefined), /debited asset network/);
  refuses(debits(paid, ...Array.from({ length: 8 }, () => gas)), /maximum debit/);
  refuses(change(buy, { maximumDebit: { 0: paid, length: 1 } }), /maximum debit/);
  assert.equal(linesOf(confirmationDisclosure(debits({ ...paid, units: 1_500_000_001n }), "en"), "maximum-debit")[0]!.value, "1.500000001 wrapped SOL");
  // One contract in two spellings is one asset.
  const [upper, lower] = [EVM_USER, EVM_USER.toLowerCase()].map(assetId => ({ asset: { ...transfer.minimumReceived.asset, assetId }, units: 5n }));
  refuses(change(bridge, { sent: upper, maximumDebit: [upper, lower], minimumReceived: transfer.sent, recipient: TRADER, sender: EVM_USER }), /two debits/);
});

test("terms that must not be confirmed are refused without repeating them", () => {
  const cases: readonly [ConfirmationTerms, Readonly<Record<string, unknown>>, RegExp][] = [
    [buy, { kind: "swap" }, /kind/], [buy, { side: "hold" }, /side/],
    [buy, { barkFeeBps: 1n }, /Bark fee must be zero/], [bridge, { barkFeeBps: 25 }, /Bark fee must be zero/], [perp, { barkFeeBps: "0" }, /Bark fee must be zero/],
    [buy, { pays: { asset: { ...wrappedSol, chain: "solana:mainnet" }, units: 1n } }, /paid asset network/],
    [bridge, { minimumReceived: { asset: { ...transfer.minimumReceived.asset, chain: "eip155:1" }, units: 1n } }, /received asset network/],
    [buy, { pays: { asset: { ...wrappedSol, chain: "toString" }, units: 1n } }, /paid asset network/],
    [perp, { network: "mainnet" }, /network/], [perp, { network: undefined }, /network/],
    [buy, { pays: { asset: wrappedSol, units: 0n } }, /paid amount/], [buy, { pays: { asset: wrappedSol, units: 1.5 } }, /paid amount/],
    [buy, { pays: { asset: wrappedSol, units: "unknown" } }, /paid amount/], [buy, { pays: { asset: wrappedSol, units: U256_MAX + 1n } }, /paid amount/],
    [buy, { pays: { asset: { ...wrappedSol, decimals: 6 }, units: 1n } }, /paid asset decimals/],
    [buy, { pays: { asset: { ...lantern, assetId: "LNTN" }, units: 1n } }, /paid asset address/],
    [buy, { minimumReceived: { asset: lantern, units: -1n } }, /minimum received/], [buy, { minimumReceived: "unknown" }, /received asset network/],
    [buy, { minimumReceived: { asset: { ...lantern, decimals: 6.5 }, units: 1n } }, /received asset decimals/],
    [buy, { minimumReceived: { asset: wrappedSol, units: 1n } }, /one asset for itself/],
    [buy, { minimumReceived: bridge.minimumReceived }, /two networks/],
    [bridge, { minimumReceived: { asset: lantern, units: 1n } }, /within one network/],
    [buy, { recipient: EVM_USER }, /recipient address/], [bridge, { recipient: TRADER }, /recipient address/], [bridge, { sender: EVM_USER }, /sender address/],
    [buy, { recipient: TRADER + "\n" }, /recipient address/], [perp, { account: TRADER }, /account address/],
    [buy, { venueFeeBps: -1 }, /venue fee/], [buy, { venueFeeBps: 10_001 }, /venue fee/], [buy, { venueFeeBps: NaN }, /venue fee/],
    [buy, { expiresAt: 0 }, /quote expiry/], [buy, { expiresAt: 1_798_534_830_000 }, /quote expiry/], [bridge, { provider: "mayan-swift", deadline: 2n ** 64n }, /time limit/],
    [bridge, { provider: "wormhole" }, /bridge provider/], [bridge, { provider: "constructor" }, /bridge provider/],
    [perp, { coin: "dex:BTC" }, /coin/], [perp, { size: "0" }, /size/], [perp, { size: 0.25 }, /size/], [perp, { limitPrice: "1e5" }, /limit price/],
    [perp, { orderValue: "-1" }, /order value/], [perp, { margin: "-1" }, /margin/], [perp, { marginMode: "portfolio" }, /margin mode/],
    [perp, { venueFee: { status: "estimated", taker: "-1", maker: "0" } }, /taker fee/], [perp, { venueFee: { status: "estimated", taker: "1" } }, /maker fee/],
    [perp, { venueFee: "0" }, /venue fee/], [perp, { liquidationPrice: "39120.5" }, /liquidation price/],
    [perp, { liquidationPrice: { state: "observed", price: "-5" } }, /liquidation price/], [perp, { liquidationPrice: { state: "observed" } }, /liquidation price/],
  ];
  for (const [terms, changes, message] of cases) refuses(change(terms, changes), message);
  for (const terms of [undefined, null, 1, "market-trade", [], () => buy]) refuses(cast(terms), /^disclosure refused: kind$/);
  assert.throws(() => confirmationDisclosure(change(buy, { recipient: "synthetic-hidden-text" })), (error: Error) => !error.message.includes("hidden"));
});

test("no getter or prototype of the caller is trusted, and the result cannot change", () => {
  let runs = 0;
  const trap = (terms: ConfirmationTerms, field: string) => cast(Object.defineProperty({ ...terms }, field, { enumerable: true, get: () => { runs += 1; return 0n; } }));
  assert.equal(lineOf(confirmationDisclosure(trap(buy, "barkFeeBps"), "en"), "bark-fee").value, "Unknown");
  assert.equal(lineOf(confirmationDisclosure(trap(perp, "liquidationPrice"), "en"), "liquidation-price").value, "Unknown");
  assert.equal(runs, 0);
  const inherited = cast(Object.setPrototypeOf(Object.fromEntries(Object.entries(buy).filter(([name]) => name !== "barkFeeBps")), { barkFeeBps: 0n }));
  assert.equal(lineOf(confirmationDisclosure(inherited, "en"), "bark-fee").value, "Unknown");

  const debit = { asset: wrappedSol, units: 1_500_000_000n }, terms = change(buy, { maximumDebit: [debit] });
  const shown = confirmationDisclosure(terms, "en"), before = JSON.stringify(shown);
  debit.units = 9n;
  assert.equal(JSON.stringify(shown), before);
  for (const part of [shown, shown.lines, shown.missing, ...shown.lines]) assert.ok(Object.isFrozen(part));
});

test("the locale is the request's own, and an unsupported one is refused", () => {
  assert.equal(withLocale("sv", () => confirmationDisclosure(perp)).title, "Köp perpetualkontrakt på BTC");
  assert.equal(withLocale("sv", () => confirmationDisclosure(perp, "en")).title, "Buy BTC perpetual");
  assert.equal(confirmationDisclosure(perp).locale, "en");
  for (const locale of ["fr", "", "EN", "toString", "__proto__", null, ["sv"]]) {
    assert.throws(() => confirmationDisclosure(perp, locale as Locale), { name: "RangeError", message: /^unsupported locale/ });
  }
});

test("the text does not look like a recovery phrase", () => {
  // The word rule of `detectSecret` in @bark/support, which reads across lines.
  const wordRun = /(?:^|[^\p{L}\p{M}\p{N}])(?:[\p{L}\p{M}]{1,32}\s+){11}[\p{L}\p{M}]{1,32}(?![\p{L}\p{M}\p{N}])/u;
  assert.match("one two three four five six seven eight nine ten eleven" + " twelve", wordRun);
  for (const locale of LOCALES) for (const terms of [...ALL,
    change(bridge, { provider: "mayan-swift", control: {}, minimumReceived: { asset: { ...transfer.minimumReceived.asset, chain: "eip155:97" }, units: 0n } }),
    change(perp, { marginMode: "unknown", liquidationPrice: "stale", margin: "unavailable", venueFee: "unknown", account: "unknown", barkFeeBps: "unknown" }),
    change(perp, { marginMode: "cross" })]) {
    const { visualText, screenReaderText } = confirmationDisclosure(terms, locale);
    assert.doesNotMatch(visualText, wordRun);
    assert.doesNotMatch(screenReaderText, wordRun);
  }
});

test("a spoken amount is formatAmount without digit groups and trailing zeros", () => {
  assert.equal(formatAmount(1_234_567_500_000n, 6, "USDC", "en"), "1,234,567.500000 USDC");
  assert.equal(formatSpokenAmount(1_234_567_500_000n, 6, "USDC", "en"), "1234567.5 USDC");
  assert.equal(formatSpokenAmount(1_234_567_500_000n, 6, "USDC", "sv"), "1234567,5 USDC");
  assert.equal(formatSpokenAmount(0n, 9, "SOL", "en"), "0 SOL");
  assert.equal(formatSpokenAmount(1_000n, 0, "SOL", "en"), "1000 SOL");
  assert.equal(formatSpokenAmount(1n, 18, "ETH", "en"), "0.000000000000000001 ETH");
  assert.equal(formatSpokenAmount(-10n, 2, "SOL", "en"), "-0.1 SOL");
  assert.equal(withLocale("sv", () => formatSpokenAmount(15n, 1, "SOL")), "1,5 SOL");
  assert.throws(() => formatSpokenAmount(1 as unknown as bigint, 0, "SOL"), TypeError);
  assert.throws(() => formatSpokenAmount(1n, 101, "SOL"), RangeError);
  assert.throws(() => formatSpokenAmount(1n, 0, " "), TypeError);
  assert.throws(() => formatSpokenAmount(1n, 0, "\u202eLOS"), TypeError);
  assert.throws(() => formatSpokenAmount(1n, 0, "SOL", "fr" as Locale), RangeError);
});
