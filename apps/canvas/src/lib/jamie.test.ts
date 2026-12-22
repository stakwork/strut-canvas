import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// When apps/canvas is bundled by strut, "strut/jamie/*" and "@strut/kit/folds"
// are resolved by strut's app kit. Under standalone `node --test`, map them to
// the checked-out strut repo (STRUT_DIR, default ../strut).
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const STRUT_DIR = resolve(REPO_ROOT, process.env["STRUT_DIR"] ?? "../strut");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@strut/kit/folds") {
      return { url: pathToFileURL(resolve(STRUT_DIR, "kit/src/folds/index.ts")).href, shortCircuit: true };
    }
    if (specifier.startsWith("strut/jamie/")) {
      const sub = specifier.slice("strut/jamie/".length);
      return { url: pathToFileURL(resolve(STRUT_DIR, "src/apps/jamie/src", `${sub}.ts`)).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const {
  INITIAL_VISIBLE_TURNS,
  OLDER_TURNS_PAGE_SIZE,
  activeRunningRunId,
  assignSessionProposalsToTurns,
  attachmentsFromRun,
  computeChatHeaderStatus,
  extractAsk,
  implementRunsOf,
  implementedJobFromRun,
  isConceptProposalStep,
  isFirstPartyDecideError,
  isNearBottom,
  isNearTop,
  isTurnInFlight,
  jobSummaryParts,
  mergeProposals,
  newestSettledAt,
  newestTurnOf,
  nextVisibleTurnCount,
  normalizeJamieAppArtifact,
  preservedScrollTop,
  proposalsForSession,
  proposalsFromEvents,
  proposalsFromJobUpdates,
  pruneSeenThreads,
  stripAppSessionPrefix,
  turnRunsFor,
  visibleRunIdsWindow,
} = await import("./jamie");

test("extractAsk handles string, object with message, and valid/invalid secret names", () => {
  assert.deepEqual(extractAsk("Which repo?"), { message: "Which repo?" });
  assert.deepEqual(extractAsk({ message: "Need key", secret: "OPENAI_API_KEY" }), { message: "Need key", secret: "OPENAI_API_KEY" });
  assert.deepEqual(extractAsk({ message: "Need key", secret: "bad-name!" }), { message: "Need key" });
  assert.deepEqual(extractAsk(null), {});
});

test("proposalsFromEvents extracts unique proposal briefs from step.end outputs", () => {
  const events = [
    { type: "step.start", step: "knowledge/add-page" },
    { type: "step.end", step: "knowledge/add-page", at: "2026-12-15T10:00:00Z", output: { proposal: "prop_12345678", status: "pending", title: "Add Concept" } },
    { type: "step.end", step: "knowledge/add-page", at: "2026-12-15T10:00:01Z", output: { proposal: "prop_12345678", status: "pending" } },
    { type: "step.end", step: "other", output: { ok: true } },
  ];
  const out = proposalsFromEvents(events);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.id, "prop_12345678");
  assert.equal(out[0]!.title, "Add Concept");
  assert.equal(out[0]!.url, "/proposals/prop_12345678");
});

test("proposalsFromJobUpdates filters by runId and keeps latest status per id", () => {
  const updates = [
    { kind: "proposal", id: "p1", runId: "r1", title: "Commit", state: "pending", detail: { step: "package/commit" }, at: "2026-12-15T10:00:00Z" },
    { kind: "proposal", id: "p1", runId: "r1", title: "Commit", state: "applied", detail: { step: "package/commit" }, at: "2026-12-15T10:01:00Z" },
    { kind: "proposal", id: "p2", runId: "r2", title: "Other", state: "pending", detail: { step: "package/install" }, at: "2026-12-15T10:02:00Z" },
  ];
  const out = proposalsFromJobUpdates(updates, "r1");
  assert.equal(out.length, 1);
  assert.equal(out[0]!.id, "p1");
  assert.equal(out[0]!.status, "applied");
});

test("mergeProposals deduplicates by id and drops replaced proposals", () => {
  const a = [{ id: "p1", step: "s", title: "T1", status: "pending" as const, url: "/proposals/p1", createdAt: "" }];
  const b = [
    { id: "p1", step: "s", title: "T1", status: "rejected" as const, url: "/proposals/p1", createdAt: "", replacedBy: "p2" },
    { id: "p2", step: "s", title: "T2", status: "pending" as const, url: "/proposals/p2", createdAt: "" },
  ];
  const out = mergeProposals(a, b);
  assert.deepEqual(out.map((p) => p.id), ["p2"]);
});

test("turnRunsFor maps turn and started jobs", () => {
  const runs = turnRunsFor("turn-1", [{ job: "j1", runId: "r1", workflow: "job" }]);
  assert.deepEqual(runs.byRun.get("turn-1"), { workflow: "orchestrator", runId: "turn-1" });
  assert.deepEqual(runs.byJob.get("j1"), { workflow: "job", runId: "r1" });
  assert.deepEqual(runs.byRun.get("r1"), { workflow: "job", runId: "r1" });
});

test("attachmentsFromRun extracts valid attachment entries", () => {
  const run = { runId: "r1", attachments: [{ name: "a.png", mediaType: "image/png", size: 123, path: "attachments/a.png" }] } as unknown as Parameters<typeof attachmentsFromRun>[0];
  assert.deepEqual(attachmentsFromRun(run), [{ name: "a.png", mediaType: "image/png", size: 123, path: "attachments/a.png" }]);
});

test("implementRunsOf returns settled implement child runs oldest-first", () => {
  const runs = [
    { workflow: "stadeum/canvas/implement", runId: "imp-2", parentRunId: "turn-1", status: "success" },
    { workflow: "stadeum/canvas/implement", runId: "imp-err", parentRunId: "turn-1", status: "error" },
    { workflow: "stadeum/canvas/canvas", runId: "c-1", parentRunId: "turn-1", status: "success" },
    { workflow: "stadeum/canvas/implement", runId: "imp-1", parentRunId: "turn-1", status: "success" },
    { workflow: "stadeum/canvas/implement", runId: "imp-other", parentRunId: "turn-0", status: "success" },
    { workflow: "job", runId: "turn-1", status: "success" },
  ];
  assert.deepEqual(
    implementRunsOf(runs, "turn-1").map((r) => r.runId),
    ["imp-1", "imp-2"],
  );
});

test("implementedJobFromRun ignores dry runs and extracts job metadata", () => {
  assert.equal(implementedJobFromRun({ runId: "r1", output: { dry_run: true, job: "j1" } } as unknown as Parameters<typeof implementedJobFromRun>[0]), null);
  assert.deepEqual(
    implementedJobFromRun({ runId: "r2", output: { dry_run: false, job: "d63b", title: "Implement X", workflow: "builder" } } as unknown as Parameters<typeof implementedJobFromRun>[0]),
    { job: "d63b", title: "Implement X", workflow: "builder" },
  );
});

test("newestTurnOf picks the newest non-child run", () => {
  const runs = [
    { workflow: "stadeum/canvas/implement", runId: "c1", parentRunId: "t1", status: "success" },
    { workflow: "job", runId: "t1", status: "success" },
    { workflow: "job", runId: "t0", status: "success" },
  ];
  assert.deepEqual(newestTurnOf(runs), { runId: "t1", workflow: "job" });
});

test("jobSummaryParts strips ask and omits PR/captcha/PRD artifacts already shown elsewhere", () => {
  const run = {
    runId: "r1",
    output: { text: "Built the feature.\n\nShould we deploy?", ask: { message: "Should we deploy?" } },
    artifacts: [
      { id: "app1", kind: "app", title: "DevOps", app: { name: "stadeum/devops/app", version: "v26" } },
      { id: "pr1", kind: "pull_request", title: "PR #1", url: "https://github.com/stakwork/strut/pull/1" },
      { id: "cap1", kind: "captcha", title: "Captcha", url: "/jobs/j1/files/captcha.json" },
      { id: "prd1", kind: "prd", title: "Requirements", url: "/jobs/j1/files/prd.json" },
    ],
  } as unknown as Parameters<typeof jobSummaryParts>[0];
  const out = jobSummaryParts(run);
  assert.equal(out.text, "Built the feature.");
  assert.deepEqual(out.artifacts.map((a) => a.id), ["app1"]);
});

test("computeChatHeaderStatus is quiet when all other chats are settled at or before baseline", () => {
  const threads = [
    { session: "s1", title: "Current", lastAt: "2026-12-17T12:00:00Z", running: false, waiting: false },
    { session: "s2", title: "Older chat", lastAt: "2026-12-17T11:00:00Z", running: false, waiting: false },
  ];
  const baselineAt = newestSettledAt(threads);
  const res = computeChatHeaderStatus({
    threads,
    activeSession: "s1",
    seenState: { baselineAt, seen: {} },
  });
  assert.equal(res.changed.length, 0);
  assert.equal(res.attentionCount, 0);
  assert.equal(res.runningCount, 0);
});

test("computeChatHeaderStatus orders needs-reply, finished, running and excludes active session", () => {
  const threads = [
    { session: "active", title: "Open chat", lastAt: "2026-12-17T12:10:00Z", running: true, waiting: false },
    { session: "run1", title: "AWS security posture sync", lastAt: "2026-12-17T12:05:00Z", running: true, waiting: false },
    { session: "done1", title: "Check Cybersecurity app publish", lastAt: "2026-12-17T12:06:00Z", running: false, waiting: false },
    { session: "ask1", title: "X.com CVE ingestion readiness", lastAt: "2026-12-17T12:04:00Z", running: false, waiting: true },
    { session: "seen1", title: "Already viewed", lastAt: "2026-12-17T12:03:00Z", running: false, waiting: false },
  ];
  const res = computeChatHeaderStatus({
    threads,
    activeSession: "active",
    seenState: {
      baselineAt: "2026-12-17T12:00:00Z",
      seen: { seen1: "2026-12-17T12:03:00Z" },
    },
  });
  assert.equal(res.attentionCount, 2);
  assert.equal(res.runningCount, 1);
  assert.deepEqual(
    res.changed.map((c) => [c.session, c.status]),
    [
      ["ask1", "needs-reply"],
      ["done1", "finished"],
      ["run1", "running"],
    ],
  );
});

test("computeChatHeaderStatus includes local running sessions and recentlyFinished transitions", () => {
  const threads = [
    { session: "bg-done", title: "Background done", lastAt: "2026-12-17T11:59:00Z", running: false, waiting: false },
  ];
  const res = computeChatHeaderStatus({
    threads,
    activeSession: "new-chat",
    seenState: { baselineAt: "2026-12-17T12:00:00Z", seen: {} },
    localRunning: new Set(["local-1"]),
    localTitles: new Map([["local-1", "Fresh background prompt"]]),
    recentlyFinished: new Set(["bg-done"]),
  });
  assert.equal(res.attentionCount, 1);
  assert.equal(res.runningCount, 1);
  assert.deepEqual(
    res.changed.map((c) => [c.session, c.title, c.status]),
    [
      ["bg-done", "Background done", "finished"],
      ["local-1", "Fresh background prompt", "running"],
    ],
  );
});

test("pruneSeenThreads keeps the newest entries up to max", () => {
  const pruned = pruneSeenThreads({ a: "2026-12-01T00:00:00Z", b: "2026-12-03T00:00:00Z", c: "2026-12-02T00:00:00Z" }, 2);
  assert.deepEqual(Object.keys(pruned).sort(), ["b", "c"]);
});

test("isNearBottom returns true at or within threshold of bottom and false when scrolled up", () => {
  assert.equal(isNearBottom({ scrollTop: 5614, scrollHeight: 6190, clientHeight: 576 }), true);
  assert.equal(isNearBottom({ scrollTop: 5570, scrollHeight: 6190, clientHeight: 576 }), true);
  assert.equal(isNearBottom({ scrollTop: 5500, scrollHeight: 6190, clientHeight: 576 }), false);
  assert.equal(isNearBottom({ scrollTop: 0, scrollHeight: 400, clientHeight: 576 }), true);
});

test("visibleRunIdsWindow returns only the newest visibleCount turns and reports hiddenCount", () => {
  const ids = Array.from({ length: 20 }, (_, i) => `r${i + 1}`);
  const first = visibleRunIdsWindow(ids, INITIAL_VISIBLE_TURNS);
  assert.equal(INITIAL_VISIBLE_TURNS >= 5 && INITIAL_VISIBLE_TURNS <= 10, true);
  assert.equal(first.runIds.length, INITIAL_VISIBLE_TURNS);
  assert.equal(first.runIds[0], `r${20 - INITIAL_VISIBLE_TURNS + 1}`);
  assert.equal(first.runIds[first.runIds.length - 1], "r20");
  assert.equal(first.hiddenCount, 20 - INITIAL_VISIBLE_TURNS);
  assert.equal(first.hasOlder, true);

  const all = visibleRunIdsWindow(ids, 25);
  assert.deepEqual(all.runIds, ids);
  assert.equal(all.hiddenCount, 0);
  assert.equal(all.hasOlder, false);

  const empty = visibleRunIdsWindow([], INITIAL_VISIBLE_TURNS);
  assert.deepEqual(empty.runIds, []);
  assert.equal(empty.hiddenCount, 0);
  assert.equal(empty.hasOlder, false);
});

test("nextVisibleTurnCount increments by pageSize and clamps to totalCount", () => {
  assert.equal(nextVisibleTurnCount(8, 20, 8), 16);
  assert.equal(nextVisibleTurnCount(16, 20, 8), 20);
  assert.equal(nextVisibleTurnCount(20, 20, 8), 20);
  assert.equal(nextVisibleTurnCount(8, 25), Math.min(25, 8 + OLDER_TURNS_PAGE_SIZE));
});

test("isNearTop returns true when scrollTop is within threshold of top", () => {
  assert.equal(isNearTop({ scrollTop: 0 }), true);
  assert.equal(isNearTop({ scrollTop: 80 }), true);
  assert.equal(isNearTop({ scrollTop: 81 }), false);
  assert.equal(isNearTop({ scrollTop: 50 }, 40), false);
});

test("preservedScrollTop offsets scrollTop by prepended height delta", () => {
  assert.equal(preservedScrollTop({ scrollTop: 30, scrollHeight: 1200 }, { scrollHeight: 2400 }), 1230);
  assert.equal(preservedScrollTop({ scrollTop: 0, scrollHeight: 800 }, { scrollHeight: 800 }), 0);
  assert.equal(preservedScrollTop({ scrollTop: 10, scrollHeight: 1000 }, { scrollHeight: 900 }), 0);
});

test("isTurnInFlight treats active statuses as in-flight and stale/settled statuses as ended", () => {
  for (const status of ["running", "paused", "pending", "queued", "cancelling"] as const) {
    assert.equal(isTurnInFlight({ status }), true, `expected ${status} to be in-flight`);
  }
  for (const status of ["success", "error", "cancelled", "stale"] as const) {
    assert.equal(isTurnInFlight({ status }), false, `expected ${status} to be settled`);
  }
  assert.equal(isTurnInFlight(undefined), false);
  assert.equal(isTurnInFlight(null), false);
});

test("activeRunningRunId checks only the newest turn and ignores stale or older running turns", () => {
  const emptyMap = new Map<string, { status: string }>();

  // Empty thread
  assert.equal(activeRunningRunId({ sent: [], history: [], sentRuns: emptyMap }), null);

  // Older turn stuck running, newest turn succeeded -> composer unlocked
  assert.equal(
    activeRunningRunId({
      sent: [],
      history: [
        { runId: "r1", status: "running" },
        { runId: "r2", status: "success" },
      ],
      sentRuns: emptyMap,
    }),
    null,
  );

  // Newest turn is stale (server restarted) -> composer unlocked
  assert.equal(
    activeRunningRunId({
      sent: [],
      history: [
        { runId: "r1", status: "success" },
        { runId: "r2", status: "stale" },
      ],
      sentRuns: emptyMap,
    }),
    null,
  );

  // Newest history turn is running -> returns its runId
  assert.equal(
    activeRunningRunId({
      sent: [],
      history: [
        { runId: "r1", status: "success" },
        { runId: "r2", status: "running" },
      ],
      sentRuns: emptyMap,
    }),
    "r2",
  );

  // Locally sent turn with runId before first run/get arrives -> in-flight
  assert.equal(
    activeRunningRunId({
      sent: [{ runId: "r3" }],
      history: [{ runId: "r2", status: "success" }],
      sentRuns: emptyMap,
    }),
    "r3",
  );

  // Locally sent turn settled in shared cache -> unlocked immediately even if older history turn looks running
  assert.equal(
    activeRunningRunId({
      sent: [{ runId: "r3" }],
      history: [{ runId: "r2", status: "running" }],
      sentRuns: new Map([["r3", { status: "success" }]]),
    }),
    null,
  );

  // Locally sent turn that became stale -> unlocked
  assert.equal(
    activeRunningRunId({
      sent: [{ runId: "r3" }],
      history: [],
      sentRuns: new Map([["r3", { status: "stale" }]]),
    }),
    null,
  );

  // Failed local send (error) does not lock composer when history is settled
  assert.equal(
    activeRunningRunId({
      sent: [{ error: "network" }],
      history: [{ runId: "r1", status: "success" }],
      sentRuns: emptyMap,
    }),
    null,
  );
});

test("proposalsFromEvents extracts JSON-string tool outputs and merges richer fields for duplicate ids", () => {
  const events = [
    { type: "step.end", path: "job/work#005-knowledge_add_page", ts: "2026-12-17T16:14:47.883Z", output: { proposal: "h5BEi8FWjo4w" } },
    {
      type: "step.end",
      path: "job/work/005-knowledge_add_page",
      stepType: "tool:knowledge_add_page",
      ts: "2026-12-17T16:14:47.910Z",
      output: JSON.stringify({
        proposal: "h5BEi8FWjo4w",
        status: "pending",
        step: "knowledge/add-page",
        title: "Add Concept: SMART Initiatives",
        url: "/proposals/h5BEi8FWjo4w",
      }),
    },
  ];
  const out = proposalsFromEvents(events);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.id, "h5BEi8FWjo4w");
  assert.equal(out[0]!.step, "knowledge/add-page");
  assert.equal(out[0]!.title, "Add Concept: SMART Initiatives");
  assert.equal(out[0]!.url, "/proposals/h5BEi8FWjo4w");
});

