/** A creator's way from a draft to a launched token. All addresses, signatures and observations are made up. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createCreatorLaunchWorkflow, FileRepository, InMemoryRepository, LaunchWorkflowError, VersionConflictError,
} from "../src/index.js";
import type {
  CreatorLaunchOptions, Creator, Evidence, FinalizeLaunchRequest, LaunchNetwork, LaunchSpecification, Project, ProjectLaunch, Repository,
  TeamVestingPolicy, TokenCreation,
} from "../src/index.js";
import { repositoryFixture } from "./fixtures/repository.synthetic.js";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Base58 text of `length` bytes that all equal `byte`. */
function base58(byte: number, length: number): string {
  let rest = BigInt("0x" + byte.toString(16).padStart(2, "0").repeat(length));
  let text = "";
  for (; rest > 0n; rest /= 58n) text = ALPHABET[Number(rest % 58n)] + text;
  return text;
}
const address = (byte: number): string => base58(byte, 32);
const SIGNATURE = base58(7, 64);
const MINT = address(1), WALLET = address(2), STRANGER_WALLET = address(3), OTHER_MINT = address(4);
const CREATOR = "synthetic-creator", STRANGER = "synthetic-stranger", ID = "synthetic-project";
const NETWORK: LaunchNetwork = "solana-devnet";
const evidence = { id: "synthetic-read", source: "synthetic-observer", observedAt: "2026-01-02T00:00:00.000Z" };

type Mutable<T> = T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
type Answer = Awaited<ReturnType<CreatorLaunchOptions["observeCreation"]>>;

function draft(change: (project: Mutable<Project>) => void = () => {}, id = ID, network: string = NETWORK): Project {
  const project = repositoryFixture.project() as Mutable<Project>;
  project.id = id;
  project.chain = network;
  project.supply.fixedSupply = { asset: { kind: "projectToken", projectId: id, chain: network, decimals: 6 }, units: 1_000_000_000_000_001n };
  change(project);
  return project as Project;
}
const creator = (id: string, wallet: string, network: string = NETWORK): Creator => ({
  id, displayName: "Synthetic " + id,
  walletAssociation: { status: "observed", value: { chain: network, address: wallet }, evidence },
});
const created = (change: Partial<TokenCreation> = {}): Evidence<TokenCreation> => ({
  status: "observed", evidence,
  value: { network: NETWORK, mint: MINT, creator: WALLET, signature: SIGNATURE, slot: 123_456_789, commitment: "confirmed", ...change },
});

const clock = () => "2026-01-01T00:00:00.000Z";
function setup(options: {
  projects?: Repository<Project>; project?: Project; creator?: Creator; teamPolicy?: TeamVestingPolicy;
  observe?: CreatorLaunchOptions["observeCreation"];
} = {}) {
  const projects = options.projects ?? new InMemoryRepository<Project>(clock);
  const creators = new InMemoryRepository<Creator>(clock);
  creators.append(options.creator ?? creator(CREATOR, WALLET), 0);
  creators.append(creator(STRANGER, STRANGER_WALLET), 0);
  const project = options.project ?? draft();
  if (projects.get(project.id) === undefined) projects.append(project, 0);
  const asked: unknown[] = [];
  const host = { answer: { status: "unknown" } as unknown };
  const workflow = createCreatorLaunchWorkflow({
    projects, creators, teamPolicy: options.teamPolicy,
    observeCreation: query => {
      asked.push(query);
      return options.observe ? options.observe(query) : host.answer as Answer;
    },
  });
  const mine = { actorId: CREATOR, projectId: project.id };
  return {
    projects, creators, workflow, asked, host, mine,
    finalize: (change: Partial<FinalizeLaunchRequest> = {}) => workflow.finalize({ ...mine, draftVersion: 1, mint: MINT, ...change }),
    versions: () => projects.history(project.id).length,
    /** Any host edit: it appends to the repository and knows nothing about launches. */
    edit(change: (project: Mutable<Project>) => void) {
      const latest = projects.get(project.id)!;
      const next = latest.value as Mutable<Project>;
      change(next);
      projects.append(next as Project, latest.version);
    },
  };
}
const fails = (code: LaunchWorkflowError["code"]) => (error: unknown) => error instanceof LaunchWorkflowError && error.code === code;
const frozenThroughout = (value: unknown): boolean => typeof value !== "object" || value === null ||
  Object.isFrozen(value) && Object.values(value).every(frozenThroughout);

