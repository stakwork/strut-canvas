import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSchematic,
  computeGoalProgress,
  formatGoalDate,
  goalChildrenMap,
  layoutCompanySchematic,
  productSubsystemHealth,
  type GoalProgressNode,
} from "./schematic.ts";
import type { Plan, RawEdge, RawNode } from "./plan.ts";

const emptyPlan: Plan = {
  goals: [],
  cards: {},
  kids: {},
  parent: {},
  deps: {},
  blocks: {},
};

function node(ref_id: string, name: string, properties: Record<string, unknown> = {}): RawNode {
  return { ref_id, name, properties: { name, ...properties } };
}

test("layoutCompanySchematic discovers and sorts arbitrary graph-driven bands with zero hardcoded names", () => {
  const rawProducts: RawNode[] = [
    node("p-alpha", "Alpha", { layer: "Customer Facing", layer_order: 2, order: 2, tagline: "Second in band" }),
    node("p-beta", "Beta", { layer: "Customer Facing", layer_order: 2, order: 1, tagline: "First in band" }),
    node("p-core", "Core", { layer: "Platform", layer_order: 1, order: 1, tagline: "Top band" }),
    node("p-unlayered", "Legacy Tool", { tagline: "No layer set yet" }),
  ];

  const rawSubsystems: RawNode[] = [
    node("s-a1", "Alpha Intake", { state: "live", order: 1 }),
    node("s-a2", "Alpha Billing", { state: "choke", order: 2 }),
    node("s-c1", "Core Auth", { state: "live", order: 1 }),
    node("s-c2", "Shared Bus", {
      state: "open",
      order: 1,
      featured_layer: "Shared Infra",
      featured_layer_order: 3,
      summary: "Event bus connecting everything",
    }),
  ];

  const rawEdges: RawEdge[] = [
    { source: "p-alpha", target: "s-a1", edge_type: "CONTAINS" },
    { source: "p-alpha", target: "s-a2", edge_type: "CONTAINS" },
    { source: "p-core", target: "s-c1", edge_type: "CONTAINS" },
    { source: "p-core", target: "s-c2", edge_type: "CONTAINS" },
    { source: "s-a1", target: "s-c2", edge_type: "FLOWS_TO" },
    { source: "s-c1", target: "s-a2", edge_type: "FLOWS_TO" },
    { source: "s-a1", target: "s-a2", edge_type: "FLOWS_TO" }, // internal to Alpha — must not appear on Level 0
  ];

  const flowMeta = [
    { source: "s-a1", target: "s-c2", signal: "Events", kind: "open" },
    { source: "s-c1", target: "s-a2", signal: "Auth tokens", kind: "live" },
    { source: "s-a1", target: "s-a2", signal: "Internal hop", kind: "manual" },
  ];

  const data = buildSchematic(rawProducts, rawSubsystems, rawEdges, flowMeta, new Set());
  const layout = layoutCompanySchematic(data, emptyPlan);

  // Band order: Platform (1) -> Customer Facing (2) -> Shared Infra (3) -> Other products (fallback)
  assert.deepEqual(
    layout.bands.map((b) => b.label),
    ["Platform", "Customer Facing", "Shared Infra", "Other products"],
  );
  assert.equal(layout.bands[3]!.isFallback, true);

  // Card ordering inside "Customer Facing": Beta (order 1) before Alpha (order 2)
  assert.deepEqual(
    layout.bands[1]!.cards.map((c) => c.name),
    ["Beta", "Alpha"],
  );

  // Pinned subsystem card appears in Shared Infra with parentProduct resolved
  assert.equal(layout.bands[2]!.cards.length, 1);
  assert.equal(layout.bands[2]!.cards[0]!.cardKind, "subsystem");
  assert.equal(layout.bands[2]!.cards[0]!.name, "Shared Bus");
  assert.equal(layout.bands[2]!.cards[0]!.parentProduct?.id, "p-core");

  // Rolled-up health counts on Alpha
  const alphaHealth = productSubsystemHealth(data, "p-alpha");
  assert.deepEqual(alphaHealth, { live: 1, choke: 1, open: 0, total: 2 });

  // Cross-product flows exclude internal Alpha->Alpha edge and resolve pinned subsystem target
  assert.equal(layout.flows.length, 2);
  const toSharedBus = layout.flows.find((f) => f.from === "p-alpha" && f.to === "s-c2");
  assert.ok(toSharedBus);
  assert.equal(toSharedBus.signal, "Events");
  assert.equal(toSharedBus.kind, "open");

  const coreToAlpha = layout.flows.find((f) => f.from === "p-core" && f.to === "p-alpha");
  assert.ok(coreToAlpha);
  assert.equal(coreToAlpha.signal, "Auth tokens");
  assert.equal(coreToAlpha.kind, "live");
});

