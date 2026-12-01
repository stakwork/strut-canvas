import { test } from "node:test";
import assert from "node:assert/strict";
import { personKey } from "./transcript.ts";

{
  const l = (speaker: string, identity?: string, actor?: string) => ({ speaker, source: "voice" as const, ...(identity ? { identity } : {}), ...(actor ? { actor } : {}) });
  test("one user joining again under new per-join identities is one person", () => {
    assert.equal(personKey(l("Tom Smith", "box_" + "a".repeat(32))), personKey(l("Tom Smith", "Tom_Smith__pmtu")));
  });
  test("the same name with different actor ids stays two people", () => {
    assert.notEqual(personKey(l("Sam", "x1", "actor-1")), personKey(l("Sam", "x2", "actor-2")));
  });
  test("the same actor under different names/identities is one", () => {
    assert.equal(personKey(l("Tom", "box_" + "b".repeat(32), "a1")), personKey(l("Tom Smith", "Tom__abcd", "a1")));
  });
}
