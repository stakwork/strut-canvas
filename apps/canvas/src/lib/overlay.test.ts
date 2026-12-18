import { test } from "node:test";
import assert from "node:assert/strict";
import { bringOverlayToFront, INITIAL_OVERLAY_ORDER, OVERLAY_BASE_Z, overlayZIndex } from "./overlay.ts";

test("bringOverlayToFront moves the latest opened or focused overlay above all others", () => {
  let order = [...INITIAL_OVERLAY_ORDER];

  // Open Jamie chat -> Jamie is on top
  order = bringOverlayToFront(order, "jamie");
  assert.ok(overlayZIndex(order, "jamie") > overlayZIndex(order, "menu"));
  assert.ok(overlayZIndex(order, "jamie") > overlayZIndex(order, "detail"));

  // Open initiatives dropdown while Jamie is open -> dropdown is now above Jamie
  order = bringOverlayToFront(order, "menu");
  assert.ok(overlayZIndex(order, "menu") > overlayZIndex(order, "jamie"));

  // Click/focus Jamie chat -> Jamie returns above the dropdown
  order = bringOverlayToFront(order, "jamie");
  assert.ok(overlayZIndex(order, "jamie") > overlayZIndex(order, "menu"));

  // Calling again for the already-top overlay is a no-op returning the same reference
  const same = bringOverlayToFront(order, "jamie");
  assert.equal(same, order);
});

test("overlayZIndex stays strictly bounded between topbar (4) and PiP/modals (20+)", () => {
  let order = [...INITIAL_OVERLAY_ORDER];
  for (let i = 0; i < 50; i++) {
    order = bringOverlayToFront(order, INITIAL_OVERLAY_ORDER[i % INITIAL_OVERLAY_ORDER.length]!);
  }
  for (const key of INITIAL_OVERLAY_ORDER) {
    const z = overlayZIndex(order, key);
    assert.ok(z >= OVERLAY_BASE_Z, `expected ${key} z=${z} >= ${OVERLAY_BASE_Z}`);
    assert.ok(z < 20, `expected ${key} z=${z} < 20 (below PiP/switch/modals)`);
  }
});