test("layoutCompanySchematic places unlayered products in a single Products band when no layers exist", () => {
  const rawProducts: RawNode[] = [
    node("p-1", "Zeta", { order: 2 }),
    node("p-2", "Acme", { order: 1 }),
  ];
  const data = buildSchematic(rawProducts, [], [], [], new Set());
  const layout = layoutCompanySchematic(data, emptyPlan);

  assert.equal(layout.bands.length, 1);
  assert.equal(layout.bands[0]!.label, "Products");
  assert.deepEqual(
    layout.bands[0]!.cards.map((c) => c.name),
    ["Acme", "Zeta"],
  );
});

test("layoutCompanySchematic falls back to alphabetical band sorting when layer_order is omitted", () => {
  const rawProducts: RawNode[] = [
    node("p-1", "One", { layer: "Zulu" }),
    node("p-2", "Two", { layer: "Alpha" }),
  ];
  const data = buildSchematic(rawProducts, [], [], [], new Set());
  const layout = layoutCompanySchematic(data, emptyPlan);

  assert.deepEqual(
    layout.bands.map((b) => b.label),
    ["Alpha", "Zulu"],
  );
});

/** Parse an orthogonal SVG path ("M x y H x2 V y2 ...") into axis-aligned segments. */
function parseOrthoSegments(d: string): Array<{ x1: number; y1: number; x2: number; y2: number }> {
  const tokens = d.trim().split(/\s+/);
  const segs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  let x = 0;
  let y = 0;
  let i = 0;
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === "M") {
      x = Number(tokens[i++]);
      y = Number(tokens[i++]);
    } else if (cmd === "H") {
      const nx = Number(tokens[i++]);
      segs.push({ x1: x, y1: y, x2: nx, y2: y });
      x = nx;
    } else if (cmd === "V") {
      const ny = Number(tokens[i++]);
      segs.push({ x1: x, y1: y, x2: x, y2: ny });
      y = ny;
    }
  }
  return segs;
}

function segmentCrossesInteriorOfRect(
  seg: { x1: number; y1: number; x2: number; y2: number },
  rect: { x: number; y: number; w: number; h: number },
): boolean {
  const pad = 2; // allow touching edges/ports, forbid crossing card body
  const rx1 = rect.x + pad;
  const rx2 = rect.x + rect.w - pad;
  const ry1 = rect.y + pad;
  const ry2 = rect.y + rect.h - pad;
  if (seg.y1 === seg.y2) {
    const minX = Math.min(seg.x1, seg.x2);
    const maxX = Math.max(seg.x1, seg.x2);
    return seg.y1 > ry1 && seg.y1 < ry2 && maxX > rx1 && minX < rx2;
  }
  if (seg.x1 === seg.x2) {
    const minY = Math.min(seg.y1, seg.y2);
    const maxY = Math.max(seg.y1, seg.y2);
    return seg.x1 > rx1 && seg.x1 < rx2 && maxY > ry1 && minY < ry2;
  }
  return false;
}

