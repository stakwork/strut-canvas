import test from "node:test";
import assert from "node:assert/strict";
import { buildPlan, PLAN, type Plan } from "./plan";
import type { Brainstorms } from "./brainstorm";
import {
  buildContextMenuSpec,
  currentStatusChoice,
  featureCreateDefaults,
  resolveContextTarget,
} from "./contextMenu";

function samplePlan(): Plan {
  return buildPlan(
    {
      goal: [
        { ref_id: "i1", name: "Checkout Redesign", properties: { status: "active" } },
        { ref_id: "i2", name: "Empty Initiative", properties: { status: "planned" } },
      ],
      group: [
        { ref_id: "m1", name: "Foundation", properties: { sequence: 1, status: "active" } },
        { ref_id: "m2", name: "Polish", properties: { sequence: 2, status: "planned" } },
      ],
      work: [
        { ref_id: "f1", name: "Payment form", properties: { status: "active", sequence: 2 } },
        { ref_id: "f2", name: "Receipt email", properties: { status: "planned", blocked: true } },
      ],
    },
    [
      { source: "i1", target: "m1", edge_type: "HAS_MILESTONE" },
      { source: "i1", target: "m2", edge_type: "HAS_MILESTONE" },
      { source: "m1", target: "f1", edge_type: "HAS_FEATURE" },
      { source: "m2", target: "f2", edge_type: "HAS_FEATURE" },
    ],
    PLAN,
  );
}

function sampleBrainstorms(): Brainstorms {
  return {
    asks: {
      q1: {
        id: "q1",
        text: "Should we support Apple Pay?",
        about: "f1",
        root: true,
        open: true,
        hand: false,
        by: "person",
        author: { name: "Tom", kind: "person" },
        job: null,
        at: 1,
        follows: false,
        label: "",
        options: [],
        subs: [],
        outcome: null,
        outcomeNote: "",
        outcomeAt: null,
        anchorHint: null,
        produced: [],
      },
    },
    choices: {},
    byCard: { f1: ["q1"] },
    producedBy: {},
  };
}

const idsOf = (spec: ReturnType<typeof buildContextMenuSpec>) => spec.sections.flat().map((i) => i.id);

test("home background right-click only offers Add initiative", () => {
  const plan = samplePlan();
  const target = resolveContextTarget({ plan, brainstorms: sampleBrainstorms(), clickedId: null, goalId: null });
  assert.deepEqual(target, { kind: "home-bg" });
  const spec = buildContextMenuSpec(target!, { plan, goalId: null });
  assert.deepEqual(idsOf(spec), ["add-initiative"]);
});

test("initiative background right-click omits Add initiative and shows Start brainstorm, Add milestone, Add feature (when milestones exist), and Jamie actions", () => {
  const plan = samplePlan();
  const withMs = resolveContextTarget({ plan, brainstorms: sampleBrainstorms(), clickedId: null, goalId: "i1" });
  assert.equal(withMs?.kind, "initiative-bg");
  const specWith = buildContextMenuSpec(withMs!, { plan, goalId: "i1" });
  assert.deepEqual(idsOf(specWith), ["start-brainstorm", "add-milestone", "add-feature", "brainstorm-jamie", "ask-jamie"]);
  assert.ok(!idsOf(specWith).includes("add-initiative"));

  const withoutMs = resolveContextTarget({ plan, brainstorms: sampleBrainstorms(), clickedId: null, goalId: "i2" });
  assert.equal(withoutMs?.kind, "initiative-bg");
  const specWithout = buildContextMenuSpec(withoutMs!, { plan, goalId: "i2" });
  assert.deepEqual(idsOf(specWithout), ["start-brainstorm", "add-milestone", "brainstorm-jamie", "ask-jamie"]);
});

test("feature right-click includes Start brainstorm, dependent, prerequisite, status, move (when other milestones exist), implement, Jamie, delete", () => {
  const plan = samplePlan();
  const target = resolveContextTarget({ plan, brainstorms: sampleBrainstorms(), clickedId: "f1", goalId: "i1" });
  assert.equal(target?.kind, "feature");
  const spec = buildContextMenuSpec(target!, { plan, goalId: "i1" });
  assert.deepEqual(idsOf(spec), [
    "start-brainstorm",
    "add-dependent-feature",
    "add-prerequisite-feature",
    "change-status",
    "move-milestone",
    "implement-jamie",
    "brainstorm-jamie",
    "ask-jamie",
    "delete",
  ]);
  assert.deepEqual(
    spec.otherMilestones.map((m) => m.id),
    ["m2"],
  );
  assert.equal(currentStatusChoice(plan.cards["f1"]!), "active");
  assert.equal(currentStatusChoice(plan.cards["f2"]!), "BLOCKED");
});

