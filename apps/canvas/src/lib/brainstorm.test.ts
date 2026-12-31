import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, type RawNode } from "./plan.ts";
import { asksIn, buildBrainstorms } from "./brainstorm.ts";
import { asksAbove, thinkTree } from "./thinktree.ts";
import { patchBrainstorms } from "./optimistic.ts";

const node = (ref_id: string, properties: Record<string, unknown> = {}): RawNode => ({ ref_id, name: String(properties["text"] ?? ref_id), properties });
const plan = buildPlan({ goal: [node("g", { name: "Goal" })], group: [], work: [] }, []);

// A topic (as Brainstorm Method writes one): the root names it, each decision is a sub-question with its options,
// and an option leads to a follow-up.
const b = buildBrainstorms(
  [node("root", { text: "How should onboarding work?", seq: 1 }), node("q1", { text: "How is setup guided?", seq: 2 }), node("q2", { text: "Who invites the team?", seq: 6 }), node("f", { text: "How long is the tour?", seq: 9 })],
  [
    node("o1", { text: "A checklist", seq: 3, fast: 0.5, good: 0.4, cheap: 0.6, recommended: true }),
    node("o2", { text: "A tour", seq: 4, made_by: "user", speaker: "Cleo", by: "evan" }),
    node("o3", { text: "The admin", seq: 7, state: "chosen", state_speaker: "Ben", state_quote: "the admin does it" }),
    node("o4", { text: "Anyone", seq: 8 }),
    node("o5", { text: "Two minutes", seq: 10 }),
  ],
  [
    { source: "root", target: "g", edge_type: "ABOUT" },
    { source: "root", target: "q2", edge_type: "PARENT_OF" },
    { source: "root", target: "q1", edge_type: "PARENT_OF" },
    { source: "q1", target: "o2", edge_type: "PARENT_OF" },
    { source: "q1", target: "o1", edge_type: "PARENT_OF" },
    { source: "q2", target: "o3", edge_type: "PARENT_OF" },
    { source: "q2", target: "o4", edge_type: "PARENT_OF" },
    { source: "o2", target: "f", edge_type: "PARENT_OF" },
    { source: "f", target: "o5", edge_type: "PARENT_OF" },
    { source: "o1", target: "e1", edge_type: "HAS_EFFECT" },
    { source: "o1", target: "e2", edge_type: "HAS_EFFECT" },
  ],
  plan,
  undefined,
  [node("e1", { name: "Quick to ship", description: "Ships this sprint.", score: 0.6 }), node("e2", { name: "Easy to skip", description: "People may ignore it.", score: -0.3 })],
);

test("sub-questions hang under their question, not as trees of their own", () => {
  assert.deepEqual(b.asks["root"]!.subs, ["q1", "q2"]);
  assert.equal(b.asks["q1"]!.root, false);
  assert.equal(b.asks["q1"]!.follows, false);
  assert.equal(b.asks["f"]!.follows, true);
  assert.deepEqual(asksIn(plan, b, "g"), ["root"]);
  assert.deepEqual(asksAbove(b, "f"), ["root", "q1"]);
});

test("labels follow the tree: numbered sub-questions, lettered options, follow-ups pass their option's label down", () => {
  assert.equal(b.asks["root"]!.label, "");
  assert.equal(b.asks["q1"]!.label, "1");
  assert.equal(b.asks["q2"]!.label, "2");
  assert.deepEqual(["o1", "o2", "o3", "o4"].map((o) => b.choices[o]!.label), ["1A", "1B", "2A", "2B"]);
  assert.equal(b.choices["o5"]!.label, "1BA");
});

test("an option carries its ratings and effects from the one read", () => {
  const o = b.choices["o1"]!;
  assert.deepEqual(o.ratings, { fast: 0.5, good: 0.4, cheap: 0.6 });
  assert.equal(o.recommended, true);
  assert.deepEqual(o.effects.map((e) => `${e.direction} ${e.name}`), ["pro Quick to ship", "con Easy to skip"]);
  assert.equal(b.choices["o2"]!.ratings, null);
});

test("a topic is open while a decision under it is", () => {
  assert.equal(b.asks["q2"]!.open, true, "q2 has a chosen option but was not marked decided");
  assert.equal(b.asks["root"]!.open, true);
  const decided = buildBrainstorms(
    [node("t", { text: "Topic" }), node("d", { text: "Decision", state: "decided" })],
    [node("x", { text: "X", state: "chosen" })],
    [
      { source: "t", target: "g", edge_type: "ABOUT" },
      { source: "t", target: "d", edge_type: "PARENT_OF" },
      { source: "d", target: "x", edge_type: "PARENT_OF" },
    ],
    plan,
  );
  assert.equal(decided.asks["t"]!.open, false);
});

test("an opened topic draws its sub-questions; Open all reaches every question", () => {
  const closed = thinkTree(plan, b, "g", { folded: new Set(), expanded: new Set(), show: "all", sizes: {} });
  assert.deepEqual(closed.shownAsks, ["root"]);
  assert.deepEqual([...closed.everyAsk].sort(), ["f", "q1", "q2", "root"]);
  const open = thinkTree(plan, b, "g", { folded: new Set(), expanded: new Set(closed.everyAsk), show: "all", sizes: {} });
  assert.deepEqual(open.nodes["root"]!.kids, ["q1", "q2"]);
  assert.deepEqual(open.nodes["q1"]!.kids, ["o1", "o2"]);
  assert.deepEqual(open.nodes["o2"]!.kids, ["f"]);
});

