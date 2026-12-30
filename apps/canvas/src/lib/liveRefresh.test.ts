import assert from "node:assert/strict";
import test from "node:test";
import {
  PLAN_REVISIT_MIN_INTERVAL_MS,
  REVISIT_MIN_INTERVAL_MS,
  hasRunningWork,
  isLiveWorkQueryKey,
  isPlanQueryKey,
  isWorkDetailQueryKey,
  liveJobSignature,
  shouldRefreshOnRevisit,
} from "./liveRefresh.ts";

test("hasRunningWork detects running jobs and running chats", () => {
  assert.equal(hasRunningWork(undefined), false);
  assert.equal(hasRunningWork({ jobs_by_ref: { a: [{ state: "done" }] }, links: { a: [{ kind: "chat", state: "done" }] } }), false);
  assert.equal(hasRunningWork({ jobs_by_ref: { a: [{ state: "done" }, { state: "running" }] } }), true);
  assert.equal(hasRunningWork({ links: { a: [{ kind: "chat", state: "running" }] } }), true);
  assert.equal(hasRunningWork({ links: { a: [{ kind: "job", state: "running" }] } }), false);
});

test("liveJobSignature is order-independent and changes when jobs start or finish", () => {
  assert.equal(liveJobSignature(undefined), "");
  assert.equal(liveJobSignature([]), "");
  assert.equal(
    liveJobSignature([{ job: "job-b" }, { job: "job-a" }]),
    liveJobSignature([{ job: "job-a" }, { job: "job-b" }]),
  );
  assert.notEqual(
    liveJobSignature([{ job: "job-a" }]),
    liveJobSignature([{ job: "job-a" }, { job: "job-b" }]),
  );
});

test("query key predicates match live, work, and card-work only", () => {
  assert.equal(isLiveWorkQueryKey(["ic", "live"]), true);
  assert.equal(isLiveWorkQueryKey(["ic", "work", "g1", 3, 0]), true);
  assert.equal(isLiveWorkQueryKey(["ic", "card-work", "f1"]), true);
  assert.equal(isLiveWorkQueryKey(["ic", "plan", 0]), false);
  assert.equal(isLiveWorkQueryKey(["other", "live"]), false);

  assert.equal(isWorkDetailQueryKey(["ic", "live"]), false);
  assert.equal(isWorkDetailQueryKey(["ic", "work", "g1", 3, 0]), true);
  assert.equal(isWorkDetailQueryKey(["ic", "card-work", "f1"]), true);

  assert.equal(isPlanQueryKey(["ic", "plan", "Initiative", "Milestone", "Feature", 0]), true);
  assert.equal(isPlanQueryKey(["ic", "work", "g1", 3, 0]), false);
  assert.equal(isPlanQueryKey(["other", "plan"]), false);
  assert.equal(PLAN_REVISIT_MIN_INTERVAL_MS >= REVISIT_MIN_INTERVAL_MS, true);
});

test("shouldRefreshOnRevisit throttles rapid focus events and skips hidden tabs", () => {
  assert.equal(shouldRefreshOnRevisit(10_000, 0, REVISIT_MIN_INTERVAL_MS, true), false);
  assert.equal(shouldRefreshOnRevisit(10_000, 0, REVISIT_MIN_INTERVAL_MS, false), true);
  assert.equal(shouldRefreshOnRevisit(12_000, 10_000, REVISIT_MIN_INTERVAL_MS, false), false);
  assert.equal(shouldRefreshOnRevisit(13_000, 10_000, REVISIT_MIN_INTERVAL_MS, false), true);
});
