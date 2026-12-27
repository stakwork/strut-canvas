import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, milestoneTrack, milestoneTrackParent, type RawNode } from "./plan.ts";
import { goalMap } from "./map.ts";
import {
  canReverseDep,
  computeMilestoneDrop,
  computeMilestoneDropSlots,
  computeSequenceDrop,
  effectiveTrackOf,
  eligibleArcTargets,
  eligibleDepTargets,
  previewCurve,
  validateArcReassign,
  validateDepLink,
  wouldCreateTrackCycle,
} from "./drag.ts";
import { patchPlan } from "./optimistic.ts";

const node = (ref_id: string, properties: Record<string, unknown> = {}): RawNode => ({
  ref_id,
  name: String(properties["name"] ?? ref_id),
  properties,
});

function fixturePlan() {
  return buildPlan(
    {
      goal: [
        node("g1", { name: "Alpha", status: "active" }),
        node("g2", { name: "Beta", status: "planned" }),
      ],
      group: [
        node("m1", { name: "M1", status: "active", sequence: 1 }),
        node("m2", { name: "M2", status: "planned", sequence: 2 }),
        node("m3", { name: "Other M1", status: "planned", sequence: 1 }),
      ],
      work: [
        node("f1", { name: "Auth", status: "done", sequence: 1 }),
        node("f2", { name: "Sync", status: "active", sequence: 2 }),
        node("f3", { name: "Export", status: "planned", sequence: 3 }),
        node("f4", { name: "M2 Feature", status: "planned" }),
        node("f5", { name: "Unseq A", status: "planned" }),
        node("f6", { name: "Unseq B", status: "planned" }),
        node("f_other", { name: "Beta Feature", status: "planned" }),
      ],
    },
    [
      { source: "g1", target: "m1", edge_type: "HAS_MILESTONE" },
      { source: "g1", target: "m2", edge_type: "HAS_MILESTONE" },
      { source: "g2", target: "m3", edge_type: "HAS_MILESTONE" },
      { source: "m1", target: "f1", edge_type: "HAS_FEATURE" },
      { source: "m1", target: "f2", edge_type: "HAS_FEATURE" },
      { source: "m1", target: "f3", edge_type: "HAS_FEATURE" },
      { source: "m2", target: "f4", edge_type: "HAS_FEATURE" },
      { source: "m2", target: "f5", edge_type: "HAS_FEATURE" },
      { source: "m2", target: "f6", edge_type: "HAS_FEATURE" },
      { source: "m3", target: "f_other", edge_type: "HAS_FEATURE" },
      // f2 depends on f1, f3 depends on f2
      { source: "f2", target: "f1", edge_type: "DEPENDS_ON" },
      { source: "f3", target: "f2", edge_type: "DEPENDS_ON" },
    ],
  );
}

test("validateDepLink allows valid same-milestone and cross-milestone links from both ports", () => {
  const plan = fixturePlan();
  // out port: source (f1) is prerequisite, target (f4) depends on f1
  const cross = validateDepLink(plan, "f1", "f4", "out");
  assert.deepEqual(cross, { ok: true, dependentId: "f4", prereqId: "f1", cross: true });

  // in port: source (f4) depends on target (f2)
  const fromIn = validateDepLink(plan, "f4", "f2", "in");
  assert.deepEqual(fromIn, { ok: true, dependentId: "f4", prereqId: "f2", cross: true });

  // same milestone diamond: f3 depends on f1 (already transitive, no cycle)
  const diamond = validateDepLink(plan, "f1", "f3", "out");
  assert.deepEqual(diamond, { ok: true, dependentId: "f3", prereqId: "f1", cross: false });
});

test("validateDepLink enforces self, same-initiative, duplicate, and cycle prevention", () => {
  const plan = fixturePlan();
  const self = validateDepLink(plan, "f1", "f1", "out");
  assert.equal(self.ok, false);
  if (!self.ok) assert.equal(self.reason, "self");

  const diffInit = validateDepLink(plan, "f1", "f_other", "out");
  assert.equal(diffInit.ok, false);
  if (!diffInit.ok) assert.equal(diffInit.reason, "different_initiative");

  const dup = validateDepLink(plan, "f1", "f2", "out");
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.equal(dup.reason, "duplicate");

  // Direct cycle: f2 depends on f1, so f1 depending on f2 is a cycle
  const directCycle = validateDepLink(plan, "f2", "f1", "out");
  assert.equal(directCycle.ok, false);
  if (!directCycle.ok) assert.equal(directCycle.reason, "cycle");

  // Transitive cycle: f3 -> f2 -> f1, so f1 depending on f3 is a cycle
  const transCycle = validateDepLink(plan, "f3", "f1", "out");
  assert.equal(transCycle.ok, false);
  if (!transCycle.ok) assert.equal(transCycle.reason, "cycle");

  // Same transitive cycle via in-port: f1 (in) -> f3
  const transCycleIn = validateDepLink(plan, "f1", "f3", "in");
  assert.equal(transCycleIn.ok, false);
  if (!transCycleIn.ok) assert.equal(transCycleIn.reason, "cycle");
});