test("removing a topic takes its sub-questions, their options and follow-ups with it", () => {
  const r = patchBrainstorms(b, { op: "remove", ref_id: "q1" })!;
  assert.deepEqual(r.asks["root"]!.subs, ["q2"]);
  for (const gone of ["q1", "o1", "o2", "f", "o5"]) assert.ok(!r.asks[gone] && !r.choices[gone], gone);
  assert.deepEqual(Object.keys(patchBrainstorms(b, { op: "remove", ref_id: "root" })!.asks), []);
});

test("an option the agent marked (recommended) in its words shows the mark, not the words", () => {
  const r = buildBrainstorms([node("q", { text: "Which?" })], [node("o", { text: "Send right away (recommended)" })], [{ source: "q", target: "o", edge_type: "PARENT_OF" }], plan);
  assert.equal(r.choices["o"]!.text, "Send right away");
  assert.equal(r.choices["o"]!.recommended, true);
});

test("a choice said aloud on a call keeps who said it and their words, until it is taken back", () => {
  assert.deepEqual(b.choices["o3"]!.said, { speaker: "Ben", quote: "the admin does it" });
  assert.equal(b.choices["o4"]!.said, null);
  const back = patchBrainstorms(b, { op: "unchoose", ref_id: "o3" })!;
  assert.equal(back.choices["o3"]!.state, "open");
  assert.equal(back.choices["o3"]!.said, null);
});


import {
  activeBrainstormForCard,
  activeBrainstormForQuestion,
  activeBrainstormQuestionIds,
  addActiveBrainstorm,
  addOptionRequest,
  brainstormStartJamieTurn,
  brainstormSummary,
  detectCompletedBrainstorms,
  dismissQuestionRequest,
  filterCompletedBrainstormsForSession,
  mergeBrainstormRequest,
  openByGoal,
  outcomeLabel,
  pruneCompletedBrainstorms,
  pruneSessionBrainstorms,
  recordSessionBrainstorm,
  removeActiveBrainstorm,
  rootOfAsk,
  SESSION_BRAINSTORM_SETTLE_GRACE_MS,
  setOutcomeRequest,
  settleSessionBrainstorm,
  shortQuestionTitle,
  snapshotBrainstorms,
  minimizeOptionRequest,
  reviveOptionRequest,
  startBrainstormRequest,
  undismissQuestionRequest,
} from "./brainstorm.ts";
import { brainstormSpatialLayout, SPATIAL_DOWNSTREAM_ID, SPATIAL_OUTCOME_ID } from "./thinktree.ts";
import { anchorHintForPoint, boundsOf, goalMap, MAX_PILLS_PER_ANCHOR } from "./map.ts";

test("buildBrainstorms reads makes, outcome review, anchor_hint, and PRODUCED lineage links", () => {
  const p = buildPlan(
    {
      goal: [node("g", { name: "Cloud Access", status: "active" })],
      group: [
        node("m1", { name: "Baseline", status: "done", sequence: 1 }),
        node("m2", { name: "Passkey Gate", status: "active", sequence: 2 }),
      ],
      work: [
        node("f1", { name: "WebAuthn prompt", status: "done", sequence: 1 }),
        node("f2", { name: "TOTP fallback", status: "active", sequence: 2 }),
      ],
    },
    [
      { source: "g", target: "m1", edge_type: "HAS_MILESTONE" },
      { source: "g", target: "m2", edge_type: "HAS_MILESTONE" },
      { source: "m2", target: "f1", edge_type: "HAS_FEATURE" },
      { source: "m2", target: "f2", edge_type: "HAS_FEATURE" },
      { source: "f2", target: "f1", edge_type: "DEPENDS_ON" },
    ],
  );
  const bs = buildBrainstorms(
    [
      node("q1", {
        text: "How should admins approve temporary credentials?",
        state: "decided",
        outcome: "worked_well",
        outcome_note: "Fast in staging.",
        anchor_hint: JSON.stringify({ target: "m2", placement: "before", label: "Before M2" }),
      }),
      node("q2", { text: "What fallback covers headless SSH?", state: "decided" }),
    ],
    [
      node("o1", { text: "WebAuthn passkey", state: "chosen", makes: JSON.stringify(["WebAuthn prompt"]) }),
      node("o2", { text: "Static keys", state: "open" }),
      node("o1a", { text: "6-digit TOTP", state: "chosen", makes: JSON.stringify(["WebAuthn prompt", "TOTP fallback"]) }),
      node("o1b", { text: "SMS code", state: "open" }),
    ],
    [
      { source: "q1", target: "m2", edge_type: "ABOUT" },
      { source: "q1", target: "o1", edge_type: "PARENT_OF" },
      { source: "q1", target: "o2", edge_type: "PARENT_OF" },
      { source: "o1", target: "q2", edge_type: "PARENT_OF" },
      { source: "q2", target: "o1a", edge_type: "PARENT_OF" },
      { source: "q2", target: "o1b", edge_type: "PARENT_OF" },
      { source: "q1", target: "f1", edge_type: "PRODUCED" },
      { source: "o1a", target: "f2", edge_type: "PRODUCED" },
    ],
    p,
  );
  assert.equal(bs.asks["q1"]!.outcome, "worked_well");
  assert.equal(bs.asks["q1"]!.outcomeNote, "Fast in staging.");
  assert.equal(outcomeLabel(bs.asks["q1"]!.outcome), "Worked well");
  assert.deepEqual(bs.asks["q1"]!.anchorHint, { target: "m2", placement: "before", label: "Before M2" });
  assert.deepEqual(bs.asks["q1"]!.produced, ["f1", "f2"]);
  assert.deepEqual(bs.producedBy["f1"], ["q1"]);
  assert.deepEqual(bs.producedBy["f2"], ["q1"]);
  assert.deepEqual(bs.choices["o1a"]!.makes, ["WebAuthn prompt", "TOTP fallback"]);
  assert.equal(rootOfAsk(bs, "o1a"), "q1");
  assert.equal(rootOfAsk(bs, "q2"), "q1");

  const sum = brainstormSummary(bs, "q1");
  assert.equal(sum.open, false);
  assert.equal(sum.openDecisions, 0);
  assert.equal(sum.totalDecisions, 2);
  assert.equal(sum.producedCount, 2);
  assert.equal(sum.outcome, "worked_well");

  // Inline pill layout anchors beside M2's plot and creates curved PRODUCED lineage arcs
  const mapLayout = goalMap(p, "g", bs);
  assert.equal(mapLayout.brainstormPills.length, 1);
  assert.equal(mapLayout.brainstormPills[0]!.id, "q1");
  assert.equal(mapLayout.brainstormPills[0]!.anchorId, "m2");
  const prodArcs = mapLayout.lineageArcs.filter((a) => a.kind === "produced");
  assert.equal(prodArcs.length, 2);
  assert.ok(prodArcs.every((a) => a.brainstormId === "q1" && a.tone === "done" && a.d.startsWith("M")));

  // Spatial drill-down lays out Q1 -> O1 (chosen top) -> Q2 -> O1A (chosen top) -> Downstream + Outcome left to right
  const sp = brainstormSpatialLayout(p, bs, "q1", { previewByAsk: {}, sizes: {}, addingOptionFor: null, addingFollowFor: null });
  assert.ok(sp.nodes["q1"]!.x < sp.nodes["o1"]!.x);
  assert.ok(sp.nodes["o1"]!.x < sp.nodes["q2"]!.x);
  assert.ok(sp.nodes["q2"]!.x < sp.nodes["o1a"]!.x);
  assert.ok(sp.nodes["o1a"]!.x < sp.nodes[SPATIAL_DOWNSTREAM_ID]!.x);
  assert.ok(sp.nodes["o1"]!.y < sp.nodes["o2"]!.y, "chosen option sits at top of column");
  assert.ok(sp.nodes["o1a"]!.y < sp.nodes["o1b"]!.y, "chosen follow-up option sits at top of column");
  assert.ok(sp.nodes[SPATIAL_OUTCOME_ID], "decided brainstorm shows Outcome Review card");
  assert.equal(sp.trace.allChosen, true);
  assert.deepEqual(sp.trace.producedCards, ["f1", "f2"]);
});


