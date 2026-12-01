import { test } from "node:test";
import assert from "node:assert/strict";
import { attachedOf, combineResults, endedJobs, labelOf, landedBy, manifestOf, mergeStream, replyLines, resultsOf, sameArtifact, simWork, turnsOf, type Work } from "./work.ts";
import { bubblesOf, mergeLines, toLine, type Line } from "./transcript.ts";

const T = Date.parse("2026-12-01T17:46:00Z");
const line = (n: number, s: number, source: Line["source"], extra: Record<string, unknown> = {}) =>
  toLine({ n, at: T + s * 1000, speaker: source === "jamie" ? "Jamie" : "Evan", identity: source === "jamie" ? undefined : "ev", source, text: `line ${n}`, ...extra })!;

const lines = [line(1, 0, "voice"), line(2, 10, "voice"), line(3, 12, "jamie", { turn: "111" }), line(4, 60, "voice"), line(5, 200, "voice")];
const work: Work[] = [
  {
    job: "j1",
    title: "Effort picker",
    turn: "111",
    state: "done",
    startedAt: new Date(T + 11_000).toISOString(),
    finishedAt: new Date(T + 120_000).toISOString(),
    runId: "r1",
    workflow: "job",
    artifacts: [
      { id: "walkthrough", kind: "walkthrough", title: "Pick an effort", url: "/jobs/j1/files/walkthroughs/003/walkthrough.json", path: "walkthroughs/003/walkthrough.json", at: new Date(T + 100_000).toISOString() },
      { id: "pr", kind: "pull_request", title: "PR", url: "https://github.com/o/r/pull/1", at: new Date(T + 120_000).toISOString() },
    ],
  },
];

test("a Jamie line keeps the turn it answers; another speaker's line never carries one", () => {
  assert.equal(line(1, 0, "jamie", { turn: 42 }).turn, "42");
  assert.equal(line(1, 0, "voice", { turn: "42" }).turn, undefined);
  assert.deepEqual(turnsOf([...lines, line(6, 300, "jamie", { turn: "111" }), line(7, 310, "jamie", { turn: "222" })]), ["111", "222"]);
  assert.equal(replyLines(lines).get("111"), 3);
});

test("a recording's manifest is read from its entry, a directory meaning the manifest inside", () => {
  assert.equal(manifestOf({ kind: "walkthrough", url: "/jobs/j1/files/walkthroughs/003" }, "j1"), "walkthroughs/003/walkthrough.json");
  assert.equal(manifestOf({ kind: "image", url: "/jobs/j1/files/shot.png" }, "j1"), null);
  assert.equal(manifestOf({ kind: "walkthrough", url: "/jobs/other/files/w/walkthrough.json" }, "j1"), null);
});

test("results take no line numbers: they are merged into the stream by when they landed", () => {
  const results = resultsOf(work, [], new Map(), T + 400_000);
  assert.deepEqual(results.map((r) => r.artifact.kind), ["walkthrough", "pull_request"]);
  const items = mergeStream(bubblesOf(lines), results);
  assert.deepEqual(
    items.map((i) => (i.type === "bubble" ? `b${i.bubble.lines.map((l) => l.n).join("")}` : i.result.artifact.kind)),
    ["b12", "b3", "b4", "walkthrough", "pull_request", "b5"],
  );
  // The lines and their numbers are untouched.
  assert.deepEqual(items.flatMap((i) => (i.type === "bubble" ? i.bubble.lines.map((l) => l.n) : [])), [1, 2, 3, 4, 5]);
});

test("a replay shows a result only once it reaches the moment it landed", () => {
  const results = resultsOf(work, [], new Map(), T);
  assert.equal(landedBy(results, T + 60_000).length, 0);
  assert.equal(landedBy(results, T + 110_000).length, 1);
  assert.equal(landedBy(results, null).length, 2);
});