/** Stands for the external builder. It gets the specification only. */
function buildUnsigned(specification: LaunchSpecification) {
  const { network, creatorWallet, mint, identity, supply, mintAuthority, freezeAuthority, barkFeeBps } = specification;
  return { signed: false, network, payer: creatorWallet, mint, name: identity.name, symbol: identity.symbol,
    totalSupply: supply.fixedSupply.units, decimals: supply.fixedSupply.asset.decimals, mintAuthority, freezeAuthority, barkFeeBps };
}

for (const network of ["solana-devnet", "solana-localnet"] as const) {
  test(`a draft is finalized, built elsewhere, observed and launched on ${network}`, async () => {
    // The network as an observer sees it: empty until the creator sends the transaction.
    let landed: Evidence<TokenCreation> = { status: "unknown" };
    const { workflow, projects, finalize, mine, asked } = setup({
      project: draft(undefined, ID, network), creator: creator(CREATOR, WALLET, network), observe: async () => landed,
    });
    const before = projects.get(ID)!.value;
    assert.throws(() => workflow.specification(mine), fails("not-finalized"));
    await assert.rejects(workflow.link(mine), fails("not-finalized"));
    assert.deepEqual(asked, []);

    const result = finalize();
    assert.ok(result.state === "finalized");
    const specification = {
      projectId: ID, draftVersion: 1, network, creatorWallet: WALLET, mint: MINT, identity: before.identity,
      templateVersion: before.templateVersion, path: "curve", supply: before.supply, creatorBuy: false,
      mintAuthority: "none", freezeAuthority: "none", barkFeeBps: 0,
    };
    assert.deepEqual(result.specification, specification);
    assert.deepEqual(workflow.specification(mine), specification);
    assert.ok(frozenThroughout(result.specification) && frozenThroughout(workflow.specification(mine)));
    assert.equal(projects.get(ID)!.value.tokenId.status, "unknown");
    assert.equal(projects.get(ID)!.value.launch!.creation.status, "unknown");
    assert.equal(workflow.launched(ID), undefined);
    assert.deepEqual(await workflow.link(mine), { state: "pending", reason: "unknown" });

    const transaction = buildUnsigned(workflow.specification(mine));
    assert.deepEqual(transaction, {
      signed: false, network, payer: WALLET, mint: MINT, name: before.identity.name, symbol: before.identity.symbol,
      totalSupply: 1_000_000_000_000_001n, decimals: 6, mintAuthority: "none", freezeAuthority: "none", barkFeeBps: 0,
    });
    landed = created({ network: transaction.network, mint: transaction.mint, creator: transaction.payer });

    const project = {
      projectId: ID, token: { chain: network, address: MINT },
      approved: { identity: before.identity, supply: before.supply, path: "curve", creatorBuy: false },
      creation: { signature: SIGNATURE, slot: 123_456_789, commitment: "confirmed", source: evidence.source, observedAt: evidence.observedAt },
    };
    assert.deepEqual(await workflow.link(mine), { state: "launched", project });
    assert.deepEqual(workflow.launched(ID), project);
    assert.ok(frozenThroughout(workflow.launched(ID)));
    assert.deepEqual(asked, [{ network, mint: MINT }, { network, mint: MINT }]);
    // Code that only knows the project record sees the token too. Nothing else of the project moved.
    assert.deepEqual(projects.get(ID)!.value, {
      ...before, tokenId: { status: "observed", value: { chain: network, address: MINT }, evidence },
      launch: { specification, creation: landed },
    });
  });
}

