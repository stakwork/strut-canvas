import { test } from "node:test";
import assert from "node:assert/strict";
import { breadcrumbsForCard, countCardWork, showBuildSummary, statusTone, tabsForCard } from "./details.ts";

test("statusTone prioritizes blocked over done/in_progress", () => {
  assert.equal(statusTone("done", false), "done");
  assert.equal(statusTone("in_progress", false), "prog");
  assert.equal(statusTone("not_started", false), "idle");
  assert.equal(statusTone("done", true), "block");
  assert.equal(statusTone("blocked", false), "block");
});

test("countCardWork totals chats, jobs, PRs, artifacts, and other links without double-counting job links", () => {
  const counts = countCardWork(
    {
      started: true,
      state: "active",
      line: "1 open PR",
      prs: [{ url: "https://github.com/org/repo/pull/1", state: "open", failing: [] }],
      artifacts: [{ job: "j1", id: "a1", title: "Spec", url: "/jobs/j1/files/a1" }],
    } as never,
    [{ job: "j1", title: "Build it", state: "running" } as never],
    [
      { kind: "chat", session: "canvas-1", title: "Chat 1" } as never,
      { kind: "job", id: "j1", title: "Build it" } as never,
      { kind: "doc", title: "Runbook", url: "https://example.com" } as never,
    ],
  );
  assert.deepEqual(counts, { chats: 1, jobs: 1, prs: 1, artifacts: 1, other: 1, total: 5 });
});

test("showBuildSummary hides empty 'No pull requests yet' when started with zero PRs", () => {
  assert.equal(showBuildSummary(undefined), false);
  assert.equal(showBuildSummary({ started: true, state: "active", line: "No pull requests yet", prs: [], artifacts: [] } as never), false);
  assert.equal(showBuildSummary({ started: true, state: "blocked", line: "Failing checks", prs: [], artifacts: [] } as never), true);
  assert.equal(showBuildSummary({ started: true, state: "active", line: "1 open PR", prs: [{} as never], artifacts: [] } as never), true);
});

test("tabsForCard adapts labels and counts for Feature, Milestone, and Initiative", () => {
  const plan = {
    deps: { f1: ["f0"] },
    blocks: { f1: ["f2", "f3"] },
    kids: { i1: ["m1", "m2"], m1: ["f0", "f1"] },
  };
  assert.deepEqual(tabsForCard({ id: "f1", role: "work" }, plan, 2), [
    { id: "overview", label: "Overview" },
    { id: "work", label: "Work", count: 2 },
    { id: "deps", label: "Dependencies", count: 3 },
  ]);
  assert.deepEqual(tabsForCard({ id: "m1", role: "group" }, plan, 1), [
    { id: "overview", label: "Overview" },
    { id: "children", label: "Features", count: 2 },
    { id: "work", label: "Work", count: 1 },
  ]);
  assert.deepEqual(tabsForCard({ id: "i1", role: "goal" }, plan, 0), [
    { id: "overview", label: "Overview" },
    { id: "children", label: "Milestones", count: 2 },
    { id: "work", label: "Work", count: 0 },
  ]);
});

test("breadcrumbsForCard builds initiative / milestone trail without duplicating self or parent", () => {
  const plan = {
    cards: {
      i1: { title: "Infosec & Security" } as never,
      m1: { title: "Migrate private infra" } as never,
      f1: { title: "GitHub integration" } as never,
    },
    parent: { m1: "i1", f1: "m1" },
  };
  assert.deepEqual(breadcrumbsForCard({ id: "f1" }, plan, "i1"), [
    { id: "i1", title: "Infosec & Security", kind: "initiative" },
    { id: "m1", title: "Migrate private infra", kind: "milestone" },
  ]);
  assert.deepEqual(breadcrumbsForCard({ id: "m1" }, plan, "i1"), [
    { id: "i1", title: "Infosec & Security", kind: "initiative" },
  ]);
  assert.deepEqual(breadcrumbsForCard({ id: "i1" }, plan, "i1"), []);
});
