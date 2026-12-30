import test from "node:test";
import assert from "node:assert/strict";
import { activeGoalIdsFor, collectWorkingCards } from "./activeJobs.ts";
import type { Plan } from "./plan.ts";

const makePlan = (): Plan => ({
  goals: ["g1", "g2"],
  cards: {
    g1: { id: "g1", role: "goal", title: "Train a Strut Model with Thinking Machines", status: "active", state: "prog", props: {} },
    m3: { id: "m3", role: "group", title: "Serve first checkpoint and test live inside Strut", status: "active", state: "prog", props: {} },
    f3a: { id: "f3a", role: "work", title: "Strut model provider registration and routing support", status: "active", state: "prog", props: {} },
    f3b: { id: "f3b", role: "work", title: "Tinker Serving deployment for trained LoRA checkpoints", status: "active", state: "prog", props: {} },
    m4: { id: "m4", role: "group", title: "Expand dataset to verified multi-turn Strut work runs", status: "active", state: "prog", props: {} },
    f4a: { id: "f4a", role: "work", title: "Expanded Strut work-run benchmark and frontier scorecard", status: "active", state: "prog", props: {} },
    f4b: { id: "f4b", role: "work", title: "Multi-turn job trace slicer and verified-outcome filter", status: "active", state: "prog", props: {} },
    f4c: { id: "f4c", role: "work", title: "Iterative SFT re-training on sliced multi-turn job runs", status: "planned", state: "idle", props: {} },
    m5: { id: "m5", role: "group", title: "Train with verifiable RL rewards and roll out", status: "active", state: "prog", props: {} },
    f5a: { id: "f5a", role: "work", title: "Strut verifiable-reward RL environment for Tinker Cookbook", status: "active", state: "prog", props: {} },
    g2: { id: "g2", role: "goal", title: "Goal 2", status: "planned", state: "idle", props: {} },
  },
  kids: {
    g1: ["m3", "m4", "m5"],
    m3: ["f3a", "f3b"],
    m4: ["f4a", "f4b", "f4c"],
    m5: ["f5a"],
    g2: [],
  },
  parent: {
    m3: "g1",
    m4: "g1",
    m5: "g1",
    f3a: "m3",
    f3b: "m3",
    f4a: "m4",
    f4b: "m4",
    f4c: "m4",
    f5a: "m5",
  },
  deps: {
    f4c: ["f3b"],
  },
});

test("collectWorkingCards combines work jobs, running chats, live job about links, and brainstorm jobs", () => {
  const result = collectWorkingCards({
    work: {
      jobs_by_ref: {
        f3a: [
          { job: "j-done", title: "Old job", state: "done" },
          { job: "j-run", title: "Running feature job", state: "running" },
        ],
      },
      links: {
        m3: [{ kind: "chat", state: "running", job: "j-chat", title: "Active chat" }],
      },
    },
    live: [
      { job: "j-live", title: "Live initiative job", about: ["g2"] },
      { job: "j-bs", title: "Brainstorm job" },
    ],
    brainstormJobs: {
      g1: ["j-bs"],
    },
  });

  assert.equal(result.size, 4);
  assert.deepEqual(result.get("f3a"), { job: "j-run", title: "Running feature job", kind: "job" });
  assert.deepEqual(result.get("m3"), { job: "j-chat", title: "Active chat", kind: "chat" });
  assert.deepEqual(result.get("g2"), { job: "j-live", title: "Live initiative job", kind: "job" });
  assert.deepEqual(result.get("g1"), { job: "j-bs", title: "Brainstorm job", kind: "job" });
});

test("collectWorkingCards matches initiative-linked running jobs to their features and rolls up to parent milestone", () => {
  const plan = makePlan();
  const result = collectWorkingCards({
    plan,
    live: [
      {
        job: "j-data",
        title: "Cycle 2 Data Prep: Multi-Turn Job Slicer, Verified Filter and Benchmark",
        about: ["g1"],
      },
    ],
  });

  assert.equal(result.has("g1"), true);
  assert.equal(result.has("m4"), true);
  assert.equal(result.has("f4a"), true);
  assert.equal(result.has("f4b"), true);
  assert.equal(result.has("f4c"), false);
  assert.equal(result.has("m3"), false);
  assert.equal(result.has("f3a"), false);
  assert.equal(result.has("m5"), false);
  assert.equal(result.has("f5a"), false);
});

test("collectWorkingCards handles multiple parallel running jobs on one initiative", () => {
  const plan = makePlan();
  const result = collectWorkingCards({
    plan,
    live: [
      { job: "j-serve", title: "Add Thinking Machines Tinker Serving model provider to Strut", about: ["g1"] },
      { job: "j-rl", title: "Build Strut Workflow Builder RLVR Environment for Tinker Cookbook", about: ["g1"] },
    ],
  });

  assert.equal(result.has("f3a"), true);
  assert.equal(result.has("f3b"), true);
  assert.equal(result.has("m3"), true);
  assert.equal(result.has("f5a"), true);
  assert.equal(result.has("m5"), true);
  assert.equal(result.has("m4"), false);
});

test("collectWorkingCards does not light up features for a generic initiative-title job", () => {
  const plan = makePlan();
  const result = collectWorkingCards({
    plan,
    live: [{ job: "j-gen", title: "Train a Strut Model with Thinking Machines", about: ["g1"] }],
  });

  assert.equal(result.has("g1"), true);
  assert.equal(result.size, 1);
});

test("collectWorkingCards does not light up done or dropped cards from linked chats", () => {
  const plan = makePlan();
  plan.cards["f3a"] = { ...plan.cards["f3a"]!, status: "done", state: "done" };
  plan.cards["f3b"] = { ...plan.cards["f3b"]!, status: "dropped", state: "idle" };

  const result = collectWorkingCards({
    plan,
    work: {
      jobs_by_ref: {
        f3a: [{ job: "j-done", title: "Finished feature job", state: "done" }],
      },
      links: {
        f3a: [{ kind: "chat", state: "running", job: "j-other", title: "Shared initiative chat" }],
        f3b: [{ kind: "chat", state: "running", job: "j-other", title: "Shared initiative chat" }],
        m3: [{ kind: "chat", state: "running", job: "j-other", title: "Active chat" }],
      },
    },
  });

  assert.equal(result.has("f3a"), false);
  assert.equal(result.has("f3b"), false);
  assert.equal(result.has("m3"), true);
});

test("activeGoalIdsFor rolls up milestone and feature working IDs to their owning initiative", () => {
  const plan = makePlan();
  const goals = activeGoalIdsFor(plan, new Set(["f4b", "g2"]));
  assert.deepEqual([...goals].sort(), ["g1", "g2"]);
});
