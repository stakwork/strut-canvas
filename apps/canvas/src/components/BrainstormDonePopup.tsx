// Popup box shown when a brainstorm session finishes (new agent-authored brainstorm or options land on the canvas),
// summarizing what finished and offering to move the canvas straight to the brainstorm.
import { useEffect } from "react";
import { Sparkles } from "lucide-react";

export interface BrainstormDoneNotice {
  rootId: string;
  question: string;
  aboutTitle: string | null;
  newOptions: number;
  totalOptions: number;
  openDecisions: number;
  alreadyViewing: boolean;
}

interface Props {
  notice: BrainstormDoneNotice;
  shift: number;
  zIndex?: number;
  onFocusOverlay?: () => void;
  onMoveToBrainstorm: () => void;
  onDismiss: () => void;
}

export function BrainstormDonePopup({
  notice,
  shift,
  zIndex,
  onFocusOverlay,
  onMoveToBrainstorm,
  onDismiss,
}: Props) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onDismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDismiss]);

  const optionCount = notice.newOptions > 0 ? notice.newOptions : notice.totalOptions;
  const optionSummary =
    optionCount > 0
      ? `${optionCount} option${optionCount === 1 ? "" : "s"} ready`
      : "Brainstorm tree ready";
  const decisionSummary =
    notice.openDecisions > 0
      ? `${notice.openDecisions} open decision${notice.openDecisions === 1 ? "" : "s"}`
      : null;

  return (
    <div
      className="bs-done-popup"
      role="dialog"
      aria-labelledby="bs-done-heading"
      data-testid="ic-brainstorm-done-popup"
      data-brainstorm-id={notice.rootId}
      style={{
        left: `calc(50% + ${shift / 2}px)`,
        ...(zIndex !== undefined ? { zIndex } : {}),
      }}
      onPointerDownCapture={onFocusOverlay}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="bs-done-head">
        <span className="bs-done-badge">
          <Sparkles className="size-3.5" aria-hidden="true" />
          Brainstorm done
        </span>
        <button
          type="button"
          className="sb-unlink"
          aria-label="Close"
          data-testid="ic-brainstorm-done-close"
          onClick={onDismiss}
        >
          ×
        </button>
      </div>
      <h4 id="bs-done-heading" className="bs-done-title">
        {notice.question}
      </h4>
      <p className="bs-done-meta">
        <span>{optionSummary}</span>
        {decisionSummary && <span>· {decisionSummary}</span>}
        {notice.aboutTitle && <span>· About “{notice.aboutTitle}”</span>}
      </p>
      <p className="bs-done-body">
        {notice.alreadyViewing
          ? "The brainstorm session finished with updates on the canvas. Center the view on the brainstorm?"
          : "The brainstorm session is done. Move the canvas to this brainstorm to review the options and decide."}
      </p>
      <div className="bs-done-foot">
        <button
          type="button"
          className="sb-btn sb-small"
          data-testid="ic-brainstorm-done-dismiss"
          onClick={onDismiss}
        >
          Stay here
        </button>
        <button
          type="button"
          className="sb-btn sb-small sb-primary"
          data-testid="ic-brainstorm-done-go"
          onClick={onMoveToBrainstorm}
        >
          {notice.alreadyViewing ? "Focus brainstorm" : "Move to brainstorm"}
        </button>
      </div>
    </div>
  );
}