test("layoutCompanySchematic renders side-by-side bands, middle bar, product subsystems, bundled arrows, and zero card crossings", () => {
  const rawProducts: RawNode[] = [
    node("p-top1", "Market A", { layer: "Upper", layer_order: 1, order: 1 }),
    node("p-top2", "Market B", { layer: "Upper", layer_order: 1, order: 2 }),
    node("p-left", "Solo App", { layer: "Individual", layer_order: 3, order: 1 }),
    node("p-right", "Team App", { layer: "Org", layer_order: 3, order: 2 }),
  ];

  const rawSubsystems: RawNode[] = [
    node("s-t1", "Top A Core", { state: "live", order: 1 }),
    node("s-t2", "Top B Core", { state: "choke", order: 1 }),
    node("s-bar", "Shared Registry", {
      state: "live",
      order: 1,
      featured_layer: "Middle",
      featured_layer_order: 2,
      summary: "Connects upper and lower bands",
    }),
    node("s-l1", "Solo Area 1", { state: "live", order: 1 }),
    node("s-l2", "Solo Area 2", { state: "open", order: 2 }),
    node("s-r1", "Team Area 1", { state: "live", order: 1 }),
    node("s-r2", "Team Area 2", { state: "choke", order: 2 }),
    node("s-f1", "Base Net", { state: "live", order: 1, featured_layer: "Base", featured_layer_order: 4 }),
    node("s-f2", "Base Pay", { state: "choke", order: 2, featured_layer: "Base", featured_layer_order: 4 }),
    node("s-f3", "Base Auth", { state: "open", order: 3, featured_layer: "Base", featured_layer_order: 4 }),
  ];

  const rawEdges: RawEdge[] = [
    { source: "p-top1", target: "s-t1", edge_type: "CONTAINS" },
    { source: "p-top2", target: "s-t2", edge_type: "CONTAINS" },
    { source: "p-right", target: "s-bar", edge_type: "CONTAINS" },
    { source: "p-left", target: "s-l1", edge_type: "CONTAINS" },
    { source: "p-left", target: "s-l2", edge_type: "CONTAINS" },
    { source: "p-right", target: "s-r1", edge_type: "CONTAINS" },
    { source: "p-right", target: "s-r2", edge_type: "CONTAINS" },
    { source: "p-right", target: "s-f1", edge_type: "CONTAINS" },
    { source: "p-right", target: "s-f2", edge_type: "CONTAINS" },
    { source: "p-right", target: "s-f3", edge_type: "CONTAINS" },
    // Bidirectional between Middle bar and Team App
    { source: "s-bar", target: "s-r1", edge_type: "FLOWS_TO" },
    { source: "s-r2", target: "s-bar", edge_type: "FLOWS_TO" },
    // Side-by-side flow between Individual and Org
    { source: "s-l1", target: "s-r1", edge_type: "FLOWS_TO" },
    // Foundation band flows to BOTH row 2 and row 0
    { source: "s-f1", target: "s-l1", edge_type: "FLOWS_TO" },
    { source: "s-f2", target: "s-r1", edge_type: "FLOWS_TO" },
    { source: "s-f2", target: "s-t1", edge_type: "FLOWS_TO" },
    { source: "s-f3", target: "s-t2", edge_type: "FLOWS_TO" },
  ];

  const flowMeta = [
    { source: "s-bar", target: "s-r1", signal: "Installs", kind: "live" },
    { source: "s-r2", target: "s-bar", signal: "Publishes", kind: "live" },
    { source: "s-l1", target: "s-r1", signal: "Sync", kind: "live" },
    { source: "s-f1", target: "s-l1", signal: "Mesh", kind: "live" },
    { source: "s-f2", target: "s-r1", signal: "Billing", kind: "manual" },
    { source: "s-f2", target: "s-t1", signal: "Settlement", kind: "manual" },
    { source: "s-f3", target: "s-t2", signal: "Tokens", kind: "open" },
  ];

  const data = buildSchematic(rawProducts, rawSubsystems, rawEdges, flowMeta, new Set());
  const layout = layoutCompanySchematic(data, emptyPlan);

  // 1. Side-by-side bands sharing layer_order: 3 have identical Y and H, and non-overlapping X
  const indivBand = layout.bands.find((b) => b.label === "Individual")!;
  const orgBand = layout.bands.find((b) => b.label === "Org")!;
  assert.equal(indivBand.rowIndex, orgBand.rowIndex);
  assert.equal(indivBand.y, orgBand.y);
  assert.equal(indivBand.h, orgBand.h);
  assert.ok(orgBand.x > indivBand.x + indivBand.w + 60, "side-by-side bands should have a clear horizontal gap");

  // 2. Single-item middle subsystem band renders as full-width horizontal connector bar
  const barCard = layout.cardsById["s-bar"]!;
  assert.equal(barCard.isBar, true);
  assert.ok(barCard.w > layout.worldW - 80, "middle single-item bar should span band width");

  // 3. Product cards expose their top-level subsystems
  const soloCard = layout.cardsById["p-left"]!;
  assert.deepEqual(
    soloCard.topSubsystems?.map((s) => s.name),
    ["Solo Area 1", "Solo Area 2"],
  );

  // 4. Opposing flows between Shared Registry and Team App bundle into one bidirectional bundle
  const barTeamBundle = layout.bundles.find(
    (b) => (b.from === "s-bar" && b.to === "p-right") || (b.from === "p-right" && b.to === "s-bar"),
  );
  assert.ok(barTeamBundle);
  assert.equal(barTeamBundle.bidirectional, true);
  assert.equal(barTeamBundle.edgeCount, 2);

  // 5. Bottom foundation band detected generically and zero traces cross any card body
  const baseBand = layout.bands.find((b) => b.label === "Base")!;
  assert.equal(baseBand.isFoundation, true);

  for (const tr of [...layout.traces, ...layout.detailTraces]) {
    const segs = parseOrthoSegments(tr.d);
    for (const seg of segs) {
      for (const card of layout.cards) {
        assert.equal(
          segmentCrossesInteriorOfRect(seg, card),
          false,
          `Trace ${tr.id} (${tr.d}) crossed interior of card ${card.name}`,
        );
      }
    }
  }
});

