// Unit tests for feature dependencies, waiting states, cycle rejection, left-to-right mini-road
// DAG layout, dynamic milestone spacing, cross-milestone arcs, and backwards compatibility.
// Run: node --experimental-strip-types --test src/lib/map.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPlan,
  isWaiting,
  milestoneTag,
  waitingOn,
  wouldCreateCycle,
  type RawEdge,
  type RawNode,
} from "./plan.ts";
import { ADD_MILESTONE_SPOT, boundsOf, goalMap, miniRoadColumns, SPAN, TILE_W } from "./map.ts";

const goal = (id: string, name = id): RawNode => ({ ref_id: id, name, properties: { name, status: "active" } });
const ms = (id: string, name: string, sequence: number): RawNode => ({
  ref_id: id,
  name,
  properties: { name, status: "active", sequence },
});
const feat = (id: string, name: string, status = "planned", extra: Record<string, unknown> = {}): RawNode => ({
  ref_id: id,
  name,
  properties: { name, status, ...extra },
});

test("buildPlan reads same-initiative DEPENDS_ON edges and ignores self and cross-initiative edges", () => {
  const p = buildPlan(
    {
      goal: [goal("g1"), goal("g2")],
      group: [ms("m1", "M1", 1), ms("m2", "M2", 1)],
      work: [feat("a", "A", "done"), feat("b", "B", "planned"), feat("other", "Other", "planned")],
    },
    [
      { source: "g1", target: "m1", edge_type: "HAS_MILESTONE" },
      { source: "g2", target: "m2", edge_type: "HAS_MILESTONE" },
      { source: "m1", target: "a", edge_type: "HAS_FEATURE" },
      { source: "m1", target: "b", edge_type: "HAS_FEATURE" },
      { source: "m2", target: "other", edge_type: "HAS_FEATURE" },
      { source: "b", target: "a", edge_type: "DEPENDS_ON" },
      { source: "b", target: "b", edge_type: "DEPENDS_ON" }, // self-edge ignored
      { source: "b", target: "other", edge_type: "DEPENDS_ON" }, // cross-initiative ignored
    ],
  );
  assert.deepEqual(p.deps["b"], ["a"]);
  assert.deepEqual(p.blocks["a"], ["b"]);
  assert.equal(p.deps["a"], undefined);
  assert.equal(p.blocks["other"], undefined);
});

test("waiting state distinguishes unfinished prerequisites from ready, active, done, and manual blocked", () => {
  const p = buildPlan(
    {
      goal: [goal("g")],
      group: [ms("m1", "Gather", 1)],
      work: [
        feat("f1", "Get data first", "done"),
        feat("f2", "x.com", "done"),
        feat("f3", "hacker groups", "active"),
        feat("f4", "telegram groups", "planned"),
        feat("f5", "Aggregate", "planned"),
        feat("f6", "Manually blocked", "planned", { blocked: true, blocked_reason: "API key" }),
        feat("f7", "Started anyway", "active"),
      ],
    },
    [
      { source: "g", target: "m1", edge_type: "HAS_MILESTONE" },
      ...["f1", "f2", "f3", "f4", "f5", "f6", "f7"].map((f) => ({ source: "m1", target: f, edge_type: "HAS_FEATURE" })),
      { source: "f2", target: "f1", edge_type: "DEPENDS_ON" },
      { source: "f3", target: "f1", edge_type: "DEPENDS_ON" },
      { source: "f4", target: "f1", edge_type: "DEPENDS_ON" },
      { source: "f5", target: "f2", edge_type: "DEPENDS_ON" },
      { source: "f5", target: "f3", edge_type: "DEPENDS_ON" },
      { source: "f5", target: "f4", edge_type: "DEPENDS_ON" },
      { source: "f6", target: "f3", edge_type: "DEPENDS_ON" },
      { source: "f7", target: "f3", edge_type: "DEPENDS_ON" },
    ],
  );
  // f4's only prerequisite (f1) is done -> ready, not waiting
  assert.deepEqual(waitingOn(p, "f4"), []);
  assert.equal(isWaiting(p, "f4"), false);
  // f5 depends on f2 (done), f3 (active), f4 (planned) -> waiting on f3 & f4
  assert.deepEqual(waitingOn(p, "f5"), ["f3", "f4"]);
  assert.equal(isWaiting(p, "f5"), true);
  // Manual blocked stays blocked (not flattened into waiting)
  assert.equal(p.cards["f6"]!.state, "block");
  assert.equal(isWaiting(p, "f6"), false);
  // Active card stays active
  assert.equal(p.cards["f7"]!.state, "prog");
  assert.equal(isWaiting(p, "f7"), false);
});

