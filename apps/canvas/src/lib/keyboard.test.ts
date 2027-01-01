import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldBlockFoldedBarShiftEnter, shouldSubmitTextarea } from "./keyboard.ts";

test("shouldSubmitTextarea in 'enter' mode submits on Enter but never on Shift+Enter", () => {
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: false }, "enter"), true);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: false, metaKey: true }, "enter"), true);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: false, ctrlKey: true }, "enter"), true);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: true }, "enter"), false);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: true, metaKey: true }, "enter"), false);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: true, ctrlKey: true }, "enter"), false);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: false, isComposing: true }, "enter"), false);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: false, nativeEvent: { isComposing: true } }, "enter"), false);
  assert.equal(shouldSubmitTextarea({ key: "a", shiftKey: false }, "enter"), false);
});

test("shouldSubmitTextarea in 'mod-enter' mode submits only on Cmd/Ctrl+Enter without Shift", () => {
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: false }, "mod-enter"), false);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: true }, "mod-enter"), false);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: false, metaKey: true }, "mod-enter"), true);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: false, ctrlKey: true }, "mod-enter"), true);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: true, metaKey: true }, "mod-enter"), false);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: true, ctrlKey: true }, "mod-enter"), false);
  assert.equal(shouldSubmitTextarea({ key: "Enter", shiftKey: false, metaKey: true, isComposing: true }, "mod-enter"), false);
});

test("shouldBlockFoldedBarShiftEnter blocks Shift+Enter only in the folded Jamie bar", () => {
  assert.equal(shouldBlockFoldedBarShiftEnter({ key: "Enter", shiftKey: true }, false, true), true);
  assert.equal(shouldBlockFoldedBarShiftEnter({ key: "Enter", shiftKey: false }, false, true), false);
  assert.equal(shouldBlockFoldedBarShiftEnter({ key: "Enter", shiftKey: true }, true, true), false);
  assert.equal(shouldBlockFoldedBarShiftEnter({ key: "Enter", shiftKey: true }, false, false), false);
  assert.equal(shouldBlockFoldedBarShiftEnter({ key: "Enter", shiftKey: true, isComposing: true }, false, true), false);
});
