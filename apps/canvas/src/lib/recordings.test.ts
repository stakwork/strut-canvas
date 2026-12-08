import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { askText, cardsFor, firstName, forYou, lengthOf, namesOf, sectionsOf, toRecording, toRecordings, unsettled, upkeepLine } from "./recordings";

const T = Date.parse("2026-11-27T15:02:00Z");
const iso = (min: number) => new Date(T + min * 60_000).toISOString();

describe("a recorded call, as the Calls page lists it", () => {
  it("takes the step's answer: the summary's title, the first line's time, who spoke", () => {
    const c = toRecording({
      job: "call-a1",
      title: "Call, 27 Nov 15:02",
      createdAt: iso(-1),
      startedAt: iso(0),
      endedAt: iso(12),
      busy: false,
      done: true,
      lines: 40,
      people: [{ name: "Ada Park", identity: "box_ada" }, { name: " " }, { name: "Ben Ortiz" }],
      summary: { title: "Checklist first", discussed: ["A", " "], decided: [], actions: [{ who: "Ben", items: ["Emails"] }, { who: "Ada", items: [] }], open: ["Pricing?"] },
    })!;
    assert.equal(c.title, "Checklist first");
    assert.equal(c.at, T);
    assert.equal(c.endedAt, T + 12 * 60_000);
    assert.deepEqual(c.people, [{ name: "Ada Park", identity: "box_ada" }, { name: "Ben Ortiz" }]);
    assert.deepEqual(c.summary, { title: "Checklist first", discussed: ["A"], decided: [], actions: [{ who: "Ben", items: ["Emails"] }], open: ["Pricing?"] });
  });

  it("says in one line what the call's upkeep pass did, and nothing when it did nothing", () => {
    const c = toRecording({ job: "call-u1", busy: false, upkeep: { merged: 3, linked: 1, at: iso(1) } })!;
    assert.deepEqual(c.upkeep, { merged: 3, linked: 1 });
    assert.equal(upkeepLine(c.upkeep), "3 cards merged · 1 job linked");
    assert.equal(upkeepLine({ merged: 1, linked: 0 }), "1 card merged");
    assert.equal(upkeepLine({ merged: 0, linked: 0 }), "");
    assert.equal(toRecording({ job: "call-u2", busy: false })!.upkeep, null);
  });

  it("reads a call recorded before its facts were kept: over unless a scribe turn runs, timed by its job", () => {
    const old = toRecording({ job: "call-old", title: "Call notes", usedAt: iso(5), busy: false })!;
    assert.deepEqual([old.done, old.at, old.endedAt, old.lines, old.summary, old.people.length], [true, T + 5 * 60_000, 0, null, null, 0]);
    assert.equal(toRecording({ job: "call-live", busy: true })!.done, false);
    // No summary: "The call", never the job's date stamp.
    assert.equal(toRecording({ job: "call-live", busy: true })!.title, "The call");
    assert.equal(old.title, "The call");
    // A summary with no title is no summary; a job that is not a call is not listed.
    assert.equal(toRecording({ job: "call-x", summary: { title: " ", discussed: ["A"] } })!.summary, null);
    assert.equal(toRecording({ job: "job-1", title: "A build" }), null);
  });

  it("lists the newest first", () => {
    const got = toRecordings([{ job: "call-1", startedAt: iso(0) }, { job: "job-2" }, { job: "call-3", createdAt: iso(60) }, null]);
    assert.deepEqual(got.map((c) => c.job), ["call-3", "call-1"]);
  });

  it("says how long it ran", () => {
    const run = (min: number) => lengthOf({ at: T, endedAt: T + min * 60_000 });
    assert.deepEqual([run(0.2), run(1), run(12.4), run(60), run(65), run(125)], ["under a minute", "1 min", "12 min", "1 h", "1 h 5 min", "2 h 5 min"]);
    assert.equal(lengthOf({ at: T, endedAt: 0 }), "");
    assert.equal(lengthOf({ at: 0, endedAt: T }), "");
  });

  it("names who spoke in one line", () => {
    assert.equal(firstName("Ada Lovelace"), "Ada");
    assert.equal(firstName("evan_feenstra"), "evan");
    const people = ["Ada Park", "Ben Ortiz", "Cy Young", "Di Lee", "Ada Stone"].map((name) => ({ name }));
    assert.equal(namesOf(people.slice(0, 2)), "Ada, Ben");
    // Two Adas are one name; four names is one more than the line holds.
    assert.equal(namesOf(people), "Ada, Ben, Cy and 1 more");
    assert.equal(namesOf([]), "");
  });

  it("shows only the lists of a summary that say something", () => {
    const s = { title: "T", discussed: ["A"], decided: [], actions: [], open: ["Q"] };
    assert.deepEqual(sectionsOf(s).map((x) => [x.title, x.points]), [["Discussed", ["A"]], ["Open questions", ["Q"]]]);
  });

  it("keeps asking about a call that records, or that just stopped with no summary yet", () => {
    const base = toRecording({ job: "call-1", startedAt: iso(0), endedAt: iso(10), done: true })!;
    assert.equal(unsettled({ ...base, done: false }, T), true);
    assert.equal(unsettled(base, T + 11 * 60_000), true);
    assert.equal(unsettled(base, T + 20 * 60_000), false);
    assert.equal(unsettled({ ...base, summary: { title: "T", discussed: [], decided: [], actions: [], open: [] } }, T + 11 * 60_000), false);
  });
});

