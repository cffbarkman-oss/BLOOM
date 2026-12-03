#!/usr/bin/env node
/** Export inert fixtures, not a database import or provider qualification. */
import { createHash } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { HARNESS_RESULT_LABEL, loadHarnessConfig, parseHarnessConfig } from "@bark/harness";
import { LIFECYCLE_STATES } from "@bark/lifecycle";
import { quickPreset, validateProjectConfig } from "@bark/project";
import { InMemoryCommunityRepository, PostingService } from "@bark/community";
import { replayCase } from "@bark/support";
import { createEvidenceBundle, evidence } from "@bark/evidence";

const filename = "dataset.synthetic.json";
const unknown = { status: "unknown" };
const chain = "simulation";

// All independently stored records, including case history and evidence entries,
// carry their own label. Nested value objects retain the original domain shapes.
function marked(name, fields) {
  return { ...fields, synthetic: true, name: "SYNTHETIC " + name };
}

function buildDataset(config) {
  const now = 1_700_000_000 + config.seed;
  const asOf = new Date(now * 1000).toISOString();
  const id = (kind, suffix) => "SYNTHETIC-seed-" + config.seed + "-" + kind + "-" + suffix;
  const ref = suffix => ({ id: id("evidence", suffix), source: "SYNTHETIC fixture", observedAt: asOf });
  const observed = (value, suffix) => ({ status: "observed", value, evidence: ref(suffix) });

  // These are canned statuses for display, not transitions or a launch simulation.
  // Two named fixture projects have explicit token observations, independently of
  // the supplied status. Every other chain fact stays unknown.
  const tokenFixtures = new Set(["curve-trading", "graduated"]);
  const projects = LIFECYCLE_STATES.map(stage => {
    const projectId = id("project", stage);
    const identity = {
      name: "SYNTHETIC project " + stage,
      symbol: "SYN",
      description: "SYNTHETIC lifecycle fixture; not a launch record.",
    };
    // Zero decimals refer only to the fictional project token, not a quote
    // denomination. The planning values are kept separately and never used to
    // infer a provider deduction, entitlement, quote or actual reserve balance.
    const preset = quickPreset({
      identity,
      fixedSupply: {
        asset: { kind: "projectToken", projectId, chain, decimals: 0 },
        units: BigInt(config.planning.maxSupply),
      },
    });
    const projectConfig = stage !== "direct-pool-created" ? preset : {
      ...preset, path: { kind: "directPool", quoteReference: unknown, poolId: unknown, lpControl: unknown },
    };
    if (validateProjectConfig(projectConfig).length) throw new Error("Invalid synthetic project fixture");

    return marked("Project " + stage, {
      ...projectConfig,
      id: projectId,
      creatorId: id("creator", stage),
      chain,
      templateVersion: "synthetic-v1",
      stage,
      // Requested data from quickPreset is not a statement about the
      // Configuration A (or alternate) planning inventory allocation.
      tokenId: tokenFixtures.has(stage)
        ? observed({ chain, address: id("token", stage) }, "token-" + stage) : unknown,
      fundingBalances: unknown, beneficiaryInstruction: unknown, claimReceiptReference: unknown,
      evidence: tokenFixtures.has(stage) ? [ref("token-" + stage)] : [],
      actualStage: unknown, finality: unknown,
    });
  });

  const activeProject = projects.find(project => project.stage === "curve-trading");
  const graduatedProject = projects.find(project => project.stage === "graduated");
  // Scripted observations only. No balance calculation, price, conversion,
  // reconciliation or implication of completeness.
  const holders = [activeProject, graduatedProject].flatMap(project => [1, 2].map(index =>
    marked("Holder " + project.stage + " " + index, {
      id: id("holder", project.stage + "-" + index),
      projectId: project.id,
      ownerId: id("owner", project.stage + "-" + index),
      tokenAccount: id("account", project.stage + "-" + index),
      amount: observed({
        asset: project.supply.fixedSupply.asset, units: BigInt(index),
      }, "holder-" + project.stage + "-" + index),
      coverage: "truncated",
      totalSupply: unknown,
    })));
  const trades = [activeProject, graduatedProject].map((project, i) =>
    marked("Trade " + project.stage, {
      id: id("trade", project.stage),
      projectId: project.id,
      side: i === 0 ? "buy" : "sell",
      baseAmount: observed({ asset: project.supply.fixedSupply.asset, units: BigInt(i + 1) }, "trade-" + project.stage),
      quoteAmount: unknown, price: unknown, finality: unknown,
      observedAt: asOf,
    }));

  // Reuse the local posting service, but never create a credential, wallet or
  // network identity. The opaque fixture identity is not an authentication key.
  const repository = new InMemoryCommunityRepository(() => asOf);
  const posting = new PostingService(repository, () => now);
  const announcements = [activeProject, graduatedProject].map(project => {
    const principal = {
      principalId: project.creatorId,
      credential: { id: id("identity", project.stage), scopes: ["read"] },
      roles: [{ role: "creator", projectId: project.id }],
      chatProjects: [],
    };
    const post = posting.post(principal, {
      projectId: project.id,
      kind: "announcement",
      text: "SYNTHETIC project announcement",
      source: { origin: "bark" },
      idempotencyKey: id("announcement", project.stage),
    });
    return marked("Announcement " + project.stage, post);
  });

  const supportProject = projects.find(project => project.stage === "awaiting-reconciliation");
  const caseId = id("case", "launch");
  const caseEntries = [{
    synthetic: true,
    id: id("case-entry", "opening"),
    caseId, actorId: supportProject.creatorId, role: "requester", at: asOf,
    type: "opened", category: "launch", subjectId: supportProject.id,
    summary: "SYNTHETIC missing launch evidence", financialImpact: "unknown",
    references: [{ kind: "project", id: supportProject.id }],
  }, {
    synthetic: true,
    id: id("case-entry", "note"),
    caseId, actorId: id("agent", "support"), role: "support-agent", at: asOf,
    type: "note", text: "SYNTHETIC review pending",
  }];
  const supportCases = [marked("Support case", {
    ...replayCase(caseEntries),
    entries: caseEntries.map(entry => marked("Support entry " + entry.type, entry)),
  })];

  const evidenceBundles = ["observed", "unknown", "unavailable"].map(state => {
    const project = activeProject;
    const entry = state === "observed"
      ? evidence("fact", "synthetic-fixture", { state, value: "SYNTHETIC observation" }, {
          source: "SYNTHETIC fixture", observedAt: now,
          coverage: { examined: 1, total: null }, confidence: null,
        })
      : evidence("fact", "synthetic-fixture", { state });
    const bundle = createEvidenceBundle({ kind: "token", mint: project.tokenId.value.address }, [entry], now);
    return marked("Evidence bundle " + state, {
      id: id("bundle", state),
      projectId: project.id,
      ...bundle,
      entries: bundle.entries.map(item => marked("Evidence entry " + item.state, item)),
    });
  });

  return marked("Launchpad seed dataset", {
    schemaVersion: 1, asOf, config, projects, holders, trades, announcements, supportCases, evidenceBundles,
  });
}

