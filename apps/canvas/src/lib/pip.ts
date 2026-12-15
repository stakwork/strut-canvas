export interface PipOffset {
  x: number;
  y: number;
}

export const PIP_STATE_KEY = "pipOffset";
/** Keep in step with `--pip` in board.css. */
export const PIP_FRACTION = 0.2;
export const PIP_MARGIN = 16;
export const PIP_DRAG_THRESHOLD = 5;

/** Clamp a bottom-left-anchored PiP translation so the PiP stays within `margin` of all four viewport edges. */
export function clampPipOffset(
  x: number,
  y: number,
  viewport: { width: number; height: number },
  fraction = PIP_FRACTION,
  margin = PIP_MARGIN,
): PipOffset {
  if (!viewport.width || !viewport.height) return { x, y };
  const w = viewport.width * fraction;
  const h = viewport.height * fraction;
  return {
    x: Math.min(Math.max(0, x), Math.max(0, viewport.width - w - 2 * margin)) || 0,
    y: Math.max(Math.min(0, y), -Math.max(0, viewport.height - h - 2 * margin)) || 0,
  };
}

/** True once pointer travel reaches the drag threshold so a plain tap still swaps views. */
export function isDragGesture(dx: number, dy: number, threshold = PIP_DRAG_THRESHOLD): boolean {
  return Math.hypot(dx, dy) >= threshold;
}

/** Validate a restored offset from app state. */
export function validPipOffset(value: unknown): PipOffset | null {
  if (!value || typeof value !== "object") return null;
  const { x, y } = value as Record<string, unknown>;
  if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) return null;
  return { x, y };
}