test("isConceptProposalStep identifies knowledge/* proposal steps", () => {
  assert.equal(isConceptProposalStep("knowledge/add-page"), true);
  assert.equal(isConceptProposalStep("knowledge/edit-page"), true);
  assert.equal(isConceptProposalStep("knowledge/write-pages"), true);
  assert.equal(isConceptProposalStep("package/commit"), false);
  assert.equal(isConceptProposalStep(undefined), false);
});

test("stripAppSessionPrefix normalizes app-prefixed session ids", () => {
  assert.equal(stripAppSessionPrefix("app/stadeum/canvas/canvas-abc-123"), "canvas-abc-123");
  assert.equal(stripAppSessionPrefix("canvas-abc-123"), "canvas-abc-123");
  assert.equal(stripAppSessionPrefix(undefined), "");
});

test("proposalsForSession matches session with or without app prefix, drops replaced, sorts oldest first", () => {
  const list = [
    { id: "p2", step: "knowledge/add-page", title: "Second", status: "pending" as const, url: "/proposals/p2", createdAt: "2026-12-21T20:00:00Z", session: "app/stadeum/canvas/canvas-1" },
    { id: "p1", step: "knowledge/edit-page", title: "First", status: "pending" as const, url: "/proposals/p1", createdAt: "2026-12-21T19:00:00Z", session: "canvas-1" },
    { id: "p3", step: "knowledge/add-page", title: "Replaced", status: "rejected" as const, url: "/proposals/p3", createdAt: "2026-12-21T19:30:00Z", session: "canvas-1", replacedBy: "p2" },
    { id: "p4", step: "knowledge/add-page", title: "Other chat", status: "pending" as const, url: "/proposals/p4", createdAt: "2026-12-21T19:45:00Z", session: "canvas-2" },
  ];
  const out = proposalsForSession(list, "canvas-1");
  assert.deepEqual(out.map((p) => p.id), ["p1", "p2"]);
});