test("brainstormSpatialLayout deduplicates multi-parent legacy options cleanly without dropping nodes", () => {
  const p = buildPlan({ goal: [node("g", { name: "Goal", status: "active" })], group: [], work: [] }, []);
  const bs = buildBrainstorms(
    [node("r", { text: "Root?", state: "decided" }), node("f1", { text: "Follow 1?" }), node("f2", { text: "Follow 2?" })],
    [node("oa", { text: "Chosen A", state: "chosen" }), node("shared", { text: "Shared opt" }), node("u1", { text: "Unique 1" })],
    [
      { source: "r", target: "g", edge_type: "ABOUT" },
      { source: "r", target: "oa", edge_type: "PARENT_OF" },
      { source: "oa", target: "f1", edge_type: "PARENT_OF" },
      { source: "oa", target: "f2", edge_type: "PARENT_OF" },
      { source: "f1", target: "shared", edge_type: "PARENT_OF" },
      { source: "f1", target: "u1", edge_type: "PARENT_OF" },
      { source: "f2", target: "shared", edge_type: "PARENT_OF" },
    ],
    p,
  );
  const sp = brainstormSpatialLayout(p, bs, "r", { previewByAsk: {}, sizes: {}, addingOptionFor: null, addingFollowFor: null });
  const optNodes = sp.order.filter((id) => sp.nodes[id]!.kind === "option");
  // oa + shared under f1 + u1 under f1 + deduplicated shared under f2 = 4 distinct option nodes
  assert.equal(optNodes.length, 4);
  assert.equal(new Set(optNodes).size, 4);
  // Follow-up questions f1 and f2 are still open, so Create feature cards stays hidden.
  assert.equal(sp.nodes[SPATIAL_DOWNSTREAM_ID], undefined);
});

test("multiple brainstorms on one card stay compact with overflow chip beyond MAX_PILLS_PER_ANCHOR", () => {
  const p = buildPlan(
    { goal: [node("g", { name: "Goal", status: "active" })], group: [node("m1", { name: "M1", sequence: 1 })], work: [] },
    [{ source: "g", target: "m1", edge_type: "HAS_MILESTONE" }],
  );
  const qs = Array.from({ length: 5 }, (_, i) => node(`q${i + 1}`, { text: `Question ${i + 1}?`, seq: i + 1 }));
  const edges = qs.map((q) => ({ source: q.ref_id, target: "g", edge_type: "ABOUT" }));
  const bs = buildBrainstorms(qs, [], edges, p);
  const mapLayout = goalMap(p, "g", bs);
  assert.equal(mapLayout.brainstormPills.length, MAX_PILLS_PER_ANCHOR);
  assert.equal(mapLayout.overflowPills.length, 1);
  assert.equal(mapLayout.overflowPills[0]!.ids.length, 5 - MAX_PILLS_PER_ANCHOR);
  const box = boundsOf(mapLayout)!;
  assert.ok(box.y1 < 400, "bounded stack keeps map bounding box compact");
  const hint = anchorHintForPoint(p, mapLayout, "g", -50);
  assert.equal(hint?.target, "m1");
  assert.equal(hint?.placement, "before");
});

