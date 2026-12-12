// Bark engineering pipeline.
// Pipeline: PROMPTS spec -> implementer draft PR -> Sol and/or Opus review ->
// fix loop (max 2 review-driven rounds) -> CONTROL final check ->
// one automatic CI-red fix if needed -> stop for owner merge.
const { workflow, agent, ask, stop } = T3;

const PROJECT = "/home/bark/code/BLOOM";
const INTEGRATION_BASE = "workstreams/ps04-integration-2026-10-26";
const CONTEXT_LIVE = "/home/bark/bark-context";
const CONTEXT_REPO = "docs/bark/context";

// Change seat models here when Charlie upgrades or wants a different mapping.
// Pro and Max use the same model IDs; Max only raises limits.
// T3 agent() needs a ModelSelection object, not a bare slug.
const PROVIDER = "claudeAgent";
const MODELS = {
  prompts: { instanceId: PROVIDER, model: "claude-opus-5-5" },
  implementer: { instanceId: PROVIDER, model: "claude-sonnet-5-5" },
  reviewSol: { instanceId: PROVIDER, model: "claude-sonnet-5-5" },
  reviewOpus: { instanceId: PROVIDER, model: "claude-opus-5-5" },
  control: { instanceId: PROVIDER, model: "claude-opus-5-5" },
};

const CONTEXT_PREAMBLE = `First read the Bark context pack (binding rules in DECISIONS.md). Use the live copy at ${CONTEXT_LIVE}/ if it exists (README.md, VISION.md, DECISIONS.md, ROLES.md, BACKLOG.md, STATE.md, QUEUE.md). Also read ${CONTEXT_REPO}/ on the task branch when those files are present. Owner decisions in the pack beat chat memory.`;

// yield* agent() returns { value, thread } (official). Some engine
// paths also wrap { outcome: "done"|"failed", value, thread }. Durable
// replay may yield the bare schema object stored as the step result.
const unwrap = (step) => {
  if (!step || typeof step !== "object") return null;
  if (step.outcome === "failed") return null;
  if (step.value && typeof step.value === "object") return step.value;
  if (step.title || step.prUrl || step.verdict || step.decision || step.riskClass) {
    return step;
  }
  return null;
};

const stepDebug = (step) => {
  if (!step || typeof step !== "object") return String(step);
  const keys = Object.keys(step).join(",");
  return `${step.outcome || "no-outcome"} keys=${keys}`;
};

const Spec = Schema.Struct({
  title: Schema.String,
  riskClass: Schema.String,
  reviewerSeats: Schema.String,
  specification: Schema.String,
  baseHint: Schema.String,
});

const PrWork = Schema.Struct({
  summary: Schema.String,
  prUrl: Schema.String,
  issueUrl: Schema.String,
  notes: Schema.String,
});

const Verdict = Schema.Struct({
  decision: Schema.String,
  findings: Schema.String,
});

const FinalCheck = Schema.Struct({
  verdict: Schema.String,
  notes: Schema.String,
});

const Payload = Schema.Struct({
  task: Schema.String,
  issueUrl: Schema.String,
  context: Schema.String,
});

const wantsSeat = (riskClass, reviewerSeats, seat) => {
  const risk = String(riskClass || "").trim().toUpperCase();
  const seats = String(reviewerSeats || "").toLowerCase();
  if (risk === "ROUTINE") return false;
  if (risk === "CRITICAL") return true;
  if (seats.includes(seat)) return true;
  if (risk === "STANDARD" && seats.trim() === "") return seat === "sol";
  return false;
};

const decisionOf = (verdict) => String(verdict && verdict.decision || "").trim().toLowerCase();
const needsFix = (verdict) => {
  const d = decisionOf(verdict);
  return d.includes("request") || d.includes("changes") || d.includes("return");
};
const isEscalate = (verdict) => decisionOf(verdict).includes("escalate");

const isCiRedReturn = (check) => {
  if (!check) return false;
  const v = String(check.verdict || "").toLowerCase();
  const n = String(check.notes || "").toLowerCase();
  if (!v.includes("return")) return false;
  return n.includes("ci_red") || n.startsWith("ci red") || /\bci(\s|-)?red\b/.test(n) || /required checks? (failed|red|fail)/.test(n);
};

