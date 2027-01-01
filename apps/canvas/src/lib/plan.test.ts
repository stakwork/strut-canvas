// The home map's opening ring: the most recently active goals, drafts included, tests left out.
// Run: node --experimental-strip-types --test src/lib/plan.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionRequiredOf, buildPlan, descendantActionsOf, lastActivity, MAX_PARALLEL_TRACKS, openingGoals, parallelTracksFrom, prShortLabel, timeOf, type RawEdge, type RawNode, type WorkActionHint } from "./plan.ts";
import { CARD_W, homeMap, toEdge } from "./map.ts";

const DAY = 86_400_000;
const T0 = Date.parse("2026-11-01T00:00:00Z");
const goal = (id: string, name: string, status: string, at: number, extra: Record<string, unknown> = {}): RawNode => ({ ref_id: id, name, properties: { name, status, date_added_to_graph: at, ...extra } });

const goals: RawNode[] = [
  goal("old-active", "Old active", "ACTIVE", T0 - 30 * DAY),
  goal("a2", "Active two", "ACTIVE", T0 - 20 * DAY),
  goal("a3", "Active three", "ACTIVE", T0 - 19 * DAY),
  goal("a4", "Active four", "ACTIVE", T0 - 18 * DAY),
  goal("a5", "Active five", "ACTIVE", T0 - 17 * DAY),
  // A new draft: written today, ISO created_at, nothing under it.
  goal("draft", "Stakwork Human Tasks", "planned", 0, { created_at: new Date(T0).toISOString() }),
  // An old goal whose feature moved yesterday: its activity is the feature's.
  goal("busy", "Busy old", "ACTIVE", T0 - 60 * DAY),
  // A check's test goal, newest of all: never on the ring.
  goal("test", "IC v62 check (safe to delete)", "planned", T0 + DAY),
];
const groups: RawNode[] = [{ ref_id: "m", name: "M", properties: { status: "active", date_added_to_graph: T0 - 60 * DAY } }];
const work: RawNode[] = [{ ref_id: "f", name: "F", properties: { status: "active", date_added_to_graph: T0 - 60 * DAY, updated_at: T0 - DAY } }];
const edges: RawEdge[] = [
  { source: "busy", target: "m", edge_type: "HAS_MILESTONE" },
  { source: "m", target: "f", edge_type: "HAS_FEATURE" },
];
const plan = buildPlan({ goal: goals, group: groups, work }, edges);

test("times come as epoch ms, epoch seconds or ISO strings", () => {
  assert.equal(timeOf(T0), T0);
  assert.equal(timeOf(T0 / 1000), T0);
  assert.equal(timeOf(new Date(T0).toISOString()), T0);
  assert.equal(timeOf("not a date"), 0);
});

test("a goal's activity is the latest time of anything under it", () => {
  assert.equal(lastActivity(plan, "busy"), T0 - DAY);
});

test("the ring is the 5 most recent goals, drafts included, tests left out, newest first", () => {
  assert.deepEqual(openingGoals(plan), ["draft", "busy", "a5", "a4", "a3"]);
});

test("the ring is one ring in that order, and a draft keeps its draft state", () => {
  const ring = openingGoals(plan);
  const map = homeMap(plan, ring, true);
  assert.equal(map.rings.length, 1);
  assert.deepEqual(Object.keys(map.spots), ring);
  // The newest sits at the top of the ring.
  assert.ok(map.spots["draft"]!.y < map.spots["a5"]!.y);
  assert.equal(plan.cards["draft"]!.state, "idle");
});