test("wouldCreateCycle rejects self-links, direct cycles, and transitive cycles while allowing diamonds", () => {
  const p = buildPlan(
    {
      goal: [goal("g")],
      group: [ms("m1", "M1", 1)],
      work: [feat("a", "A"), feat("b", "B"), feat("c", "C"), feat("d", "D")],
    },
    [
      { source: "g", target: "m1", edge_type: "HAS_MILESTONE" },
      ...["a", "b", "c", "d"].map((f) => ({ source: "m1", target: f, edge_type: "HAS_FEATURE" })),
      { source: "b", target: "a", edge_type: "DEPENDS_ON" },
      { source: "c", target: "a", edge_type: "DEPENDS_ON" },
      { source: "d", target: "b", edge_type: "DEPENDS_ON" },
    ],
  );
  assert.equal(wouldCreateCycle(p, "a", "a"), true); // self
  assert.equal(wouldCreateCycle(p, "a", "b"), true); // 2-cycle
  assert.equal(wouldCreateCycle(p, "a", "d"), true); // 3-node transitive cycle
  assert.equal(wouldCreateCycle(p, "d", "c"), false); // valid diamond completion
  assert.equal(wouldCreateCycle(p, "c", "b"), false); // valid cross-branch edge
});

test("mini-road DAG lays out sequential + parallel branching left-to-right with directional arrows", () => {
  const p = buildPlan(
    {
      goal: [goal("g")],
      group: [ms("m1", "Gather sources", 1)],
      work: [
        feat("root", "Get data first", "done"),
        feat("s1", "x.com", "done"),
        feat("s2", "hacker news", "done"),
        feat("s3", "hacker groups", "active"),
        feat("s4", "telegram groups", "planned"),
        feat("agg", "Aggregate feed", "planned"),
      ],
    },
    [
      { source: "g", target: "m1", edge_type: "HAS_MILESTONE" },
      ...["root", "s1", "s2", "s3", "s4", "agg"].map((f) => ({ source: "m1", target: f, edge_type: "HAS_FEATURE" })),
      ...["s1", "s2", "s3", "s4"].map((s) => ({ source: s, target: "root", edge_type: "DEPENDS_ON" })),
      ...["s1", "s2", "s3", "s4"].map((s) => ({ source: "agg", target: s, edge_type: "DEPENDS_ON" })),
    ],
  );

  const { miniRoad, columns } = miniRoadColumns(p, p.kids["m1"]!);
  assert.equal(miniRoad, true);
  assert.equal(columns.length, 3);
  assert.deepEqual(columns[0], ["root"]);
  assert.equal(columns[1]!.length, 4);
  assert.deepEqual(columns[2], ["agg"]);

  const layout = goalMap(p, "g");
  assert.equal(layout.plots.length, 1);
  assert.equal(layout.plots[0]!.miniRoad, true);
  assert.equal(layout.stageLabels.length, 3);
  assert.equal(layout.stageLabels[1]!.text, "Step 2 · Parallel (4)");

  // Left-to-right ordering in x coordinates
  const xRoot = layout.spots["root"]!.x;
  const xParallel = ["s1", "s2", "s3", "s4"].map((id) => layout.spots[id]!.x);
  const xAgg = layout.spots["agg"]!.x;
  assert.ok(xParallel.every((x) => x === xParallel[0]), "parallel features share the same column x");
  assert.ok(xRoot < xParallel[0]!, "root sits left of parallel branch");
  assert.ok(xParallel[0]! < xAgg, "parallel branch sits left of fan-in feature");

  // Parallel features stack vertically with distinct y coordinates
  const ys = new Set(["s1", "s2", "s3", "s4"].map((id) => layout.spots[id]!.y));
  assert.equal(ys.size, 4);

  // All 8 intra-milestone dependency arrows exist and are non-cross
  assert.equal(layout.depArcs.length, 8);
  assert.ok(layout.depArcs.every((a) => !a.cross && a.a.x < a.b.x && a.d.startsWith("M")));
});