test("canReverseDep permits simple reversal and blocks cycle-inducing reversal", () => {
  const plan = fixturePlan();
  // f2 -> f1 has no other path between f2 and f1, so reversing to f1 -> f2 is acyclic
  assert.equal(canReverseDep(plan, "f1", "f2"), true);

  // Add shortcut f3 -> f1. Now reversing f3 -> f1 to f1 -> f3 would create f1 -> f3 -> f2 -> f1 cycle!
  const withShortcut = patchPlan(plan, { op: "add_dep", ref_id: "f3", target: "f1" })!;
  assert.equal(canReverseDep(withShortcut, "f1", "f3"), false);
});

test("computeSequenceDrop updates stage column and relative feature order cleanly", () => {
  const plan = fixturePlan();

  // Stage drop on same milestone
  const toStep4 = computeSequenceDrop(plan, "f1", { kind: "stage", groupId: "m1", step: 4 });
  assert.equal(toStep4.ok, true);
  if (toStep4.ok) assert.deepEqual(toStep4.updates, [{ refId: "f1", sequence: 4 }]);

  // No-op when already in that step
  const sameStep = computeSequenceDrop(plan, "f2", { kind: "stage", groupId: "m1", step: 2 });
  assert.equal(sameStep.ok, true);
  if (sameStep.ok) assert.deepEqual(sameStep.updates, []);

  // Cross-milestone drop before a feature moves the feature and sets sequence
  const crossMs = computeSequenceDrop(plan, "f1", { kind: "feature", targetId: "f4", position: "before" });
  assert.equal(crossMs.ok, true);
  if (crossMs.ok) {
    assert.equal(crossMs.moveToGroupId, "m2");
    assert.deepEqual(crossMs.updates, []); // f1 is already seq 1
  }

  // Cross-milestone drop after an unsequenced feature moves and sequences both
  const crossMsAfter = computeSequenceDrop(plan, "f1", { kind: "feature", targetId: "f5", position: "after" });
  assert.equal(crossMsAfter.ok, true);
  if (crossMsAfter.ok) {
    assert.equal(crossMsAfter.moveToGroupId, "m2");
    assert.deepEqual(crossMsAfter.updates, [
      { refId: "f5", sequence: 1 },
      { refId: "f1", sequence: 2 },
    ]);
  }

  // Cross-milestone drop directly onto a milestone card/plot moves the feature
  const ontoMs = computeSequenceDrop(plan, "f1", { kind: "milestone", groupId: "m2" });
  assert.equal(ontoMs.ok, true);
  if (ontoMs.ok) {
    assert.equal(ontoMs.moveToGroupId, "m2");
    assert.deepEqual(ontoMs.updates, []);
  }

  // Dropping onto its own milestone card is a no-op
  const ontoSameMs = computeSequenceDrop(plan, "f1", { kind: "milestone", groupId: "m1" });
  assert.equal(ontoSameMs.ok, true);
  if (ontoSameMs.ok) {
    assert.equal(ontoSameMs.moveToGroupId, undefined);
    assert.deepEqual(ontoSameMs.updates, []);
  }

  // Cross-milestone stage drop moves feature and sets step
  const crossStage = computeSequenceDrop(plan, "f4", { kind: "stage", groupId: "m1", step: 2 });
  assert.equal(crossStage.ok, true);
  if (crossStage.ok) {
    assert.equal(crossStage.moveToGroupId, "m1");
    assert.deepEqual(crossStage.updates, [{ refId: "f4", sequence: 2 }]);
  }

  // Cross-initiative feature move is rejected
  const diffInitFeat = computeSequenceDrop(plan, "f1", { kind: "milestone", groupId: "m3" });
  assert.equal(diffInitFeat.ok, false);
  if (!diffInitFeat.ok) assert.equal(diffInitFeat.reason, "different_initiative");

  // Drop before Step 1 shifts target to Step 2
  const beforeFirst = computeSequenceDrop(plan, "f3", { kind: "feature", targetId: "f1", position: "before" });
  assert.equal(beforeFirst.ok, true);
  if (beforeFirst.ok) {
    assert.deepEqual(beforeFirst.updates, [
      { refId: "f3", sequence: 1 },
      { refId: "f1", sequence: 2 },
    ]);
  }

  // Drop after Step 2 sets Step 3 (f3 already at 3 -> no-op; f1 -> 3)
  const afterSecond = computeSequenceDrop(plan, "f1", { kind: "feature", targetId: "f2", position: "after" });
  assert.equal(afterSecond.ok, true);
  if (afterSecond.ok) assert.deepEqual(afterSecond.updates, [{ refId: "f1", sequence: 3 }]);

  // Unsequenced siblings: drop f6 after f5 assigns 1 & 2
  const unseqAfter = computeSequenceDrop(plan, "f6", { kind: "feature", targetId: "f5", position: "after" });
  assert.equal(unseqAfter.ok, true);
  if (unseqAfter.ok) {
    assert.deepEqual(unseqAfter.updates, [
      { refId: "f5", sequence: 1 },
      { refId: "f6", sequence: 2 },
    ]);
  }

  // Unsequenced siblings: drop f6 before f5 assigns f6 = 1
  const unseqBefore = computeSequenceDrop(plan, "f6", { kind: "feature", targetId: "f5", position: "before" });
  assert.equal(unseqBefore.ok, true);
  if (unseqBefore.ok) assert.deepEqual(unseqBefore.updates, [{ refId: "f6", sequence: 1 }]);
});