test("an observation that establishes nothing leaves the launch pending", async () => {
  const without = (part: "value" | "evidence", field: string) => {
    const answer = structuredClone(created()) as unknown as Record<string, Record<string, unknown>>;
    delete answer[part][field];
    return answer;
  };
  const cases: [reason: string, answer: unknown][] = [
    ["unknown", { status: "unknown" }],
    ["unavailable", { status: "unavailable", reason: "synthetic outage" }],
    ["unconfirmed", created({ commitment: "processed" })],
    // The network can still drop this one, so it does not count against the launch either.
    ["unconfirmed", created({ commitment: "processed", creator: STRANGER_WALLET })],
    ...["network", "mint", "creator", "signature", "slot", "commitment"].map(field => ["unreadable", without("value", field)] as [string, unknown]),
    ...["id", "source", "observedAt"].map(field => ["unreadable", without("evidence", field)] as [string, unknown]),
    ...[undefined, null, true, "observed", [], {}, { status: "confirmed" }, { status: "observed" },
      { ...created(), status: "OBSERVED" }, { ...created(), evidence: null }, { ...created(), value: null },
      { ...created(), evidence: { ...evidence, observedAt: "2026-02-30T00:00:00.000Z" } },
      { ...created(), evidence: { ...evidence, observedAt: "yesterday" } },
      { ...created(), evidence: { ...evidence, source: " " } },
      { ...created(), value: () => MINT },
      new Proxy({}, { ownKeys() { throw new Error("synthetic trap"); } }),
      { ...created(), value: { get mint() { throw new Error("synthetic getter"); } } },
      created({ slot: 0 }), created({ slot: -1 }), created({ slot: 1.5 }), created({ slot: 2 ** 53 }), created({ slot: "5" as never }),
      created({ mint: MINT + " " }), created({ creator: base58(2, 31) }), created({ signature: base58(7, 63) }),
      created({ signature: SIGNATURE.slice(0, -1) + "0" }), created({ commitment: "recent" as never }),
    ].map(answer => ["unreadable", answer] as [string, unknown]),
  ];
  const { workflow, host, finalize, mine, versions, projects } = setup();
  finalize();
  for (const [reason, answer] of cases) {
    host.answer = answer;
    assert.deepEqual(await workflow.link(mine), { state: "pending", reason });
    assert.equal(workflow.launched(ID), undefined);
  }
  assert.equal(versions(), 2);
  assert.equal(projects.get(ID)!.value.tokenId.status, "unknown");
  // Pending is not final. The same project launches once the creation is confirmed.
  host.answer = created({ commitment: "finalized" });
  assert.equal((await workflow.link(mine)).state, "launched");
});

test("an observer that fails leaves the launch pending", async () => {
  for (const observe of [() => { throw new Error("synthetic"); }, () => Promise.reject(new Error("synthetic"))]) {
    const { workflow, finalize, mine, versions } = setup({ observe });
    finalize();
    assert.deepEqual(await workflow.link(mine), { state: "pending", reason: "unavailable" });
    assert.equal(versions(), 2);
  }
});

test("only a creation of the same mint by the same creator on the same network is linked", async () => {
  const { workflow, host, finalize, mine, versions } = setup();
  finalize();
  for (const [reason, change] of [
    ["other-creator", { creator: STRANGER_WALLET }], ["other-mint", { mint: OTHER_MINT }],
    ["other-network", { network: "solana-localnet" }], ["other-network", { network: "solana-mainnet" as never }],
  ] as [string, Partial<TokenCreation>][]) {
    for (const commitment of ["confirmed", "finalized"] as const) {
      host.answer = created({ ...change, commitment });
      assert.deepEqual(await workflow.link(mine), { state: "refused", reason });
    }
    assert.equal(workflow.launched(ID), undefined);
    assert.equal(versions(), 2);
  }
  host.answer = created();
  assert.equal((await workflow.link(mine)).state, "launched");
});

test("only the creator can finalize, read the specification or link", async () => {
  const { workflow, finalize, mine, asked, versions, host } = setup();
  host.answer = created();
  const others = [STRANGER, "", " ", CREATOR.toUpperCase(), undefined, null, [CREATOR]] as string[];
  for (const actorId of others) assert.throws(() => finalize({ actorId }), fails("not-your-project"));
  assert.equal(versions(), 1);
  finalize();
  for (const actorId of others) {
    assert.throws(() => finalize({ actorId }), fails("not-your-project"));
    assert.throws(() => workflow.specification({ ...mine, actorId }), fails("not-your-project"));
    await assert.rejects(workflow.link({ ...mine, actorId }), fails("not-your-project"));
  }
  // A project that does not exist gives the same answer, so nobody learns which drafts exist.
  assert.throws(() => finalize({ projectId: "synthetic-missing" }), fails("not-your-project"));
  assert.equal(workflow.launched("synthetic-missing"), undefined);
  assert.deepEqual(asked, []);
  assert.equal(versions(), 2);

  // A record without a creator belongs to nobody, also not to an actor without an id.
  const orphan = setup({ project: draft(project => { delete (project as Partial<Mutable<Project>>).creatorId; }, "synthetic-orphan") });
  assert.throws(() => orphan.finalize({ actorId: undefined as never }), fails("not-your-project"));
});

