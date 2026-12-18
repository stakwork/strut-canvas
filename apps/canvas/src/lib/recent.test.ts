import { test } from "node:test";
import assert from "node:assert/strict";
import {
  recordRecentInitiative,
  resolveRecentInitiatives,
  sameRecentList,
  validRecentInitiatives,
} from "./recent.ts";

test("validRecentInitiatives cleans malformed, empty, pending, and duplicate values", () => {
  assert.deepEqual(validRecentInitiatives(null), []);
  assert.deepEqual(validRecentInitiatives("not-an-array"), []);
  assert.deepEqual(
    validRecentInitiatives(["a", "", "__pending_1", 42, "b", "a", "c", "d"]),
    ["a", "b", "c"],
  );
});

test("recordRecentInitiative puts newest first, deduplicates, and caps at 3", () => {
  let list: string[] = [];
  list = recordRecentInitiative(list, "g1");
  assert.deepEqual(list, ["g1"]);

  list = recordRecentInitiative(list, "g2");
  assert.deepEqual(list, ["g2", "g1"]);

  list = recordRecentInitiative(list, "g3");
  assert.deepEqual(list, ["g3", "g2", "g1"]);

  // Opening a 4th drops the oldest
  list = recordRecentInitiative(list, "g4");
  assert.deepEqual(list, ["g4", "g3", "g2"]);

  // Re-opening an existing entry moves it to the front without duplicating
  list = recordRecentInitiative(list, "g2");
  assert.deepEqual(list, ["g2", "g4", "g3"]);

  // Re-opening the current top entry is a no-op
  const again = recordRecentInitiative(list, "g2");
  assert.equal(sameRecentList(list, again), true);

  // Pending / empty ids are ignored
  assert.deepEqual(recordRecentInitiative(list, "__pending_9"), ["g2", "g4", "g3"]);
  assert.deepEqual(recordRecentInitiative(list, "  "), ["g2", "g4", "g3"]);
});

test("resolveRecentInitiatives skips deleted or missing initiatives gracefully", () => {
  const valid = new Set(["g1", "g3", "g4"]);
  assert.deepEqual(resolveRecentInitiatives(["g2", "g1", "g99", "g3"], valid), ["g1", "g3"]);
  assert.deepEqual(resolveRecentInitiatives(["g2", "g99"], valid), []);
});
