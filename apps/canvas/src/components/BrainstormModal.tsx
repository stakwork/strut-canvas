// Modal overlay for a single brainstorm's spatial left-to-right decision tree.
// Pops over the current view (Home, Initiative Map, or Schematic) so closing it
// returns straight to the exact same screen and camera position.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { createPortal } from "react-dom";
import { GitBranch, Maximize2, Minimize2, Minus, Plus, RotateCcw, X } from "lucide-react";
import { shortQuestionTitle, type Ask, type Brainstorms } from "../lib/brainstorm";
import type { Plan } from "../lib/plan";
import type { SpatialLayout } from "../lib/thinktree";
import { BrainstormView } from "./BrainstormView";
import type { Act } from "./Details";

interface ModalCam {
  x: number;
  y: number;
  z: number;
}

export interface BrainstormModalProps {
  layout: SpatialLayout;
  plan: Plan;
  b: Brainstorms;
  goal: string;
  rootAsk: Ask;
  picked: string | null;
  addingOptionFor: string | null;
  addingFollowFor: string | null;
  brainstormingFor?: ReadonlySet<string>;
  jamieOpen?: boolean;
  act: Act;
  onSelectNode: (id: string) => void;
  onPreviewBranch: (askId: string, optionId: string) => void;
  onStartAddOption: (askId: string | null) => void;
  onStartAddFollow: (optionId: string | null) => void;
  onAddedOption: (parentAskId: string, newId: string, text: string, makes: string[]) => void;
  onAddedFollow: (parentOptionId: string, newId: string, text: string) => void;
  onAskJamie: (nodeId: string, prompt: string) => void;
  onFocusBrainstormChat?: (questionId: string) => void;
  onDismissQuestion: (questionId: string) => Promise<void> | void;
  onUndismissQuestion: (questionId: string) => Promise<void> | void;
  onJumpToMapCard: (cardId?: string) => void;
  onMerged: (info: { milestoneId: string; featureIds: string[]; label: string }) => void;
  onSizes: (sizes: Record<string, number>) => void;
  onClose: () => void;
}

const MIN_Z = 0.42;
const MAX_Z = 1.45;
const clampZ = (z: number) => Math.max(MIN_Z, Math.min(MAX_Z, z));