function serialize(dataset) {
  // Lossless decimal base-unit strings; no bigint-to-number conversion.
  return JSON.stringify(dataset, (_key, value) => typeof value === "bigint" ? value.toString() : value, 2) + "\n";
}

function targetDirectory(raw) {
  if (typeof raw !== "string" || !raw.trim()) throw new Error("BARK_DATA_DIR must name an explicit synthetic directory");
  // Refuse ambiguous lexical parents instead of interpreting paths through
  // a possibly linked parent. Do not create ancestor directories.
  if (raw.split(sep).includes("..")) throw new Error("BARK_DATA_DIR must not contain parent traversal");
  const directory = resolve(raw);
  const parent = dirname(directory);
  if (directory === parent || realpathSync(parent) !== parent) {
    throw new Error("BARK_DATA_DIR must be a real directory under an existing, non-symlink parent");
  }
  let status;
  try {
    status = lstatSync(directory);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    // Only this exact directory is created; parents must already exist.
    mkdirSync(directory, { mode: 0o700 });
    status = lstatSync(directory);
  }
  if (!status.isDirectory() || status.isSymbolicLink() || realpathSync(directory) !== directory) {
    throw new Error("BARK_DATA_DIR must be a real, non-symlink directory");
  }
  return directory;
}

/** A nonempty store is allowed only if it is precisely a dataset this version
 * could have generated. In particular, neither a filename nor a root synthetic
 * flag by itself is trusted. Extra entries (including directories, symlinks,
 * unrelated synthetic files, etc.) all fail closed. Single-writer local use. */
