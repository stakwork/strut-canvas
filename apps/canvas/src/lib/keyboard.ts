/**
 * Shared keyboard helpers for Infinite Canvas textareas and chat bar.
 *
 * Rule: holding Shift and pressing Return/Enter NEVER submits a textarea or
 * the folded Jamie chat bar — it inserts a newline (or is blocked from
 * prematurely submitting the single-line folded bar).
 */

export interface KeyLike {
  key: string;
  shiftKey: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  isComposing?: boolean;
  nativeEvent?: { isComposing?: boolean };
}

export type TextareaSubmitMode = "enter" | "mod-enter";

/**
 * Returns true when pressing Enter in a textarea should submit rather than
 * insert a newline.
 *
 * - Always returns false when `shiftKey` is held or during IME composition.
 * - `"enter"`: Enter (without Shift) or Cmd/Ctrl+Enter (without Shift) submits.
 * - `"mod-enter"`: only Cmd/Ctrl+Enter (without Shift) submits; plain Enter
 *   and Shift+Enter both insert a newline.
 */
export function shouldSubmitTextarea(e: KeyLike, mode: TextareaSubmitMode): boolean {
  const composing = e.isComposing ?? e.nativeEvent?.isComposing ?? false;
  if (e.key !== "Enter" || e.shiftKey || composing) return false;
  if (mode === "mod-enter") return !!(e.metaKey || e.ctrlKey);
  return true;
}

/**
 * Returns true when Shift+Enter is pressed while the folded Jamie bottom bar
 * is closed, so Infinite Canvas can prevent the underlying `<form>` from
 * prematurely submitting the message.
 */
export function shouldBlockFoldedBarShiftEnter(
  e: KeyLike,
  jamieOpen: boolean,
  insideFoldedBar: boolean,
): boolean {
  const composing = e.isComposing ?? e.nativeEvent?.isComposing ?? false;
  return !jamieOpen && insideFoldedBar && e.key === "Enter" && e.shiftKey && !composing;
}