test("request builders & optimistic set_outcome produce exact ops payloads", () => {
  const start = startBrainstormRequest({ about: "m1", text: "How should caching work?", anchorHint: { target: "m1", placement: "before", label: "Before M1" } });
  assert.equal(start["op"], "add_question");
  assert.equal(start["about"], "m1");
  assert.ok(start["value"]!.includes("Before M1"));

  const opt = addOptionRequest({ parent: "q1", text: "Redis TTL", makes: ["Add Redis cache"] });
  assert.equal(opt["op"], "add_option");
  assert.equal(opt["value"], JSON.stringify(["Add Redis cache"]));

  const outReq = setOutcomeRequest("q1", { outcome: "revisit", note: "Latency spiked" });
  assert.deepEqual(outReq, { op: "set_outcome", ref_id: "q1", value: "revisit", text: "Latency spiked" });

  const mergeReq = mergeBrainstormRequest({
    rootId: "q1",
    targetMilestoneId: "__new__",
    milestoneTitle: "Cache rollout",
    features: [{ title: "Add Redis cache", step: 1, depsIdx: [], optionId: "o1" }],
    optionIds: ["o1"],
  });
  assert.equal(mergeReq["op"], "merge_brainstorm");
  assert.equal(mergeReq["target"], "__new__");
  assert.equal(mergeReq["text"], "Cache rollout");
  assert.deepEqual(JSON.parse(mergeReq["value"]!), {
    features: [{ title: "Add Redis cache", step: 1, optionId: "o1" }],
    optionIds: ["o1"],
  });

  const patched = patchBrainstorms(b, setOutcomeRequest("root", { outcome: "mixed", note: "Needs tweak" }))!;
  assert.equal(patched.asks["root"]!.outcome, "mixed");
  assert.equal(patched.asks["root"]!.outcomeNote, "Needs tweak");
  assert.equal(shortQuestionTitle("Short title"), "Short title");
});

test("brainstormStartJamieTurn builds exact canvas context and prompt directly from newly created question", () => {
  const turn = brainstormStartJamieTurn({
    questionId: "q-new-123",
    questionText: "How would we actually do enforced privacy?",
    aboutCard: { id: "m-2", title: "Privacy Layer", role: "group" },
    initiative: { id: "init-1", title: "Personalized Graph Walking" },
  });
  assert.ok(turn.about.includes('On the Infinite Canvas: looking at the brainstorm question "How would we actually do enforced privacy?" (ref_id q-new-123)'));
  assert.ok(turn.about.includes('about the milestone "Privacy Layer" (ref_id m-2)'));
  assert.ok(turn.about.includes('in the initiative "Personalized Graph Walking" (ref_id init-1)'));
  assert.ok(turn.about.includes('"This" and "it" mean the question q-new-123.'));
  assert.ok(turn.about.includes('root: "q-new-123"'));
  assert.ok(turn.about.includes("stadeum/canvas/canvas"));
  assert.ok(turn.prompt.includes("How would we actually do enforced privacy?"));
  assert.ok(turn.prompt.toLowerCase().includes("pros, cons, ratings"));
  assert.ok(turn.prompt.toLowerCase().includes("downstream features"));

  // Initiative-level brainstorm does not duplicate the initiative clause.
  const initTurn = brainstormStartJamieTurn({
    questionId: "q-root",
    questionText: "How should we stage this?",
    aboutCard: { id: "init-1", title: "Personalized Graph Walking", role: "goal" },
    initiative: { id: "init-1", title: "Personalized Graph Walking" },
  });
  assert.equal((initTurn.about.match(/ref_id init-1/g) ?? []).length, 1);

  // Follow-up question under a different root names both question ref_id and root ref_id.
  const followTurn = brainstormStartJamieTurn({
    questionId: "q-sub",
    rootId: "q-root",
    questionText: "How should keys rotate?",
    aboutCard: { id: "init-1", title: "Personalized Graph Walking", role: "goal" },
    initiative: { id: "init-1", title: "Personalized Graph Walking" },
  });
  assert.ok(followTurn.about.includes("(ref_id q-sub) (root ref_id q-root)"));
  assert.ok(followTurn.about.includes('root: "q-root"'));
  assert.ok(followTurn.about.includes('parent: "q-sub"'));
});