function inspectStore(directory, temporaryName) {
  const entries = readdirSync(directory).filter(name => name !== temporaryName);
  if (entries.length === 0) return null;
  if (entries.length !== 1 || entries[0] !== filename) throw new Error("Refusing nonempty unrecognized store");
  const path = join(directory, filename);
  const status = lstatSync(path);
  if (!status.isFile() || status.isSymbolicLink() || status.nlink !== 1) {
    throw new Error("Refusing non-regular or linked store file");
  }
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    let previous;
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || opened.nlink !== 1 ||
        opened.dev !== status.dev || opened.ino !== status.ino) throw new Error("Store changed");
      previous = readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
    const parsed = JSON.parse(previous);
    if (previous !== serialize(buildDataset(parseHarnessConfig(parsed.config)))) throw new Error("Not generated by seed");
    return previous;
  } catch {
    // Never print possibly unmarked store contents.
    throw new Error("Refusing non-synthetic or malformed store");
  }
}

function writeDataset(directory, payload) {
  const previous = inspectStore(directory);
  if (previous === payload) return;
  const temporaryName = ".dataset.synthetic.tmp";
  const temp = join(directory, temporaryName);
  const target = join(directory, filename);
  // Exclusive temporary creation, restricted mode, and same-directory atomic
  // rename. Do not delete or reuse any pre-existing temporary path.
  const fd = openSync(temp, "wx", 0o600);
  let renamed = false;
  try {
    try {
      writeFileSync(fd, payload, "utf8");
    } finally {
      closeSync(fd);
    }
    if (realpathSync(directory) !== directory || inspectStore(directory, temporaryName) !== previous) {
      throw new Error("Store changed during seed write");
    }
    renameSync(temp, target);
    renamed = true;
  } finally {
    if (!renamed) unlinkSync(temp);
  }
}

try {
  // Production refusal precedes even looking at config or target files.
  if ((process.env.BARK_ENV ?? "").trim().toLowerCase() === "production") {
    throw new Error("Refusing to seed in production (BARK_ENV)");
  }
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--config" || !args[1])) {
    throw new Error("Usage: node scripts/seed.mjs [--config path]");
  }
  const config = loadHarnessConfig(args[1]);
  const dataset = buildDataset(config);
  const payload = serialize(dataset);
  writeDataset(targetDirectory(process.env.BARK_DATA_DIR), payload);
  console.log(HARNESS_RESULT_LABEL);
  console.log(filename + ": " + dataset.projects.length + " projects; " + dataset.holders.length +
    " holders; " + dataset.trades.length + " trades; " + dataset.announcements.length +
    " announcements; " + dataset.supportCases.length + " support case; " + dataset.evidenceBundles.length + " evidence bundles");
  console.log("sha256: " + createHash("sha256").update(payload).digest("hex"));
} catch (error) {
  console.error("Synthetic seed refused: " + (error instanceof Error ? error.message : "unknown failure"));
  process.exitCode = 1;
}