test("computeGoalProgress computes 0 of 1, 1 of 1, done/not_done/unknown leaves, and first non-done check in sequence order", () => {
  const top: GoalProgressNode = { id: "g-top", name: "Customers live", status: "active", target: 1 };
  const candA: GoalProgressNode = { id: "g-a", name: "Candidate A", status: "active", sequence: 1 };
  const candB: GoalProgressNode = { id: "g-b", name: "Candidate B", status: "active", sequence: 2 };

  // Case 1: 0 of 1 — Candidate A has check 1 done, check 2 unknown, check 3 not_done; Candidate B has all not_done
  const children0: Record<string, GoalProgressNode[]> = {
    "g-top": [candB, candA], // deliberately unsorted to verify sequence sorting
    "g-a": [
      { id: "a-3", name: "Check 3", status: "not_done", sequence: 3 },
      { id: "a-1", name: "Check 1", status: "done", sequence: 1 },
      { id: "a-2", name: "Check 2", status: "unknown", sequence: 2 },
    ],
    "g-b": [
      { id: "b-2", name: "Check 2", status: "not_done", sequence: 2 },
      { id: "b-1", name: "Check 1", status: "not_done", sequence: 1 },
    ],
  };

  const p0 = computeGoalProgress(top, children0);
  assert.equal(p0.current, 0);
  assert.equal(p0.target, 1);
  assert.equal(p0.isComplete, false);
  assert.deepEqual(
    p0.children.map((c) => c.goalId),
    ["g-a", "g-b"],
  );
  assert.equal(p0.children[0]!.current, 1);
  assert.equal(p0.children[0]!.totalChildren, 3);
  assert.equal(p0.children[0]!.isComplete, false);
  assert.equal(p0.children[0]!.firstOpenLeafId, "a-2", "unknown status must be treated as not done");
  assert.equal(p0.children[1]!.current, 0);
  assert.equal(p0.children[1]!.firstOpenLeafId, "b-1");

  // Case 2: 1 of 1 — Candidate A finishes all checks; Candidate B still incomplete
  const children1: Record<string, GoalProgressNode[]> = {
    ...children0,
    "g-a": [
      { id: "a-1", name: "Check 1", status: "done", sequence: 1 },
      { id: "a-2", name: "Check 2", status: "done", sequence: 2 },
      { id: "a-3", name: "Check 3", status: "done", sequence: 3 },
    ],
  };

  const p1 = computeGoalProgress(top, children1);
  assert.equal(p1.current, 1);
  assert.equal(p1.isComplete, true);
  assert.equal(p1.children[0]!.isComplete, true);
  assert.equal(p1.children[0]!.current, 3);
  assert.equal(p1.children[0]!.firstOpenLeafId, null);
  assert.equal(p1.children[1]!.isComplete, false);
  assert.equal(p1.children[1]!.firstOpenLeafId, "b-1");
});

