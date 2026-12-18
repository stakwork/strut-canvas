import assert from "node:assert/strict";
import test from "node:test";
import {
  CANVAS_VIEW_STATE_VERSION,
  HOME_BOARD,
  cameraKey,
  hasDeepLinkNavigation,
  parseCanvasViewState,
  resolveCanvasViewState,
  roundCamera,
  sameCanvasViewState,
  upsertCamera,
  type CanvasViewState,
  type LiveCanvasIndex,
} from "./viewState.ts";

const OVERLAY_KEYS = ["why", "jamie", "detail", "menu", "palette", "ctx", "create", "arc", "composer", "brainstorm-done"] as const;

function makeLive(overrides: Partial<LiveCanvasIndex> = {}): LiveCanvasIndex {
  return {
    goalIds: new Set(["goal-1", "goal-2"]),
    cardRoles: new Map([
      ["goal-1", "goal"],
      ["goal-2", "goal"],
      ["ms-1", "group"],
      ["feat-1", "work"],
    ]),
    askIds: new Set(["ask-1", "ask-2"]),
    choiceIds: new Set(["opt-1", "opt-2"]),
    storiesByGoal: { "goal-1": ["story-1"] },
    requirementToStory: new Map([["req-1", "story-1"]]),
    overlayKeys: OVERLAY_KEYS,
    ...overrides,
  };
}

function makeState(overrides: Partial<CanvasViewState> = {}): CanvasViewState {
  return {
    version: CANVAS_VIEW_STATE_VERSION,
    board: "goal-1",
    activeBrainstorm: null,
    cameras: {
      [HOME_BOARD]: { x: 10, y: 20, z: 0.8 },
      "goal:goal-1": { x: -120.5, y: 44.25, z: 0.9125 },
      "brainstorm:ask-1": { x: 30, y: -15, z: 0.75 },
    },
    picked: "feat-1",
    details: { tab: "deps", showArch: true },
    everything: true,
    brainstormFilter: true,
    showCrossArcs: true,
    openOverflow: "ms-1",
    openArtOverflow: "feat-1",
    brainstormPreviewByAsk: { "ask-1": "opt-1" },
    whySheet: { open: true, story: "story-1", requirement: "req-1", briefExpanded: true },
    jamie: { open: false, thread: "sess-1" },
    trail: ["goal-1", "ms-1"],
    overlayOrder: [...OVERLAY_KEYS],
    updatedAt: 1000,
    ...overrides,
  };
}

test("cameraKey builds stable keys for home, initiative, and brainstorm views", () => {
  assert.equal(cameraKey(HOME_BOARD, null), HOME_BOARD);
  assert.equal(cameraKey("goal-1", null), "goal:goal-1");
  assert.equal(cameraKey("goal-1", "ask-1"), "brainstorm:ask-1");
});

test("roundCamera rounds coordinates and rejects invalid values", () => {
  assert.deepEqual(roundCamera({ x: 12.3456, y: -98.7654, z: 0.876543 }), { x: 12.35, y: -98.77, z: 0.8765 });
  assert.equal(roundCamera({ x: Number.NaN, y: 0, z: 1 }), null);
  assert.equal(roundCamera({ x: 0, y: 0, z: 0 }), null);
  assert.equal(roundCamera({ x: 0, y: 0, z: -0.5 }), null);
});

test("upsertCamera updates in place and evicts oldest keys past max", () => {
  let cams = upsertCamera({}, "a", { x: 1, y: 2, z: 1 }, 2);
  cams = upsertCamera(cams, "b", { x: 3, y: 4, z: 1 }, 2);
  cams = upsertCamera(cams, "c", { x: 5, y: 6, z: 1 }, 2);
  assert.deepEqual(Object.keys(cams), ["b", "c"]);
  // Updating "b" refreshes its recency
  cams = upsertCamera(cams, "b", { x: 30, y: 40, z: 0.5 }, 2);
  cams = upsertCamera(cams, "d", { x: 7, y: 8, z: 1 }, 2);
  assert.deepEqual(Object.keys(cams), ["b", "d"]);
  assert.deepEqual(cams["b"], { x: 30, y: 40, z: 0.5 });
});

test("parseCanvasViewState validates structure and strips pending or malformed values", () => {
  assert.equal(parseCanvasViewState(null), null);
  assert.equal(parseCanvasViewState({ version: 99 }), null);

  const parsed = parseCanvasViewState({
    version: 1,
    board: "__pending_123",
    activeBrainstorm: "ask-1",
    cameras: {
      [HOME_BOARD]: { x: 10.123, y: 20.987, z: 1.23456 },
      "goal:__pending_1": { x: 0, y: 0, z: 1 },
      bad: { x: Number.POSITIVE_INFINITY, y: 0, z: 1 },
    },
    picked: "__pending_card",
    details: { tab: "invalid-tab", showArch: true },
    everything: true,
    brainstormFilter: false,
    showCrossArcs: true,
    trail: ["goal-1", "__pending_2", "ms-1"],
    overlayOrder: ["jamie", "why", "jamie"],
  });

  assert.ok(parsed);
  assert.equal(parsed.board, HOME_BOARD);
  assert.equal(parsed.picked, null);
  assert.equal(parsed.details.tab, "overview");
  assert.equal(parsed.details.showArch, true);
  assert.deepEqual(parsed.cameras, { [HOME_BOARD]: { x: 10.12, y: 20.99, z: 1.2346 } });
  assert.deepEqual(parsed.trail, ["goal-1", "ms-1"]);
  assert.deepEqual(parsed.overlayOrder, ["jamie", "why"]);
});