test("an edit after finalization changes neither the specification nor the launch", async () => {
  const forged = (project: Mutable<Project>) => {
    project.launch!.specification.mint = OTHER_MINT;
    project.launch!.specification.creatorWallet = STRANGER_WALLET;
    project.launch!.creation = created({ mint: OTHER_MINT, creator: STRANGER_WALLET }) as Mutable<Evidence<TokenCreation>>;
  };
  const edits: [name: string, edit: (project: Mutable<Project>) => void][] = [
    ["terms", project => {
      project.identity = { name: "Edited", symbol: "EDIT", description: "Edited" };
      project.supply.fixedSupply.units = 5n;
      project.creatorBuy = true;
      project.templateVersion = "edited";
      project.path = { kind: "directPool", quoteReference: { status: "unknown" }, poolId: { status: "unknown" }, lpControl: { status: "unknown" } };
    }],
    ["launch dropped", project => { delete project.launch; }],
    ["launch emptied", project => { project.launch = null as never; }],
    ["specification dropped", project => { delete (project.launch as Partial<Mutable<ProjectLaunch>>).specification; }],
    ["launch forged", forged],
  ];
  for (const [name, change] of edits) {
    const { workflow, host, finalize, mine, edit, projects } = setup();
    finalize();
    const approved = workflow.specification(mine);
    edit(project => { change(project); project.content = ["Edited note"]; });
    assert.deepEqual(workflow.specification(mine), approved, name);
    assert.deepEqual(finalize(), { state: "finalized", specification: approved }, name);
    assert.throws(() => finalize({ draftVersion: 3, mint: OTHER_MINT }), fails("already-finalized"), name);
    assert.equal(workflow.launched(ID), undefined, name);

    // A creation with the forged mint and wallet is refused.
    host.answer = created({ mint: OTHER_MINT, creator: STRANGER_WALLET });
    assert.deepEqual(await workflow.link(mine), { state: "refused", reason: "other-mint" }, name);
    host.answer = created();
    assert.equal((await workflow.link(mine)).state, "launched", name);
    const launched = workflow.launched(ID)!;
    assert.deepEqual(launched.approved.identity, approved.identity, name);
    assert.deepEqual(launched.approved.supply, approved.supply, name);
    // The edit itself is kept, and the record carries the approved launch again.
    assert.deepEqual(projects.get(ID)!.value.content, ["Edited note"], name);
    assert.deepEqual(projects.get(ID)!.value.launch, { specification: approved, creation: created() }, name);

    edit(project => { change(project); project.tokenId = { status: "unknown" }; });
    assert.deepEqual(workflow.launched(ID), launched, name);
    assert.deepEqual(await workflow.link(mine), { state: "launched", project: launched }, name);
  }
});

test("the first approval counts, also when a later revision approves the edited terms", async () => {
  const { workflow, host, finalize, mine, edit, projects } = setup();
  finalize();
  const approved = workflow.specification(mine);
  edit(project => { project.identity.name = "Edited"; });
  // Exactly what an approval of revision 3 would have written, so only its place in the history is wrong.
  const { identity } = projects.get(ID)!.value;
  edit(project => { project.launch = { specification: { ...approved, draftVersion: 3, identity }, creation: { status: "unknown" } } as Mutable<ProjectLaunch>; });
  assert.deepEqual(workflow.specification(mine), approved);
  host.answer = created();
  await workflow.link(mine);
  assert.deepEqual(workflow.launched(ID)!.approved.identity, approved.identity);
});

test("changing a returned specification fails and leaves the approved one alone", () => {
  const { workflow, finalize, mine } = setup();
  const result = finalize();
  assert.ok(result.state === "finalized");
  assert.throws(() => { (result.specification as Mutable<LaunchSpecification>).mint = OTHER_MINT; }, TypeError);
  assert.throws(() => { (result.specification.supply.fixedSupply as { units: bigint }).units = 1n; }, TypeError);
  assert.equal(workflow.specification(mine).mint, MINT);
});