describe("a call's action items, handed to Jamie", () => {
  const call = (job: string, min: number, actions: unknown[], decided: string[] = []) =>
    toRecording({ job, startedAt: iso(min), done: true, busy: false, summary: { title: `Call ${job}`, discussed: [], decided, actions, open: [] } })!;

  it("keeps whose items are the viewer's and which were started, dropping a start for an item the summary no longer lists", () => {
    const c = call("call-a", 0, [{ who: "Ada", items: ["Draft it", "Ask Peter"], mine: true, started: { "Draft it": { at: iso(5), name: "Ada Park", session: "canvas-x" }, Gone: { at: iso(6) } } }]);
    assert.deepEqual(c.summary!.actions, [{ who: "Ada", items: ["Draft it", "Ask Peter"], mine: true, started: { "Draft it": { at: iso(5), name: "Ada Park", session: "canvas-x" } } }]);
  });

  it("For you: the viewer's own items not yet started, from recent calls, newest call first", () => {
    const now = T + 60_000;
    const calls = [
      call("call-old", -20 * 24 * 60, [{ who: "Ada", items: ["Too old"], mine: true }]),
      call("call-1", -60, [{ who: "Ada", items: ["Draft it", "Ask Peter"], mine: true, started: { "Draft it": { at: iso(0) } } }, { who: "Ben", items: ["Not mine"] }]),
      call("call-2", -10, [{ who: "Ada", items: ["Ship it"], mine: true }]),
    ];
    assert.deepEqual(forYou(calls, now).map((n) => [n.call.job, n.item]), [["call-2", "Ship it"], ["call-1", "Ask Peter"]]);
  });

  it("names the call's cards the item shares a word with, and the call's job, in what it sends", () => {
    const cards = [
      { id: "r1", job: "call-1", title: "The pricing page shows three plans" },
      { id: "r2", job: "call-1", title: "Invite emails" },
      { id: "r3", job: "call-other", title: "Pricing for teams" },
    ];
    assert.deepEqual(cardsFor("Draft the pricing page", "call-1", cards).map((c) => c.id), ["r1"]);
    const c = call("call-1", 0, [], ["Pricing goes out first"]);
    assert.equal(
      askText(c, "Draft the pricing page", cardsFor("Draft the pricing page", "call-1", cards)),
      `From our call "Call call-1" (2026-11-27), I took this on: Draft the pricing page\n\n` +
        `What the call decided:\n- Pricing goes out first\n\n` +
        "Cards from the call it may be about: The pricing page shows three plans (`r1`)\n\n" +
        "The call is the job call-1: its transcript and summary are among its files.",
    );
    assert.doesNotMatch(askText(call("call-2", 0, []), "Ask Peter"), /decided|Cards/);
  });
});
