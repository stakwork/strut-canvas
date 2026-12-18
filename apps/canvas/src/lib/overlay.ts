export type OverlayKey = "detail" | "why" | "jamie" | "menu" | "ctx" | "palette" | "create" | "arc" | "composer" | "brainstorm-done";

/**
 * Bounded z-index base for canvas overlays (10..19):
 * - Above `.sb-topbar` (4), `.sb-jbar` (4), `.sb-threads` (3)
 * - Below `.cv-pip` (20), `.cv-switch` (22), `.sb-drag-pill` (40), `.lg-pop` (60), `.art-modal-backdrop` (200)
 */
export const OVERLAY_BASE_Z = 10;

export const INITIAL_OVERLAY_ORDER: readonly OverlayKey[] = [
  "detail",
  "why",
  "jamie",
  "menu",
  "ctx",
  "palette",
  "create",
  "arc",
  "composer",
  "brainstorm-done",
];

/** Move `key` to the top of the overlay stacking order. Returns the same reference if already on top. */
export function bringOverlayToFront(order: readonly OverlayKey[], key: OverlayKey): OverlayKey[] {
  if (order.length > 0 && order[order.length - 1] === key) return order as OverlayKey[];
  return [...order.filter((k) => k !== key), key];
}

/** Compute the bounded z-index for an overlay from its position in the stacking order. */
export function overlayZIndex(order: readonly OverlayKey[], key: OverlayKey, base = OVERLAY_BASE_Z): number {
  const idx = order.indexOf(key);
  return base + (idx >= 0 ? idx : 0);
}