test("assignSessionProposalsToTurns matches proposals to turns by timestamp", () => {
  const runs = [
    { runId: "r1", startedAt: "2026-12-21T19:00:00Z" },
    { runId: "r2", startedAt: "2026-12-21T19:05:00Z" },
  ];
  const proposals = [
    { id: "p-early", step: "knowledge/add-page", title: "Earlier", status: "pending" as const, url: "/proposals/p-early", createdAt: "2026-12-21T18:50:00Z" },
    { id: "p-turn1", step: "knowledge/add-page", title: "Turn 1", status: "pending" as const, url: "/proposals/p-turn1", createdAt: "2026-12-21T19:00:15Z" },
    { id: "p-turn2", step: "knowledge/edit-page", title: "Turn 2", status: "pending" as const, url: "/proposals/p-turn2", createdAt: "2026-12-21T19:05:30Z" },
  ];
  const { byRunId, unmatched } = assignSessionProposalsToTurns(proposals, runs);
  assert.deepEqual((byRunId.get("r1") ?? []).map((p) => p.id), ["p-turn1"]);
  assert.deepEqual((byRunId.get("r2") ?? []).map((p) => p.id), ["p-turn2"]);
  assert.deepEqual(unmatched.map((p) => p.id), ["p-early"]);
});

test("isFirstPartyDecideError recognizes Strut first-party proposal/decide refusal", () => {
  assert.equal(isFirstPartyDecideError("proposal/decide is a person's decision: it runs only as strut's own app's call"), true);
  assert.equal(isFirstPartyDecideError("Network timeout"), false);
});

test("normalizeJamieAppArtifact repairs bare jamie app artifacts to strut/jamie", () => {
  const broken = { id: "a1", kind: "app", title: "Jamie", summary: "Open Jamie", app: { name: "jamie" }, error: "This app is not published here." };
  const fixed = normalizeJamieAppArtifact(broken as any);
  assert.equal(fixed.app?.name, "strut/jamie");
  assert.equal(fixed.error, undefined);

  const other = { id: "a2", kind: "app", title: "Other", app: { name: "peel/foo" } };
  assert.equal(normalizeJamieAppArtifact(other as any), other);
});