test("computeGoalProgress handles empty trees, deeper nested trees, and cycles safely", () => {
  // Empty aggregate goal with target: 0 of 2, not complete
  const emptyTop: GoalProgressNode = { id: "g-empty", name: "Empty Goal", status: "active", target: 2 };
  const pEmpty = computeGoalProgress(emptyTop, {});
  assert.equal(pEmpty.current, 0);
  assert.equal(pEmpty.totalChildren, 0);
  assert.equal(pEmpty.isComplete, false);

  // 3-level nested tree: Top -> Group -> SubGroup -> Leaf checks
  const nested: Record<string, GoalProgressNode[]> = {
    top: [{ id: "grp", name: "Group", status: "active", sequence: 1 }],
    grp: [
      { id: "sub1", name: "Sub 1", status: "active", sequence: 1 },
      { id: "sub2", name: "Sub 2", status: "active", sequence: 2 },
    ],
    sub1: [{ id: "leaf1", name: "Leaf 1", status: "done", sequence: 1 }],
    sub2: [{ id: "leaf2", name: "Leaf 2", status: "not_done", sequence: 1 }],
  };
  const pNested = computeGoalProgress({ id: "top", name: "Top", status: "active", target: 1 }, nested);
  assert.equal(pNested.current, 0);
  assert.equal(pNested.isComplete, false);
  assert.equal(pNested.firstOpenLeafId, "leaf2");

  // Cycle safety: A -> B -> A must terminate without throwing
  const cyclic: Record<string, GoalProgressNode[]> = {
    a: [{ id: "b", name: "B", status: "active", sequence: 1 }],
    b: [{ id: "a", name: "A", status: "active", sequence: 1 }],
  };
  const pCycle = computeGoalProgress({ id: "a", name: "A", status: "active" }, cyclic);
  assert.equal(pCycle.isComplete, false);
});

test("buildSchematic wires fractal Goal nodes, OWNS, ABOUT (Organization, Product, Initiative), and formatGoalDate", () => {
  const rawProducts = [node("prod-1", "WidgetWorks", { tagline: "Core product" })];
  const rawOrgs = [node("org-1", "Acme Corp", { org_kind: "company" })];
  const rawGoals = [
    node("goal-top", "Ten live workspaces", {
      goal_key: "ten-live",
      target: 1,
      target_unit: "Live workspaces",
      target_date: "2027-01-31",
      target_date_status: "proposed",
      status: "active",
      is_primary: true,
    }),
    node("goal-cand", "Alpha Co", { goal_key: "ten-live:alpha", status: "active", sequence: 1 }),
    node("goal-leaf", "Signed up", {
      goal_key: "ten-live:alpha:1",
      status: "done",
      sequence: 1,
      evidence_summary: "Verified",
      evidence_url: "https://example.com",
      evidence_date: "2026-12-31",
    }),
  ];
  const rawEdges: RawEdge[] = [
    { source: "goal-top", target: "org-1", edge_type: "ABOUT" },
    { source: "goal-top", target: "prod-1", edge_type: "ABOUT" },
    { source: "person-1", target: "goal-top", edge_type: "OWNS" },
    { source: "init-1", target: "goal-top", edge_type: "ABOUT" },
    { source: "goal-top", target: "goal-cand", edge_type: "PARENT_OF" },
    { source: "goal-cand", target: "goal-leaf", edge_type: "PARENT_OF" },
  ];
  const people = [{ personId: "person-1", name: "Ada Lovelace", actor: "ada", altNames: [], imageUrl: null }];

  const data = buildSchematic(rawProducts, [], rawEdges, [], new Set(["init-1"]), [], null, people, rawGoals, rawOrgs);
  assert.equal(data.primaryGoalId, "goal-top");
  assert.deepEqual(data.goalsByProduct["prod-1"], ["goal-top"]);
  const top = data.goalsById["goal-top"]!;
  assert.equal(top.owners[0]?.personName, "Ada Lovelace");
  assert.deepEqual(top.initiativeIds, ["init-1"]);
  assert.deepEqual(top.productIds, ["prod-1"]);
  assert.deepEqual(top.organizationIds, ["org-1"]);

  const progress = computeGoalProgress(top, goalChildrenMap(data.goals));
  assert.equal(progress.current, 1);
  assert.equal(progress.isComplete, true);
  assert.equal(formatGoalDate("2027-01-31"), "31 Jan 2027");
  assert.equal(formatGoalDate("2026-12-31"), "31 Dec 2026");
});