test("empty brainstorm spatial layout does NOT auto-open inline option card and opens it cleanly on explicit + Option", () => {
  const p = buildPlan(
    { goal: [node("g", { name: "Privacy", status: "active" })], group: [node("m1", { name: "M1", sequence: 1 })], work: [] },
    [{ source: "g", target: "m1", edge_type: "HAS_MILESTONE" }],
  );
  const emptyBs = buildBrainstorms(
    [node("q1", { text: "How would we actually do enforced privacy?", made_by: "user", by: "tomsmith-fa66b19bc00d9a6ebb8b" })],
    [],
    [{ source: "q1", target: "g", edge_type: "ABOUT" }],
    p,
  );

  // Resting state (addingOptionFor: null): zero inline-option cards auto-opened, and feature-creation box is hidden!
  const resting = brainstormSpatialLayout(p, emptyBs, "q1", {
    previewByAsk: {},
    sizes: {},
    addingOptionFor: null,
    addingFollowFor: null,
  });
  const inlineResting = resting.order.filter((id) => resting.nodes[id]!.kind === "inline-option");
  assert.equal(inlineResting.length, 0, "empty question must not auto-open inline option card");
  assert.equal(resting.nodes[SPATIAL_DOWNSTREAM_ID], undefined, "empty brainstorm hides Create feature cards box");

  // Explicit + Option click (addingOptionFor: "q1"): opens compact inline card in Col 1 with zero overlap.
  const adding = brainstormSpatialLayout(p, emptyBs, "q1", {
    previewByAsk: {},
    sizes: {},
    addingOptionFor: "q1",
    addingFollowFor: null,
  });
  const inlineAdding = adding.order.filter((id) => adding.nodes[id]!.kind === "inline-option");
  assert.equal(inlineAdding.length, 1);
  const askNode = adding.nodes["q1"]!;
  const optNode = adding.nodes[inlineAdding[0]!]!;
  assert.ok(askNode.x + askNode.w + 48 <= optNode.x, "Ask card and inline option card never collide");
  assert.equal(adding.nodes[SPATIAL_DOWNSTREAM_ID], undefined, "Create feature cards stays hidden while adding first option");
});

test("detectCompletedBrainstorms detects new agent brainstorms and agent options on existing brainstorms, ignoring manual edits", () => {
  const p = buildPlan(
    { goal: [node("g", { name: "Cloud Access", status: "active" })], group: [], work: [] },
    [],
  );
  const before = buildBrainstorms(
    [node("q-user", { text: "How should admins sign in?", made_by: "user" })],
    [],
    [{ source: "q-user", target: "g", edge_type: "ABOUT" }],
    p,
  );
  const snap = snapshotBrainstorms(before);

  // Manual option added by a person -> NOT detected as a completed agent brainstorm session.
  const manualAfter = buildBrainstorms(
    [node("q-user", { text: "How should admins sign in?", made_by: "user" })],
    [node("o-person", { text: "Passkey", made_by: "user" })],
    [
      { source: "q-user", target: "g", edge_type: "ABOUT" },
      { source: "q-user", target: "o-person", edge_type: "PARENT_OF" },
    ],
    p,
  );
  assert.deepEqual(detectCompletedBrainstorms(snap, manualAfter), []);

  // Agent adds 2 options to the user's brainstorm -> detected!
  const agentOptsAfter = buildBrainstorms(
    [node("q-user", { text: "How should admins sign in?", made_by: "user" })],
    [
      node("o-a", { text: "WebAuthn passkey", made_by: "model" }),
      node("o-b", { text: "Hardware YubiKey", made_by: "model" }),
    ],
    [
      { source: "q-user", target: "g", edge_type: "ABOUT" },
      { source: "q-user", target: "o-a", edge_type: "PARENT_OF" },
      { source: "q-user", target: "o-b", edge_type: "PARENT_OF" },
    ],
    p,
  );
  assert.deepEqual(detectCompletedBrainstorms(snap, agentOptsAfter), [
    { rootId: "q-user", newOptions: 2, isNewRoot: false },
  ]);

  // Agent creates a brand new root brainstorm with options -> detected!
  const agentRootAfter = buildBrainstorms(
    [
      node("q-user", { text: "How should admins sign in?", made_by: "user" }),
      node("q-agent", { text: "How should credentials expire?", made_by: "model", created_at: 200 }),
    ],
    [node("o-c", { text: "15-minute TTL", made_by: "model" })],
    [
      { source: "q-user", target: "g", edge_type: "ABOUT" },
      { source: "q-agent", target: "g", edge_type: "ABOUT" },
      { source: "q-agent", target: "o-c", edge_type: "PARENT_OF" },
    ],
    p,
  );
  assert.deepEqual(detectCompletedBrainstorms(snap, agentRootAfter), [
    { rootId: "q-agent", newOptions: 1, isNewRoot: true },
  ]);
});

test("minimized options parse graph fields, sort below active options, and build minimize/revive ops", () => {
  assert.deepEqual(minimizeOptionRequest("o2"), { op: "minimize", ref_id: "o2" });
  assert.deepEqual(reviveOptionRequest("o2"), { op: "revive", ref_id: "o2" });

  const p = buildPlan({ goal: [node("g", { name: "Payouts", status: "active" })], group: [], work: [] }, []);
  const bs = buildBrainstorms(
    [node("q1", { text: "How should payouts be approved?", seq: 1 })],
    [
      node("o1", { text: "Manual Mark OK for all payouts", seq: 2, minimized: true, minimized_by: "tomsmith-fa66b19bc00d9a6ebb8b", minimized_at: 1700000000000 }),
      node("o2", { text: "Auto-approve under threshold", seq: 3 }),
    ],
    [
      { source: "q1", target: "g", edge_type: "ABOUT" },
      { source: "q1", target: "o1", edge_type: "PARENT_OF" },
      { source: "q1", target: "o2", edge_type: "PARENT_OF" },
    ],
    p,
  );
  assert.equal(bs.choices["o1"]!.minimized, true);
  assert.equal(bs.choices["o1"]!.minimizedBy, "tomsmith-fa66b19bc00d9a6ebb8b");
  assert.equal(bs.choices["o1"]!.minimizedAt, 1700000000000);
  assert.equal(bs.choices["o2"]!.minimized, false);
  assert.equal(bs.choices["o2"]!.minimizedBy, null);

  const sp = brainstormSpatialLayout(p, bs, "q1", { previewByAsk: {}, sizes: {}, addingOptionFor: null, addingFollowFor: null });
  assert.ok(sp.nodes["o2"]!.y < sp.nodes["o1"]!.y, "active options sit above minimized options");
  assert.ok(sp.nodes["o1"]!.h < sp.nodes["o2"]!.h, "minimized options estimate compactly");
});