test("previewCurve returns a valid cubic Bezier SVG path", () => {
  const d = previewCurve({ x: 100, y: 50 }, { x: 320, y: 140 });
  assert.match(d, /^M100,50 C\d+,50 \d+,140 320,140$/);
});

test("patchPlan optimistically adds a feature under a live milestone", () => {
  const plan = fixturePlan();
  const next = patchPlan(plan, { op: "add", kind: "feature", parent: "m2", text: "Manual feature" });
  assert.ok(next);
  const addedId = next.kids["m2"]!.find((id) => id.startsWith("__pending_feature_"));
  assert.ok(addedId);
  assert.equal(next.cards[addedId]!.title, "Manual feature");
  assert.equal(next.cards[addedId]!.role, "work");
  assert.equal(next.parent[addedId], "m2");

  // Non-group parent returns null
  assert.equal(patchPlan(plan, { op: "add", kind: "feature", parent: "g1", text: "Bad" }), null);
});

function trackFixturePlan() {
  return buildPlan(
    {
      goal: [
        node("g1", { name: "Alpha", status: "active" }),
        node("g2", { name: "Beta", status: "planned" }),
      ],
      group: [
        node("m1", { name: "Foundation", status: "done", sequence: 1 }),
        node("m2", { name: "Core API", status: "active", sequence: 2 }),
        node("m3", { name: "Launch", status: "planned", sequence: 3 }),
        node("m_ios1", { name: "iOS Shell", status: "active", sequence: 4, track: "iOS", track_parent: "m2" }),
        node("m_ios2", { name: "iOS Polish", status: "planned", sequence: 5, track: "iOS", track_parent: "m2" }),
        node("m_web1", { name: "Web App", status: "planned", sequence: 6, track: "Web", track_parent: "m2" }),
        node("m_nested", { name: "iOS Beta", status: "planned", sequence: 7, track: "Beta", track_parent: "m_ios1" }),
        node("m_other", { name: "Other Init M1", status: "planned", sequence: 1 }),
      ],
      work: [],
    },
    [
      { source: "g1", target: "m1", edge_type: "HAS_MILESTONE" },
      { source: "g1", target: "m2", edge_type: "HAS_MILESTONE" },
      { source: "g1", target: "m3", edge_type: "HAS_MILESTONE" },
      { source: "g1", target: "m_ios1", edge_type: "HAS_MILESTONE" },
      { source: "g1", target: "m_ios2", edge_type: "HAS_MILESTONE" },
      { source: "g1", target: "m_web1", edge_type: "HAS_MILESTONE" },
      { source: "g1", target: "m_nested", edge_type: "HAS_MILESTONE" },
      { source: "g2", target: "m_other", edge_type: "HAS_MILESTONE" },
    ],
  );
}

