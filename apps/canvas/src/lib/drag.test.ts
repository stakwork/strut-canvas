import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, type RawNode } from "./plan.ts";
import { canReverseDep, computeSequenceDrop, previewCurve, validateDepLink } from "./drag.ts";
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

  // Different milestone rejected
  const crossMs = computeSequenceDrop(plan, "f1", { kind: "feature", targetId: "f4", position: "before" });
  assert.equal(crossMs.ok, false);
  if (!crossMs.ok) assert.equal(crossMs.reason, "different_milestone");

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