test("a road on the home map ends at its card's edge, not under it", () => {
  assert.deepEqual(toEdge({ x: 0, y: 0 }, { x: 0, y: 400 }), { x: 0, y: 346 });
  assert.deepEqual(toEdge({ x: 0, y: 0 }, { x: 600, y: 0 }), { x: 600 - CARD_W / 2, y: 0 });
  const p = buildPlan({ goal: [goal("x", "X", "ACTIVE", T0), goal("y", "Y", "ACTIVE", T0)], group: [], work: [] }, []);
  for (const r of homeMap(p, ["x", "y"], true).roads) {
    const spot = Object.values(homeMap(p, ["x", "y"], true).spots).find((s) => Math.abs(s.x + CARD_W / 2 - r.b.x) <= CARD_W / 2 + 1 && Math.abs(s.y + 56 - r.b.y) <= 57);
    assert.ok(spot, `road end ${JSON.stringify(r.b)} is on a card's edge`);
  }
});

test("features: sequence first, then started/done before pending", () => {
  const f = (id: string, status: string, extra: Record<string, unknown> = {}): RawNode => ({ ref_id: id, name: id, properties: { status, ...extra } });
  const p = buildPlan(
    { goal: [goal("g", "G", "ACTIVE", T0)], group: [{ ref_id: "ms", name: "MS", properties: { status: "active" } }], work: [f("a-pending", "planned"), f("b-done", "done"), f("c-prog", "active"), f("d-seq2", "planned", { sequence: 2 }), f("e-seq1", "planned", { sequence: 1 })] },
    [{ source: "g", target: "ms", edge_type: "HAS_MILESTONE" }, ...["a-pending", "b-done", "c-prog", "d-seq2", "e-seq1"].map((t) => ({ source: "ms", target: t, edge_type: "HAS_FEATURE" }))],
  );
  assert.deepEqual(p.kids["ms"], ["e-seq1", "d-seq2", "b-done", "c-prog", "a-pending"]);
});

test("parallelTracksFrom groups branching tracks by parent milestone and enforces 25-track cap constant", () => {
  assert.equal(MAX_PARALLEL_TRACKS, 25);
  const ms = (id: string, name: string, extra: Record<string, unknown> = {}): RawNode => ({
    ref_id: id,
    name,
    properties: { name, status: "planned", ...extra },
  });
  const p = buildPlan(
    {
      goal: [goal("g", "Glimmer", "ACTIVE", T0)],
      group: [
        ms("m1", "M1", { sequence: 1 }),
        ms("m2", "M2", { sequence: 2, track: "Concept management", track_parent: "m1" }),
        ms("m3", "M3", { sequence: 3, track: "Concept management" }),
        ms("m4", "M4", { sequence: 4, track: "Concept retrieval", track_parent: "m1" }),
      ],
      work: [],
    },
    ["m1", "m2", "m3", "m4"].map((t) => ({ source: "g", target: t, edge_type: "HAS_MILESTONE" })),
  );
  const tracks = parallelTracksFrom(p, "g", "m1");
  assert.equal(tracks.length, 2);
  assert.equal(tracks[0]!.name, "Concept management");
  assert.deepEqual(tracks[0]!.milestones.map((m) => m.id), ["m2", "m3"]);
  assert.equal(tracks[1]!.name, "Concept retrieval");
  assert.deepEqual(tracks[1]!.milestones.map((m) => m.id), ["m4"]);
  assert.deepEqual(parallelTracksFrom(p, "g", "m2"), []);
});