test("explicit feature sequence without DEPENDS_ON arranges left-to-right stage columns", () => {
  const p = buildPlan(
    {
      goal: [goal("g")],
      group: [ms("m1", "Ordered", 1)],
      work: [
        feat("f1", "First", "done", { sequence: 1 }),
        feat("f2a", "Second A", "active", { sequence: 2 }),
        feat("f2b", "Second B", "planned", { sequence: 2 }),
        feat("f3", "Third", "planned", { sequence: 3 }),
      ],
    },
    [
      { source: "g", target: "m1", edge_type: "HAS_MILESTONE" },
      ...["f1", "f2a", "f2b", "f3"].map((f) => ({ source: "m1", target: f, edge_type: "HAS_FEATURE" })),
    ],
  );
  const { miniRoad, columns } = miniRoadColumns(p, p.kids["m1"]!);
  assert.equal(miniRoad, true);
  assert.deepEqual(columns, [["f1"], ["f2a", "f2b"], ["f3"]]);
  const layout = goalMap(p, "g");
  assert.ok(layout.spots["f1"]!.x < layout.spots["f2a"]!.x);
  assert.equal(layout.spots["f2a"]!.x, layout.spots["f2b"]!.x);
  assert.ok(layout.spots["f2a"]!.x < layout.spots["f3"]!.x);
  assert.equal(layout.depArcs.length, 0);
});

test("dynamic milestone spacing prevents wide mini-road plots from overlapping on the same side", () => {
  // M1 (below, 4-step chain) and M3 (below, 4-step chain) sit on the same side of the road;
  // M2 sits above. Without dynamic spacing, M1 and M3 would overlap.
  const workNodes: RawNode[] = [];
  const edges: RawEdge[] = [
    { source: "g", target: "m1", edge_type: "HAS_MILESTONE" },
    { source: "g", target: "m2", edge_type: "HAS_MILESTONE" },
    { source: "g", target: "m3", edge_type: "HAS_MILESTONE" },
  ];
  for (const [m, prefix] of [
    ["m1", "a"],
    ["m2", "b"],
    ["m3", "c"],
  ] as const) {
    for (let k = 1; k <= 4; k++) {
      const id = `${prefix}${k}`;
      workNodes.push(feat(id, `${prefix.toUpperCase()}${k}`, "planned"));
      edges.push({ source: m, target: id, edge_type: "HAS_FEATURE" });
      if (k > 1) edges.push({ source: id, target: `${prefix}${k - 1}`, edge_type: "DEPENDS_ON" });
    }
  }
  // Also add a cross-milestone dependency from m2's first feature to m1's last feature
  edges.push({ source: "b1", target: "a4", edge_type: "DEPENDS_ON" });

  const p = buildPlan(
    { goal: [goal("g")], group: [ms("m1", "M1", 1), ms("m2", "M2", 2), ms("m3", "M3", 3)], work: workNodes },
    edges,
  );
  const layout = goalMap(p, "g");
  assert.equal(layout.plots.length, 3);
  const [p1, p2, p3] = layout.plots;
  // M1 and M3 are both below the road (y > 0) and must not overlap horizontally
  assert.ok(p1!.y > 0 && p3!.y > 0, "M1 and M3 plots sit below the road");
  assert.ok(p2!.y < 0, "M2 plot sits above the road");
  assert.ok(p1!.x + p1!.w + 40 <= p3!.x, `M1 right (${p1!.x + p1!.w}) clears M3 left (${p3!.x})`);
  // M1 plot clears the initiative gate card (right edge -116)
  assert.ok(p1!.x >= -82, `M1 left (${p1!.x}) clears gate card`);
  // Cross-milestone arc exists
  const cross = layout.depArcs.filter((a) => a.cross);
  assert.equal(cross.length, 1);
  assert.equal(cross[0]!.from, "a4");
  assert.equal(cross[0]!.to, "b1");
  assert.equal(milestoneTag(p, "a4"), "M1");
  // boundsOf covers the rightmost plot
  const box = boundsOf(layout)!;
  assert.ok(box.x1 >= p3!.x + p3!.w);
});