test("a project that now names another creator, network or token is not linked", async () => {
  for (const change of [
    project => { project.creatorId = STRANGER; }, project => { project.chain = "solana-localnet"; },
    project => { project.tokenId = { status: "observed", value: { chain: NETWORK, address: OTHER_MINT }, evidence }; },
  ] as ((project: Mutable<Project>) => void)[]) {
    const { workflow, host, finalize, mine, edit, versions } = setup();
    finalize();
    const { creatorId, chain, tokenId } = draft();
    edit(change);
    host.answer = created();
    await assert.rejects(workflow.link(mine), fails("project-changed"));
    // Taking over the record does not take over the launch.
    await assert.rejects(workflow.link({ ...mine, actorId: STRANGER }), fails("not-your-project"));
    assert.equal(versions(), 3);
    assert.equal(workflow.launched(ID), undefined);
    edit(project => Object.assign(project, { creatorId, chain, tokenId }));
    assert.equal((await workflow.link(mine)).state, "launched");
  }
});

test("repeating a request changes nothing", async () => {
  const { workflow, host, finalize, mine, versions, asked, projects } = setup();
  const first = finalize();
  assert.deepEqual(finalize(), first);
  assert.throws(() => finalize({ mint: OTHER_MINT }), fails("already-finalized"));
  assert.throws(() => finalize({ draftVersion: 2 }), fails("already-finalized"));
  assert.equal(versions(), 2);

  host.answer = created();
  const linked = await workflow.link(mine);
  const stored = projects.get(ID);
  // Nothing is asked again. So neither an older read nor a failed one can undo the launch.
  for (const answer of [created(), created({ signature: base58(9, 64), slot: 5 }), created({ creator: STRANGER_WALLET }), { status: "unknown" }]) {
    host.answer = answer;
    assert.deepEqual(await workflow.link(mine), linked);
  }
  assert.deepEqual(finalize(), first);
  assert.equal(asked.length, 1);
  assert.deepEqual(projects.get(ID), stored);
  assert.equal(versions(), 3);
});

test("calls that overlap store one link, and a late answer does not undo it", async () => {
  const waiting: ((answer: Answer) => void)[] = [];
  const { workflow, finalize, mine, versions, edit, projects } = setup({ observe: () => new Promise(resolve => { waiting.push(resolve); }) });
  finalize();
  const calls = [workflow.link(mine), workflow.link(mine), workflow.link(mine)];
  assert.equal(waiting.length, 3);
  edit(project => { project.content = ["Written during the wait"]; });
  waiting[0](created());
  const [first] = await Promise.all(calls.slice(0, 1));
  assert.equal(first.state, "launched");
  waiting[1](created());
  waiting[2]({ status: "unknown" });
  assert.deepEqual(await Promise.all(calls), [first, first, first]);
  assert.equal(versions(), 4);
  assert.deepEqual(projects.get(ID)!.value.content, ["Written during the wait"]);
});

test("a draft that changed after the review is not finalized", () => {
  const { finalize, edit, versions } = setup();
  edit(project => { project.identity.name = "Changed Later"; });
  for (const draftVersion of [1, 0, 3, "2" as never]) assert.throws(() => finalize({ draftVersion }), VersionConflictError);
  assert.equal(versions(), 2);
  const result = finalize({ draftVersion: 2 });
  assert.ok(result.state === "finalized");
  assert.equal(result.specification.identity.name, "Changed Later");
  assert.equal(result.specification.draftVersion, 2);
});

const TEAM_POLICY: TeamVestingPolicy = {
  status: "preferred", inventorySource: "fixedSupply", pilots: [{ maxAllocationBps: 500, cliffMonths: 3, linearMonths: 12 }],
};
const withTeam = (project: Mutable<Project>) => {
  project.supply.team = { kind: "linear", allocationBps: 500, cliffMonths: 3, linearMonths: 12 };
};

