import { test } from "node:test";
import assert from "node:assert/strict";
import { actorIdsOf, authorName, authorOf, directoryOf, displayActor, parseActor, sourceWords, stripActorHash } from "./author.ts";

test("a stamp that only says 'a person' names no one", () => {
  assert.deepEqual(parseActor("human"), {});
  assert.deepEqual(parseActor("ada"), { login: "ada" });
});

test("a person's plan card shows who wrote it", () => {
  assert.equal(authorName(authorOf({ created_by_kind: "human", author: "ada" })), "ada");
  assert.equal(authorName(authorOf({ created_by_kind: "human", author: "human" })), "a person");
});

test("an agent's card shows Jamie (or Strut)", () => {
  assert.equal(authorName(authorOf({ created_by_kind: "jamie", author: "jamie" })), "Jamie");
  assert.equal(authorName(authorOf({ created_by_kind: "strut" })), "Strut");
});

test("brainstorm cards: made_by wins over who wrote the card", () => {
  assert.equal(authorName(authorOf({ made_by: "user", by: "ada", author: "jamie" })), "ada");
  assert.equal(authorName(authorOf({ made_by: "model", author: "jamie" })), "Jamie");
});

test("a person's words said on a call show who said them, not who ran the job", () => {
  assert.equal(authorName(authorOf({ made_by: "user", by: "evan", speaker: "Cleo" })), "Cleo");
  assert.equal(authorName(authorOf({ made_by: "user", by: "evan", speaker: " " })), "evan");
});

test("no stamp: nothing to say", () => {
  assert.equal(authorName(authorOf({})), null);
});

test("a card Jamie added says where from; an older one says nothing", () => {
  assert.deepEqual(authorOf({ created_by_kind: "jamie", source: "call", source_job: "call-1" }).source, { kind: "call", job: "call-1" });
  assert.equal(authorOf({ created_by_kind: "jamie" }).source, undefined);
  assert.equal(sourceWords("peel"), "from a chat in Peel");
  assert.equal(sourceWords("app:stadeum/cybersecurity/app"), "from the cybersecurity app");
});

test("who asked for a card Jamie added", () => {
  assert.equal(authorOf({ created_by_kind: "jamie", source: "call", source_job: "call-1", asked_by: "Gonzalo" }).source?.asked, "Gonzalo");
  assert.equal(authorOf({ created_by_kind: "jamie", source: "call", source_job: "call-1" }).source?.asked, undefined);
});

test("stripActorHash strips trailing opaque hex actor suffixes and keeps normal hyphenated names", () => {
  assert.equal(stripActorHash("tomsmith-fa66b19bc00d9a6ebb8b"), "tomsmith");
  assert.equal(stripActorHash("evanfeenstra-3b007eee77bca36abad1"), "evanfeenstra");
  assert.equal(stripActorHash("user-ABCDEF123456"), "user");
  assert.equal(stripActorHash("mary-jane"), "mary-jane");
  assert.equal(stripActorHash("dev-12345"), "dev-12345");
  assert.equal(stripActorHash("Tom Smith"), "Tom Smith");
});

test("authorName resolves display names via people/names directory and falls back without leaking raw hashes", () => {
  const tom = authorOf({ made_by: "user", by: "tomsmith-fa66b19bc00d9a6ebb8b" });
  const dir = directoryOf([tom], { "tomsmith-fa66b19bc00d9a6ebb8b": "Tom Smith" });
  assert.equal(authorName(tom, dir), "Tom Smith");
  // Before people/names loads (or for an unresolved actor), raw hex suffix is stripped.
  assert.equal(authorName(tom, {}), "tomsmith");
  assert.ok(!authorName(tom, {})!.includes("fa66b19bc00d9a6ebb8b"));
  // Optimistic local author with `name: "You"` renders cleanly.
  assert.equal(authorName({ kind: "person", name: "You" }, {}), "You");
});

test("displayActor resolves asked_by actor ids and strips raw hashes when unresolved", () => {
  assert.equal(displayActor("tomsmith-fa66b19bc00d9a6ebb8b", { "tomsmith-fa66b19bc00d9a6ebb8b": "Tom Smith" }), "Tom Smith");
  assert.equal(displayActor("tomsmith-fa66b19bc00d9a6ebb8b", {}), "tomsmith");
  assert.equal(displayActor("", {}), null);
});

test("actorIdsOf collects unique person and asked_by actor ids, prioritizing hashed ids and omitting synthetic labels", () => {
  const authors = [
    authorOf({ made_by: "user", by: "tomsmith-fa66b19bc00d9a6ebb8b" }),
    authorOf({ created_by_kind: "human", author: "ada" }),
    authorOf({ created_by_kind: "human", author: "human" }),
    authorOf({ created_by_kind: "jamie", source: "canvas", source_job: "j1", asked_by: "evanfeenstra-3b007eee77bca36abad1" }),
    { kind: "person" as const, login: "You" },
    authorOf({ made_by: "user", by: "tomsmith-fa66b19bc00d9a6ebb8b" }),
  ];
  assert.deepEqual(actorIdsOf(authors), [
    "evanfeenstra-3b007eee77bca36abad1",
    "tomsmith-fa66b19bc00d9a6ebb8b",
    "ada",
  ]);
});
