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
  attachmentsFromRun,
  extractAsk,
  implementRunsOf,
  implementedJobFromRun,
  jobSummaryParts,
  mergeProposals,
  newestTurnOf,
  proposalsFromEvents,
  proposalsFromJobUpdates,
  turnRunsFor,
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
