/**
 * Usage text, argument parser and flag guard of the legacy commands. entry.ts runs these before it loads
 * main.ts and every command behind it, so help and usage errors stay fast. Import types only here.
 */
import type { Args } from "./commands/shared.js";

export const USAGE = [
  "bark-recon - inspect pump.fun activity on Solana",
  "",
  "Usage:",
  "  bark-recon capture <signature> [--rpc <url>] [--json]",
  "  bark-recon curve <mint-or-curve-address> [--rpc <url>] [--account <file>] [--json]",
  "  bark-recon holders <mint> [--rpc <url>] [--full] [--fixture <file>] [--json]",
  "  bark-recon prices SOL/USDC [--rpc <url>]   four on-chain venue prices with the spread",
  "  bark-recon launchlab <pool> [--rpc <url>] [--fixture <file>] [--json]   graduation progress",
  "  bark-recon moonshot <curve> [--rpc <url>] [--fixture <file>] [--json]   curve supply and sold share",
  "  bark-recon origin <address> [--rpc <url>] [--pages 3] [--json]   oldest reachable programs",
  "  bark-recon demo [--mint <mint>] [--wallet <address>] [--server URL] [--out file]   thin demo page",
  "  bark-recon pool <pool-address> [--rpc <url>] [--json]",
  "  bark-recon quote <inputMint> <outputMint> <amount> [--taker <pubkey>] [--json]",
  "  bark-recon risk <mint> [--json]",
  "  bark-recon watch [--seconds 30] [--json]",
  "  bark-recon basis <pair> [--json] [--chain [--watch 60 [--out <path>]]]  e.g. SOL/USDC; no --json with --watch",
  "  bark-recon basis --summary <file.jsonl>        summarise a recorded series",
  "  bark-recon lag [--server http://127.0.0.1:8080] [--watch 60] [--out lag.jsonl]",
  "  bark-recon lag --summary <file.jsonl>",
  "  bark-recon label add <mint> --verdict rug|survivor|unclear --notes <text> [--file labels.jsonl]",
  "  bark-recon label status [--file labels.jsonl] [--target 200]",
  "  bark-recon label export --store events.jsonl --labels labels.jsonl [--out dataset.jsonl]",
  "  bark-recon label audit --dataset dataset.jsonl",
  "  bark-recon label cost [--file labels.jsonl] [--target 200]",
  "  bark-recon alerts --rules rules.json --store events.jsonl [--json]   dry run, no delivery",
  "  bark-recon alerts from <mint> [--rpc URL | --holders h.json] [--labels l.json] [--out rules.json]",
  "  bark-recon page <mint> [--store events.jsonl] [--launch l.json] [--risks r.json] [--holders h.json] [--venues-file pairs.json] [--out chart.svg] [--html page.html]",
  "  bark-recon believe <record.json> [--out page.html] [--json]   coin page from an observed record",
  "  bark-recon liqalert <mint> [--state f] [--fixture pairs.json] [--min-drop-bps 3000] [--recover-baseline] [--json]",
  "  bark-recon leaderboard <fills.jsonl> [--top 10] [--json]   wallets ranked by realized PnL",
  "  bark-recon sentiment <posts.jsonl> [--min-followers 0] [--since 0] [--json]",
  "  bark-recon pnlcard <fills.jsonl> --wallet <w> [--out card.svg]   PnL card from fills",
  "  bark-recon resolve <symbol> [--chain <name>] [--assets <file>] [--cache <file>] [--max-age 3600]",
  "",
  "Environment:",
  "  SOLANA_RPC_URL     endpoint to use when --rpc is omitted (default: the public devnet root)",
  "  BARK_MAINNET_READ  exact 1 allows a mainnet or other non-devnet endpoint, for public reads only",
  "",
  "Exit codes: 0 ok, 1 request failed, 2 usage error",
].join(String.fromCharCode(10));

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  let rpcUrl = process.env.SOLANA_RPC_URL ?? "";
  let json = false;
  let seconds = 30;
  let taker = "11111111111111111111111111111111";
  let watchSeconds = 0;
  let outPath = "";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--rpc") {
      rpcUrl = argv[i + 1] ?? "";
      i += 1;
      continue;
    }
    if (arg === "--seconds") {
      seconds = Number(argv[i + 1] ?? "30");
      i += 1;
      continue;
    }
    if (arg === "--watch") {
      watchSeconds = Number(argv[i + 1] ?? "60");
      i += 1;
      continue;
    }
    if (arg === "--out") {
      outPath = argv[i + 1] ?? "";
      i += 1;
      continue;
    }
    if (arg === "--taker") {
      taker = argv[i + 1] ?? taker;
      i += 1;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      positional.push("help");
      continue;
    }
    positional.push(arg);
  }

  return {
    command: positional[0] ?? "help",
    target: positional[1] ?? "",
    extra: positional.slice(2),
    rpcUrl,
    json,
    seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 30,
    taker,
    watchSeconds: Number.isFinite(watchSeconds) && watchSeconds > 0 ? watchSeconds : 0,
    outPath,
  };
}

/** Parsed arguments of a command to run, or null once help is printed. Exits 2 on a usage error. */
export function legacyArgs(argv: string[]): Args | null {
  const args = parseArgs(argv);

  // the CLI used to ignore unrecognized flags, which turns a typo into a default value and a
  // plausible run; the guard lists what it does know so the mistake is one line away from fixed
  if (args.command !== "help") {
    const known = new Set(["--account", "--assets", "--believe", "--state", "--recover-baseline", "--min-drop-bps", "--top", "--min-followers", "--since", "--cache", "--chain", "--dataset", "--file", "--fixture", "--full", "--holders", "--html", "--json", "--labels", "--launch", "--max-age", "--notes", "--channel", "--chat", "--webhook", "--alert-bps", "--mint", "--wallet", "--iterations", "--pages", "--out", "--risks", "--rpc", "--rules", "--seconds", "--server", "--store", "--summary", "--taker", "--target", "--venues", "--venues-file", "--verdict", "--watch"]);
    const unknown: string[] = [];
    for (const argument of argv) {
      if (!argument.startsWith("--") || argument === "--") continue;
      if (!known.has(argument)) unknown.push(argument);
    }
    if (unknown.length > 0) {
      process.stderr.write("unknown flag(s): " + unknown.join(", ") + String.fromCharCode(10));
      process.stderr.write("known flags: " + [...known].join(" ") + String.fromCharCode(10));
      process.exit(2);
    }
  }

  const needsTarget = !["watch", "help", "lag", "label", "alerts"].includes(args.command);
  if (args.command === "help" || (needsTarget && args.target.length === 0)) {
    process.stdout.write(USAGE + String.fromCharCode(10));
    if (args.command !== "help") {
      process.exit(2);
    }
    return null;
  }

  return args;
}
