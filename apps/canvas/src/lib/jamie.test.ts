import assert from "node:assert/strict";
import test from "node:test";
import { attachmentsFromRun, extractAsk, mergeProposals, proposalsFromEvents, proposalsFromJobUpdates, turnRunsFor } from "./jamie";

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