export function BrainstormModal(p: BrainstormModalProps) {
  const { layout, plan, goal, rootAsk, jamieOpen, addingOptionFor, addingFollowFor, onClose } = p;
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const camRef = useRef<ModalCam>({ x: 24, y: 24, z: 1 });
  const [zoomPct, setZoomPct] = useState(100);
  const [fullScreen, setFullScreen] = useState(false);
  const [panning, setPanning] = useState(false);
  const dragRef = useRef<{ id: number; sx: number; sy: number; cx: number; cy: number } | null>(null);
  const touchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist: number; cx: number; cy: number; cam: ModalCam } | null>(null);
  const fittedRootRef = useRef<string | null>(null);

  const applyCam = useCallback((fly = false) => {
    const w = worldRef.current;
    if (!w) return;
    const { x, y, z } = camRef.current;
    w.classList.toggle("is-flying", fly);
    w.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${z})`;
    setZoomPct(Math.round(z * 100));
  }, []);

  const fit = useCallback(
    (fly = false) => {
      const stage = stageRef.current;
      const box = layout.box;
      if (!stage || !box) return;
      const r = stage.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const padX = r.width < 600 ? 20 : 40;
      const padY = r.width < 600 ? 20 : 36;
      const bw = Math.max(1, box.x1 - box.x0);
      const bh = Math.max(1, box.y1 - box.y0);
      const availW = Math.max(160, r.width - padX * 2);
      const availH = Math.max(160, r.height - padY * 2);
      const rawZ = Math.min(1, availW / bw, availH / bh);
      // Keep cards crisp and legible on open instead of shrinking tall trees to tiny thumbnails.
      const minFitZ = r.width < 600 ? 0.78 : Math.min(0.84, Math.max(0.68, availW / bw));
      const z = Math.max(minFitZ, Math.min(1, rawZ));
      const drawnW = bw * z;
      const drawnH = bh * z;
      const x = (drawnW > availW ? padX : (r.width - drawnW) / 2) - box.x0 * z;
      const y = (drawnH > availH ? padY : (r.height - drawnH) / 2) - box.y0 * z;
      camRef.current = { x, y, z };
      applyCam(fly);
    },
    [layout.box, applyCam],
  );

  // Auto-fit when opening a brainstorm (or toggling full-screen).
  useLayoutEffect(() => {
    const key = `${layout.rootId}:${fullScreen ? "full" : "win"}`;
    if (fittedRootRef.current === key) return;
    fittedRootRef.current = key;
    fit(false);
  }, [layout.rootId, fullScreen, fit]);

  // Smoothly pan to reveal newly opened inline "+ Option" or "+ Follow-up" cards inside the modal.
  useEffect(() => {
    const targetId = addingOptionFor
      ? `__add_opt_${addingOptionFor}`
      : addingFollowFor
        ? `__add_follow_${addingFollowFor}`
        : null;
    if (!targetId) return;
    const node = layout.nodes[targetId];
    const stage = stageRef.current;
    if (!node || !stage) return;
    const r = stage.getBoundingClientRect();
    const c = camRef.current;
    const pad = 28;
    let { x, y } = c;
    const { z } = c;
    if ((node.x + node.w) * z + x > r.width - pad) x -= (node.x + node.w) * z + x - (r.width - pad);
    if (node.x * z + x < pad) x += pad - (node.x * z + x);
    if ((node.y + node.h) * z + y > r.height - pad) y -= (node.y + node.h) * z + y - (r.height - pad);
    if (node.y * z + y < pad) y += pad - (node.y * z + y);
    if (x !== c.x || y !== c.y) {
      camRef.current = { x, y, z };
      applyCam(true);
    }
  }, [addingOptionFor, addingFollowFor, layout.nodes, applyCam]);

  // Focus dialog container on open (unless an input already has focus).
  useEffect(() => {
    const active = document.activeElement;
    if (!active || !dialogRef.current?.contains(active)) {
      dialogRef.current?.focus({ preventScroll: true });
    }
  }, [layout.rootId]);

  // Escape key closes inline form first, then the brainstorm modal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable ||
          t.closest("[contenteditable='true']"))
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (addingOptionFor || addingFollowFor) {
        p.onStartAddOption(null);
        p.onStartAddFollow(null);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [addingOptionFor, addingFollowFor, onClose, p.onStartAddOption, p.onStartAddFollow]);

  const zoomAt = useCallback(
    (factor: number, clientX?: number, clientY?: number) => {
      const stage = stageRef.current;
      if (!stage) return;
      const r = stage.getBoundingClientRect();
      const px = clientX !== undefined ? clientX - r.left : r.width / 2;
      const py = clientY !== undefined ? clientY - r.top : r.height / 2;
      const c = camRef.current;
      const nz = clampZ(c.z * factor);
      const ratio = nz / c.z;
      camRef.current = {
        z: nz,
        x: px - (px - c.x) * ratio,
        y: py - (py - c.y) * ratio,
      };
      applyCam(false);
    },
    [applyCam],
  );

  const onStageWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const target = e.target as HTMLElement | null;
    // Allow native scrolling inside textareas or scrollable elements.
    if (target?.closest("textarea, input")) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.004);
      zoomAt(factor, e.clientX, e.clientY);
    } else {
      e.preventDefault();
      const c = camRef.current;
      camRef.current = { ...c, x: c.x - e.deltaX, y: c.y - e.deltaY };
      applyCam(false);
    }
  };

  const onStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.pointerType === "touch") {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchesRef.current.size === 2) {
        const pts = [...touchesRef.current.values()];
        const dx = pts[1]!.x - pts[0]!.x;
        const dy = pts[1]!.y - pts[0]!.y;
        pinchRef.current = {
          dist: Math.max(10, Math.hypot(dx, dy)),
          cx: (pts[0]!.x + pts[1]!.x) / 2,
          cy: (pts[0]!.y + pts[1]!.y) / 2,
          cam: { ...camRef.current },
        };
        dragRef.current = null;
        return;
      }
    }
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const t = e.target as HTMLElement | null;
    if (t?.closest("button, a, input, textarea, select, [contenteditable='true'], .bt-node")) return;
    dragRef.current = {
      id: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      cx: camRef.current.x,
      cy: camRef.current.y,
    };
    setPanning(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const onStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch" && touchesRef.current.has(e.pointerId)) {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchesRef.current.size === 2 && pinchRef.current && stageRef.current) {
        const pts = [...touchesRef.current.values()];
        const dx = pts[1]!.x - pts[0]!.x;
        const dy = pts[1]!.y - pts[0]!.y;
        const dist = Math.max(10, Math.hypot(dx, dy));
        const cx = (pts[0]!.x + pts[1]!.x) / 2;
        const cy = (pts[0]!.y + pts[1]!.y) / 2;
        const r = stageRef.current.getBoundingClientRect();
        const start = pinchRef.current;
        const nz = clampZ(start.cam.z * (dist / start.dist));
        const ratio = nz / start.cam.z;
        const localStartX = start.cx - r.left;
        const localStartY = start.cy - r.top;
        const localNowX = cx - r.left;
        const localNowY = cy - r.top;
        camRef.current = {
          z: nz,
          x: localNowX - (localStartX - start.cam.x) * ratio,
          y: localNowY - (localStartY - start.cam.y) * ratio,
        };
        applyCam(false);
        return;
      }
    }
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    camRef.current = {
      ...camRef.current,
      x: d.cx + (e.clientX - d.sx),
      y: d.cy + (e.clientY - d.sy),
    };
    applyCam(false);
  };

  const endPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    touchesRef.current.delete(e.pointerId);
    if (touchesRef.current.size < 2) pinchRef.current = null;
    if (dragRef.current?.id === e.pointerId) {
      dragRef.current = null;
      setPanning(false);
    }
  };

  // Compute subtle context subtitle (milestone or initiative this brainstorm belongs to).
  const ctxText = (() => {
    const hint = rootAsk.anchorHint?.label;
    const abCard = rootAsk.about && plan.cards[rootAsk.about] ? plan.cards[rootAsk.about]! : null;
    if (hint) return hint;
    if (abCard && abCard.id !== goal) {
      if (abCard.role === "group" && Number.isFinite(abCard.seq) && abCard.seq < Number.MAX_SAFE_INTEGER) {
        return `M${abCard.seq} · ${shortQuestionTitle(abCard.title, 36)}`;
      }
      return shortQuestionTitle(abCard.title, 40);
    }
    const gCard = plan.cards[goal];
    return gCard ? shortQuestionTitle(gCard.title, 40) : "";
  })();

  const trace = layout.trace;
  const statusText = trace.dismissed
    ? "Dismissed"
    : trace.openCount > 0
      ? `${trace.openCount} open decision${trace.openCount === 1 ? "" : "s"}`
      : trace.producedCards.length > 0
        ? `Decided · ${trace.producedCards.length} on map`
        : "Decided";

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

  const modal = (
    <div
      className={`bs-modal-backdrop${jamieOpen ? " has-jamie" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="bs-modal-title"
      data-testid="ic-brainstorm-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onPointerDown={stop}
      onWheel={stop}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`bs-modal${fullScreen ? " is-full" : ""}`}
        onClick={stop}
      >
        <header className="bs-modal-head">
          <div className="bs-modal-title-wrap">
            <span className={`bs-modal-icon${trace.dismissed ? " is-dismissed" : trace.openCount > 0 ? " is-open" : " is-done"}`}>
              <GitBranch className="size-4" aria-hidden="true" />
            </span>
            <div className="bs-modal-titles">
              <h2 id="bs-modal-title" className="bs-modal-title" title={rootAsk.text}>
                {shortQuestionTitle(rootAsk.text, 76)}
              </h2>
              {ctxText && <div className="bs-modal-sub">{ctxText}</div>}
            </div>
          </div>

          <div className="bs-modal-actions">
            <span
              className={`bs-status-pill bs-modal-status${trace.dismissed ? " is-dismissed" : trace.openCount > 0 ? " is-open" : " is-done"}`}
              data-testid="ic-bs-status-pill"
            >
              <i
                className={`sb-dot ${trace.dismissed ? "sb-s-idle" : trace.openCount > 0 ? "sb-s-block" : "sb-s-done"}`}
                aria-hidden="true"
              />
              {statusText}
            </span>

            <div className="bs-modal-zoom" role="group" aria-label="Zoom brainstorm">
              <button
                type="button"
                className="bs-modal-zbtn"
                title="Zoom out"
                aria-label="Zoom out"
                onClick={() => zoomAt(0.84)}
              >
                <Minus className="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="bs-modal-zbtn bs-modal-zfit"
                title="Fit brainstorm to view"
                aria-label="Fit brainstorm to view"
                onClick={() => fit(true)}
              >
                <RotateCcw className="size-3" aria-hidden="true" />
                <span>{zoomPct}%</span>
              </button>
              <button
                type="button"
                className="bs-modal-zbtn"
                title="Zoom in"
                aria-label="Zoom in"
                onClick={() => zoomAt(1.18)}
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </button>
            </div>

            <button
              type="button"
              className="art-modal-btn bs-modal-full-btn"
              title={fullScreen ? "Exit full screen" : "Expand modal"}
              aria-label={fullScreen ? "Exit full screen" : "Expand modal"}
              onClick={() => setFullScreen((v) => !v)}
            >
              {fullScreen ? <Minimize2 className="size-3.5" aria-hidden="true" /> : <Maximize2 className="size-3.5" aria-hidden="true" />}
            </button>

            <button
              type="button"
              className="art-modal-close"
              data-testid="ic-bs-modal-close"
              aria-label="Close brainstorm"
              title="Close brainstorm (Esc)"
              onClick={onClose}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        <div
          ref={stageRef}
          className={`bs-modal-stage${panning ? " is-panning" : ""}`}
          onWheel={onStageWheel}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
        >
          <div ref={worldRef} className="bs-modal-world">
            <BrainstormView
              layout={p.layout}
              plan={p.plan}
              b={p.b}
              goal={p.goal}
              picked={p.picked}
              addingOptionFor={p.addingOptionFor}
              addingFollowFor={p.addingFollowFor}
              brainstormingFor={p.brainstormingFor}
              act={p.act}
              onSelectNode={p.onSelectNode}
              onPreviewBranch={p.onPreviewBranch}
              onStartAddOption={p.onStartAddOption}
              onStartAddFollow={p.onStartAddFollow}
              onAddedOption={p.onAddedOption}
              onAddedFollow={p.onAddedFollow}
              onAskJamie={p.onAskJamie}
              onFocusBrainstormChat={p.onFocusBrainstormChat}
              onDismissQuestion={p.onDismissQuestion}
              onUndismissQuestion={p.onUndismissQuestion}
              onJumpToMapCard={p.onJumpToMapCard}
              onMerged={p.onMerged}
              onSizes={p.onSizes}
            />
          </div>
        </div>

        <footer className="bs-modal-foot">
          <div className="bs-modal-legend" aria-label="Brainstorm legend">
            <span><i className="sb-dot sb-s-block" aria-hidden="true" /> Open decision</span>
            <span><i className="sb-dot sb-s-done" aria-hidden="true" /> Chosen path</span>
          </div>
          <span className="bs-modal-hint">Drag to pan · Pinch or Ctrl+scroll to zoom · Esc to close</span>
        </footer>
      </div>
    </div>
  );

  if (!jamieOpen && typeof document !== "undefined") {
    return createPortal(modal, document.body);
  }
  return modal;
}
