import test from "node:test";
import assert from "node:assert/strict";
import {
  artifactKindLabel,
  curateArtifacts,
  fileRefOf,
  isCanvasSelfReference,
  normalizeArtifactKind,
  shortArtifactTitle,
  type CardArtifact,
} from "./artifacts.ts";

const base = (over: Partial<CardArtifact>): CardArtifact => ({
  id: "art-1",
  kind: "html",
  title: "Prototype",
  job: "job-1",
  ...over,
});

test("isCanvasSelfReference filters canvas-*, Infinite Canvas app, prd.json, and captcha", () => {
  assert.equal(isCanvasSelfReference(base({ id: "canvas-Feature-abc", kind: "app" })), true);
  assert.equal(isCanvasSelfReference(base({ id: "canvas-Milestone-123", kind: "app" })), true);
  assert.equal(
    isCanvasSelfReference(base({ id: "stadeum/canvas/canvas", kind: "app", app: { name: "stadeum/canvas/canvas", version: "v57" } })),
    true,
  );
  assert.equal(
    isCanvasSelfReference(base({ id: "a", kind: "app", url: "/apps/stadeum%2Fcanvas%2Fcanvas/v57/files/dist/index.html" })),
    true,
  );
  assert.equal(isCanvasSelfReference(base({ id: "prd", kind: "prd", path: "prd.json" })), true);
  assert.equal(isCanvasSelfReference(base({ id: "req", kind: "json", path: "nested/prd.json" })), true);
  assert.equal(isCanvasSelfReference(base({ id: "cap", kind: "captcha" })), true);

  // Genuine deliverables pass through
  assert.equal(isCanvasSelfReference(base({ id: "proto", kind: "html", path: "index.html" })), false);
  assert.equal(isCanvasSelfReference(base({ id: "one-pager.pdf", kind: "pdf", path: "one-pager.pdf" })), false);
  assert.equal(isCanvasSelfReference(base({ id: "shots/005.png", kind: "image", path: "shots/005.png" })), false);
  assert.equal(isCanvasSelfReference(base({ id: "book-scanner", kind: "app", app: { name: "book-scanner-v2", version: "v3" } })), false);
});

test("curateArtifacts deduplicates by URL, app name, id, and title+kind, keeping the newest version", () => {
  const raw: CardArtifact[] = [
    base({ id: "prd", kind: "prd", title: "Requirements", path: "prd.json", at: "2026-12-17T08:00:00Z" }),
    base({ id: "canvas-Feature-1", kind: "app", title: "Feature: Foo", app: { name: "stadeum/canvas/canvas" }, at: "2026-12-17T08:00:00Z" }),
    base({ id: "guide", kind: "html", title: "Architecture Guide", path: "index.html", url: "/jobs/j1/files/index.html", job: "j1", at: "2026-12-17T07:00:00Z" }),
    base({ id: "guide", kind: "html", title: "Architecture Guide", path: "index.html", url: "/jobs/j2/files/index.html", job: "j2", at: "2026-12-17T09:00:00Z" }),
    base({ id: "pr", kind: "pull_request", title: "PR #1328", url: "https://github.com/stakwork/strut/pull/1328", job: "j1", at: "2026-12-14T19:24:04Z" }),
    base({ id: "pr-strut-1328", kind: "pull_request", title: "stakwork/strut#1328", url: "https://github.com/stakwork/strut/pull/1328", job: "j2", at: "2026-12-14T19:24:03Z" }),
    base({ id: "scanner-v1", kind: "app", title: "Book Scanner", app: { name: "book-scanner-v2", version: "v1" }, at: "2026-12-16T10:00:00Z" }),
    base({ id: "scanner-v2", kind: "app", title: "Book Scanner", app: { name: "book-scanner-v2", version: "v2" }, at: "2026-12-17T10:00:00Z" }),
  ];

  const { items, internal } = curateArtifacts(raw);
  assert.equal(internal.length, 2);
  assert.equal(items.length, 3);
  // Newest first: Book Scanner v2, Architecture Guide (j2), PR #1328
  assert.equal(items[0]!.app?.version, "v2");
  assert.equal(items[1]!.job, "j2");
  assert.equal(items[2]!.url, "https://github.com/stakwork/strut/pull/1328");
});

test("normalizeArtifactKind and artifactKindLabel classify common deliverables", () => {
  assert.equal(normalizeArtifactKind(base({ kind: "html", path: "index.html" })), "html");
  assert.equal(artifactKindLabel(base({ kind: "html", path: "index.html" })), "Prototype");
  assert.equal(normalizeArtifactKind(base({ kind: "pdf", path: "brief.pdf" })), "pdf");
  assert.equal(artifactKindLabel(base({ kind: "pdf", path: "brief.pdf" })), "PDF");
  assert.equal(normalizeArtifactKind(base({ kind: "", path: "shots/005.png" })), "image");
  assert.equal(artifactKindLabel(base({ kind: "", path: "shots/005.png" })), "Image");
  assert.equal(normalizeArtifactKind(base({ kind: "diff", path: "fix.patch" })), "diff");
  assert.equal(artifactKindLabel(base({ kind: "diff", path: "fix.patch" })), "Diff");
});

test("fileRefOf parses job file URLs and relative paths", () => {
  assert.deepEqual(
    fileRefOf({ url: "/jobs/abc-123/files/shots/005.png?token=1", path: null, job: "other" }),
    { job: "abc-123", rel: "shots/005.png" },
  );
  assert.deepEqual(
    fileRefOf({ url: null, path: "/index.html", job: "abc-123" }),
    { job: "abc-123", rel: "index.html" },
  );
  assert.equal(fileRefOf({ url: "https://github.com/stakwork/strut/pull/1328", path: null, job: "abc-123" }), null);
});

test("shortArtifactTitle truncates cleanly", () => {
  assert.equal(shortArtifactTitle("Short title", 28), "Short title");
  assert.equal(shortArtifactTitle("A very long deliverable title that should truncate", 20), "A very long deliver…");
});