test("feature right-click hides Move to another milestone when the initiative has only one milestone", () => {
  const plan = buildPlan(
    {
      goal: [{ ref_id: "i1", name: "Solo", properties: { status: "active" } }],
      group: [{ ref_id: "m1", name: "Only", properties: { sequence: 1, status: "active" } }],
      work: [{ ref_id: "f1", name: "Task", properties: { status: "planned" } }],
    },
    [
      { source: "i1", target: "m1", edge_type: "HAS_MILESTONE" },
      { source: "m1", target: "f1", edge_type: "HAS_FEATURE" },
    ],
    PLAN,
  );
  const target = resolveContextTarget({ plan, clickedId: "f1", goalId: "i1" });
  const spec = buildContextMenuSpec(target!, { plan, goalId: "i1" });
  assert.ok(!idsOf(spec).includes("move-milestone"));
});

test("milestone right-click includes Start brainstorm, Add feature, Add next milestone, Change status, Jamie, Delete", () => {
  const plan = samplePlan();
  const target = resolveContextTarget({ plan, clickedId: "m1", goalId: "i1" });
  assert.equal(target?.kind, "milestone");
  const spec = buildContextMenuSpec(target!, { plan, goalId: "i1" });
  assert.deepEqual(idsOf(spec), [
    "start-brainstorm",
    "add-feature",
    "add-next-milestone",
    "change-status",
    "brainstorm-jamie",
    "ask-jamie",
    "delete",
  ]);
});

test("initiative right-click shows Open its map only on the home map, plus Start brainstorm, Add milestone, status, Jamie, Delete", () => {
  const plan = samplePlan();
  const target = resolveContextTarget({ plan, clickedId: "i1", goalId: null });
  assert.equal(target?.kind, "initiative");
  const onHome = buildContextMenuSpec(target!, { plan, goalId: null });
  assert.deepEqual(idsOf(onHome), [
    "open-map",
    "start-brainstorm",
    "add-milestone",
    "change-status",
    "brainstorm-jamie",
    "ask-jamie",
    "delete",
  ]);

  const insideMap = buildContextMenuSpec(target!, { plan, goalId: "i1" });
  assert.deepEqual(idsOf(insideMap), [
    "start-brainstorm",
    "add-milestone",
    "change-status",
    "brainstorm-jamie",
    "ask-jamie",
    "delete",
  ]);
});

test("question right-click includes Open brainstorm, Add option, Work through it with Jamie, and Delete", () => {
  const plan = samplePlan();
  const target = resolveContextTarget({ plan, brainstorms: sampleBrainstorms(), clickedId: "q1", goalId: "i1" });
  assert.equal(target?.kind, "question");
  const spec = buildContextMenuSpec(target!, { plan, goalId: "i1" });
  assert.deepEqual(idsOf(spec), ["open-brainstorm-pill", "add-option", "work-through-jamie", "delete"]);
});

test("pencil (proposed) cards return null from resolveContextTarget", () => {
  const plan = samplePlan();
  plan.cards["p1"] = {
    ...plan.cards["f1"]!,
    id: "p1",
    pencil: { proposalId: "prop-1", title: "Proposed feature" },
  };
  const target = resolveContextTarget({ plan, clickedId: "p1", goalId: "i1" });
  assert.equal(target, null);
});

test("featureCreateDefaults defaults milestone and step for dependent and prerequisite feature links", () => {
  const plan = samplePlan();
  const milestones = [plan.cards["m1"]!, plan.cards["m2"]!];

  const dep = featureCreateDefaults(plan, milestones, {
    depLink: { kind: "dependent", featureId: "f1", featureTitle: "Payment form" },
  });
  assert.deepEqual(dep, { milestoneId: "m1", sequence: "3" });

  const prereq = featureCreateDefaults(plan, milestones, {
    depLink: { kind: "prerequisite", featureId: "f1", featureTitle: "Payment form" },
  });
  assert.deepEqual(prereq, { milestoneId: "m1", sequence: "1" });

  const unsequenced = featureCreateDefaults(plan, milestones, {
    depLink: { kind: "dependent", featureId: "f2", featureTitle: "Receipt email" },
  });
  assert.deepEqual(unsequenced, { milestoneId: "m2", sequence: "" });
});