test("dismissQuestionRequest / undismissQuestionRequest minimize & grey out decisions non-destructively and restore previous state", () => {
  assert.deepEqual(dismissQuestionRequest("q1"), { op: "dismiss", ref_id: "q1" });
  assert.deepEqual(undismissQuestionRequest("q1"), { op: "undismiss", ref_id: "q1" });

  const p = buildPlan(
    {
      goal: [node("g", { name: "Platform", status: "active" })],
      group: [node("m1", { name: "M1", status: "active", sequence: 1 })],
      work: [node("f1", { name: "Feature 1", status: "active", sequence: 1 })],
    },
    [
      { source: "g", target: "m1", edge_type: "HAS_MILESTONE" },
      { source: "m1", target: "f1", edge_type: "HAS_FEATURE" },
    ],
  );
  const bs = buildBrainstorms(
    [
      node("q-call", { text: "How should context be scoped?", state: "open", call_job: "call-1", call_lines: "[1,2]", source: "call" }),
      node("q-decided", { text: "Which auth method?", state: "decided", outcome: "worked_well" }),
      node("t-root", { text: "Rollout topic", state: "open" }),
      node("t-open", { text: "Open sub-decision", state: "open" }),
      node("t-done", { text: "Decided sub-decision", state: "decided" }),
    ],
    [
      node("o-call-1", { text: "Extra-high effort", state: "open" }),
      node("o-dec-1", { text: "Passkeys", state: "chosen" }),
      node("o-top-1", { text: "Canary", state: "open" }),
      node("o-top-2", { text: "Blue/green", state: "chosen" }),
    ],
    [
      { source: "q-call", target: "g", edge_type: "ABOUT" },
      { source: "q-call", target: "o-call-1", edge_type: "PARENT_OF" },
      { source: "q-decided", target: "g", edge_type: "ABOUT" },
      { source: "q-decided", target: "o-dec-1", edge_type: "PARENT_OF" },
      { source: "q-decided", target: "f1", edge_type: "PRODUCED" },
      { source: "t-root", target: "g", edge_type: "ABOUT" },
      { source: "t-root", target: "t-open", edge_type: "PARENT_OF" },
      { source: "t-root", target: "t-done", edge_type: "PARENT_OF" },
      { source: "t-open", target: "o-top-1", edge_type: "PARENT_OF" },
      { source: "t-done", target: "o-top-2", edge_type: "PARENT_OF" },
    ],
    p,
  );

  // Dismissing an open call-sourced decision keeps it and its options on the canvas, marks it dismissed,
  // removes it from open counts, collapses its options in spatial layout, and preserves its open state for Undo.
  assert.equal(openByGoal(p, bs)["g"], 2);
  const afterCall = patchBrainstorms(bs, dismissQuestionRequest("q-call"))!;
  assert.equal(afterCall.asks["q-call"]!.dismissed, true);
  assert.equal(afterCall.asks["q-call"]!.open, true, "underlying open state is preserved for Undo");
  assert.ok(afterCall.choices["o-call-1"], "options are preserved in graph/state for Undo");
  assert.ok(afterCall.byCard["g"]!.includes("q-call"), "dismissed decision remains on the canvas");
  assert.equal(brainstormSummary(afterCall, "q-call").open, false);
  assert.equal(brainstormSummary(afterCall, "q-call").dismissed, true);
  assert.equal(openByGoal(p, afterCall)["g"], 1);
  const spDismissedOpen = brainstormSpatialLayout(p, afterCall, "q-call", { previewByAsk: {}, sizes: {}, addingOptionFor: null, addingFollowFor: null });
  assert.equal(spDismissedOpen.trace.dismissed, true);
  assert.equal(spDismissedOpen.trace.openCount, 0);
  assert.deepEqual(spDismissedOpen.order, ["q-call"], "dismissed root with no produced features collapses to minimized card");

  // Undo restores the open decision and re-expands its options.
  const restoredCall = patchBrainstorms(afterCall, undismissQuestionRequest("q-call"))!;
  assert.equal(restoredCall.asks["q-call"]!.dismissed, false);
  assert.equal(restoredCall.asks["q-call"]!.open, true);
  assert.equal(brainstormSummary(restoredCall, "q-call").open, true);
  assert.equal(openByGoal(p, restoredCall)["g"], 2);
  const spRestoredOpen = brainstormSpatialLayout(p, restoredCall, "q-call", { previewByAsk: {}, sizes: {}, addingOptionFor: null, addingFollowFor: null });
  assert.equal(spRestoredOpen.trace.dismissed, false);
  assert.ok(spRestoredOpen.order.includes("o-call-1"), "options re-expand on Undo");

  // Dismissing a decided decision preserves its decided state, chosen option, outcome, and PRODUCED lineage.
  const afterDecided = patchBrainstorms(afterCall, dismissQuestionRequest("q-decided"))!;
  assert.equal(afterDecided.asks["q-decided"]!.dismissed, true);
  assert.equal(afterDecided.asks["q-decided"]!.open, false, "underlying decided state is preserved for Undo");
  assert.equal(afterDecided.choices["o-dec-1"]!.state, "chosen");
  assert.deepEqual(afterDecided.producedBy["f1"], ["q-decided"]);
  const spDismissedDecided = brainstormSpatialLayout(p, afterDecided, "q-decided", { previewByAsk: {}, sizes: {}, addingOptionFor: null, addingFollowFor: null });
  assert.equal(spDismissedDecided.trace.dismissed, true);
  assert.ok(spDismissedDecided.order.includes(SPATIAL_DOWNSTREAM_ID), "produced map features stay visible alongside dismissed decided card");

  // Undo restores the decided decision with its chosen option intact.
  const restoredDecided = patchBrainstorms(afterDecided, undismissQuestionRequest("q-decided"))!;
  assert.equal(restoredDecided.asks["q-decided"]!.dismissed, false);
  assert.equal(restoredDecided.asks["q-decided"]!.open, false);
  assert.equal(restoredDecided.choices["o-dec-1"]!.state, "chosen");

  // Dismissing the only open sub-decision under a topic flips the topic from open -> decided, and Undo flips it back.
  assert.equal(afterDecided.asks["t-root"]!.open, true);
  const afterSub = patchBrainstorms(afterDecided, dismissQuestionRequest("t-open"))!;
  assert.equal(afterSub.asks["t-open"]!.dismissed, true);
  assert.equal(afterSub.asks["t-root"]!.open, false);
  assert.equal(brainstormSummary(afterSub, "t-root").open, false);
  const restoredSub = patchBrainstorms(afterSub, undismissQuestionRequest("t-open"))!;
  assert.equal(restoredSub.asks["t-open"]!.dismissed, false);
  assert.equal(restoredSub.asks["t-root"]!.open, true);
  assert.equal(brainstormSummary(restoredSub, "t-root").open, true);
});