test("Jamie's reply line says working, recording, then Done → to its first result", () => {
  const running: Work[] = [{ ...work[0]!, state: "running", artifacts: [] }];
  assert.equal(labelOf("111", running, [], [])?.text, "Jamie · working…");
  const rec = { job: "j1", rel: "walkthroughs/003/walkthrough.json", url: "/jobs/j1/files/walkthroughs/003/walkthrough.json", state: "recording", frames: 2, at: T + 30_000 };
  const live = resultsOf(running, [rec], new Map(), T + 31_000);
  assert.equal(live.length, 1);
  assert.equal(live[0]!.live?.frames, 2);
  assert.deepEqual(labelOf("111", running, live, [rec]), { state: "recording", text: "recording · 2 frames", target: "j1:wt:walkthroughs/003/walkthrough.json" });
  const done = resultsOf(work, [], new Map([[live[0]!.key, live[0]!.at]]), T + 400_000);
  // The recording that became a deliverable keeps the place it landed while it was recorded.
  assert.equal(done[0]!.at, T + 30_000);
  assert.deepEqual(labelOf("111", work, done, []), { state: "done", text: "Done →", target: "j1:wt:walkthroughs/003/walkthrough.json" });
  assert.deepEqual(done.map((r) => r.key), ["j1:wt:walkthroughs/003/walkthrough.json", "url:https://github.com/o/r/pull/1"]);
  // In a replay that has not reached its results, the work is still working.
  assert.equal(labelOf("111", work, [], [])?.text, "Jamie · working…");
  assert.equal(labelOf("999", work, done, []), null);
});

test("a simulated call re-times real work from the reply line: running, frames arriving, then done", () => {
  const at = new Map([["111", T]]);
  const frames = new Map([["j1:walkthroughs/003/walkthrough.json", 4]]);
  const early = simWork(work, at, frames, true, T + 4_000);
  assert.equal(early.work[0]!.state, "running");
  assert.equal(early.recordings[0]!.frames, 2);
  const late = simWork(work, at, frames, true, T + 20_000);
  assert.equal(late.settled, true);
  assert.equal(late.work[0]!.state, "done");
});

test("what a reply ATTACHES is a result at its line: a job's file read through that job's run, shown once", () => {
  const reply = line(6, 400, "jamie", {
    turn: "333",
    artifacts: [
      { id: "wt", kind: "walkthrough", title: "Walkthrough", url: "/jobs/j9/files/walkthroughs/001/walkthrough.json", extra: "dropped" },
      { title: "A recording, no kind", url: "/jobs/j9/files/walkthroughs/002/walkthrough.json" },
      { title: "The app", kind: "app", app: "stadeum/canvas/canvas", version: "v25" },
      { title: "A link", url: "https://github.com/o/r/pull/2" },
      { title: "nothing to open" },
    ],
  });
  assert.equal(reply.artifacts?.length, 4);
  assert.deepEqual(reply.artifacts?.[2]?.app, { name: "stadeum/canvas/canvas", version: "v25" });
  const all = [...lines, reply];
  const runs = new Map([["j9", { workflow: "job", runId: "r9" }]]);
  const att = attachedOf(all, runs, []);
  assert.deepEqual(att.map((r) => [r.artifact.kind, r.manifest ?? null, r.runId, r.line, r.at]), [
    ["walkthrough", "walkthroughs/001/walkthrough.json", "r9", 6, reply.at],
    ["walkthrough", "walkthroughs/002/walkthrough.json", "r9", 6, reply.at],
    ["app", null, "", 6, reply.at],
    ["url", null, "", 6, reply.at],
  ]);
  // It lands at the newest end, after the reply, and takes no line number.
  const items = mergeStream(bubblesOf(all), att);
  assert.deepEqual(items.map((i) => (i.type === "bubble" ? `b${i.bubble.lines[0]!.n}` : "r")), ["b1", "b3", "b4", "b5", "b6", "r", "r", "r", "r"]);
  // No work to wait on: Done → at once, to the first attachment.
  assert.deepEqual(labelOf("333", [], att, [], 6), { state: "done", text: "Done →", target: "j9:wt:walkthroughs/001/walkthrough.json" });
  assert.equal(labelOf(null, [], att, [], 6)?.text, "Done →");
  // In a replay before the reply, nothing attached is shown yet: no label.
  assert.equal(labelOf("333", [], [], [], 6), null);
});

test("an attachment that is also a deliverable of work shows once, as the work's", () => {
  const reply = line(3, 12, "jamie", { turn: "111", artifacts: [{ title: "Same walkthrough", url: "/jobs/j1/files/walkthroughs/003/walkthrough.json" }, { title: "PR", url: "https://github.com/o/r/pull/1?x=1" }, { title: "Other", url: "https://example.com" }] });
  const fromWork = resultsOf(work, [], new Map(), T);
  const all = combineResults(fromWork, attachedOf([reply], new Map([["j1", { workflow: "job", runId: "r1" }]]), work), new Map());
  // In the order they landed: the reply's own attachment at its line, the work's when it delivered them.
  assert.deepEqual(all.map((r) => [r.artifact.title, !!r.attached]), [["Other", true], ["Pick an effort", false], ["PR", false]]);
  assert.equal(sameArtifact({ app: { name: "a", version: "v1" } }, { app: { name: "a", version: "v2" } }), false);
  assert.equal(sameArtifact({ app: { name: "a" } }, { app: { name: "a", version: "v2" } }), true);
});