test("backwards compatibility: unsequenced milestones with no dependencies keep classic 2-column grid and SPAN spacing", () => {
  const p = buildPlan(
    {
      goal: [goal("g")],
      group: [ms("m1", "M1", 1), ms("m2", "M2", 2)],
      work: [feat("f1", "One"), feat("f2", "Two"), feat("f3", "Three"), feat("f4", "Four")],
    },
    [
      { source: "g", target: "m1", edge_type: "HAS_MILESTONE" },
      { source: "g", target: "m2", edge_type: "HAS_MILESTONE" },
      { source: "m1", target: "f1", edge_type: "HAS_FEATURE" },
      { source: "m1", target: "f2", edge_type: "HAS_FEATURE" },
      { source: "m1", target: "f3", edge_type: "HAS_FEATURE" },
      { source: "m2", target: "f4", edge_type: "HAS_FEATURE" },
    ],
  );
  const layout = goalMap(p, "g");
  assert.equal(layout.spots["m1"]!.x, 0);
  assert.equal(layout.spots["m2"]!.x, SPAN);
  assert.ok(layout.plots.every((pl) => !pl.miniRoad));
  assert.equal(layout.plots[0]!.w, 2 * TILE_W + 8 + 28);
  assert.equal(layout.stageLabels.length, 0);
  assert.equal(layout.depArcs.length, 0);
  assert.ok(layout.spots[ADD_MILESTONE_SPOT], "contextual + Milestone node sits at the end of the roadmap");
  assert.ok(layout.spots[ADD_MILESTONE_SPOT]!.x > layout.spots["m2"]!.x, "+ Milestone node is placed after the last milestone");
});

test("contextual + Milestone node is placed beside an empty initiative", () => {
  const p = buildPlan({ goal: [goal("g")], group: [], work: [] }, []);
  const layout = goalMap(p, "g");
  assert.ok(layout.spots[ADD_MILESTONE_SPOT]);
  assert.ok(layout.spots[ADD_MILESTONE_SPOT]!.x > layout.spots["g"]!.x);
});

test("parallel tracks place an add-milestone box at the end of each track line", () => {
  const ms = (id: string, sequence: number, extra: Record<string, unknown> = {}): RawNode => ({
    ref_id: id,
    name: id,
    properties: { name: id, status: "planned", sequence, ...extra },
  });
  const p = buildPlan(
    {
      goal: [goal("g")],
      group: [
        ms("m1", 1),
        ms("m2", 2, { track: "Alpha", track_parent: "m1" }),
        ms("m3", 3, { track: "Alpha", track_parent: "m1" }),
        ms("m4", 4, { track: "Beta", track_parent: "m1" }),
      ],
      work: [],
    },
    ["m1", "m2", "m3", "m4"].map((t) => ({ source: "g", target: t, edge_type: "HAS_MILESTONE" })),
  );
  const layout = goalMap(p, "g");
  assert.equal(layout.trackAddSpots.length, 2);
  const alphaAdd = layout.trackAddSpots.find((t) => t.track === "Alpha")!;
  const betaAdd = layout.trackAddSpots.find((t) => t.track === "Beta")!;
  assert.ok(alphaAdd && alphaAdd.x > layout.spots["m3"]!.x, "Alpha add-milestone box sits after M3");
  assert.ok(betaAdd && betaAdd.x > layout.spots["m4"]!.x, "Beta add-milestone box sits after M4");
});

test("completion milestone sits at the end of the road and terminates without a trailing add spot", () => {
  const comp: RawNode = {
    ref_id: "mc",
    name: "Done",
    properties: { name: "Done", status: "planned", sequence: 3, kind: "completion", description: "A live Strut app" },
  };
  const p = buildPlan(
    {
      goal: [goal("g")],
      group: [comp, ms("m1", "M1", 1), ms("m2", "M2", 2)],
      work: [],
    },
    ["m1", "m2", "mc"].map((t) => ({ source: "g", target: t, edge_type: "HAS_MILESTONE" })),
  );
  const layout = goalMap(p, "g");
  assert.ok(layout.spots["mc"], "completion milestone is placed on the map");
  assert.ok(layout.spots["mc"]!.x > layout.spots["m2"]!.x, "completion milestone sits after regular milestones");
  assert.equal(layout.spots[ADD_MILESTONE_SPOT], undefined, "no trailing add spot to the right of a completion milestone");
});

