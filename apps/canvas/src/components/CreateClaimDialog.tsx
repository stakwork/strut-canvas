// Minimal popover dialog to place a new Claim card anywhere on the canvas,
// optionally chained from an upstream Claim or linked to a canvas object.
import { useEffect, useState } from "react";
import { shouldSubmitTextarea } from "../lib/keyboard";

export interface CreateClaimDraft {
  board: string;
  x: number;
  y: number;
  parentClaimId?: string;
  parentClaimText?: string;
  aboutId?: string;
  aboutLabel?: string;
  anchor?: { x: number; y: number };
}

export function CreateClaimDialog({
  draft,
  submitting,
  zIndex,
  onFocusOverlay,
  onCancel,
  onSubmit,
}: {
  draft: CreateClaimDraft;
  submitting: boolean;
  zIndex?: number;
  onFocusOverlay?: () => void;
  onCancel: () => void;
  onSubmit: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest(".cl-create-pop")) onCancel();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc);
    };
  }, [onCancel]);

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setErr("Enter the claim statement.");
      return;
    }
    setErr(null);
    onSubmit(trimmed);
  };

  const title = draft.parentClaimId
    ? "Chain next claim"
    : draft.aboutId
      ? "Add linked claim"
      : "Place claim on canvas";

  return (
    <div
      className="sb-create-pop cl-create-pop"
      role="dialog"
      aria-label={title}
      data-testid="ic-create-claim-dialog"
      style={
        draft.anchor
          ? { left: draft.anchor.x, top: draft.anchor.y, zIndex: zIndex ?? 18 }
          : { zIndex: zIndex ?? 18 }
      }
      onPointerDownCapture={onFocusOverlay}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="sb-create-head">
        <h4>{title}</h4>
        <button type="button" className="sb-unlink" aria-label="Close" onClick={onCancel}>
          ×
        </button>
      </div>
      {draft.parentClaimText && (
        <div className="sb-create-dep cl-create-banner" data-testid="ic-create-claim-parent-banner">
          <span>
            Follows from <strong>{draft.parentClaimText.length > 52 ? `${draft.parentClaimText.slice(0, 51)}…` : draft.parentClaimText}</strong>
          </span>
        </div>
      )}
      {draft.aboutLabel && (
        <div className="sb-create-dep cl-create-banner" data-testid="ic-create-claim-about-banner">
          <span>
            Linked to <strong>{draft.aboutLabel.length > 52 ? `${draft.aboutLabel.slice(0, 51)}…` : draft.aboutLabel}</strong>
          </span>
        </div>
      )}
      <label className="sb-create-field">
        <span>Claim</span>
        <textarea
          autoFocus
          rows={3}
          placeholder="State a belief, strategic bet, or step in your chain of reasoning…"
          data-testid="ic-create-claim-text"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (err) setErr(null);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (shouldSubmitTextarea(e, "enter")) {
              e.preventDefault();
              submit();
            }
          }}
        />
      </label>
      {err && <span className="sb-seq-err">{err}</span>}
      <div className="sb-create-actions">
        <button type="button" className="sb-btn sb-small" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="sb-btn sb-primary sb-small"
          data-testid="ic-create-claim-submit"
          disabled={submitting}
          onClick={submit}
        >
          {submitting ? "Placing…" : draft.parentClaimId ? "Chain claim" : "Place claim"}
        </button>
      </div>
    </div>
  );
}
