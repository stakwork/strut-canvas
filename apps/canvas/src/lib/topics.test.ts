import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { findMentions, indexTopics, type Topic } from "./topics";

const t = (id: string, title: string): Topic => ({ id, title, role: "work" });
const ix = indexTopics([t("a", "Live transcript"), t("b", "Lingo fixes"), t("c", "Payments"), t("d", "Call summary"), t("e", "Call recording")]);

describe("topics: canvas cards found in a line", () => {
  it("links a title said as a phrase", () => {
    const m = findMentions("we should improve the live transcripts a lot", ix);
    assert.equal(m.length, 1);
    assert.equal(m[0]!.topic.id, "a");
  });
  it("never links a single word, not even one only one title has", () => {
    assert.deepEqual(findMentions("the payments flow", ix), []);
    assert.deepEqual(findMentions("the call went well", ix), []);
  });
  it("a single-word title links only when its type is named beside it", () => {
    assert.equal(findMentions("the payments feature is next", ix)[0]!.topic.id, "c");
  });
  it("I'll share my screen does not link a milestone with 'share' in it", () => {
    const m = indexTopics([{ id: "s", title: "Share a recording link", role: "group" }, { id: "t", title: "Screen sharing", role: "work" }]);
    assert.deepEqual(findMentions("I'll share my screen", m), []);
    assert.deepEqual(findMentions("let me share the link", m), []);
  });
  it("the type plus a phrase of the title links: milestone ... ask from anywhere", () => {
    const m = indexTopics([{ id: "m", title: "Ask from anywhere", role: "group" }, { id: "o", title: "Ask the team", role: "work" }]);
    const r = findMentions("the milestone ask from anywhere is done", m);
    assert.equal(r.length, 1);
    assert.equal(r[0]!.topic.id, "m");
    assert.equal("the milestone ask from anywhere is done".slice(r[0]!.start, r[0]!.end), "ask from anywhere");
    assert.deepEqual(findMentions("can I ask something", m), []);
  });
  it("a phrase must be contiguous in the title", () => {
    const m = indexTopics([{ id: "m", title: "Ask from anywhere", role: "group" }]);
    assert.deepEqual(findMentions("ask them anywhere", m), []);
  });
  it("takes the longer run, and none from stopwords", () => {
    const m = findMentions("the call summary and the call recording", ix);
    assert.deepEqual(m.map((x) => x.topic.id), ["d", "e"]);
    assert.deepEqual(findMentions("the and of", ix), []);
  });
  it("never links generic words or status phrases", () => {
    const g = indexTopics([t("w", "Waiting room"), t("b", "Ready to build"), t("p", "Payments in progress"), t("x", "Waiting"), t("y", "Build pipeline")]);
    assert.deepEqual(findMentions("we are waiting, it is ready to build, still in progress", g), []);
    assert.equal(findMentions("the waiting room is full", g)[0]!.topic.id, "w");
    assert.deepEqual(findMentions("payments are slow", g), []);
    assert.equal(findMentions("payments in progress is slow", g)[0]!.topic.id, "p");
  });
});