test("a draft that cannot be launched as it stands is refused with every reason", () => {
  const base = draft();
  const wallet = (walletAssociation: Creator["walletAssociation"]): Creator => ({ id: CREATOR, displayName: "Synthetic", walletAssociation });
  const cases: [path: string, options: Parameters<typeof setup>[0], request?: Partial<FinalizeLaunchRequest>][] = [
    ["identity.name", { project: draft(p => { p.identity.name = "<b>Synthetic</b>"; }) }],
    ["identity.name", { project: draft(p => { p.identity.name = "é".repeat(16) + "x"; }) }],
    ["identity.name", { project: draft(p => { p.identity.name = "Synthetic \ud800"; }) }],
    ["identity.symbol", { project: draft(p => { p.identity.symbol = "SYNTHETICAL"; }) }],
    ["layout", { project: draft(p => { delete (p as Partial<Mutable<Project>>).layout; }) }],
    ["supply.team", { project: draft(withTeam) }],
    ["supply.fixedSupply.units", { project: draft(p => { p.supply.fixedSupply.units = 2n ** 64n; }) }],
    ["supply.fixedSupply.units", { project: draft(p => { p.supply.fixedSupply.units = 0n; }) }],
    ["supply.fixedSupply.asset.decimals", { project: draft(p => { p.supply.fixedSupply.asset.decimals = 10; }) }],
    ["supply.fixedSupply.asset", { project: draft(p => { p.supply.fixedSupply.asset = { ...base.supply.fixedSupply.asset, chain: "solana-localnet" }; }) }],
    ["supply.fixedSupply.asset", { project: draft(p => { p.supply.fixedSupply.asset = { kind: "projectToken", projectId: "synthetic-other", chain: NETWORK, decimals: 6 }; }) }],
    ["supply.fixedSupply.asset", { project: draft(p => { p.supply.fixedSupply.asset = { kind: "chainAsset", assetId: MINT, chain: NETWORK, decimals: 6 }; }) }],
    ["templateVersion", { project: draft(p => { p.templateVersion = " "; }) }],
    ["tokenId", { project: draft(p => { p.tokenId = { status: "observed", value: { chain: NETWORK, address: MINT }, evidence }; }) }],
    ...["solana-mainnet", "solana", "Solana-Devnet", "synthetic-localnet"].map(network =>
      ["chain", { project: draft(undefined, ID, network), creator: creator(CREATOR, WALLET, network) }] as [string, Parameters<typeof setup>[0]]),
    ["creator.walletAssociation", { creator: wallet({ status: "unknown" }) }],
    ["creator.walletAssociation", { creator: wallet({ status: "unavailable", reason: "synthetic" }) }],
    ["creator.walletAssociation", { creator: creator(CREATOR, WALLET, "solana-localnet") }],
    ["creator.walletAssociation", { creator: creator(CREATOR, "synthetic-wallet") }],
    ["creator.walletAssociation", { creator: creator("synthetic-nobody", WALLET) }],
    // 31 bytes, 33 bytes, too large, too long, a wrong letter, empty, missing, and the payer.
    ...[base58(1, 31), base58(1, 33), "z".repeat(44), "1".repeat(45), MINT.slice(0, -1) + "l", "", undefined as never, WALLET]
      .map(mint => ["mint", {}, { mint }] as [string, Parameters<typeof setup>[0], Partial<FinalizeLaunchRequest>]),
  ];
  for (const [path, options, request] of cases) {
    const { workflow, finalize, versions, mine } = setup(options);
    const result = finalize(request);
    assert.ok(result.state === "refused", path);
    assert.deepEqual([...new Set(result.issues.map(issue => issue.path))], [path]);
    assert.equal(versions(), 1);
    assert.throws(() => workflow.specification(mine), fails("not-finalized"));
  }
  const all = setup({ project: draft(p => { p.identity.symbol = "SYNTHETICAL"; p.supply.fixedSupply.asset.decimals = 10; }), creator: wallet({ status: "unknown" }) })
    .finalize({ mint: "synthetic-mint" });
  assert.ok(all.state === "refused");
  assert.deepEqual(all.issues.map(issue => issue.path), ["identity.symbol", "supply.fixedSupply.asset.decimals", "creator.walletAssociation", "mint"]);
});