test("resolveCanvasViewState restores exact map, camera, selection, details, and Why sheet", () => {
  const saved = makeState();
  const resolved = resolveCanvasViewState(saved, makeLive());

  assert.equal(resolved.board, "goal-1");
  assert.equal(resolved.activeBrainstorm, null);
  assert.deepEqual(resolved.camera, { x: -120.5, y: 44.25, z: 0.9125 });
  assert.equal(resolved.picked, "feat-1");
  assert.deepEqual(resolved.details, { tab: "deps", showArch: true });
  assert.equal(resolved.everything, true);
  assert.equal(resolved.brainstormFilter, true);
  assert.equal(resolved.showCrossArcs, true);
  assert.equal(resolved.openOverflow, "ms-1");
  assert.equal(resolved.openArtOverflow, "feat-1");
  assert.deepEqual(resolved.whySheet, { open: true, story: "story-1", requirement: "req-1", briefExpanded: true });
  assert.deepEqual(resolved.jamie, { open: false, thread: "sess-1" });
  assert.deepEqual(resolved.trail, ["goal-1", "ms-1"]);
});

test("resolveCanvasViewState restores brainstorm spatial view with prior map camera", () => {
  const saved = makeState({
    activeBrainstorm: "ask-1",
    picked: "opt-1",
    whySheet: { open: false, story: null, requirement: null, briefExpanded: false },
    jamie: { open: true, thread: "sess-42" },
  });
  const resolved = resolveCanvasViewState(saved, makeLive());

  assert.equal(resolved.board, "goal-1");
  assert.equal(resolved.activeBrainstorm, "ask-1");
  assert.deepEqual(resolved.camera, { x: 30, y: -15, z: 0.75 });
  assert.deepEqual(resolved.savedMapCamera, { x: -120.5, y: 44.25, z: 0.9125 });
  assert.equal(resolved.picked, "opt-1");
  assert.deepEqual(resolved.brainstormPreviewByAsk, { "ask-1": "opt-1" });
  assert.deepEqual(resolved.jamie, { open: true, thread: "sess-42" });
});

test("resolveCanvasViewState falls back gracefully when initiative or brainstorm was deleted", () => {
  // Deleted initiative -> falls back to home map with home camera preserved
  const deletedGoal = resolveCanvasViewState(makeState({ board: "goal-deleted" }), makeLive());
  assert.equal(deletedGoal.board, HOME_BOARD);
  assert.equal(deletedGoal.activeBrainstorm, null);
  assert.equal(deletedGoal.picked, null);
  assert.equal(deletedGoal.whySheet.open, false);
  assert.deepEqual(deletedGoal.camera, { x: 10, y: 20, z: 0.8 });
  assert.equal(deletedGoal.everything, true);

  // Deleted brainstorm -> falls back to initiative map with initiative camera preserved
  const deletedBs = resolveCanvasViewState(
    makeState({ activeBrainstorm: "ask-deleted", picked: "opt-deleted" }),
    makeLive(),
  );
  assert.equal(deletedBs.board, "goal-1");
  assert.equal(deletedBs.activeBrainstorm, null);
  assert.equal(deletedBs.picked, null);
  assert.deepEqual(deletedBs.camera, { x: -120.5, y: 44.25, z: 0.9125 });
});

test("resolveCanvasViewState sanitizes invalid tabs, deleted stories, and panel mutual exclusion", () => {
  const saved = makeState({
    picked: "goal-1",
    details: { tab: "deps", showArch: false }, // goals don't have a deps tab
    whySheet: { open: true, story: "story-deleted", requirement: "req-deleted", briefExpanded: false },
    jamie: { open: true, thread: "sess-1" }, // cannot be open simultaneously with Why sheet
  });
  const resolved = resolveCanvasViewState(saved, makeLive());
  assert.equal(resolved.details.tab, "overview");
  assert.equal(resolved.whySheet.open, true);
  assert.equal(resolved.whySheet.story, null);
  assert.equal(resolved.whySheet.requirement, null);
  assert.equal(resolved.jamie.open, false);
});

test("sameCanvasViewState ignores updatedAt and detects structural changes", () => {
  const a = makeState({ updatedAt: 100 });
  const b = makeState({ updatedAt: 999 });
  assert.equal(sameCanvasViewState(a, b), true);

  const moved = makeState({ cameras: { ...a.cameras, "goal:goal-1": { x: -121, y: 44.25, z: 0.9125 } } });
  assert.equal(sameCanvasViewState(a, moved), false);

  const switchedTab = makeState({ details: { tab: "work", showArch: true } });
  assert.equal(sameCanvasViewState(a, switchedTab), false);
});

test("hasDeepLinkNavigation detects navigation params and ignores empty inputs", () => {
  assert.equal(hasDeepLinkNavigation(undefined), false);
  assert.equal(hasDeepLinkNavigation({}), false);
  assert.equal(hasDeepLinkNavigation({ sim: "1" }), false);
  assert.equal(hasDeepLinkNavigation({ at: "feat-1" }), true);
  assert.equal(hasDeepLinkNavigation({ present: "job-1" }), true);
  assert.equal(hasDeepLinkNavigation({ view: "calls" }), true);
});
