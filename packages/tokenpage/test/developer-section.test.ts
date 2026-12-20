import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  composeDeveloperSection,
  DEVELOPER_SECTION_MAX_UNIX_SECONDS,
  type DeveloperLastActivityFact,
  type DeveloperPriorTokenFact,
  type DeveloperSection,
  type DeveloperSectionInput,
} from "../src/developer-section.js";

// Synthetic fixture, offline only: invented mints, an invented deployer and invented activity readers.
function at(iso: string): number {
  return Date.parse(iso) / 1000;
}

const NOW = at("2026-10-01T00:00:00Z");
const PAGE_MINT = "MintPage1";
const DEPLOYER = "Dep7qZk1Lx";
const ACTIVITY_READER = "synthetic-activity-reader";

const TRADE: DeveloperLastActivityFact = {
  state: "observed",
  kind: "trade",
  activityAt: at("2026-08-11T09:30:00Z"),
  covers: ["liquidity-withdrawal", "trade"],
  source: ACTIVITY_READER,
  observedAt: at("2026-09-30T00:00:00Z"),
};
const WITHDRAWAL: DeveloperLastActivityFact = {
  state: "observed",
  kind: "liquidity-withdrawal",
  activityAt: at("2026-08-05T00:00:00Z"),
  covers: ["trade", "liquidity-withdrawal"],
  source: ACTIVITY_READER,
  observedAt: at("2026-09-29T00:00:00Z"),
};
const NOT_INTEGRATED: DeveloperLastActivityFact = { state: "unavailable", reason: "activity index not integrated" };

const TOKENS: DeveloperPriorTokenFact[] = [
  { mint: "MintPriorC", launchedAt: at("2026-06-01T00:00:00Z"), lastActivity: NOT_INTEGRATED },
  { mint: "MintPriorA", launchedAt: at("2026-07-01T00:00:00Z"), lastActivity: TRADE },
  { mint: "MintPriorB", launchedAt: at("2026-08-01T00:00:00Z"), lastActivity: WITHDRAWAL },
];

function input(overrides: Partial<DeveloperSectionInput> = {}): DeveloperSectionInput {
  return {
    mint: PAGE_MINT,
    deployer: {
      state: "observed",
      address: DEPLOYER,
      walletAge: {
        state: "observed",
        firstActivityAt: at("2026-06-29T00:00:00Z"),
        source: "synthetic-wallet-reader",
        observedAt: at("2026-09-30T12:00:00Z"),
      },
    },
    priorTokens: {
      state: "observed",
      tokens: TOKENS,
      total: null,
      source: "synthetic-projection",
      observedAt: at("2026-09-30T06:00:00Z"),
    },
    attribution: {
      state: "observed",
      level: "medium",
      basis: "creator field of each launch record",
      source: "synthetic-projection",
      observedAt: at("2026-09-30T06:00:00Z"),
    },
    now: NOW,
    ...overrides,
  };
}

function withTokens(tokens: DeveloperPriorTokenFact[], total: number | null = null): Partial<DeveloperSectionInput> {
  return { priorTokens: { state: "observed", tokens, total, source: "synthetic-projection", observedAt: NOW } };
}

function token(mint: string, lastActivity: DeveloperLastActivityFact, launchedAt = at("2026-07-01T00:00:00Z")): DeveloperPriorTokenFact {
  return { mint, launchedAt, lastActivity };
}

const OFF_CHAIN = "Off-chain signals such as social presence and team communication are not covered, and no project status is inferred from this.";
const LIMITATION_BOTH = "Covers on-chain trades and liquidity withdrawals only. " + OFF_CHAIN;

