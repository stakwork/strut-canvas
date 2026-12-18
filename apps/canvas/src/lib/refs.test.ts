import test from "node:test";
import assert from "node:assert/strict";
import { buildCanvasRefIndex, linkifyMarkdownRefs, parseCanvasHref, tokenizeCanvasRefs } from "./refs.ts";
import type { Plan } from "./plan.ts";
import type { Brainstorms } from "./brainstorm.ts";
import type { Why } from "./why.ts";

const GOAL_ID = "4b0476b6-ce0a-419b-8edf-cac9c470ad31";
const MS_ID = "fe19e92b-9674-442f-bb77-fe7b94893ab7";
const FEAT_ID = "b0b77fcd-1620-471a-ba19-9cb3d116fbe7";
const ASK_ID = "87bd64fc-e086-4251-8145-944e50e22b1c";
const OPT_ID = "11111111-2222-3333-4444-555555555555";
const STORY_ID = "f364b4a9-1362-479b-a80f-acfe40873c2b";
const REQ_ID = "a0cc0123-31e7-4ae0-8821-80c496bbe1af";
const BRIEF_ID = "6b8d58ec-9174-4c7b-85aa-24fdfd3244d4";
const ARCH_ID = "99999999-8888-7777-6666-555555555555";
const UNKNOWN_ID = "00000000-0000-0000-0000-000000000000";

const plan: Plan = {
  goals: [GOAL_ID],
  cards: {
    [GOAL_ID]: { id: GOAL_ID, role: "goal", title: "LiveKit calls in Hive", state: "prog", status: "in_progress", seq: 1, by: "person", author: {}, props: {} },
    [MS_ID]: { id: MS_ID, role: "group", title: "Jamie shows the canvas live in the call", state: "idle", status: "planned", seq: 1, by: "person", author: {}, props: {} },
    [FEAT_ID]: { id: FEAT_ID, role: "work", title: "Jamie shares the Infinite Canvas as its video in LiveKit calls", state: "done", status: "done", seq: 1, by: "agent", author: {}, props: {} },
  },
  kids: { [GOAL_ID]: [MS_ID], [MS_ID]: [FEAT_ID], [FEAT_ID]: [] },
  parent: { [MS_ID]: GOAL_ID, [FEAT_ID]: MS_ID },
  deps: {},
  blocks: {},
};

const b: Brainstorms = {
  asks: {
    [ASK_ID]: { id: ASK_ID, text: "How should Jamie stream the canvas?", about: GOAL_ID, root: true, open: true, by: "person", author: {}, at: 1, options: [OPT_ID], subs: [], produced: [], outcome: null, outcomeNote: "" },
  },
  choices: {
    [OPT_ID]: { id: OPT_ID, text: "Use a dedicated pod browser", state: "chosen", recommended: true, by: "agent", author: {}, effects: [], makes: [], asks: [] },
  },
  byCard: { [GOAL_ID]: [ASK_ID] },
  producedBy: {},
};

const why: Why = {
  brief: { [GOAL_ID]: "Enable live visual collaboration during calls." },
  briefId: { [GOAL_ID]: BRIEF_ID },
  stories: {
    [STORY_ID]: { id: STORY_ID, text: "As a caller, I see the canvas live.", status: "accepted", by: "person", author: {}, requirements: [REQ_ID] },
  },
  requirements: {
    [REQ_ID]: { id: REQ_ID, text: "Canvas updates appear within 2 seconds", status: "accepted", by: "person", author: {}, story: STORY_ID },
  },
  byGoal: { [GOAL_ID]: [STORY_ID] },
  answers: { [REQ_ID]: [FEAT_ID] },
  serves: { [FEAT_ID]: [REQ_ID] },
  architecture: {
    [FEAT_ID]: { id: ARCH_ID, name: "LiveKit Screen Share Pipeline", description: "Streams headless browser", diagram: "" },
  },
};

const refs = buildCanvasRefIndex(plan, b, why);

test("buildCanvasRefIndex indexes all canvas item types", () => {
  assert.equal(refs.byId.get(GOAL_ID)?.kind, "initiative");
  assert.equal(refs.byId.get(MS_ID)?.kind, "milestone");
  assert.equal(refs.byId.get(MS_ID)?.title, "M1 · Jamie shows the canvas live in the call");
  assert.equal(refs.byId.get(FEAT_ID)?.kind, "feature");
  assert.equal(refs.byId.get(ASK_ID)?.kind, "brainstorm");
  assert.equal(refs.byId.get(OPT_ID)?.kind, "option");
  assert.equal(refs.byId.get(STORY_ID)?.kind, "story");
  assert.equal(refs.byId.get(REQ_ID)?.kind, "requirement");
  assert.equal(refs.byId.get(BRIEF_ID)?.kind, "brief");
  assert.equal(refs.byId.get(ARCH_ID)?.kind, "architecture");
  assert.equal(refs.byId.get(ARCH_ID)?.targetId, FEAT_ID);
});