test("Create feature cards box stays hidden until every open question has a chosen option, and brainstorming status card sits beside the question", () => {
  const p = buildPlan(
    { goal: [node("g", { name: "Auth", status: "active" })], group: [node("m1", { name: "M1", sequence: 1 })], work: [] },
    [{ source: "g", target: "m1", edge_type: "HAS_MILESTONE" }],
  );

  // 1. Empty brainstorm with Jamie actively brainstorming -> shows brainstorming card, hides Create feature cards.
  const emptyBs = buildBrainstorms(
    [node("q1", { text: "How should admins sign in?" })],
    [],
    [{ source: "q1", target: "g", edge_type: "ABOUT" }],
    p,
  );
  const spBrainstorming = brainstormSpatialLayout(p, emptyBs, "q1", {
    previewByAsk: {},
    sizes: {},
    addingOptionFor: null,
    addingFollowFor: null,
    brainstormingFor: new Set(["q1"]),
  });
  const bsNodes = spBrainstorming.order.filter((id) => spBrainstorming.nodes[id]!.kind === "brainstorming");
  assert.equal(bsNodes.length, 1);
  assert.ok(spBrainstorming.nodes["q1"]!.x + spBrainstorming.nodes["q1"]!.w + 48 <= spBrainstorming.nodes[bsNodes[0]!]!.x);
  assert.equal(spBrainstorming.nodes[SPATIAL_DOWNSTREAM_ID], undefined);

  // 2. Options exist, none chosen yet -> Create feature cards still hidden.
  const openOptsBs = buildBrainstorms(
    [node("q1", { text: "How should admins sign in?" }), node("q2", { text: "What fallback?" })],
    [
      node("o1", { text: "Passkey", makes: JSON.stringify(["Passkey flow"]) }),
      node("o2", { text: "Password" }),
      node("o2a", { text: "TOTP", makes: JSON.stringify(["TOTP fallback"]) }),
    ],
    [
      { source: "q1", target: "g", edge_type: "ABOUT" },
      { source: "q1", target: "o1", edge_type: "PARENT_OF" },
      { source: "q1", target: "o2", edge_type: "PARENT_OF" },
      { source: "o1", target: "q2", edge_type: "PARENT_OF" },
      { source: "q2", target: "o2a", edge_type: "PARENT_OF" },
    ],
    p,
  );
  const spUnchosen = brainstormSpatialLayout(p, openOptsBs, "q1", {
    previewByAsk: {},
    sizes: {},
    addingOptionFor: null,
    addingFollowFor: null,
  });
  assert.equal(spUnchosen.trace.allChosen, false);
  assert.equal(spUnchosen.nodes[SPATIAL_DOWNSTREAM_ID], undefined);

  // 3. Root option chosen, but follow-up q2 still open -> Create feature cards still hidden.
  const partialBs = patchBrainstorms(openOptsBs, { op: "choose", ref_id: "o1" })!;
  const spPartial = brainstormSpatialLayout(p, partialBs, "q1", {
    previewByAsk: {},
    sizes: {},
    addingOptionFor: null,
    addingFollowFor: null,
  });
  assert.equal(spPartial.trace.allChosen, false);
  assert.equal(spPartial.trace.openCount, 1);
  assert.equal(spPartial.nodes[SPATIAL_DOWNSTREAM_ID], undefined);

  // 4. Follow-up q2 also chosen -> allChosen is true, Create feature cards appears at y = 0.
  const completeBs = patchBrainstorms(partialBs, { op: "choose", ref_id: "o2a" })!;
  const spComplete = brainstormSpatialLayout(p, completeBs, "q1", {
    previewByAsk: {},
    sizes: {},
    addingOptionFor: null,
    addingFollowFor: null,
  });
  assert.equal(spComplete.trace.allChosen, true);
  assert.ok(spComplete.nodes[SPATIAL_DOWNSTREAM_ID], "Create feature cards appears once every open question has a chosen option");
  assert.equal(spComplete.nodes[SPATIAL_DOWNSTREAM_ID]!.y, 0);
});

