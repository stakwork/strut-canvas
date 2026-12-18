import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, type RawNode } from "./plan.ts";
import { buildWhy } from "./why.ts";
import { buildBrainstorms } from "./brainstorm.ts";
import { patchBrainstorms, patchPlan, patchWhy } from "./optimistic.ts";

const node = (ref_id: string, properties: Record<string, unknown> = {}): RawNode => ({ ref_id, name: String(properties["name"] ?? ref_id), properties });
const plan = buildPlan(
  { goal: [node("g", { name: "Goal", status: "planned" })], group: [node("m", { name: "M1", status: "planned", sequence: 1 })], work: [node("f", { name: "F1", status: "planned" })] },
  [
    { source: "g", target: "m", edge_type: "HAS_MILESTONE" },
    { source: "m", target: "f", edge_type: "HAS_FEATURE" },
  ],
);

test("a rename, a status and the blocked flag show on the card at once", () => {
  assert.equal(patchPlan(plan, { op: "edit", ref_id: "m", field: "name", value: "Renamed" })!.cards["m"]!.title, "Renamed");
  const active = patchPlan(plan, { op: "set_status", ref_id: "f", value: "active" })!;
  assert.equal(active.cards["f"]!.state, "prog");
  assert.equal(active.cards["f"]!.status, "active");
  const blocked = patchPlan(active, { op: "set_status", ref_id: "f", value: "BLOCKED", reason: "waiting on design" })!;
  assert.equal(blocked.cards["f"]!.state, "block");
  assert.equal(blocked.cards["f"]!.props["blocked_reason"], "waiting on design");
  assert.equal(patchPlan(blocked, { op: "set_status", ref_id: "f", value: "active" })!.cards["f"]!.state, "prog");
});

test("a removed card goes with everything under it", () => {
  const p = patchPlan(plan, { op: "remove", ref_id: "m" })!;
  assert.deepEqual(Object.keys(p.cards), ["g"]);
  assert.deepEqual(p.kids["g"], []);
  assert.equal(patchPlan(plan, { op: "remove", ref_id: "g" })!.goals.length, 0);
});

test("an act the plan does not draw changes nothing", () => {
  assert.equal(patchPlan(plan, { op: "accept", ref_id: "f" }), null);
  assert.equal(patchPlan(plan, { op: "edit", ref_id: "nope", field: "name", value: "x" }), null);
});

test("optimistic feature sequence, add_dep (with cycle guard), and remove_dep update the plan at once", () => {
  const p2 = buildPlan(
    {
      goal: [node("g", { name: "Goal", status: "active" })],
      group: [node("m", { name: "M1", status: "active", sequence: 1 })],
      work: [node("f1", { name: "F1", status: "planned" }), node("f2", { name: "F2", status: "planned" })],
    },
    [
      { source: "g", target: "m", edge_type: "HAS_MILESTONE" },
      { source: "m", target: "f1", edge_type: "HAS_FEATURE" },
      { source: "m", target: "f2", edge_type: "HAS_FEATURE" },
    ],
  );
  const seqSet = patchPlan(p2, { op: "edit", ref_id: "f2", field: "sequence", value: "1" })!;
  assert.equal(seqSet.cards["f2"]!.seq, 1);
  assert.equal(seqSet.cards["f2"]!.props["sequence"], 1);
  assert.deepEqual(seqSet.kids["m"], ["f2", "f1"]);

  const seqCleared = patchPlan(seqSet, { op: "edit", ref_id: "f2", field: "sequence", value: "" })!;
  assert.equal(seqCleared.cards["f2"]!.props["sequence"], undefined);
  assert.equal(seqCleared.cards["f2"]!.seq, Number.MAX_SAFE_INTEGER);

  const withDep = patchPlan(p2, { op: "add_dep", ref_id: "f2", target: "f1" })!;
  assert.deepEqual(withDep.deps["f2"], ["f1"]);
  assert.deepEqual(withDep.blocks["f1"], ["f2"]);
  // Cycle rejected optimistically
  assert.equal(patchPlan(withDep, { op: "add_dep", ref_id: "f1", target: "f2" }), null);
  // Remove clears both maps
  const withoutDep = patchPlan(withDep, { op: "remove_dep", ref_id: "f2", target: "f1" })!;
  assert.equal(withoutDep.deps["f2"], undefined);
  assert.equal(withoutDep.blocks["f1"], undefined);
});

test("optimistic move_feature reparents a feature to another milestone", () => {
  const multi = buildPlan(
    {
      goal: [node("g", { name: "Ship", status: "active" })],
      group: [node("m1", { name: "M1", sequence: 1, status: "active" }), node("m2", { name: "M2", sequence: 2, status: "planned" })],
      work: [node("f1", { name: "First", status: "planned" })],
    },
    [
      { source: "g", target: "m1", edge_type: "HAS_MILESTONE" },
      { source: "g", target: "m2", edge_type: "HAS_MILESTONE" },
      { source: "m1", target: "f1", edge_type: "HAS_FEATURE" },
    ],
  );
  const moved = patchPlan(multi, { op: "move_feature", ref_id: "f1", target: "m2" })!;
  assert.equal(moved.parent["f1"], "m2");
  assert.deepEqual(moved.kids["m1"], []);
  assert.deepEqual(moved.kids["m2"], ["f1"]);
  // Moving to the same milestone is a no-op
  assert.equal(patchPlan(moved, { op: "move_feature", ref_id: "f1", target: "m2" }), null);
});