test("a job's end line (job, no turn) ties to its work: its deliverables show once, and the reply says Done →", () => {
  // As sphinx-voice#54 sends it: strut's resolved artifacts, the job, no turn.
  const end = line(9, 130, "jamie", {
    job: "j1",
    artifacts: [
      { id: "pr", kind: "pull_request", title: "PR (again)", url: "https://github.com/o/r/pull/1" },
      { id: "walkthrough", kind: "walkthrough", title: "Pick an effort", url: "/jobs/j1/files/walkthroughs/003/walkthrough.json" },
      { id: "notes", kind: "markdown", title: "Notes", path: "notes/x.md" },
      { id: "gone", title: "Missing", url: "/jobs/j1/files/x", error: "not there" },
    ],
  });
  // A path with no url becomes the job's file; an entry with an error is left out.
  assert.deepEqual(end.artifacts?.map((a) => a.url), ["https://github.com/o/r/pull/1", "/jobs/j1/files/walkthroughs/003/walkthrough.json", "/jobs/j1/files/notes/x.md"]);
  const seen = new Map<string, number>();
  // The list read before the job ended: still running, nothing delivered yet. The end line alone shows its results.
  const running: Work[] = [{ ...work[0]!, state: "running", artifacts: [] }];
  const ended = endedJobs([...lines, end]);
  assert.equal(ended.get("j1"), end.at);
  const stale = running.map((w) => (ended.has(w.job) ? { ...w, state: "done" as const } : w));
  const before = combineResults(resultsOf(stale, [], seen, T), attachedOf([...lines, end], new Map(), stale), seen);
  const titles = (rs: typeof before) => rs.map((r) => r.artifact.title).sort();
  assert.deepEqual(titles(before), ["Notes", "PR (again)", "Pick an effort"]);
  assert.ok(before.every((r) => r.turn === "111"));
  assert.deepEqual(labelOf("111", stale, before, []), { state: "done", text: "Done →", target: before[0]!.key });
  // The end line's own label is not drawn when its job is a turn's work (Transcript.tsx): the reply's says it.
  // Read again: the work delivers the same two. Each still shows once, under the same key, where it first landed.
  const after = combineResults(resultsOf(work, [], seen, T), attachedOf([...lines, end], new Map(), work), seen);
  assert.deepEqual(after.map((r) => [r.artifact.title, r.attached ?? false]).sort(), [["Notes", true], ["PR", false], ["Pick an effort", false]]);
  assert.deepEqual(after.map((r) => r.key), before.map((r) => r.key));
  assert.ok(after.every((r) => r.at === end.at));
  // A path with no job to resolve it against is left out, as before.
  assert.equal(line(10, 140, "jamie", { turn: "5", artifacts: [{ title: "Lost", path: "shots/1.png" }] }).artifacts, undefined);
  assert.equal(line(10, 140, "jamie", { turn: "5", artifacts: [{ title: "Found", path: "shots/1.png", job: "j7" }] }).artifacts?.[0]?.url, "/jobs/j7/files/shots/1.png");
});

test("a live line cut for the channel's 8 KB is filled in from the store's copy, never doubled or cut back", () => {
  const stored = { n: 6, at: T + 400_000, speaker: "Jamie", source: "jamie", turn: "333", text: "Here.", artifacts: [{ title: "a", url: "https://x/a" }, { title: "b", url: "https://x/b" }, { title: "c", url: "https://x/c" }] };
  const live = { ...stored, artifacts: stored.artifacts.slice(0, 1) };
  const held = mergeLines(lines, [live]);
  assert.equal(held.find((l) => l.n === 6)?.artifacts?.length, 1);
  const filled = mergeLines(held, [stored]);
  assert.equal(filled.length, held.length);
  assert.deepEqual(filled.find((l) => l.n === 6)?.artifacts?.map((a) => a.title), ["a", "b", "c"]);
  // The cut copy arriving after the whole one changes nothing.
  assert.equal(mergeLines(filled, [live]), filled);
  // The cards: the first keeps its key, two are added.
  const one = attachedOf(held, new Map(), []).map((r) => r.key);
  const three = attachedOf(filled, new Map(), []).map((r) => r.key);
  assert.deepEqual(three.slice(0, 1), one);
  assert.equal(new Set(three).size, 3);
});
