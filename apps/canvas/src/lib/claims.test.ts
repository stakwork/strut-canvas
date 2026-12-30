import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addClaimRequest,
  boardKeyForGoal,
  buildClaims,
  canReverseClaimChain,
  connectBoxes,
  linkClaimRequest,
  moveClaimRequest,
  patchClaims,
  placedClaimsForBoard,
  unlinkClaimRequest,
  wouldClaimChainCycle,
} from "./claims.ts";

const sample = buildClaims({
  claims: [
    {
      ref_id: "c1",
      id: "canvas-1",
      name: "Graph-native planning keeps context together",
      claim_text: "Graph-native planning keeps context together",
      speaker_name: "Paul",
      canvas_board: "goal:g1",
      canvas_x: 100,
      canvas_y: 200,
      created_at: 10,
      updated_at: 10,
    },
    {
      ref_id: "c2",
      id: "canvas-2",
      name: "Claims should link to any canvas object",
      claim_text: "Claims should link to any canvas object",
      speaker_name: "Paul",
      canvas_board: "goal:g1",
      canvas_x: 420,
      canvas_y: 200,
      created_at: 20,
      updated_at: 20,
    },
    {
      ref_id: "c3",
      id: "canvas-3",
      name: "Product-level thesis",
      claim_text: "Product-level thesis",
      speaker_name: "Paul",
      canvas_board: "product:p1",
      canvas_x: 50,
      canvas_y: 50,
      created_at: 30,
      updated_at: 30,
    },
  ],
  chains: [{ from: "c1", to: "c2" }],
  links: [{ claim_id: "c2", target_id: "f1", target_type: "Feature", target_name: "Add claim cards" }],
});

test("claims model builds chains and target indexes cleanly", () => {
  assert.deepEqual(sample.byId["c1"]?.leadsTo, ["c2"]);
  assert.deepEqual(sample.byId["c2"]?.fromClaims, ["c1"]);
  assert.deepEqual(sample.byTarget["f1"], ["c2"]);
});

test("claims model detects cycles and validates chain reversals", () => {
  assert.equal(wouldClaimChainCycle(sample, "c1", "c1"), true);
  assert.equal(wouldClaimChainCycle(sample, "c2", "c1"), true);
  assert.equal(wouldClaimChainCycle(sample, "c2", "c3"), false);
  assert.equal(canReverseClaimChain(sample, "c1", "c2"), true);
});

test("placedClaimsForBoard filters by board and auto-positions externally linked claims", () => {
  const onGoal = placedClaimsForBoard(sample, boardKeyForGoal("g1"), { f1: { x: 300, y: 100, w: 180, h: 60 } });
  assert.deepEqual(onGoal.map((p) => p.claim.id), ["c1", "c2"]);
  assert.equal(onGoal[0]!.x, 100);

  const ext = buildClaims({
    claims: [
      {
        ref_id: "c4",
        id: "ext-4",
        name: "External claim",
        claim_text: "External claim",
        speaker_name: null,
        canvas_board: null,
        canvas_x: null,
        canvas_y: null,
        created_at: 1,
        updated_at: 1,
      },
    ],
    chains: [],
    links: [{ claim_id: "c4", target_id: "f1", target_type: "Feature", target_name: "Feat" }],
  });
  const surfaced = placedClaimsForBoard(ext, "goal:g1", { f1: { x: 300, y: 200, w: 180, h: 60 } });
  assert.equal(surfaced.length, 1);
  assert.equal(surfaced[0]!.x, 300);
});

test("patchClaims updates move, edit, link, unlink, and remove optimistically", () => {
  const moved = patchClaims(sample, moveClaimRequest("c1", { x: 222, y: 333 }));
  assert.equal(moved?.byId["c1"]?.x, 222);
  assert.equal(moved?.byId["c1"]?.y, 333);

  const chained = patchClaims(sample, linkClaimRequest("c2", "c3"));
  assert.deepEqual(chained?.byId["c2"]?.leadsTo, ["c3"]);
  assert.deepEqual(chained?.byId["c3"]?.fromClaims, ["c2"]);

  const unchained = patchClaims(chained!, unlinkClaimRequest("c2", "c3"));
  assert.deepEqual(unchained?.byId["c2"]?.leadsTo, []);

  const linkedObj = patchClaims(sample, linkClaimRequest("c1", "m1"));
  assert.deepEqual(linkedObj?.byTarget["m1"], ["c1"]);

  const removed = patchClaims(sample, { op: "remove", ref_id: "c1" });
  assert.equal(removed?.byId["c1"], undefined);
  assert.deepEqual(removed?.byId["c2"]?.fromClaims, []);
});

test("connectBoxes and addClaimRequest build expected geometry and payloads", () => {
  const conn = connectBoxes({ x: 0, y: 0, w: 200, h: 100 }, { x: 300, y: 0, w: 200, h: 100 });
  assert.equal(conn.x1, 200);
  assert.equal(conn.x2, 296);
  assert.ok(conn.d.startsWith("M200,50 C"));

  const req = addClaimRequest({ text: "Ship small", board: "goal:g1", x: 10.6, y: 20.2, aboutId: "g1" });
  assert.equal(req.op, "add_claim");
  assert.equal(req.about, "g1");
  assert.deepEqual(JSON.parse(req.value!), { board: "goal:g1", x: 11, y: 20 });
});