test("computeMilestoneDrop reorders milestones along the trunk cleanly", () => {
  const plan = trackFixturePlan();

  // Move Launch (m3) before Foundation (m1) -> [m3, m1, m2] => seq 1, 2, 3
  const beforeFirst = computeMilestoneDrop(plan, "m3", { kind: "milestone", targetId: "m1", position: "before" });
  assert.equal(beforeFirst.ok, true);
  if (beforeFirst.ok) {
    assert.equal(beforeFirst.trackChanged, false);
    assert.deepEqual(beforeFirst.updates, [
      { refId: "m3", sequence: 1 },
      { refId: "m1", sequence: 2 },
      { refId: "m2", sequence: 3 },
    ]);
  }

  // Dropping m2 after m1 is already in position -> no-op
  const noOp = computeMilestoneDrop(plan, "m2", { kind: "milestone", targetId: "m1", position: "after" });
  assert.equal(noOp.ok, true);
  if (noOp.ok) {
    assert.deepEqual(noOp.updates, []);
    assert.equal(noOp.trackChanged, false);
  }
});

test("computeMilestoneDrop reorders milestones along a parallel track preserving base sequence", () => {
  const plan = trackFixturePlan();

  // Move m_ios2 before m_ios1 -> [m_ios2(4), m_ios1(5)]
  const res = computeMilestoneDrop(plan, "m_ios2", { kind: "milestone", targetId: "m_ios1", position: "before" });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.trackChanged, false);
    assert.deepEqual(res.updates, [
      { refId: "m_ios2", sequence: 4 },
      { refId: "m_ios1", sequence: 5 },
    ]);
  }
});

test("computeMilestoneDrop moves milestones between trunk and parallel tracks", () => {
  const plan = trackFixturePlan();

  // Move trunk milestone m3 onto the iOS track (end)
  const toIos = computeMilestoneDrop(plan, "m3", { kind: "track_end", goalId: "g1", track: "iOS", trackParent: "m2" });
  assert.equal(toIos.ok, true);
  if (toIos.ok) {
    assert.equal(toIos.trackChanged, true);
    assert.deepEqual(toIos.updates, [
      { refId: "m3", sequence: 6, track: "iOS", trackParent: "m2" },
    ]);
  }

  // Move parallel track milestone m_ios2 onto trunk (after m1 -> [m1(1), m_ios2(2), m2(3), m3(4)])
  const toTrunk = computeMilestoneDrop(plan, "m_ios2", { kind: "milestone", targetId: "m1", position: "after" });
  assert.equal(toTrunk.ok, true);
  if (toTrunk.ok) {
    assert.equal(toTrunk.trackChanged, true);
    assert.deepEqual(toTrunk.updates, [
      { refId: "m_ios2", sequence: 2, track: "", trackParent: "" },
      { refId: "m2", sequence: 3 },
      { refId: "m3", sequence: 4 },
    ]);
  }

  // Move m_ios2 onto Web track before m_web1 -> [m_ios2(6), m_web1(7)]
  const toWeb = computeMilestoneDrop(plan, "m_ios2", { kind: "milestone", targetId: "m_web1", position: "before" });
  assert.equal(toWeb.ok, true);
  if (toWeb.ok) {
    assert.equal(toWeb.trackChanged, true);
    assert.deepEqual(toWeb.updates, [
      { refId: "m_ios2", sequence: 6, track: "Web" }, // trackParent already "m2"
      { refId: "m_web1", sequence: 7 },
    ]);
  }
});

test("computeMilestoneDrop prevents track_parent cycles and cross-initiative drops", () => {
  const plan = trackFixturePlan();

  // Direct cycle: m2 cannot move onto a track branching from m2 (iOS)
  assert.equal(wouldCreateTrackCycle(plan, "g1", "m2", "m2"), true);
  const direct = computeMilestoneDrop(plan, "m2", { kind: "milestone", targetId: "m_ios1", position: "after" });
  assert.equal(direct.ok, false);
  if (!direct.ok) assert.equal(direct.reason, "cycle");

  // Transitive cycle: m2 cannot move onto Beta track which branches from m_ios1 (which branches from m2)
  assert.equal(wouldCreateTrackCycle(plan, "g1", "m2", "m_ios1"), true);
  const trans = computeMilestoneDrop(plan, "m2", { kind: "milestone", targetId: "m_nested", position: "before" });
  assert.equal(trans.ok, false);
  if (!trans.ok) assert.equal(trans.reason, "cycle");

  // Cross-initiative drop rejected
  const diffInit = computeMilestoneDrop(plan, "m1", { kind: "milestone", targetId: "m_other", position: "after" });
  assert.equal(diffInit.ok, false);
  if (!diffInit.ok) assert.equal(diffInit.reason, "different_initiative");
});

