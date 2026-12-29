import test from "node:test";
import assert from "node:assert/strict";
import { activeGoalIdsFor, collectWorkingCards } from "./activeJobs.ts";
import type { Plan } from "./plan.ts";

const makePlan = (): Plan => ({
  goals: ["g1", "g2"],
  cards: {
    g1: { id: "g1", role: "goal", title: "Goal 1", status: "active", state: "prog", props: {} },
    m1: { id: "m1", role: "group", title: "M1", status: "active", state: "prog", props: {} },
    f1: { id: "f1", role: "work", title: "F1", status: "active", state: "prog", props: {} },
    g2: { id: "g2", role: "goal", title: "Goal 2", status: "planned", state: "idle", props: {} },
  },
  kids: { g1: ["m1"], m1: ["f1"], f1: [], g2: [] },
  parent: { m1: "g1", f1: "m1" },
  deps: {},
});

test("collectWorkingCards combines work jobs, running chats, live job about links, and brainstorm jobs", () => {
  const result = collectWorkingCards({
    work: {
      jobs_by_ref: {
        f1: [
          { job: "j-done", title: "Old job", state: "done" },
          { job: "j-run", title: "Running feature job", state: "running" },
        ],
      },
      links: {
        m1: [{ kind: "chat", state: "running", job: "j-chat", title: "Active chat" }],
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
  assert.deepEqual(result.get("f1"), { job: "j-run", title: "Running feature job", kind: "job" });
  assert.deepEqual(result.get("m1"), { job: "j-chat", title: "Active chat", kind: "chat" });
  assert.deepEqual(result.get("g2"), { job: "j-live", title: "Live initiative job", kind: "job" });
  assert.deepEqual(result.get("g1"), { job: "j-bs", title: "Brainstorm job", kind: "job" });
});

test("collectWorkingCards picks up live jobs linked via about even when work is undefined (Home / Schematic views)", () => {
  const result = collectWorkingCards({
    live: [{ job: "j-1", title: "Training run", about: ["g1", "f1"] }],
  });
  assert.equal(result.has("g1"), true);
  assert.equal(result.has("f1"), true);
  assert.equal(result.has("g2"), false);
});

test("activeGoalIdsFor rolls up milestone and feature working IDs to their owning initiative", () => {
  const plan = makePlan();
  const goals = activeGoalIdsFor(plan, new Set(["f1", "g2"]));
  assert.deepEqual([...goals].sort(), ["g1", "g2"]);
});