test("the largest values that a token can hold are accepted exactly", () => {
  const { finalize } = setup({ teamPolicy: TEAM_POLICY, project: draft(project => {
    project.identity = { name: "é".repeat(16), symbol: "SYNTHETICX", description: "" };
    project.supply.fixedSupply = { asset: { kind: "projectToken", projectId: ID, chain: NETWORK, decimals: 9 }, units: 2n ** 64n - 1n };
    withTeam(project);
  }) });
  // Known addresses of 43 and 44 characters, and one that starts with zero bytes.
  for (const mint of ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "1".repeat(31) + "2"]) {
    const other = setup();
    assert.equal(other.finalize({ mint }).state, "finalized", mint);
  }
  const result = finalize();
  assert.ok(result.state === "finalized");
  assert.equal(result.specification.supply.fixedSupply.units, 18_446_744_073_709_551_615n);
  assert.deepEqual(result.specification.supply.team, { kind: "linear", allocationBps: 500, cliffMonths: 3, linearMonths: 12 });
});

test("the launched project shows none of the private fields", async () => {
  const secret = "PRIVATE";
  const { workflow, host, finalize, mine, edit, projects } = setup({ project: draft(project => {
    const reason = secret + " reason";
    project.content = [secret + " note"];
    project.templateVersion = secret + " template";
    project.warnings = { status: "unavailable", reason };
    project.fees.description = { status: "unavailable", reason };
    project.fundingBalances = { status: "observed", evidence: { ...evidence, id: secret + " balance" },
      value: [{ id: secret, account: { mode: "paper", id: secret }, amount: { status: "unknown" } }] };
    project.beneficiaryInstruction = { status: "observed", evidence, value: { id: secret, beneficiaryId: secret, evidence } };
    project.claimReceiptReference = { status: "observed", evidence, value: secret };
    project.evidence = [{ ...evidence, id: secret }];
  }) });
  finalize();
  edit(project => { project.identity.description = secret + " later edit"; });
  // Before the link nothing is shown, not even that there is a draft.
  assert.equal(workflow.launched(ID), undefined);
  host.answer = { ...created(), evidence: { ...evidence, id: secret + " read" } };
  await workflow.link(mine);

  const text = (value: unknown) => JSON.stringify(value, (_, part: unknown) => typeof part === "bigint" ? part.toString() : part);
  const shown = text(workflow.launched(ID));
  assert.ok(text(projects.get(ID)).includes(secret));
  for (const hidden of [secret, CREATOR, WALLET, "draftVersion"]) assert.ok(!shown.includes(hidden), hidden);
  // The builder is told no more than it needs either.
  assert.equal(text(workflow.specification(mine)).split(secret).length - 1, 1, "only the template version");
  assert.ok(!text(workflow.specification(mine)).includes(CREATOR));
});

test("one token is the launch of one project", async () => {
  const { workflow, projects, creators, host, finalize, mine } = setup();
  const second = "synthetic-second", local = "synthetic-local";
  projects.append(draft(undefined, second), 0);
  finalize();
  const mineToo = { actorId: CREATOR, projectId: second };
  // Two approvals may name one mint. The creation then goes to the project that links first.
  assert.equal(workflow.finalize({ ...mineToo, draftVersion: 1, mint: MINT }).state, "finalized");
  host.answer = created();
  assert.equal((await workflow.link(mine)).state, "launched");
  assert.deepEqual(await workflow.link(mineToo), { state: "refused", reason: "linked-elsewhere" });
  assert.equal(workflow.launched(second), undefined);

  // Dropping the launch from the first record keeps its token taken.
  const first = projects.get(ID)!;
  const { launch: _dropped, ...rest } = first.value;
  projects.append({ ...rest, tokenId: { status: "unknown" } }, first.version);
  assert.deepEqual(await workflow.link(mineToo), { state: "refused", reason: "linked-elsewhere" });
  assert.equal(projects.get(second)!.version, 2);

  // The same address on another network is another token.
  creators.append(creator(CREATOR, WALLET, "solana-localnet"), 1);
  projects.append(draft(undefined, local, "solana-localnet"), 0);
  assert.equal(workflow.finalize({ actorId: CREATOR, projectId: local, draftVersion: 1, mint: MINT }).state, "finalized");
  host.answer = created({ network: "solana-localnet" });
  assert.equal((await workflow.link({ actorId: CREATOR, projectId: local })).state, "launched");
});