test("tokenizeCanvasRefs replaces bare, inline-code, and prefixed ref_ids while leaving unknown UUIDs alone", () => {
  const tokens = tokenizeCanvasRefs(
    `See story ${STORY_ID}, question \`${ASK_ID}\`, ref_id ${REQ_ID}, and job ${UNKNOWN_ID}.`,
    refs,
  );
  const refTokens = tokens.filter((t) => t.type === "ref");
  assert.equal(refTokens.length, 3);
  assert.equal(refTokens[0]!.item.id, STORY_ID);
  assert.equal(refTokens[1]!.item.id, ASK_ID);
  assert.equal(refTokens[2]!.item.id, REQ_ID);
  const plain = tokens.filter((t) => t.type === "text").map((t) => t.text).join("");
  assert.ok(plain.includes(UNKNOWN_ID));
  assert.ok(!plain.includes("ref_id"));
});

test("tokenizeCanvasRefs collapses quoted, bolded, and plain preceding titles with parenthetical IDs", () => {
  const input = `Related: initiative "LiveKit calls in Hive" (${GOAL_ID}) — milestone "Jamie shows the canvas live in the call" (${MS_ID}) and LiveKit calls in Hive (?canvas=${GOAL_ID})`;
  const tokens = tokenizeCanvasRefs(input, refs);
  const rendered = tokens.map((t) => (t.type === "text" ? t.text : `[${t.label}]`)).join("");
  assert.equal(
    rendered,
    "Related: initiative [LiveKit calls in Hive] — milestone [Jamie shows the canvas live in the call] and [LiveKit calls in Hive]",
  );
});

test("linkifyMarkdownRefs converts chat mentions and preserves fenced code blocks and existing links", () => {
  const md = [
    `Updated **LiveKit calls in Hive** (ref_id \`${GOAL_ID}\`) and milestone \`${MS_ID}\`.`,
    "```json",
    `{"ref_id": "${GOAL_ID}"}`,
    "```",
    `Already linked: [Open](?canvas=${FEAT_ID}).`,
  ].join("\n");

  const out = linkifyMarkdownRefs(md, refs);
  assert.ok(out.includes(`[LiveKit calls in Hive](#canvas-ref:${GOAL_ID})`));
  assert.ok(out.includes(`[M1 · Jamie shows the canvas live in the call](#canvas-ref:${MS_ID})`));
  assert.ok(out.includes(`{"ref_id": "${GOAL_ID}"}`));
  assert.ok(out.includes(`[Open](?canvas=${FEAT_ID})`));
});

test("parseCanvasHref resolves canvas-ref, query params, and app deep links", () => {
  assert.equal(parseCanvasHref(`canvas-ref:${MS_ID}`, refs)?.id, MS_ID);
  assert.equal(parseCanvasHref(`?canvas=${GOAL_ID}`, refs)?.id, GOAL_ID);
  assert.equal(parseCanvasHref(`?at=${FEAT_ID}`, refs)?.id, FEAT_ID);
  assert.equal(parseCanvasHref(`?ask=${ASK_ID}`, refs)?.id, ASK_ID);
  assert.equal(parseCanvasHref(`?app=stadeum/canvas/canvas&input=at%3D${MS_ID}`, refs)?.id, MS_ID);
  assert.equal(parseCanvasHref(`https://example.com/?app=stadeum/canvas/canvas&input=focus%3D${ASK_ID}`, refs)?.id, ASK_ID);
  assert.equal(parseCanvasHref(`?app=strut/jamie&input=session%3D${GOAL_ID}`, refs), null);
  assert.equal(parseCanvasHref(`https://github.com/stakwork/strut`, refs), null);
});

test("tokenizeCanvasRefs resolves stale parenthetical UUIDs by exact preceding live title", () => {
  const input = `Overlaps "Jamie shows the canvas live in the call" (${UNKNOWN_ID}) and LiveKit calls in Hive (?canvas=${UNKNOWN_ID}).`;
  const tokens = tokenizeCanvasRefs(input, refs);
  const refTokens = tokens.filter((t) => t.type === "ref");
  assert.equal(refTokens.length, 2);
  assert.equal(refTokens[0]!.item.id, MS_ID);
  assert.equal(refTokens[0]!.label, "Jamie shows the canvas live in the call");
  assert.equal(refTokens[1]!.item.id, GOAL_ID);
  assert.equal(refTokens[1]!.label, "LiveKit calls in Hive");
});
