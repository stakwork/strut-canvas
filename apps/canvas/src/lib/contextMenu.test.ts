import test from "node:test";
import assert from "node:assert/strict";
import { buildPlan, PLAN, type Plan } from "./plan";
import type { Brainstorms } from "./brainstorm";
import { buildWhy, WHY, type Why } from "./why";
import {
  buildContextMenuSpec,
  currentStatusChoice,
  featureCreateDefaults,
  hasActiveRequirements,
  jamieBrainstormDisabledReason,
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
        dismissed: false,
        dismissedBy: null,
        dismissedAt: null,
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

test("initiative background right-click omits Add initiative and shows Add claim, Start brainstorm, Add milestone, Add feature (when milestones exist), and Jamie actions", () => {
  const plan = samplePlan();
  const withMs = resolveContextTarget({ plan, brainstorms: sampleBrainstorms(), clickedId: null, goalId: "i1" });
  assert.equal(withMs?.kind, "initiative-bg");
  const specWith = buildContextMenuSpec(withMs!, { plan, goalId: "i1" });
  assert.deepEqual(idsOf(specWith), ["add-claim", "start-brainstorm", "add-milestone", "add-parallel-track", "add-feature", "brainstorm-jamie", "ask-jamie"]);
  assert.ok(!idsOf(specWith).includes("add-initiative"));

  const withoutMs = resolveContextTarget({ plan, brainstorms: sampleBrainstorms(), clickedId: null, goalId: "i2" });
  assert.equal(withoutMs?.kind, "initiative-bg");
  const specWithout = buildContextMenuSpec(withoutMs!, { plan, goalId: "i2" });
  assert.deepEqual(idsOf(specWithout), ["add-claim", "start-brainstorm", "add-milestone", "add-parallel-track", "brainstorm-jamie", "ask-jamie"]);
});

test("feature right-click includes Start brainstorm, Add linked claim, dependent, prerequisite, status, move (when other milestones exist), implement, Jamie, delete", () => {
  const plan = samplePlan();
  const target = resolveContextTarget({ plan, brainstorms: sampleBrainstorms(), clickedId: "f1", goalId: "i1" });
  assert.equal(target?.kind, "feature");
  const spec = buildContextMenuSpec(target!, { plan, goalId: "i1" });
  assert.deepEqual(idsOf(spec), [
    "start-brainstorm",
    "add-claim",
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
    "add-claim",
    "add-feature",
    "add-next-milestone",
    "add-parallel-track",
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
    "add-claim",
    "add-milestone",
    "add-parallel-track",
    "change-status",
    "brainstorm-jamie",
    "ask-jamie",
    "delete",
  ]);

  const insideMap = buildContextMenuSpec(target!, { plan, goalId: "i1" });
  assert.deepEqual(idsOf(insideMap), [
    "start-brainstorm",
    "add-claim",
    "add-milestone",
    "add-parallel-track",
    "change-status",
    "brainstorm-jamie",
    "ask-jamie",
    "delete",
  ]);
});

test("question right-click includes Open brainstorm, Add option, Work through it with Jamie, and Dismiss (and omits Open brainstorm inside brainstorm view)", () => {
  const plan = samplePlan();
  const target = resolveContextTarget({ plan, brainstorms: sampleBrainstorms(), clickedId: "q1", goalId: "i1" });
  assert.equal(target?.kind, "question");
  const spec = buildContextMenuSpec(target!, { plan, goalId: "i1" });
  assert.deepEqual(idsOf(spec), ["open-brainstorm-pill", "add-claim", "add-option", "work-through-jamie", "delete"]);
  const dismissItem = spec.sections.flat().find((i) => i.id === "delete")!;
  assert.equal(dismissItem.label, "Dismiss");
  assert.equal(dismissItem.disabled, undefined);

  const inBsSpec = buildContextMenuSpec(target!, { plan, goalId: "i1", inBrainstorm: true });
  assert.deepEqual(idsOf(inBsSpec), ["add-claim", "add-option", "work-through-jamie", "delete"]);
  assert.equal(inBsSpec.sections.flat().find((i) => i.id === "delete")?.label, "Dismiss");

  // Dismissed decision offers Undo dismiss instead of Dismiss
  const dismissedBs = sampleBrainstorms();
  dismissedBs.asks["q1"]!.dismissed = true;
  const disTarget = resolveContextTarget({ plan, brainstorms: dismissedBs, clickedId: "q1", goalId: "i1" })!;
  const disMapSpec = buildContextMenuSpec(disTarget, { plan, goalId: "i1" });
  assert.deepEqual(idsOf(disMapSpec), ["open-brainstorm-pill", "undismiss"]);
  assert.equal(disMapSpec.sections.flat().find((i) => i.id === "undismiss")?.label, "Undo dismiss");
  const disInBsSpec = buildContextMenuSpec(disTarget, { plan, goalId: "i1", inBrainstorm: true });
  assert.deepEqual(idsOf(disInBsSpec), ["undismiss"]);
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

function sampleWhy(plan: Plan): Why {
  return buildWhy(
    {
      briefs: [],
      stories: [
        { ref_id: "s1", name: "Checkout story", properties: { text: "As a buyer, I want fast checkout.", status: "accepted" } },
        { ref_id: "s2", name: "Dropped story", properties: { text: "As a buyer, I want fax receipts.", status: "proposed" } },
      ],
      requirements: [
        { ref_id: "r1", name: "Fast pay", properties: { text: "Checkout finishes in under 10s", status: "proposed" } },
        { ref_id: "r2", name: "Fax req", properties: { text: "Send fax receipt", status: "dropped" } },
      ],
    },
    [
      { source: "i1", target: "s1", edge_type: "HAS_STORY" },
      { source: "s1", target: "r1", edge_type: "HAS_REQUIREMENT" },
      { source: "i2", target: "s2", edge_type: "HAS_STORY" },
      { source: "s2", target: "r2", edge_type: "HAS_REQUIREMENT" },
    ],
    plan,
    WHY,
  );
}

test("Brainstorm with Jamie is disabled when the initiative has no non-dropped requirements and enabled when it has one", () => {
  const plan = samplePlan();
  const why = sampleWhy(plan);

  assert.equal(hasActiveRequirements(why, "i1"), true);
  assert.equal(hasActiveRequirements(why, "i2"), false);

  // Initiative with only dropped requirements -> disabled on initiative and initiative-bg
  const initEmpty = resolveContextTarget({ plan, clickedId: "i2", goalId: null })!;
  const initEmptySpec = buildContextMenuSpec(initEmpty, { plan, goalId: null, why, jamieAvailable: true });
  const initEmptyBs = initEmptySpec.sections.flat().find((i) => i.id === "brainstorm-jamie")!;
  assert.equal(initEmptyBs.disabled, true);
  assert.equal(initEmptyBs.disabledReason, "Add at least one requirement first");

  const bgEmpty = resolveContextTarget({ plan, clickedId: null, goalId: "i2" })!;
  const bgEmptySpec = buildContextMenuSpec(bgEmpty, { plan, goalId: "i2", why, jamieAvailable: true });
  assert.equal(bgEmptySpec.sections.flat().find((i) => i.id === "brainstorm-jamie")?.disabled, true);

  // Initiative with active requirement -> enabled across initiative, milestone, feature, bg, and question
  for (const [clickedId, goalId, itemId] of [
    ["i1", null, "brainstorm-jamie"],
    [null, "i1", "brainstorm-jamie"],
    ["m1", "i1", "brainstorm-jamie"],
    ["f1", "i1", "brainstorm-jamie"],
    ["q1", "i1", "work-through-jamie"],
  ] as const) {
    const target = resolveContextTarget({ plan, brainstorms: sampleBrainstorms(), clickedId, goalId })!;
    const spec = buildContextMenuSpec(target, { plan, goalId, why, jamieAvailable: true });
    const item = spec.sections.flat().find((i) => i.id === itemId)!;
    assert.equal(item.disabled, undefined, `${itemId} should be enabled when i1 has active requirements`);
  }

  // Feature/milestone/question under an initiative with no requirements -> disabled
  const emptyWhy = buildWhy({ briefs: [], stories: [], requirements: [] }, [], plan, WHY);
  for (const [clickedId, goalId, itemId] of [
    ["m1", "i1", "brainstorm-jamie"],
    ["f1", "i1", "brainstorm-jamie"],
    ["q1", "i1", "work-through-jamie"],
  ] as const) {
    const target = resolveContextTarget({ plan, brainstorms: sampleBrainstorms(), clickedId, goalId })!;
    const spec = buildContextMenuSpec(target, { plan, goalId, why: emptyWhy, jamieAvailable: true });
    const item = spec.sections.flat().find((i) => i.id === itemId)!;
    assert.equal(item.disabled, true, `${itemId} should be disabled when initiative has no requirements`);
  }
});

test("Brainstorm with Jamie is disabled when Jamie is unavailable or requirements are still loading", () => {
  const plan = samplePlan();
  const why = sampleWhy(plan);
  const target = resolveContextTarget({ plan, clickedId: "f1", goalId: "i1" })!;

  assert.equal(
    jamieBrainstormDisabledReason({ plan, target, goalId: "i1", why, jamieAvailable: false }),
    "Jamie is not available here",
  );
  assert.equal(
    jamieBrainstormDisabledReason({ plan, target, goalId: "i1", why: null, whyLoading: true, jamieAvailable: true }),
    "Loading requirements…",
  );
});