test("a launch field that no approval wrote does not count", async () => {
  const source = setup();
  source.finalize();
  const specification = structuredClone(source.workflow.specification(source.mine));
  const creation = created();
  for (const launch of [
    { specification, creation }, { specification: { ...specification, mint: OTHER_MINT }, creation }, null, "launched", { specification: null },
  ]) {
    // In the first revision there is no earlier draft that could have been approved.
    const { workflow, finalize, versions, host, mine } = setup({ project: draft(project => { project.launch = launch as never; }) });
    assert.equal(workflow.launched(ID), undefined);
    await assert.rejects(workflow.link(mine), fails("not-finalized"));
    assert.equal(finalize().state, "finalized");
    assert.equal(workflow.launched(ID), undefined);
    host.answer = created();
    assert.equal((await workflow.link(mine)).state, "launched");
    assert.equal(versions(), 3);
  }
  // Terms that differ from the draft before them are no approval, and an approval is never also the link.
  const { workflow, edit, mine } = setup();
  edit(project => { project.launch = { specification: { ...specification, creatorBuy: true }, creation } as never; });
  assert.throws(() => workflow.specification(mine), fails("not-finalized"));
  const other = setup();
  other.edit(project => { project.launch = { specification, creation } as never; });
  assert.equal(other.workflow.launched(ID), undefined);

  // The same record for mainnet, complete with a link, is no launch at all.
  const network = "solana-mainnet" as never;
  const main = setup({ project: draft(undefined, ID, network) });
  const { supply } = main.projects.get(ID)!.value;
  for (const status of [{ status: "unknown" }, created({ network })]) {
    main.edit(project => { project.launch = { specification: { ...specification, network, supply }, creation: status } as never; });
  }
  assert.equal(main.workflow.launched(ID), undefined);
  assert.throws(() => main.workflow.specification(main.mine), fails("not-finalized"));
});

test("a value that changes between two reads is stored as it was checked", async () => {
  const once = <T>(first: T, later: T) => {
    let reads = 0;
    return { get value() { return reads++ === 0 ? first : later; }, get reads() { return reads; } };
  };
  const fields = { creator: once(WALLET, STRANGER_WALLET), mint: once(MINT, OTHER_MINT), slot: once(5, -5), commitment: once("confirmed", "processed") };
  const answer = { status: "observed", evidence, value: { network: NETWORK, signature: SIGNATURE } };
  for (const [name, field] of Object.entries(fields)) {
    Object.defineProperty(answer.value, name, { enumerable: true, get: () => field.value });
  }
  const { workflow, host, projects, mine } = setup();
  const actor = once(CREATOR, STRANGER), mint = once(MINT, OTHER_MINT), version = once(1, 9);
  assert.equal(workflow.finalize({
    projectId: ID, get actorId() { return actor.value; }, get mint() { return mint.value; }, get draftVersion() { return version.value; },
  }).state, "finalized");
  assert.deepEqual([actor.reads, mint.reads, version.reads], [1, 1, 1]);
  host.answer = answer;
  assert.equal((await workflow.link(mine)).state, "launched");
  assert.deepEqual(projects.get(ID)!.value.launch!.creation, created({ slot: 5 }));
  assert.deepEqual(Object.values(fields).map(field => field.reads), [1, 1, 1, 1]);
});

test("a launch survives restarts, and a failed write leaves it open", async t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-launch-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "projects.synthetic.jsonl");
  const open = () => setup({ projects: new FileRepository<Project>(path, clock) });

  const approved = open().finalize();
  const second = open();
  assert.ok(approved.state === "finalized");
  assert.deepEqual(second.workflow.specification(second.mine), approved.specification);
  assert.deepEqual(second.finalize(), approved);

  second.host.answer = created();
  const append = second.projects.append;
  second.projects.append = () => { throw new Error("synthetic full disk"); };
  await assert.rejects(second.workflow.link(second.mine), /synthetic full disk/);
  assert.equal(second.workflow.launched(ID), undefined);
  assert.equal(second.projects.get(ID)!.value.tokenId.status, "unknown");
  second.projects.append = append;
  const linked = await second.workflow.link(second.mine);
  assert.ok(linked.state === "launched");

  const third = open();
  assert.deepEqual(third.workflow.launched(ID), linked.project);
  assert.deepEqual(await third.workflow.link(third.mine), linked);
  assert.deepEqual(third.asked, []);
  assert.equal(third.versions(), 3);
});