describe("developer section: deployer address and wallet age", () => {
  test("address and wallet age share one line and one object", () => {
    const section = composeDeveloperSection(input());
    assert.equal(section.state, "observed");
    assert.equal(section.deployer.state, "observed");
    assert.equal(section.deployer.address, DEPLOYER);
    assert.deepEqual(section.deployer.walletAge, {
      state: "observed",
      firstActivityAt: at("2026-06-29T00:00:00Z"),
      atLeastSeconds: 94 * 86_400,
      source: "synthetic-wallet-reader",
      observedAt: at("2026-09-30T12:00:00Z"),
      reason: null,
    });
    assert.equal(section.deployer.text, "Deployer: Dep7qZk1Lx · wallet age: at least 94 days ("
      + "first observed activity 2026-06-29T00:00:00Z; source synthetic-wallet-reader, observed 2026-09-30T12:00:00Z).");
    assert.equal(section.summary[0], section.deployer.text);
  });

  test("wallet age reads as a lower bound at one day and under one day", () => {
    const oneDay = composeDeveloperSection(input({
      deployer: { state: "observed", address: DEPLOYER, walletAge: { state: "observed", firstActivityAt: NOW - 86_400, source: "w", observedAt: NOW } },
    }));
    assert.match(oneDay.deployer.text, /wallet age: at least 1 day \(/);
    const fresh = composeDeveloperSection(input({
      deployer: { state: "observed", address: DEPLOYER, walletAge: { state: "observed", firstActivityAt: NOW - 86_399, source: "w", observedAt: NOW } },
    }));
    assert.match(fresh.deployer.text, /wallet age: less than one day of observed history \(/);
    assert.equal(fresh.deployer.walletAge?.atLeastSeconds, 86_399);
  });

  test("an unread wallet age still sits beside the address", () => {
    const unknown = composeDeveloperSection(input({
      deployer: {
        state: "observed",
        address: DEPLOYER,
        walletAge: { state: "unknown", reason: "wallet history truncated", source: "w", observedAt: NOW },
      },
    }));
    assert.equal(unknown.deployer.text,
      "Deployer: Dep7qZk1Lx · wallet age: unknown (wallet history truncated; source w, observed 2026-10-01T00:00:00Z).");
    const unavailable = composeDeveloperSection(input({
      deployer: { state: "observed", address: DEPLOYER, walletAge: { state: "unavailable", reason: "no wallet reader" } },
    }));
    assert.equal(unavailable.deployer.text, "Deployer: Dep7qZk1Lx · wallet age: unavailable (no wallet reader).");
    assert.equal(unavailable.deployer.walletAge?.firstActivityAt, null);
  });

  test("an unknown deployer has neither address nor age, and the section says why", () => {
    const section = composeDeveloperSection(input({
      deployer: { state: "unavailable", reason: "creator field could not be decoded" },
      priorTokens: { state: "unavailable", reason: "needs the deployer" },
      attribution: { state: "unavailable", reason: "needs the deployer" },
    }));
    assert.equal(section.state, "unavailable");
    assert.equal(section.deployer.address, null);
    assert.equal(section.deployer.walletAge, null);
    assert.equal(section.deployer.text,
      "Deployer: unavailable (creator field could not be decoded); wallet age needs the deployer address.");
  });

  test("a wallet age without a deployer address is refused", () => {
    const orphan = {
      state: "unknown", reason: "no creator", source: "s", observedAt: NOW,
      walletAge: { state: "observed", firstActivityAt: NOW - 10, source: "w", observedAt: NOW },
    };
    assert.throws(() => composeDeveloperSection(input({ deployer: orphan as never })), /walletAge: needs an observed deployer address/);
  });
});

describe("developer section: last observed activity per prior token", () => {
  test("states kind, activity time, reader, read time and scope", () => {
    const section = composeDeveloperSection(input());
    const row = section.priorTokens.tokens.find((item) => item.mint === "MintPriorA");
    assert.deepEqual(row?.lastActivity, {
      state: "observed",
      kind: "trade",
      activityAt: at("2026-08-11T09:30:00Z"),
      covers: ["trade", "liquidity-withdrawal"],
      source: ACTIVITY_READER,
      observedAt: at("2026-09-30T00:00:00Z"),
      reason: null,
      limitation: LIMITATION_BOTH,
      text: "Last observed activity: trade at 2026-08-11T09:30:00Z (source synthetic-activity-reader, observed "
        + "2026-09-30T00:00:00Z). " + LIMITATION_BOTH,
    });
  });

  test("reads unavailable when no activity data could be retrieved", () => {
    const section = composeDeveloperSection(input());
    const row = section.priorTokens.tokens.find((item) => item.mint === "MintPriorC");
    assert.equal(row?.lastActivity.state, "unavailable");
    assert.equal(row?.lastActivity.text, "Last observed activity: unavailable (activity index not integrated).");
    assert.equal(row?.lastActivity.limitation, null);
    assert.equal(row?.lastActivity.activityAt, null);
  });

  test("keeps none observed, unknown and unavailable apart", () => {
    const section = composeDeveloperSection(input(withTokens([
      token("MintNone", { state: "none-observed", covers: ["authority-change"], source: "r", observedAt: NOW }),
      token("MintUnknown", { state: "unknown", reason: "decoder gap", source: "r", observedAt: NOW }),
      token("MintGone", { state: "unavailable", reason: "no reader" }),
    ])));
    const text = Object.fromEntries(section.priorTokens.tokens.map((row) => [row.mint, row.lastActivity.text]));
    assert.equal(text.MintNone, "Last observed activity: none observed (source r, observed 2026-10-01T00:00:00Z). "
      + "Covers on-chain mint/freeze authority changes only. " + OFF_CHAIN);
    assert.equal(text.MintUnknown, "Last observed activity: unknown (decoder gap; source r, observed 2026-10-01T00:00:00Z).");
    assert.equal(text.MintGone, "Last observed activity: unavailable (no reader).");
  });

  test("an unreported kind or scope is said plainly, not guessed", () => {
    const section = composeDeveloperSection(input(withTokens([
      token("MintBare", { state: "observed", kind: null, activityAt: NOW - 60, covers: null, source: "r", observedAt: NOW }),
    ])));
    const line = section.priorTokens.tokens[0]?.lastActivity;
    assert.equal(line?.kind, null);
    assert.equal(line?.covers, null);
    assert.match(line?.text ?? "", /^Last observed activity: on-chain activity of a kind the source did not report at /);
    assert.match(line?.limitation ?? "", /^The source did not state which on-chain activity it covers\. Off-chain /);
  });

  test("activity lines carry a timestamp, never a day count or threshold", () => {
    const section = composeDeveloperSection(input());
    for (const row of section.priorTokens.tokens) {
      assert.doesNotMatch(row.lastActivity.text, /\bdays?\b|≥|>=|\bago\b|\bsince\b/);
    }
    assert.doesNotMatch(section.lastActivity.text, /\bdays?\b|≥|>=|\bago\b|\bsince\b/);
  });
});

describe("developer section: rollup", () => {
  test("picks the most recent activity across examined tokens and keeps its read time", () => {
    const section = composeDeveloperSection(input());
    assert.deepEqual(section.lastActivity, {
      state: "observed",
      mint: "MintPriorA",
      kind: "trade",
      activityAt: at("2026-08-11T09:30:00Z"),
      source: ACTIVITY_READER,
      observedAt: at("2026-09-30T00:00:00Z"),
      coverage: { answered: 2, examined: 3 },
      text: "Last observed activity (rollup): trade at 2026-08-11T09:30:00Z on prior token MintPriorA "
        + "(source synthetic-activity-reader, observed 2026-09-30T00:00:00Z); activity read for 2 of 3 examined prior tokens. "
        + LIMITATION_BOTH,
    });
    assert.equal(section.summary[2], section.lastActivity.text);
  });

  test("does not depend on input order, and equal times go to the lower mint", () => {
    const same = at("2026-08-20T00:00:00Z");
    const tied = [
      token("MintTieZ", { ...TRADE, activityAt: same }, at("2026-08-02T00:00:00Z")),
      token("MintTieB", { ...WITHDRAWAL, activityAt: same }, at("2026-07-02T00:00:00Z")),
      ...TOKENS,
    ];
    const forward = composeDeveloperSection(input(withTokens(tied)));
    const backward = composeDeveloperSection(input(withTokens([...tied].reverse())));
    assert.deepEqual(backward, forward);
    assert.equal(forward.lastActivity.mint, "MintTieB");
    assert.equal(forward.lastActivity.kind, "liquidity-withdrawal");
    assert.deepEqual(forward.priorTokens.tokens.map((row) => row.mint), ["MintTieZ", "MintPriorB", "MintTieB", "MintPriorA", "MintPriorC"]);
  });

  test("none observed reports the oldest read, so no read is older", () => {
    const section = composeDeveloperSection(input(withTokens([
      token("MintN1", { state: "none-observed", covers: ["trade"], source: "r", observedAt: NOW - 100 }),
      token("MintN2", { state: "none-observed", covers: ["trade"], source: "r", observedAt: NOW - 500 }),
      token("MintN3", { state: "unavailable", reason: "no reader" }),
    ])));
    assert.equal(section.lastActivity.state, "none-observed");
    assert.equal(section.lastActivity.observedAt, NOW - 500);
    assert.equal(section.lastActivity.mint, null);
    assert.deepEqual(section.lastActivity.coverage, { answered: 2, examined: 3 });
    assert.match(section.lastActivity.text, /^Last observed activity \(rollup\): none observed in what each read covers, as of 2026-09-30T23:51:40Z; activity read for 2 of 3 examined prior tokens\./);
  });

  test("without any answered read it is unknown or unavailable, never none", () => {
    const unknown = composeDeveloperSection(input(withTokens([
      token("MintU1", { state: "unknown", reason: "decoder gap", source: "r", observedAt: NOW }),
      token("MintU2", NOT_INTEGRATED),
    ])));
    assert.equal(unknown.lastActivity.state, "unknown");
    assert.equal(unknown.lastActivity.text, "Last observed activity (rollup): unknown; activity read for 0 of 2 examined prior tokens.");
    const unavailable = composeDeveloperSection(input(withTokens([token("MintU2", NOT_INTEGRATED)])));
    assert.equal(unavailable.lastActivity.state, "unavailable");
    assert.equal(unavailable.lastActivity.text, "Last observed activity (rollup): unavailable; activity read for 0 of 1 examined prior token.");
    const empty = composeDeveloperSection(input(withTokens([])));
    assert.equal(empty.lastActivity.state, "unavailable");
    assert.equal(empty.lastActivity.text, "Last observed activity (rollup): unavailable; no prior tokens were examined.");
  });

  test("names no scope beyond what every answered read covered", () => {
    const MIXED = "Read scopes differ between prior tokens or are not stated, so later activity of a kind one read did not "
      + "cover may exist. Each prior token lists its own scope. " + OFF_CHAIN;
    const tradeOnly: DeveloperLastActivityFact = { ...TRADE, covers: ["trade"] };
    // A narrower read elsewhere: its trades were never examined.
    const narrower = composeDeveloperSection(input(withTokens([
      token("MintScopeA", tradeOnly),
      token("MintScopeB", { state: "none-observed", covers: ["authority-change"], source: "r", observedAt: NOW }),
    ])));
    assert.equal(narrower.lastActivity.mint, "MintScopeA");
    assert.deepEqual(narrower.lastActivity.coverage, { answered: 2, examined: 2 });
    assert.ok(narrower.lastActivity.text.endsWith("; activity read for 2 of 2 examined prior tokens. " + MIXED), narrower.lastActivity.text);
    assert.doesNotMatch(narrower.lastActivity.text, /Covers on-chain trades only/);
    // A broader winning read: the other token was only read for authority changes.
    const broader = composeDeveloperSection(input(withTokens([
      token("MintScopeC", { ...TRADE, covers: ["authority-change", "trade", "liquidity-withdrawal"] }),
      token("MintScopeD", { state: "none-observed", covers: ["authority-change"], source: "r", observedAt: NOW }),
    ])));
    assert.equal(broader.lastActivity.mint, "MintScopeC");
    assert.ok(broader.lastActivity.text.endsWith(". " + MIXED), broader.lastActivity.text);
    assert.doesNotMatch(broader.lastActivity.text, /Covers on-chain/);
    // A read that stated no scope leaves the rollup no scope to name.
    const unstated = composeDeveloperSection(input(withTokens([token("MintScopeE", { ...TRADE, covers: null })])));
    assert.ok(unstated.lastActivity.text.endsWith(". " + MIXED), unstated.lastActivity.text);
    // The same scope listed in another order is one scope, so the rollup keeps naming it.
    const uniform = composeDeveloperSection(input(withTokens([token("MintScopeF", TRADE), token("MintScopeG", WITHDRAWAL)])));
    assert.ok(uniform.lastActivity.text.endsWith(". " + LIMITATION_BOTH), uniform.lastActivity.text);
  });

  test("follows the prior-token read when that read did not answer", () => {
    const section = composeDeveloperSection(input({
      priorTokens: { state: "unknown", reason: "projection lagging", source: "synthetic-projection", observedAt: NOW },
      attribution: { state: "unknown", reason: "no prior tokens read", source: "synthetic-projection", observedAt: NOW },
    }));
    assert.equal(section.lastActivity.state, "unknown");
    assert.equal(section.lastActivity.text, "Last observed activity (rollup): unknown; no prior-token list was read.");
    assert.deepEqual(section.lastActivity.coverage, { answered: 0, examined: 0 });
    assert.equal(section.priorTokens.text, "Prior tokens: unknown (projection lagging; source synthetic-projection, observed 2026-10-01T00:00:00Z).");
  });
});

describe("developer section: coverage examined over total", () => {
  test("without a census the count is a lower bound and the total is unknown", () => {
    const section = composeDeveloperSection(input());
    assert.deepEqual(section.priorTokens.coverage, { examined: 3, total: null });
    assert.deepEqual(section.priorTokens.count, { bound: "at-least", value: 3 });
    assert.equal(section.priorTokens.text,
      "Prior tokens: at least 3 (3 examined; total unknown; source synthetic-projection, observed 2026-09-30T06:00:00Z).");
    assert.equal(section.summary[1], section.priorTokens.text);
  });

  test("a census total gives an exact count and examined of total", () => {
    const section = composeDeveloperSection(input(withTokens(TOKENS, 7)));
    assert.deepEqual(section.priorTokens.coverage, { examined: 3, total: 7 });
    assert.deepEqual(section.priorTokens.count, { bound: "exact", value: 7 });
    assert.match(section.priorTokens.text, /^Prior tokens: 7 \(3 of 7 examined; /);
  });

  test("an empty list without a census is not read as no prior tokens", () => {
    const section = composeDeveloperSection(input(withTokens([])));
    assert.deepEqual(section.priorTokens.count, { bound: "at-least", value: 0 });
    assert.match(section.priorTokens.text, /^Prior tokens: none observed \(0 examined; total unknown; /);
    const census = composeDeveloperSection(input(withTokens([], 0)));
    assert.deepEqual(census.priorTokens.count, { bound: "exact", value: 0 });
    assert.match(census.priorTokens.text, /^Prior tokens: 0 \(0 of 0 examined; /);
  });

  test("a census total below the examined count is refused", () => {
    assert.throws(() => composeDeveloperSection(input(withTokens(TOKENS, 2))), /priorTokens\.total/);
    assert.throws(() => composeDeveloperSection(input(withTokens(TOKENS, 3.5))), /priorTokens\.total/);
  });
});

describe("developer section: attribution confidence", () => {
  test("low confidence is stated and marks the list tentative", () => {
    const section = composeDeveloperSection(input({
      attribution: { state: "observed", level: "low", basis: "funding-pattern similarity", source: "synthetic-linker", observedAt: NOW },
    }));
    assert.equal(section.attribution.level, "low");
    assert.equal(section.attribution.tentative, true);
    assert.equal(section.attribution.text, "Attribution confidence: low (funding-pattern similarity; source synthetic-linker, observed "
      + "2026-10-01T00:00:00Z). These prior tokens may not be this deployer's; treat the list as tentative.");
    assert.equal(section.summary[3], section.attribution.text);
  });

  test("medium and high are stated without the caution", () => {
    for (const level of ["medium", "high"] as const) {
      const section = composeDeveloperSection(input({
        attribution: { state: "observed", level, basis: "creator field", source: "s", observedAt: NOW },
      }));
      assert.equal(section.attribution.tentative, false);
      assert.equal(section.attribution.text, "Attribution confidence: " + level + " (creator field; source s, observed 2026-10-01T00:00:00Z).");
    }
  });

  test("missing confidence never reads as high", () => {
    const unknown = composeDeveloperSection(input({
      attribution: { state: "unknown", reason: "linker timed out", source: "s", observedAt: NOW },
    }));
    assert.equal(unknown.attribution.level, null);
    assert.equal(unknown.attribution.tentative, true);
    assert.equal(unknown.attribution.text, "Attribution confidence: unknown (linker timed out; source s, observed 2026-10-01T00:00:00Z). "
      + "The prior tokens are not confirmed as belonging to this deployer; treat the list as tentative.");
    const unavailable = composeDeveloperSection(input({ attribution: { state: "unavailable", reason: "methodology pending" } }));
    assert.equal(unavailable.attribution.state, "unavailable");
    assert.match(unavailable.attribution.text, /^Attribution confidence: unavailable \(methodology pending\)\. The prior tokens are not confirmed/);
  });

  test("an unlisted level is refused", () => {
    const certain = { state: "observed", level: "certain", basis: "b", source: "s", observedAt: NOW };
    assert.throws(() => composeDeveloperSection(input({ attribution: certain as never })), /attribution\.level/);
  });
});

describe("developer section: retired status labels", () => {
  const BANNED = /abandon|active/i;

  function sections(): DeveloperSection[] {
    const every: DeveloperLastActivityFact[] = [
      TRADE,
      WITHDRAWAL,
      { state: "observed", kind: "authority-change", activityAt: NOW - 5, covers: ["authority-change"], source: "r", observedAt: NOW },
      { state: "observed", kind: null, activityAt: NOW - 5, covers: null, source: "r", observedAt: NOW },
      { state: "none-observed", covers: ["trade", "liquidity-withdrawal", "authority-change"], source: "r", observedAt: NOW },
      { state: "unknown", reason: "decoder gap", source: "r", observedAt: NOW },
      NOT_INTEGRATED,
    ];
    const tokens = every.map((lastActivity, index) => token("MintRow" + index.toString(), lastActivity));
    return [
      composeDeveloperSection(input()),
      composeDeveloperSection(input(withTokens(tokens, 9))),
      composeDeveloperSection(input(withTokens([]))),
      composeDeveloperSection(input({
        attribution: { state: "observed", level: "low", basis: "funding-pattern similarity", source: "s", observedAt: NOW },
      })),
      composeDeveloperSection(input({
        deployer: { state: "unknown", reason: "creator field missing", source: "s", observedAt: NOW },
        priorTokens: { state: "unavailable", reason: "needs the deployer" },
        attribution: { state: "unavailable", reason: "needs the deployer" },
      })),
    ];
  }

  test("no key or text in any output state uses them", () => {
    for (const section of sections()) {
      const keys: string[] = [];
      JSON.stringify(section, (key: string, value: unknown) => {
        keys.push(key);
        return value;
      });
      assert.deepEqual(keys.filter((key) => BANNED.test(key)), []);
      assert.doesNotMatch(JSON.stringify(section), BANNED);
      for (const line of section.summary) assert.doesNotMatch(line, BANNED);
    }
  });

  test("an evidence-layer status flag on the input is not carried", () => {
    const flagged = TOKENS.map((row) => ({ ...row, abandoned: { kind: "fact", state: "observed", value: true } }));
    const section = composeDeveloperSection(input(withTokens(flagged)));
    assert.deepEqual(section, composeDeveloperSection(input(withTokens(TOKENS))));
    assert.doesNotMatch(JSON.stringify(section), BANNED);
  });

  test("caller wording that carries one is refused without echoing it", () => {
    const cases: Partial<DeveloperSectionInput>[] = [
      withTokens([token("MintW1", { state: "unavailable", reason: "Project ABANDONED by team" })]),
      withTokens([token("MintW2", { state: "unknown", reason: "looks inactive", source: "r", observedAt: NOW })]),
      withTokens([token("MintW3", { ...TRADE, source: "active feed" })]),
      { attribution: { state: "observed", level: "high", basis: "deployer still active", source: "s", observedAt: NOW } },
      { deployer: { state: "unavailable", reason: "wallet inactivity" } },
    ];
    for (const overrides of cases) {
      assert.throws(() => composeDeveloperSection(input(overrides)), (error: unknown) => {
        assert.ok(error instanceof TypeError);
        assert.match(error.message, /uses a retired status label$/);
        assert.doesNotMatch(error.message, BANNED);
        return true;
      });
    }
  });
});

describe("developer section: refusals", () => {
  const refusals: [string, Partial<DeveloperSectionInput>, RegExp][] = [
    ["page token listed as its own prior token", withTokens([token(PAGE_MINT, TRADE)]), /is the page's own token/],
    ["prior token listed twice", withTokens([token("MintDup", TRADE), token("MintDup", WITHDRAWAL)]), /repeats an earlier prior token/],
    ["activity after its own read", withTokens([token("MintLate", { ...TRADE, activityAt: TRADE.state === "observed" ? TRADE.observedAt + 1 : 0 })]), /activityAt: is later/],
    ["read after the page", withTokens([token("MintFuture", { ...TRADE, observedAt: NOW + 1 })]), /observedAt: is later/],
    ["launch after the list was read", { priorTokens: { state: "observed", tokens: [token("MintL", TRADE, NOW)], total: null, source: "s", observedAt: NOW - 1 } }, /launchedAt: is later/],
    ["kind outside the read's scope", withTokens([token("MintK", { ...TRADE, kind: "authority-change" })]), /kind: is outside the kinds the read covers/],
    ["unlisted kind", withTokens([token("MintK2", { ...TRADE, kind: "rug" as never })]), /kind: must be null or one of/],
    ["none observed without a scope", withTokens([token("MintS", { state: "none-observed", covers: null as never, source: "r", observedAt: NOW })]), /covers: must be a non-empty list/],
    ["empty scope", withTokens([token("MintS2", { state: "none-observed", covers: [], source: "r", observedAt: NOW })]), /covers: must be a non-empty list/],
    ["scope listing a kind twice", withTokens([token("MintS3", { ...TRADE, covers: ["trade", "trade"] })]), /lists an activity kind twice/],
    ["scope with an unlisted kind", withTokens([token("MintS4", { ...TRADE, covers: ["trade", "mint"] as never })]), /outside trade, liquidity-withdrawal, authority-change/],
    ["unlisted activity state", withTokens([token("MintX", { state: "stale" } as never)]), /lastActivity\.state: must be observed, none-observed, unknown or unavailable/],
    ["first wallet activity after its read", {
      deployer: { state: "observed", address: DEPLOYER, walletAge: { state: "observed", firstActivityAt: NOW, source: "w", observedAt: NOW - 1 } },
    }, /firstActivityAt: is later/],
    ["prior tokens without a known deployer", {
      deployer: { state: "unknown", reason: "creator field missing", source: "s", observedAt: NOW },
    }, /priorTokens: needs an observed deployer address/],
    ["attribution without prior tokens", { priorTokens: { state: "unavailable", reason: "no projection" } }, /attribution: needs observed prior tokens/],
    ["blank deployer address", { deployer: { state: "observed", address: " ", walletAge: { state: "unavailable", reason: "r" } } }, /deployer\.address/],
    ["control character in a mint", withTokens([token("Mint\u0007Bell", TRADE)]), /mint: must be a non-empty string without control characters/],
    ["fractional read time", withTokens([token("MintF", { ...TRADE, observedAt: NOW - 0.5 })]), /must be a nonnegative integer of unix seconds/],
    ["negative launch time", withTokens([token("MintNeg", TRADE, -1)]), /launchedAt: must be a nonnegative integer/],
    ["tokens that are not a list", { priorTokens: { state: "observed", tokens: {} as never, total: null, source: "s", observedAt: NOW } }, /tokens: must be an array/],
  ];
  for (const [name, overrides, message] of refusals) {
    test("refuses " + name, () => {
      assert.throws(() => composeDeveloperSection(input(overrides)), message);
    });
  }

  test("refuses a compose time outside the printable range", () => {
    for (const now of [-1, 1.5, DEVELOPER_SECTION_MAX_UNIX_SECONDS + 1, Number.NaN]) {
      assert.throws(() => composeDeveloperSection(input({ now })), /now: must be integer unix seconds/);
    }
    assert.throws(() => composeDeveloperSection(null as never), /input: must be an object/);
  });
});

describe("developer section: edges", () => {
  test("prints the last representable instant", () => {
    const now = DEVELOPER_SECTION_MAX_UNIX_SECONDS;
    const section = composeDeveloperSection({
      mint: PAGE_MINT,
      deployer: { state: "observed", address: DEPLOYER, walletAge: { state: "observed", firstActivityAt: 0, source: "w", observedAt: now } },
      priorTokens: {
        state: "observed",
        tokens: [token("MintEdge", { state: "observed", kind: "trade", activityAt: now, covers: ["trade"], source: "r", observedAt: now }, now)],
        total: 1,
        source: "s",
        observedAt: now,
      },
      attribution: { state: "observed", level: "high", basis: "creator field", source: "s", observedAt: now },
      now,
    });
    assert.match(section.lastActivity.text, / at 9999-12-31T23:59:59Z on prior token MintEdge /);
    assert.match(section.deployer.text, /first observed activity 1970-01-01T00:00:00Z;/);
    assert.equal(section.generatedAt, now);
  });

  test("the output shares no list with the input", () => {
    const covers: ("trade" | "liquidity-withdrawal")[] = ["trade"];
    const tokens = [token("MintAlias", { ...TRADE, covers })];
    const section = composeDeveloperSection(input(withTokens(tokens)));
    covers.push("liquidity-withdrawal");
    tokens.push(token("MintLater", WITHDRAWAL));
    assert.deepEqual(section.priorTokens.tokens[0]?.lastActivity.covers, ["trade"]);
    assert.equal(section.priorTokens.tokens.length, 1);
  });

  test("the low-confidence wireframe example reads as drawn", () => {
    // Wireframe 8.3 with invented values: two prior tokens, one of them without activity data.
    const section = composeDeveloperSection(input({
      deployer: {
        state: "observed",
        address: "Dep9mVqr2Tn",
        walletAge: { state: "observed", firstActivityAt: NOW - 11 * 86_400, source: "synthetic-wallet-reader", observedAt: NOW },
      },
      priorTokens: {
        state: "observed",
        tokens: [
          token("MintRugkat", { state: "observed", kind: "liquidity-withdrawal", activityAt: at("2026-07-02T00:00:00Z"), covers: ["trade", "liquidity-withdrawal"], source: "r", observedAt: NOW }),
          token("MintMeowpump", { state: "unavailable", reason: "no activity data" }),
        ],
        total: null,
        source: "synthetic-projection",
        observedAt: NOW,
      },
      attribution: { state: "observed", level: "low", basis: "funding-pattern similarity", source: "synthetic-linker", observedAt: NOW },
    }));
    const heads = [
      "Deployer: Dep9mVqr2Tn · wallet age: at least 11 days (",
      "Prior tokens: at least 2 (2 examined; total unknown; ",
      "Last observed activity (rollup): liquidity withdrawal at 2026-07-02T00:00:00Z on prior token MintRugkat (",
      "Attribution confidence: low (",
    ];
    assert.equal(section.summary.length, heads.length);
    section.summary.forEach((line, index) => assert.ok(line.startsWith(heads[index] ?? "?"), line));
    assert.match(section.summary[2] ?? "", /; activity read for 1 of 2 examined prior tokens\. /);
    assert.match(section.summary[3] ?? "", /treat the list as tentative\.$/);
  });
});