test("computeMilestoneDropSlots produces gap and end slots for every track and flags invalid cycle tracks", () => {
  const plan = trackFixturePlan();
  const layout = goalMap(plan, "g1");

  // Dragging m2: iOS, Web, and Beta tracks branch from m2 (or descendants) -> marked valid: false
  const slotsForM2 = computeMilestoneDropSlots(plan, "g1", layout, "m2");
  assert.ok(slotsForM2.length > 0);
  const trunkSlots = slotsForM2.filter((s) => s.track === "" && s.trackParent === "");
  const iosSlots = slotsForM2.filter((s) => s.track === "iOS");
  assert.ok(trunkSlots.every((s) => s.valid === true));
  assert.ok(iosSlots.length > 0 && iosSlots.every((s) => s.valid === false));

  // Dragging m3: all tracks are valid targets
  const slotsForM3 = computeMilestoneDropSlots(plan, "g1", layout, "m3");
  assert.ok(slotsForM3.every((s) => s.valid === true));
});

test("patchPlan clears milestone track and track_parent when edited to empty string", () => {
  const plan = trackFixturePlan();
  assert.deepEqual(effectiveTrackOf(plan, "g1", "m_ios2"), { track: "iOS", trackParent: "m2" });

  const p1 = patchPlan(plan, { op: "edit", ref_id: "m_ios2", field: "track", value: "" })!;
  const p2 = patchPlan(p1, { op: "edit", ref_id: "m_ios2", field: "track_parent", value: "" })!;
  assert.equal(milestoneTrack(p2.cards["m_ios2"]), "");
  assert.equal(milestoneTrackParent(p2.cards["m_ios2"]), "");
  assert.deepEqual(effectiveTrackOf(p2, "g1", "m_ios2"), { track: "", trackParent: "" });
});

test("validateArcReassign allows reassigning either endpoint to a new eligible feature", () => {
  const plan = fixturePlan();
  // Existing arc: f1 -> f2 (f2 depends on f1).
  // Dragging `to` endpoint from f2 to f4 (cross-milestone): f4 now depends on f1.
  const moveTo = validateArcReassign(plan, "f1", "f2", "to", "f4");
  assert.deepEqual(moveTo, {
    ok: true,
    unchanged: false,
    oldPrereqId: "f1",
    oldDependentId: "f2",
    newPrereqId: "f1",
    newDependentId: "f4",
    cross: true,
  });

  // Dragging `from` endpoint from f1 to f4 (cross-milestone): f2 now depends on f4.
  const moveFrom = validateArcReassign(plan, "f1", "f2", "from", "f4");
  assert.deepEqual(moveFrom, {
    ok: true,
    unchanged: false,
    oldPrereqId: "f1",
    oldDependentId: "f2",
    newPrereqId: "f4",
    newDependentId: "f2",
    cross: true,
  });

  // Dropping back onto the original endpoint is a clean no-op (unchanged: true).
  const sameTo = validateArcReassign(plan, "f1", "f2", "to", "f2");
  assert.equal(sameTo.ok, true);
  if (sameTo.ok) assert.equal(sameTo.unchanged, true);

  const sameFrom = validateArcReassign(plan, "f1", "f2", "from", "f1");
  assert.equal(sameFrom.ok, true);
  if (sameFrom.ok) assert.equal(sameFrom.unchanged, true);
});

