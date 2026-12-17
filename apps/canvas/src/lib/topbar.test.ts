import { test } from "node:test";
import assert from "node:assert/strict";
import { canvasZoomShortcut, computeTopBarLayout } from "./topbar.ts";

test("desktop home map (no right bar) stays on one single unstacked row", () => {
  const r = computeTopBarLayout({ barWidth: 1256, switchWidth: 248, leftNaturalWidth: 665, rightWidth: 0 });
  assert.deepEqual(r, { stacked: false, wrapped: false, rightStacked: false });
});

test("desktop initiative map with brainstorm filter pill stays on one single row", () => {
  const r = computeTopBarLayout({ barWidth: 1256, switchWidth: 248, leftNaturalWidth: 570, rightWidth: 132 });
  assert.deepEqual(r, { stacked: false, wrapped: false, rightStacked: false });
});

test("narrow 640px home map stacks left bar cleanly onto Row 2 without collapsing or wrapping", () => {
  const r = computeTopBarLayout({ barWidth: 616, switchWidth: 228, leftNaturalWidth: 585, rightWidth: 0 });
  assert.deepEqual(r, { stacked: true, wrapped: false, rightStacked: false });
});

test("narrow 640px initiative map keeps Brainstorms pill on Row 1 and left bar full-width on Row 2", () => {
  const r = computeTopBarLayout({ barWidth: 616, switchWidth: 228, leftNaturalWidth: 520, rightWidth: 124 });
  assert.deepEqual(r, { stacked: true, wrapped: false, rightStacked: false });
});

test("medium 900px brainstorm drill-down fits on Row 1 while 640px stacks cleanly onto Row 2", () => {
  const medium = computeTopBarLayout({
    barWidth: 876,
    switchWidth: 248,
    leftNaturalWidth: 500,
    rightWidth: 160,
    leftTruncates: true,
  });
  assert.deepEqual(medium, { stacked: false, wrapped: false, rightStacked: false });

  const narrow = computeTopBarLayout({
    barWidth: 616,
    switchWidth: 228,
    leftNaturalWidth: 500,
    rightWidth: 152,
    leftTruncates: true,
  });
  assert.deepEqual(narrow, { stacked: true, wrapped: false, rightStacked: false });
});

test("ultra-narrow viewport marks wrapped so orphan separators hide and stacks right bar if needed", () => {
  const r = computeTopBarLayout({ barWidth: 366, switchWidth: 228, leftNaturalWidth: 585, rightWidth: 160 });
  assert.deepEqual(r, { stacked: true, wrapped: true, rightStacked: true });
});

test("canvasZoomShortcut handles +, =, -, _, 0 and ignores modifier chords", () => {
  assert.equal(canvasZoomShortcut({ key: "+" }), "in");
  assert.equal(canvasZoomShortcut({ key: "=" }), "in");
  assert.equal(canvasZoomShortcut({ key: "-" }), "out");
  assert.equal(canvasZoomShortcut({ key: "_" }), "out");
  assert.equal(canvasZoomShortcut({ key: "−" }), "out");
  assert.equal(canvasZoomShortcut({ key: "0" }), "fit");
  assert.equal(canvasZoomShortcut({ key: "0", metaKey: true }), null);
  assert.equal(canvasZoomShortcut({ key: "+", ctrlKey: true }), null);
  assert.equal(canvasZoomShortcut({ key: "-", altKey: true }), null);
  assert.equal(canvasZoomShortcut({ key: "k" }), null);
});
