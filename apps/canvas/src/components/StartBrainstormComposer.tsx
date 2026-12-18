// Minimal right-click "Start brainstorm" composer:
// ONLY the question input, Cancel, and Start brainstorm.
// Uses direct button click + Enter handlers (zero <form> elements) so submitting
// works reliably inside sandboxed MCP app frames.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

interface Props {
  x: number;
  y: number;
  submitting: boolean;
  onCancel: () => void;
  onSubmit: (question: string) => void;
  zIndex?: number;
  onFocusOverlay?: () => void;
}

export function StartBrainstormComposer({ x, y, submitting, onCancel, onSubmit, zIndex, onFocusOverlay }: Props) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) onCancel();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [onCancel]);

  const submit = () => {
    if (submitting) return;
    const raw = text.trim();
    if (!raw) {
      setError("Enter what we need to decide.");
      inputRef.current?.focus();
      return;
    }
    const question = raw.endsWith("?") ? raw : `${raw}?`;
    onSubmit(question);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
      return;
    }
    if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div
      ref={boxRef}
      className="bs-composer"
      role="dialog"
      aria-labelledby="bs-comp-heading"
      data-testid="ic-start-brainstorm-composer"
      style={{ left: x, top: y, ...(zIndex !== undefined ? { zIndex } : {}) }}
      onPointerDownCapture={onFocusOverlay}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="bs-comp-head">
        <h4 id="bs-comp-heading">Start brainstorm</h4>
        <button type="button" className="sb-unlink" aria-label="Close" onClick={onCancel}>
          ×
        </button>
      </div>
      <textarea
        ref={inputRef}
        className="bs-comp-textarea"
        placeholder="What do we need to decide?"
        aria-label="What do we need to decide?"
        data-testid="ic-start-brainstorm-input"
        value={text}
        disabled={submitting}
        onChange={(e) => {
          setText(e.target.value);
          if (error && e.target.value.trim()) setError(null);
        }}
        onKeyDown={onKeyDown}
      />
      {error && (
        <p className="bs-comp-err" role="alert" data-testid="ic-start-brainstorm-error">
          {error}
        </p>
      )}
      <div className="bs-comp-foot">
        <button type="button" className="sb-btn sb-small" disabled={submitting} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="sb-btn sb-small sb-primary"
          data-testid="ic-start-brainstorm-submit"
          disabled={submitting}
          onClick={submit}
        >
          {submitting ? "Starting…" : "Start brainstorm"}
        </button>
      </div>
    </div>
  );
}