workflow(
  "bark-pipeline",
  { version: 2, payload: Payload },
  Effect.fn(function* (input) {
    const issueLine = input.issueUrl ? `Issue: ${input.issueUrl}` : "No Issue URL was supplied.";
    const extra = input.context ? `\n\nAdditional context:\n${input.context}` : "";

    // Standing role threads are primed separately. This workflow starts a
    // fresh agent for each step so reviewers do not carry chat memory
    // across PRs, as REVIEW-SOL.md and REVIEW-OPUS.md require.
    const specStep = yield* agent("prompts", {
      project: PROJECT,
      model: MODELS.prompts,
      title: "PROMPTS",
      returns: Spec,
      brief: `You are PROMPTS, Bark's planner. ${CONTEXT_PREAMBLE}
Read docs/bark/workflow-v2/roles/PROMPTS.md, AUTHORITY.md, TASK-PROTOCOL.md, REVIEW-PROTOCOL.md and KNOWLEDGE.md.

Netcup is primary; the HP is backup. Write one bounded task spec for: ${input.task}
${issueLine}${extra}

Use the living integration history (${INTEGRATION_BASE}) as the base, never stale origin/main. Set baseHint to that branch and its current tip SHA. If this task must stack on an unmerged draft, say so explicitly and require a new branch plus a later re-target to integration when the base merges; prefer not stacking.

If you are filling or updating the queue, edit the live copy ${CONTEXT_LIVE}/QUEUE.md from BACKLOG.md, only enqueueing independent work that is not money-path, frontier, T008, or AUT-1.

Set riskClass to ROUTINE, STANDARD or CRITICAL. Set reviewerSeats to a short list such as "sol", "opus", "sol, opus", or empty (STANDARD then defaults to Sol review; CRITICAL always uses both). Only the owner merges. Agents never approve the owner-merge ask.`,
    });
    const spec = unwrap(specStep);
    if (!spec) {
      yield* stop(`PROMPTS did not return a structured spec (${stepDebug(specStep)}).`);
    }

    const useSol = wantsSeat(spec.riskClass, spec.reviewerSeats, "sol");
    const useOpus = wantsSeat(spec.riskClass, spec.reviewerSeats, "opus");

    const implementBrief = (round, previous) => `You are a Bark implementer. ${CONTEXT_PREAMBLE}
Read docs/bark/workflow-v2/roles/IMPLEMENTER.md and WORKER-CONTRACT.md.

Implement only this approved spec, then commit, push and open a DRAFT pull request with a short summary. Do not merge. Do not target main. Do not push to ${INTEGRATION_BASE}. Base the branch on ${INTEGRATION_BASE} at the SHA in the spec (verify the current tip; fast-forward if it has moved). Prefer a new git worktree. Do not leave the shared project checkout on your feature branch. Avoid stacking on other unmerged feature branches; if you must stack, say so in the PR body and re-target the PR to ${INTEGRATION_BASE} once that base has merged.

After opening or updating the draft PR, wait for the required GitHub checks. If any required check is red, push exactly one automatic fix and wait again. Then return. If chart-study pins change, add a new chained RUNTIME-ASSEMBLY manifest (Charlie's 4 Dec 13:32 standing rule: his merge is the approval) and record that rule in ownerDecision/reason and the PR body. Do not change server.mjs or historical manifests unless the spec says so.

Task: ${input.task}
${issueLine}
Risk class: ${spec.riskClass}
Requested base: ${spec.baseHint}

Specification:
${spec.specification}

This is fix round ${round} of 2 review-driven rounds (round 0 means the first implementation; a CI-red automatic fix is separate).
${previous}`;

    let workStep = yield* agent("implement", {
      project: PROJECT,
      model: MODELS.implementer,
      title: "Implementer",
      returns: PrWork,
      brief: implementBrief(0, ""),
    });
    let work = unwrap(workStep);
    if (!work) {
      yield* stop(`The implementer did not return a structured PR result (${stepDebug(workStep)}).`);
    }

    const reviewBrief = (roleFile, seat, current) => `You are the ${seat} reviewer. Start fresh. ${CONTEXT_PREAMBLE}
Read ${roleFile} and docs/bark/workflow-v2/REVIEW-PROTOCOL.md.

Review this pull request. Do not implement product changes and do not merge. Return decision as Approve, Request changes, or Escalate.

PR: ${current.prUrl}
Summary: ${current.summary}
Issue: ${current.issueUrl || input.issueUrl || ""}
Risk class: ${spec.riskClass}

Specification:
${spec.specification}`;

    let solVerdict = null;
    let opusVerdict = null;
    const runReviews = function* (current, suffix) {
      const out = { sol: null, opus: null };
      if (useSol) {
        const solStep = yield* agent(suffix ? `review-sol-${suffix}` : "review-sol", {
          project: PROJECT,
          model: MODELS.reviewSol,
          title: "Sol review",
          returns: Verdict,
          brief: reviewBrief("docs/bark/workflow-v2/roles/REVIEW-SOL.md", "Sol review", current),
        });
        out.sol = unwrap(solStep);
        if (!out.sol) {
          yield* stop("Sol review did not return a structured verdict.");
        }
      }
      if (useOpus) {
        const opusStep = yield* agent(suffix ? `review-opus-${suffix}` : "review-opus", {
          project: PROJECT,
          model: MODELS.reviewOpus,
          title: "Opus review",
          returns: Verdict,
          brief: reviewBrief("docs/bark/workflow-v2/roles/REVIEW-OPUS.md", "Opus review", current),
        });
        out.opus = unwrap(opusStep);
        if (!out.opus) {
          yield* stop("Opus review did not return a structured verdict.");
        }
      }
      return out;
    };

    let reviews = yield* runReviews(work, "");
    solVerdict = reviews.sol;
    opusVerdict = reviews.opus;

    if (isEscalate(solVerdict) || isEscalate(opusVerdict)) {
      yield* stop("A reviewer escalated. The PR was not sent to CONTROL. The owner or PROMPTS should take it up.");
    }

    for (let round = 1; needsFix(solVerdict) || needsFix(opusVerdict); round++) {
      if (round > 2) {
        yield* stop("Two fix rounds are already used. Stop and return the disagreement to the owner or PROMPTS. Do not loop.");
      }
      const prior = [
        solVerdict ? `Sol review: ${solVerdict.decision}\n${solVerdict.findings}` : "",
        opusVerdict ? `Opus review: ${opusVerdict.decision}\n${opusVerdict.findings}` : "",
      ].filter(Boolean).join("\n\n");
      workStep = yield* agent(`implement-fix-${round}`, {
        project: PROJECT,
        model: MODELS.implementer,
        title: "Implementer",
        returns: PrWork,
        brief: implementBrief(round, `Correct the existing PR. Previous review:\n${prior}`),
      });
      work = unwrap(workStep);
      if (!work) {
        yield* stop(`The implementer did not return a structured PR result on fix round ${round}.`);
      }
      reviews = yield* runReviews(work, `fix-${round}`);
      solVerdict = reviews.sol;
      opusVerdict = reviews.opus;
      if (isEscalate(solVerdict) || isEscalate(opusVerdict)) {
        yield* stop("A reviewer escalated after a fix round. The owner or PROMPTS should take it up.");
      }
    }

    const controlBrief = (current, extraControl) => `You are CONTROL. ${CONTEXT_PREAMBLE}
Read docs/bark/workflow-v2/roles/CONTROL.md, AUTHORITY.md, TASK-PROTOCOL.md and REVIEW-PROTOCOL.md.

Final-check this PR. Do not merge. Do not approve owner-merge. Set verdict to "Ready for owner approval", "Return for correction", or "Escalate / block".

If required GitHub checks are red, set verdict to "Return for correction" and start notes with "CI_RED:" so the pipeline can run one automatic CI fix round.

PR: ${current.prUrl}
Implementer summary: ${current.summary}
Issue: ${current.issueUrl || input.issueUrl || ""}
Risk class: ${spec.riskClass}
Sol review: ${solVerdict ? `${solVerdict.decision}\\n${solVerdict.findings}` : "not required or not run"}
Opus review: ${opusVerdict ? `${opusVerdict.decision}\\n${opusVerdict.findings}` : "not required or not run"}
${extraControl}

Specification:
${spec.specification}`;

    const runControl = function* (current, name, extraControl) {
      const checkStep = yield* agent(name, {
        project: PROJECT,
        model: MODELS.control,
        title: "CONTROL",
        returns: FinalCheck,
        brief: controlBrief(current, extraControl),
      });
      const check = unwrap(checkStep);
      if (!check) {
        yield* stop(`CONTROL did not return a structured final check (${stepDebug(checkStep)}).`);
      }
      return check;
    };

    let check = yield* runControl(work, "control", "");

    if (isCiRedReturn(check)) {
      workStep = yield* agent("implement-ci-fix", {
        project: PROJECT,
        model: MODELS.implementer,
        title: "Implementer",
        returns: PrWork,
        brief: implementBrief(0, `Automatic CI-red fix round (one only). CONTROL notes:\n${check.notes}\nCorrect the existing draft PR so required checks pass. Do not merge.`),
      });
      work = unwrap(workStep);
      if (!work) {
        yield* stop("The implementer did not return a structured PR result on the CI-red fix round.");
      }
      reviews = yield* runReviews(work, "ci-fix");
      solVerdict = reviews.sol;
      opusVerdict = reviews.opus;
      if (isEscalate(solVerdict) || isEscalate(opusVerdict)) {
        yield* stop("A reviewer escalated after the CI-red fix. The owner or PROMPTS should take it up.");
      }
      check = yield* runControl(work, "control-ci-fix", "This is the CONTROL pass after the single automatic CI-red fix.");
    }

    if (String(check.verdict || "").toLowerCase().includes("return")) {
      yield* stop(`CONTROL asked for correction after reviews had passed or were not required: ${check.notes}. Start a new bounded assignment rather than exceeding two fix rounds here.`);
    }
    if (String(check.verdict || "").toLowerCase().includes("escalate") || String(check.verdict || "").toLowerCase().includes("block")) {
      yield* stop(`CONTROL escalated or blocked the PR: ${check.notes}`);
    }

    const links = work.prUrl && String(work.prUrl).startsWith("http")
      ? [{ label: "Pull request", url: work.prUrl }]
      : [];
    yield* ask("owner-merge", {
      title: "CONTROL is done. This PR is waiting for you to merge. Agents will not merge it.",
      choices: [
        { value: "merged", description: "I have merged it." },
        { value: "hold", description: "Leave it open; I will merge later." },
        { value: "changes-requested", description: "I want changes or a new assignment.", requireReason: true },
      ],
      links,
    });
    return {
      task: input.task,
      riskClass: spec.riskClass,
      prUrl: work.prUrl,
      control: check.verdict,
    };
  }),
);
