import { test } from "node:test";
import assert from "node:assert/strict";
import { clampPipOffset, isDragGesture, validPipOffset } from "./pip.ts";

test("clampPipOffset keeps PiP inside all four viewport edges", () => {
  const vp = { width: 1280, height: 800 };
  // Home corner
  assert.deepEqual(clampPipOffset(0, 0, vp), { x: 0, y: 0 });
  // Negative x or positive y clamped back to home corner (16px from left/bottom)
  assert.deepEqual(clampPipOffset(-50, 40, vp), { x: 0, y: 0 });
  // Far right / far top clamped to 16px from right/top:
  // max x = 1280 - 256 - 32 = 992, min y = -(800 - 160 - 32) = -608
  assert.deepEqual(clampPipOffset(2000, -2000, vp), { x: 992, y: -608 });
  // Interior spot untouched
  assert.deepEqual(clampPipOffset(420, -240, vp), { x: 420, y: -240 });
});

test("clampPipOffset re-clamps cleanly when viewport shrinks on resize", () => {
  const small = { width: 600, height: 400 };
  // max x = 600 - 120 - 32 = 448, min y = -(400 - 80 - 32) = -288
  assert.deepEqual(clampPipOffset(992, -608, small), { x: 448, y: -288 });
});

test("clampPipOffset handles tiny viewports without inverted bounds", () => {
  const tiny = { width: 20, height: 20 };
  assert.deepEqual(clampPipOffset(100, -100, tiny), { x: 0, y: 0 });
});

test("isDragGesture distinguishes a tap from a drag", () => {
  assert.equal(isDragGesture(0, 0), false);
  assert.equal(isDragGesture(3, 3), false); // hypot ~4.24 < 5
  assert.equal(isDragGesture(3, 4), true);  // hypot = 5
  assert.equal(isDragGesture(10, 0), true);
});

test("validPipOffset accepts finite coordinates and rejects malformed values", () => {
  assert.deepEqual(validPipOffset({ x: 120, y: -80 }), { x: 120, y: -80 });
  assert.equal(validPipOffset(null), null);
  assert.equal(validPipOffset({ x: Number.NaN, y: 0 }), null);
  assert.equal(validPipOffset({ x: "10", y: 0 }), null);
});