const why = buildWhy(
  { briefs: [node("b", { text: "Why" })], stories: [node("s", { text: "A story" })], requirements: [node("r1", { text: "One" }), node("r2", { text: "Two", status: "accepted" })] },
  [
    { source: "g", target: "b", edge_type: "HAS_BRIEF" },
    { source: "g", target: "s", edge_type: "HAS_STORY" },
    { source: "s", target: "r1", edge_type: "HAS_REQUIREMENT" },
    { source: "s", target: "r2", edge_type: "HAS_REQUIREMENT" },
    { source: "f", target: "r1", edge_type: "SATISFIES" },
  ],
  plan,
);

test("a requirement accepted, dropped or undecided shows at once", () => {
  assert.equal(patchWhy(why, { op: "accept", ref_id: "r1" })!.requirements["r1"]!.status, "accepted");
  assert.equal(patchWhy(why, { op: "drop", ref_id: "r1" })!.requirements["r1"]!.status, "dropped");
  assert.equal(patchWhy(why, { op: "reset", ref_id: "r2" })!.requirements["r2"]!.status, "proposed");
});

test("words on the why sheet change at once, the brief's too", () => {
  assert.equal(patchWhy(why, { op: "edit", ref_id: "s", field: "text", value: "New" })!.stories["s"]!.text, "New");
  assert.equal(patchWhy(why, { op: "edit", ref_id: "b", field: "text", value: "Because" })!.brief["g"], "Because");
});

test("a removed story takes its requirements with it", () => {
  const w = patchWhy(why, { op: "remove", ref_id: "s" })!;
  assert.deepEqual(w.byGoal["g"], []);
  assert.equal(w.requirements["r1"], undefined);
  assert.deepEqual(w.serves["f"], []);
});

const b = buildBrainstorms(
  [node("q", { text: "Which?" }), node("fq", { text: "Then?" })],
  [node("o1", { text: "A" }), node("o2", { text: "B" }), node("o3", { text: "C" })],
  [
    { source: "q", target: "g", edge_type: "ABOUT" },
    { source: "q", target: "o1", edge_type: "PARENT_OF" },
    { source: "q", target: "o2", edge_type: "PARENT_OF" },
    { source: "o2", target: "fq", edge_type: "PARENT_OF" },
    { source: "fq", target: "o3", edge_type: "PARENT_OF" },
  ],
  plan,
);

test("choosing an option decides its question and passes over the others; un-choosing opens them again", () => {
  const chosen = patchBrainstorms(b, { op: "choose", ref_id: "o1" })!;
  assert.equal(chosen.choices["o1"]!.state, "chosen");
  assert.equal(chosen.choices["o2"]!.state, "rejected");
  assert.equal(chosen.asks["q"]!.open, false);
  const back = patchBrainstorms(chosen, { op: "unchoose", ref_id: "o1" })!;
  assert.equal(back.choices["o1"]!.state, "open");
  assert.equal(back.choices["o2"]!.state, "open");
  assert.equal(back.asks["q"]!.open, true);
});

test("a removed option goes with the questions it leads to", () => {
  const r = patchBrainstorms(b, { op: "remove", ref_id: "o2" })!;
  assert.deepEqual(r.asks["q"]!.options, ["o1"]);
  assert.equal(r.asks["fq"], undefined);
  assert.equal(r.choices["o3"], undefined);
  assert.deepEqual(patchBrainstorms(b, { op: "remove", ref_id: "q" })!.byCard["g"], []);
});

test("minimizing an option marks it minimized with actor, reviving clears it, and choosing revives it", () => {
  const min = patchBrainstorms(b, { op: "minimize", ref_id: "o2" })!;
  assert.equal(min.choices["o2"]!.minimized, true);
  assert.equal(min.choices["o2"]!.minimizedBy, "You");
  assert.ok(typeof min.choices["o2"]!.minimizedAt === "number");
  assert.equal(min.choices["o2"]!.state, "open");

  const rev = patchBrainstorms(min, { op: "revive", ref_id: "o2" })!;
  assert.equal(rev.choices["o2"]!.minimized, false);
  assert.equal(rev.choices["o2"]!.minimizedBy, null);
  assert.equal(rev.choices["o2"]!.minimizedAt, null);

  // Choosing a minimized option clears minimized
  const chosenFromMin = patchBrainstorms(min, { op: "choose", ref_id: "o2" })!;
  assert.equal(chosenFromMin.choices["o2"]!.state, "chosen");
  assert.equal(chosenFromMin.choices["o2"]!.minimized, false);
  assert.equal(chosenFromMin.choices["o2"]!.minimizedBy, null);

  // Cannot minimize a chosen option
  assert.equal(patchBrainstorms(chosenFromMin, { op: "minimize", ref_id: "o2" }), null);
});