test("validateArcReassign rejects self, cross-initiative, duplicate, invalid, and cyclic reassignments", () => {
  const plan = fixturePlan();
  // Self-dependency: dragging `to` of f1 -> f2 onto f1, or `from` onto f2.
  const selfTo = validateArcReassign(plan, "f1", "f2", "to", "f1");
  assert.equal(selfTo.ok, false);
  if (!selfTo.ok) assert.equal(selfTo.reason, "self");

  const selfFrom = validateArcReassign(plan, "f1", "f2", "from", "f2");
  assert.equal(selfFrom.ok, false);
  if (!selfFrom.ok) assert.equal(selfFrom.reason, "self");

  // Cross-initiative target rejected.
  const diffInit = validateArcReassign(plan, "f1", "f2", "to", "f_other");
  assert.equal(diffInit.ok, false);
  if (!diffInit.ok) assert.equal(diffInit.reason, "different_initiative");

  // Non-feature (milestone) target rejected.
  const nonWork = validateArcReassign(plan, "f1", "f2", "to", "m2");
  assert.equal(nonWork.ok, false);
  if (!nonWork.ok) assert.equal(nonWork.reason, "invalid");

  // Cycle: f3 depends on f2, so dragging `from` of f1 -> f2 onto f3 would make f2 depend on f3 (cycle f2 <-> f3).
  const cycle = validateArcReassign(plan, "f1", "f2", "from", "f3");
  assert.equal(cycle.ok, false);
  if (!cycle.ok) assert.equal(cycle.reason, "cycle");

  // Duplicate: add f4 -> f2, then try dragging `from` of f1 -> f2 onto f4.
  const withExtra = patchPlan(plan, { op: "add_dep", ref_id: "f2", target: "f4" })!;
  const dup = validateArcReassign(withExtra, "f1", "f2", "from", "f4");
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.equal(dup.reason, "duplicate");
});

test("validateArcReassign evaluates cycles with the old edge removed", () => {
  // Chain: f1 -> f2 -> f3 (f2 depends on f1, f3 depends on f2).
  // Reassigning f2 -> f3's `to` endpoint onto f1 would be f2 -> f1, which still cycles with f1 -> f2 -> rejected.
  const plan = fixturePlan();
  const stillCyclic = validateArcReassign(plan, "f2", "f3", "to", "f1");
  assert.equal(stillCyclic.ok, false);
  if (!stillCyclic.ok) assert.equal(stillCyclic.reason, "cycle");

  // Reassigning f1 -> f2's `to` endpoint onto f3 creates f1 -> f3 (removing f1 -> f2): valid!
  const validBypass = validateArcReassign(plan, "f1", "f2", "to", "f3");
  assert.equal(validBypass.ok, true);
  if (validBypass.ok) {
    assert.equal(validBypass.unchanged, false);
    assert.equal(validBypass.newPrereqId, "f1");
    assert.equal(validBypass.newDependentId, "f3");
  }
});

test("eligibleArcTargets and eligibleDepTargets return exact valid target sets", () => {
  const plan = fixturePlan();
  // Arc f1 -> f2 in g1 (features in g1: f1, f2, f3, f4, f5, f6; f_other is in g2).
  // Dragging `from` (prerequisite) of f1 -> f2:
  // - f1 is unchanged (excluded)
  // - f2 is self (excluded)
  // - f3 would cycle with f2 -> f3 (excluded)
  // - f4, f5, f6 are eligible!
  const fromTargets = eligibleArcTargets(plan, "f1", "f2", "from");
  assert.deepEqual([...fromTargets].sort(), ["f4", "f5", "f6"]);

  // Dragging `to` (dependent) of f1 -> f2:
  // - f1 is self (excluded)
  // - f2 is unchanged (excluded)
  // - f3, f4, f5, f6 are eligible!
  const toTargets = eligibleArcTargets(plan, "f1", "f2", "to");
  assert.deepEqual([...toTargets].sort(), ["f3", "f4", "f5", "f6"]);

  // New dep from f2's `out` port (f2 -> target):
  // - f1 would cycle (f2 already depends on f1)
  // - f2 is self
  // - f3 is duplicate (f3 already depends on f2)
  // - f4, f5, f6 are eligible!
  const outTargets = eligibleDepTargets(plan, "f2", "out");
  assert.deepEqual([...outTargets].sort(), ["f4", "f5", "f6"]);
});

test("patchPlan cleanly applies remove_dep followed by add_dep for connector reassignment", () => {
  const plan = fixturePlan();
  // Reassign f1 -> f2 to f1 -> f4
  const afterRemove = patchPlan(plan, { op: "remove_dep", ref_id: "f2", target: "f1" })!;
  assert.equal((afterRemove.deps["f2"] ?? []).includes("f1"), false);
  const afterAdd = patchPlan(afterRemove, { op: "add_dep", ref_id: "f4", target: "f1" })!;
  assert.deepEqual(afterAdd.deps["f4"], ["f1"]);
  assert.deepEqual(afterAdd.blocks["f1"], ["f4"]);
  assert.equal((afterAdd.deps["f2"] ?? []).includes("f1"), false);
});

