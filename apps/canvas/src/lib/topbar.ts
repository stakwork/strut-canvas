export interface TopBarInput {
  /** Usable inner width of `.sb-topbar` (viewport width minus left & right margins). */
  barWidth: number;
  /** Width of the top-left `.cv-switch` pill (0 when Board is standalone). */
  switchWidth: number;
  /** Single-line natural width of the left bar (`.sb-bar-left` or `.bs-top-bar`). */
  leftNaturalWidth: number;
  /** Rendered width of `.sb-bar-right` (0 when nothing is in the top-right bar). */
  rightWidth: number;
  /** True when the left bar truncates its text internally (e.g. brainstorm breadcrumb bar). */
  leftTruncates?: boolean;
  /** Minimum comfortable width for a truncatable left bar before dropping cleanly to Row 2. */
  minTruncatedWidth?: number;
  /** Horizontal gap between top-bar pills on Row 1. */
  gap?: number;
}

export interface TopBarLayout {
  /** Drop `.sb-bar-left` onto Row 2 (full width below `.cv-switch`) so it never crushes into a sliver. */
  stacked: boolean;
  /** `.sb-bar-left` still exceeds its row's width and wraps internally (orphan `.sb-sep` dividers hide). */
  wrapped: boolean;
  /** Even `.cv-switch` + `.sb-bar-right` exceed Row 1 (ultra-narrow viewport): put right bar below Row 2. */
  rightStacked: boolean;
}

/** Decide whether the top chrome fits on one row, drops the left bar to Row 2, or wraps internally.
 *  Pure and monotonic in barWidth and natural content widths so ResizeObserver never oscillates. */
export function computeTopBarLayout({
  barWidth,
  switchWidth,
  leftNaturalWidth,
  rightWidth,
  leftTruncates = false,
  minTruncatedWidth = 340,
  gap = 12,
}: TopBarInput): TopBarLayout {
  if (barWidth <= 0) return { stacked: false, wrapped: false, rightStacked: false };

  const swSlot = switchWidth > 0 ? switchWidth + gap : 0;
  const rightSlot = rightWidth > 0 ? rightWidth + gap : 0;
  const row1Avail = barWidth - swSlot - rightSlot;

  const leftNeededRow1 = leftTruncates
    ? Math.min(leftNaturalWidth, minTruncatedWidth)
    : leftNaturalWidth;

  const stacked = switchWidth > 0 ? leftNeededRow1 > row1Avail : false;
  const rightStacked = stacked && switchWidth > 0 && rightWidth > 0 && switchWidth + gap + rightWidth > barWidth;

  const leftAvail = stacked ? barWidth : Math.max(0, row1Avail);
  const wrapped = !leftTruncates && leftNaturalWidth > leftAvail + 1;

  return { stacked, wrapped, rightStacked };
}

export type ZoomShortcut = "in" | "out" | "fit" | null;

/** Map bare canvas zoom/refit shortcuts (`+`/`=`, `-`/`_`, `0`) while ignoring modifier chords. */
export function canvasZoomShortcut(e: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}): ZoomShortcut {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.key === "+" || e.key === "=") return "in";
  if (e.key === "-" || e.key === "_" || e.key === "−") return "out";
  if (e.key === "0") return "fit";
  return null;
}
