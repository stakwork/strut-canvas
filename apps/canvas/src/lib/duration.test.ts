import { test } from "node:test";
import assert from "node:assert/strict";
import { formatInitiativeRunning, initiativeStartedAt } from "./duration.ts";

const NOW = new Date(2026, 11, 26, 14, 0, 0).getTime(); // Dec 26, 2026 14:00 local
const daysAgo = (n: number) => new Date(2026, 11, 26 - n, 10, 0, 0).getTime();

test("initiativeStartedAt prefers started_at, then created_at, then date_added_to_graph, then card.at", () => {
  assert.equal(initiativeStartedAt({ at: 0, props: {} }), 0);
  assert.equal(
    initiativeStartedAt({ at: daysAgo(10), props: { date_added_to_graph: daysAgo(5) } }),
    daysAgo(5),
  );
  assert.equal(
    initiativeStartedAt({
      at: daysAgo(10),
      props: { date_added_to_graph: daysAgo(5), created_at: new Date(daysAgo(3)).toISOString() },
    }),
    daysAgo(3),
  );
  assert.equal(
    initiativeStartedAt({
      at: daysAgo(10),
      props: { started_at: daysAgo(1), created_at: daysAgo(3) },
    }),
    daysAgo(1),
  );
});

test("formatInitiativeRunning uses relative text for recent starts and dates when older", () => {
  assert.equal(formatInitiativeRunning({ at: 0, props: {} }, NOW), null);

  assert.equal(
    formatInitiativeRunning({ at: daysAgo(0), state: "prog", props: {} }, NOW)?.label,
    "Started today",
  );
  assert.equal(
    formatInitiativeRunning({ at: daysAgo(1), state: "prog", props: {} }, NOW)?.label,
    "Started yesterday",
  );
  assert.equal(
    formatInitiativeRunning({ at: daysAgo(3), state: "prog", props: {} }, NOW)?.label,
    "Started 3 days ago",
  );
  assert.equal(
    formatInitiativeRunning({ at: daysAgo(8), state: "prog", props: {} }, NOW)?.label,
    "Started last week · Dec 18",
  );
  assert.equal(
    formatInitiativeRunning({ at: daysAgo(26), state: "prog", props: {} }, NOW)?.label,
    "Started Nov 30 · 26 days",
  );
  assert.equal(
    formatInitiativeRunning({ at: daysAgo(65), state: "prog", props: {} }, NOW)?.label,
    "Started Oct 22 · 2 months",
  );
  assert.equal(
    formatInitiativeRunning({ at: new Date(2025, 10, 30, 10, 0, 0).getTime(), state: "prog", props: {} }, NOW)?.label,
    "Started Nov 30, 2025 · 1 year",
  );
});

test("formatInitiativeRunning formats completed initiatives with completed_at", () => {
  const res = formatInitiativeRunning(
    {
      at: daysAgo(26),
      state: "done",
      props: { completed_at: daysAgo(6) },
    },
    NOW,
  );
  assert.equal(res?.label, "Ran Nov 30 – Dec 20");
});