test("actionRequiredOf unifies explicit action_required and finished work with open PRs", () => {
  const p = buildPlan(
    {
      goal: [goal("g", "Epistemic Graph", "active", T0)],
      group: [
        { ref_id: "m6", name: "M6", properties: { status: "planned", sequence: 6 } },
        { ref_id: "m5", name: "M5", properties: { status: "done", sequence: 5 } },
      ],
      work: [
        { ref_id: "f-pr", name: "Step 1", properties: { status: "active", sequence: 1 } },
        {
          ref_id: "f-explicit",
          name: "Step 2",
          properties: { status: "active", sequence: 2, action_required: "Enable schedule", action_url: "/?wf=x" },
        },
        { ref_id: "f-done", name: "Done step", properties: { status: "done", sequence: 3 } },
      ],
    },
    [
      { source: "g", target: "m6", edge_type: "HAS_MILESTONE" },
      { source: "g", target: "m5", edge_type: "HAS_MILESTONE" },
      { source: "m6", target: "f-pr", edge_type: "HAS_FEATURE" },
      { source: "m6", target: "f-explicit", edge_type: "HAS_FEATURE" },
      { source: "m5", target: "f-done", edge_type: "HAS_FEATURE" },
    ],
  );

  const openPrWork: WorkActionHint = {
    state: "in_progress",
    jobs: [{ state: "done" }],
    prs: [{ url: "https://github.com/stakwork/strut/pull/1577", state: "open", failing: [], title: "stakwork/strut#1577: Contract" }],
  };

  // Single open PR with no running jobs triggers automatic action-required state
  const prAct = actionRequiredOf(p.cards["f-pr"], openPrWork, false);
  assert.ok(prAct);
  assert.equal(prAct.source, "pr");
  assert.equal(prAct.action, "Review and merge stakwork/strut#1577");
  assert.equal(prAct.label, "Review PR");
  assert.equal(prAct.url, "https://github.com/stakwork/strut/pull/1577");

  // Running job suppresses automatic PR action-required
  assert.equal(actionRequiredOf(p.cards["f-pr"], openPrWork, true), null);
  assert.equal(actionRequiredOf(p.cards["f-pr"], { ...openPrWork, jobs: [{ state: "running" }] }, false), null);

  // Failing CI or blocked work suppresses automatic PR action-required (handled as blocked)
  assert.equal(
    actionRequiredOf(p.cards["f-pr"], { ...openPrWork, state: "blocked" }, false),
    null,
  );
  assert.equal(
    actionRequiredOf(
      p.cards["f-pr"],
      { ...openPrWork, prs: [{ ...openPrWork.prs[0]!, failing: ["ci-test"] }] },
      false,
    ),
    null,
  );

  // Merged PR clears automatic action-required
  assert.equal(
    actionRequiredOf(
      p.cards["f-pr"],
      { ...openPrWork, prs: [{ ...openPrWork.prs[0]!, state: "merged" }] },
      false,
    ),
    null,
  );

  // Done feature never shows action-required
  assert.equal(actionRequiredOf(p.cards["f-done"], openPrWork, false), null);

  // Explicit action_required takes precedence
  const expAct = actionRequiredOf(p.cards["f-explicit"], openPrWork, false);
  assert.ok(expAct);
  assert.equal(expAct.source, "explicit");
  assert.equal(expAct.action, "Enable schedule");

  // Multiple open PRs summarize count and preserve list
  const multiAct = actionRequiredOf(
    p.cards["f-pr"],
    {
      state: "in_progress",
      jobs: [{ state: "done" }],
      prs: [
        { url: "https://github.com/stakwork/strut/pull/1577", state: "open", failing: [] },
        { repo: "stakwork/stadeum", number: 42, state: "draft", failing: [] },
      ],
    },
    false,
  );
  assert.ok(multiAct);
  assert.equal(multiAct.action, "Review and merge 2 pull requests");
  assert.equal(multiAct.prs?.length, 2);
  assert.equal(prShortLabel({ repo: "stakwork/stadeum", number: 42, state: "open", failing: [] }), "stakwork/stadeum#42");

  // Rollup to parent Milestone and Initiative
  const workByRef = { "f-pr": openPrWork };
  const msActions = descendantActionsOf(p, "m6", workByRef);
  assert.equal(msActions.length, 2);
  assert.deepEqual(msActions.map((a) => a.id), ["f-pr", "f-explicit"]);
  const goalActions = descendantActionsOf(p, "g", workByRef);
  assert.equal(goalActions.length, 2);
  assert.deepEqual(descendantActionsOf(p, "m5", workByRef), []);
});