test("ActiveBrainstormTurn helpers track, deduplicate, look up, and clear in-progress brainstorm turns", () => {
  const p = buildPlan({ goal: [node("g", { name: "Auth", status: "active" })], group: [], work: [] }, []);
  let list = addActiveBrainstorm([], {
    id: "t1",
    session: "s1",
    cardId: "g",
    questionId: "q1",
    rootId: "q1",
    label: "How should admins sign in?",
    startedAt: 1000,
    initialOptionCount: 0,
  });
  assert.equal(list.length, 1);
  assert.equal(activeBrainstormForCard(list, "g")?.id, "t1");
  assert.equal(activeBrainstormForQuestion(list, "q1")?.id, "t1");
  assert.deepEqual([...activeBrainstormQuestionIds(list)], ["q1"]);

  // Re-triggering on the same question replaces the prior entry rather than duplicating.
  list = addActiveBrainstorm(list, {
    id: "t2",
    session: "s2",
    cardId: "g",
    questionId: "q1",
    rootId: "q1",
    label: "How should admins sign in?",
    startedAt: 2000,
    initialOptionCount: 0,
  });
  assert.equal(list.length, 1);
  assert.equal(list[0]!.id, "t2");

  // Pruning does not clear before options land.
  const emptyBs = buildBrainstorms([node("q1", { text: "How?" })], [], [{ source: "q1", target: "g", edge_type: "ABOUT" }], p);
  assert.equal(pruneCompletedBrainstorms(list, emptyBs).length, 1);

  // Pruning clears as soon as new options land on q1.
  const withOptBs = buildBrainstorms(
    [node("q1", { text: "How?" })],
    [node("o1", { text: "Passkey" })],
    [
      { source: "q1", target: "g", edge_type: "ABOUT" },
      { source: "q1", target: "o1", edge_type: "PARENT_OF" },
    ],
    p,
  );
  assert.equal(pruneCompletedBrainstorms(list, withOptBs).length, 0);

  // Removing by turn id clears when Jamie finishes, errors, or is stopped.
  assert.equal(removeActiveBrainstorm(list, "t2").length, 0);
});

test("filterCompletedBrainstormsForSession suppresses brainstorm alerts for other sessions/users and allows only this session's turns", () => {
  const p = buildPlan(
    {
      goal: [
        node("g1", { name: "Initiative A", status: "active" }),
        node("g2", { name: "Initiative B", status: "active" }),
      ],
      group: [],
      work: [],
    },
    [],
  );

  const before = buildBrainstorms(
    [node("q1", { text: "Auth strategy?", by: "person" })],
    [],
    [{ source: "q1", target: "g1", edge_type: "ABOUT" }],
    p,
  );
  const snap = snapshotBrainstorms(before);

  // Another user/session updates q1 on Initiative A AND starts a new brainstorm q2 on Initiative B.
  const after = buildBrainstorms(
    [
      node("q1", { text: "Auth strategy?", by: "person" }),
      node("q2", { text: "Pricing model?", by: "agent" }),
    ],
    [node("o1", { text: "Passkeys", by: "agent" })],
    [
      { source: "q1", target: "g1", edge_type: "ABOUT" },
      { source: "q1", target: "o1", edge_type: "PARENT_OF" },
      { source: "q2", target: "g2", edge_type: "ABOUT" },
    ],
    p,
  );

  const detected = detectCompletedBrainstorms(snap, after);
  assert.equal(detected.length, 2);

  // A session that did not start any brainstorm gets NO alerts for either brainstorm.
  assert.deepEqual(filterCompletedBrainstormsForSession(detected, after, [], 10_000), []);

  // A session that started q1 only sees q1, NOT q2 from another user/session.
  let own = recordSessionBrainstorm([], {
    id: "turn-1",
    rootId: "q1",
    cardId: "g1",
    startedAt: 1_000,
    settledAt: null,
  });
  assert.deepEqual(
    filterCompletedBrainstormsForSession(detected, after, own, 10_000).map((c) => c.rootId),
    ["q1"],
  );

  // A session that started a card-level brainstorm on g2 (rootId not yet known) sees q2 about g2, not q1.
  const cardTurn = recordSessionBrainstorm([], {
    id: "turn-2",
    rootId: null,
    cardId: "g2",
    startedAt: 2_000,
    settledAt: null,
  });
  assert.deepEqual(
    filterCompletedBrainstormsForSession(detected, after, cardTurn, 10_000).map((c) => c.rootId),
    ["q2"],
  );

  // After turn-1 settles, it still matches during the grace window for debounced graph refreshes...
  own = settleSessionBrainstorm(own, "turn-1", 10_000);
  assert.deepEqual(
    filterCompletedBrainstormsForSession(detected, after, own, 10_000 + SESSION_BRAINSTORM_SETTLE_GRACE_MS - 1).map((c) => c.rootId),
    ["q1"],
  );

  // ...and once past the grace window, later updates by other users/sessions to q1 do NOT alert this session.
  const expiredAt = 10_000 + SESSION_BRAINSTORM_SETTLE_GRACE_MS + 1;
  assert.deepEqual(pruneSessionBrainstorms(own, expiredAt), []);
  assert.deepEqual(filterCompletedBrainstormsForSession(detected, after, own, expiredAt), []);
});


