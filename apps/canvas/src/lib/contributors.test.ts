import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPersonIndex, initiativeContributors, milestoneContributors } from "./contributors.ts";
import { buildPlan, type RawEdge, type RawNode } from "./plan.ts";
import type { PersonProfile } from "./schematic.ts";

const PEOPLE: PersonProfile[] = [
  { personId: "p-tom", name: "Tom Smith", actor: "tomsmith-fa66b19bc00d9a6ebb8b", altNames: [], imageUrl: "https://example.com/tom.png" },
  { personId: "p-paul", name: "Paul Itoi", actor: "paulitoi-d8acab5406d2ca0c429f", altNames: [], imageUrl: null },
  { personId: "p-gonza", name: "Gonzalo Aune", actor: "gonzaloaune-cda6c0dc1bc57a6c210f", altNames: [], imageUrl: null },
  { personId: "p-evan", name: "evan feenstra", actor: "evanfeenstra-3b007eee77bca36abad1", altNames: [], imageUrl: null },
  { personId: "p-evan2", name: "evanfeenstra-cd06a17ecfb5779b4a71", actor: "evanfeenstra-cd06a17ecfb5779b4a71", altNames: [], imageUrl: null },
  { personId: "p-rasul", name: "Rasul Sahibjanli", actor: "rasul-sahibjanli-a1a00083e7be2652c6c8", altNames: [], imageUrl: null },
  { personId: "p-tomas", name: "Tomas Timinskas", actor: "tomasalbertotiminskas-d8225c71cae835e48e19", altNames: [], imageUrl: null },
];

test("buildPersonIndex merges actor hashes, underscore names, first names, and prefixes", () => {
  const idx = buildPersonIndex(PEOPLE);
  assert.equal(idx.resolve("Tom Smith")?.name, "Tom Smith");
  assert.equal(idx.resolve("Tom_Smith")?.name, "Tom Smith");
  assert.equal(idx.resolve("Tom")?.name, "Tom Smith");
  assert.equal(idx.resolve("tomsmith-fa66b19bc00d9a6ebb8b")?.name, "Tom Smith");
  assert.equal(idx.resolve("tomsmith8-cmdww7f370000la04rcokc57n")?.name, "Tom Smith");
  assert.equal(idx.resolve("tomsmith8")?.avatarUrl, "https://example.com/tom.png");

  assert.equal(idx.resolve("Paul")?.name, "Paul Itoi");
  assert.equal(idx.resolve("pitoi")?.name, "Paul Itoi");
  assert.equal(idx.resolve("Gonza")?.name, "Gonzalo Aune");
  assert.equal(idx.resolve("Evan")?.name, "Evan Feenstra");
  assert.equal(idx.resolve("evanfeenstra-cd06a17ecfb5779b4a71")?.name, "Evan Feenstra");

  // Agents and opaque CUIDs are excluded
  assert.equal(idx.resolve("jamie"), null);
  assert.equal(idx.resolve("strut"), null);
  assert.equal(idx.resolve("cmdopiegj0000jo04u4kcc9q6"), null);
});

test("milestoneContributors counts features under the milestone and orders by prevalence", () => {
  const goals: RawNode[] = [{ ref_id: "g1", name: "Init", properties: { status: "active", author: "jamie", asked_by: "Paul" } }];
  const groups: RawNode[] = [
    { ref_id: "m1", name: "M1", properties: { status: "active", sequence: 1, author: "jamie" } },
    { ref_id: "m2", name: "M2", properties: { status: "planned", sequence: 2, author: "jamie", asked_by: "Rasul" } },
  ];
  const works: RawNode[] = [
    { ref_id: "f1", name: "F1", properties: { status: "done", author: "jamie", asked_by: "Tom Smith" } },
    { ref_id: "f2", name: "F2", properties: { status: "done", author: "tomsmith-fa66b19bc00d9a6ebb8b", created_by_kind: "human" } },
    { ref_id: "f3", name: "F3", properties: { status: "done", author: "jamie", asked_by: "Tom_Smith" } },
    { ref_id: "f4", name: "F4", properties: { status: "active", author: "jamie", asked_by: "Gonza" } },
    { ref_id: "f5", name: "F5", properties: { status: "planned", author: "jamie", asked_by: "Evan" } },
  ];
  const edges: RawEdge[] = [
    { source: "g1", target: "m1", edge_type: "HAS_MILESTONE" },
    { source: "g1", target: "m2", edge_type: "HAS_MILESTONE" },
    { source: "m1", target: "f1", edge_type: "HAS_FEATURE" },
    { source: "m1", target: "f2", edge_type: "HAS_FEATURE" },
    { source: "m1", target: "f3", edge_type: "HAS_FEATURE" },
    { source: "m1", target: "f4", edge_type: "HAS_FEATURE" },
    { source: "m2", target: "f5", edge_type: "HAS_FEATURE" },
  ];
  const plan = buildPlan({ goal: goals, group: groups, work: works }, edges);

  const m1 = milestoneContributors(plan, "m1", { people: PEOPLE });
  assert.deepEqual(
    m1.map((c) => [c.name, c.count]),
    [
      ["Tom Smith", 3],
      ["Gonzalo Aune", 1],
    ],
  );
  assert.equal(m1[0]?.avatarUrl, "https://example.com/tom.png");

  const g1 = initiativeContributors(plan, "g1", { people: PEOPLE });
  assert.deepEqual(
    g1.map((c) => [c.name, c.count]),
    [
      ["Tom Smith", 3],
      ["Evan Feenstra", 1],
      ["Gonzalo Aune", 1],
      ["Paul Itoi", 1],
      ["Rasul Sahibjanli", 1],
    ],
  );
});
