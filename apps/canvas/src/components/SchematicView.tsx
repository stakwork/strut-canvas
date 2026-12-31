// Layered engineering schematic view for Product (Level 1) and Subsystem circuit (Level 2).
// Zero tabs, quiet floating breadcrumb topbar, pan/zoom spatial canvas, and click-through into
// Infinite Canvas's built-in Initiative view (Level 3).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { ArrowLeft, ArrowRight, Crosshair, Diamond, Minus, Plus, Search } from "lucide-react";
import type { Brainstorms } from "../lib/brainstorm";
import {
  boardKeyForProduct,
  boardKeyForSubsystem,
  CLAIM_W,
  type ClaimItem,
  type ClaimsData,
  type RectBox,
} from "../lib/claims";
import type { Card, Plan, State } from "../lib/plan";
import type { Contributor } from "../lib/contributors";
import { ContributorStack } from "./ContributorStack";
import { ClaimLayer } from "./ClaimLayer";
import { ClaimDetailsPanel } from "./ClaimDetailsPanel";
import type { Act } from "./Details";
import type { CreateClaimDraft } from "./CreateClaimDialog";
import {
  cardPriority,
  layoutProductDiagram,
  layoutSubsystemCircuit,
  productOfSubsystem,
  subsystemChain,
  type ProductNode,
  type SchematicData,
  type SubsystemNode,
  type SubsystemState,
} from "../lib/schematic";

export type SchematicTarget =
  | { kind: "product"; id: string }
  | { kind: "subsystem"; id: string; highlightId?: string };

interface Camera {
  x: number;
  y: number;
  scale: number;
}

function subStateDot(s: SubsystemState): string {
  if (s === "live") return "is-done";
  if (s === "choke") return "is-block";
  return "is-warn";
}

function subStateLabel(s: SubsystemState): string {
  if (s === "live") return "Live";
  if (s === "choke") return "Choke";
  return "Open Circuit";
}

function cardStateDot(s: State): string {
  if (s === "prog") return "is-prog";
  if (s === "done") return "is-done";
  if (s === "block") return "is-block";
  return "";
}

function cardStateLabel(c: Card): string {
  if (c.state === "prog") return "In Progress";
  if (c.state === "done") return "Done";
  if (c.state === "block") return "Blocked";
  if (c.status === "dropped") return "Dropped";
  return "Planned";
}

export function SchematicView({
  target,
  schematic,
  plan,
  brainstorms,
  claims,
  selectedClaimId,
  claimLinkPickerOpen,
  act,
  contributorsByGoal,
  workingGoalIds,
  onHome,
  onSelectProduct,
  onSelectSubsystem,
  onOpenInitiative,
  onOpenSearch,
  onSelectClaim,
  onStartCreateClaim,
  onChainNextClaim,
  onDeleteClaim,
  onNavigateTarget,
  menuOpen = false,
  onCloseMenu,
}: {
  target: SchematicTarget;
  schematic: SchematicData;
  plan: Plan;
  brainstorms?: Brainstorms | null;
  claims?: ClaimsData | null;
  selectedClaimId?: string | null;
  claimLinkPickerOpen?: boolean;
  act?: Act;
  contributorsByGoal?: Record<string, readonly Contributor[]>;
  workingGoalIds?: ReadonlySet<string>;
  onHome: () => void;
  onSelectProduct: (productId: string) => void;
  onSelectSubsystem: (subsystemId: string, highlightId?: string) => void;
  onOpenInitiative: (initId: string, returnCtx: { kind: "product" | "subsystem"; id: string; label: string }) => void;
  onOpenSearch: () => void;
  onSelectClaim?: (claimId: string | null, openLinkPicker?: boolean) => void;
  onStartCreateClaim?: (draft: CreateClaimDraft) => void;
  onChainNextClaim?: (claim: ClaimItem) => void;
  onDeleteClaim?: (claim: ClaimItem) => void;
  onNavigateTarget?: (targetId: string, targetType: string) => void;
  menuOpen?: boolean;
  onCloseMenu?: () => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [measuredHeaderH, setMeasuredHeaderH] = useState<number>(0);
  const [cam, setCam] = useState<Camera>({ x: 40, y: 80, scale: 1 });
  const [flying, setFlying] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ sx: number; sy: number; cx: number; cy: number; moved: boolean } | null>(null);
  const [hoveredInitId, setHoveredInitId] = useState<string | null>(null);
  const [openCsInitId, setOpenCsInitId] = useState<string | null>(null);
  const [scCtx, setScCtx] = useState<{
    x: number;
    y: number;
    worldX: number;
    worldY: number;
    targetId: string | null;
    targetLabel: string | null;
    claim: ClaimItem | null;
  } | null>(null);

  useEffect(() => {
    if (!scCtx) return;
    const away = (e: PointerEvent) => !(e.target as HTMLElement).closest(".sb-ctx") && setScCtx(null);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setScCtx(null);
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc);
    };
  }, [scCtx]);

  const product: ProductNode | null = useMemo(() => {
    if (target.kind === "product") return schematic.productsById[target.id] ?? null;
    return productOfSubsystem(schematic, target.id);
  }, [target, schematic]);

  const subsystem: SubsystemNode | null = useMemo(() => {
    if (target.kind !== "subsystem") return null;
    return schematic.subsystemsById[target.id] ?? null;
  }, [target, schematic]);

  const chain = useMemo(
    () => (subsystem ? subsystemChain(schematic, subsystem.id) : []),
    [schematic, subsystem],
  );

  const viewKey = `${target.kind}:${target.id}`;
  useLayoutEffect(() => {
    const el = headerRef.current;
    if (!el) {
      setMeasuredHeaderH(0);
      return;
    }
    const measure = () => {
      const h = Math.ceil(el.offsetHeight);
      if (h > 0) setMeasuredHeaderH((prev) => (prev === h ? prev : h));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewKey, product?.mission, product?.tagline, subsystem?.summary]);

  const l1 = useMemo(
    () => (target.kind === "product" && product ? layoutProductDiagram(product, schematic, plan, measuredHeaderH) : null),
    [target.kind, product, schematic, plan, measuredHeaderH],
  );

  const l2 = useMemo(
    () => (target.kind === "subsystem" && subsystem ? layoutSubsystemCircuit(subsystem, schematic, plan, measuredHeaderH) : null),
    [target.kind, subsystem, schematic, plan, measuredHeaderH],
  );

  const worldSize = useMemo(() => {
    if (l1) return { w: l1.worldW, h: l1.worldH };
    if (l2) return { w: l2.worldW, h: l2.worldH };
    return { w: 1140, h: 640 };
  }, [l1, l2]);

  const boardKey = useMemo(
    () => (target.kind === "product" ? boardKeyForProduct(target.id) : boardKeyForSubsystem(target.id)),
    [target.kind, target.id],
  );

  const visibleObjectBoxes = useMemo(() => {
    const out: Record<string, RectBox> = {};
    const hdrH = measuredHeaderH > 0 ? measuredHeaderH : 112;
    if (target.kind === "product" && product && l1) {
      out[product.id] = { x: 0, y: 0, w: l1.worldW, h: hdrH };
      for (const b of l1.boxes) out[b.subsystem.id] = { x: b.x, y: b.y, w: b.w, h: b.h };
    } else if (target.kind === "subsystem" && subsystem && l2) {
      out[subsystem.id] = { x: 0, y: 0, w: l2.worldW, h: hdrH };
      for (const b of l2.icBoxes) out[b.subsystem.id] = { x: b.x, y: b.y, w: b.w, h: b.h };
      for (const b of l2.initBoxes) out[b.card.id] = { x: b.x, y: b.y, w: b.w, h: b.h };
    }
    return out;
  }, [target.kind, product, subsystem, l1, l2, measuredHeaderH]);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const el = canvasRef.current;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: (clientX - r.left - cam.x) / cam.scale, y: (clientY - r.top - cam.y) / cam.scale };
    },
    [cam.x, cam.y, cam.scale],
  );

  const openClaimHere = useCallback(
    (opts?: { worldX?: number; worldY?: number; aboutId?: string; aboutLabel?: string; anchor?: { x: number; y: number } }) => {
      if (!onStartCreateClaim) return;
      const el = canvasRef.current;
      const r = el?.getBoundingClientRect();
      const defaultWorld =
        r
          ? { x: Math.round((r.width / 2 - cam.x) / cam.scale - CLAIM_W / 2), y: Math.round((r.height / 2 - cam.y) / cam.scale - 52) }
          : { x: 80, y: 180 };
      onStartCreateClaim({
        board: boardKey,
        x: opts?.worldX ?? defaultWorld.x,
        y: opts?.worldY ?? defaultWorld.y,
        ...(opts?.aboutId ? { aboutId: opts.aboutId, aboutLabel: opts.aboutLabel } : {}),
        ...(opts?.anchor ? { anchor: opts.anchor } : {}),
      });
    },
    [onStartCreateClaim, boardKey, cam.x, cam.y, cam.scale],
  );

  const onSchematicContext = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const t = e.target as HTMLElement;
      if (t.closest("textarea, input, select, .sb-menu, .sb-detail, .sb-create-pop, .cl-edge-pop")) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      const wPt = clientToWorld(e.clientX, e.clientY) ?? { x: 80, y: 180 };
      const claimEl = t.closest<HTMLElement>("[data-claim-id]");
      const claim = claimEl?.dataset["claimId"] ? claims?.byId[claimEl.dataset["claimId"]!] ?? null : null;
      const targetEl = !claim ? t.closest<HTMLElement>("[data-claim-target-id]") : null;
      const targetId = targetEl?.dataset["claimTargetId"] ?? null;
      let targetLabel: string | null = null;
      if (targetId) {
        targetLabel =
          schematic.productsById[targetId]?.name ??
          schematic.subsystemsById[targetId]?.name ??
          plan.cards[targetId]?.title ??
          null;
      }
      setScCtx({
        x: Math.max(12, Math.min(e.clientX - r.left, r.width - 240)),
        y: Math.max(12, Math.min(e.clientY - r.top, r.height - 180)),
        worldX: Math.round(wPt.x),
        worldY: Math.round(wPt.y),
        targetId,
        targetLabel,
        claim,
      });
    },
    [clientToWorld, claims, schematic, plan],
  );

  const fitView = useCallback(
    (animate = true) => {
      const el = canvasRef.current;
      if (!el) return;
      const vw = el.clientWidth || window.innerWidth;
      const vh = el.clientHeight || window.innerHeight;
      const topPad = 78;
      const padX = 44;
      const padBottom = 56;
      const availW = Math.max(320, vw - padX * 2);
      const availH = Math.max(240, vh - topPad - padBottom);
      const scale = Math.min(1, Math.max(0.38, Math.min(availW / worldSize.w, availH / worldSize.h)));
      const x = Math.round((vw - worldSize.w * scale) / 2);
      const y = Math.round(topPad + Math.max(0, (availH - worldSize.h * scale) / 2));
      if (animate) {
        setFlying(true);
        setTimeout(() => setFlying(false), 280);
      }
      setCam({ x, y, scale });
    },
    [worldSize],
  );

  useEffect(() => {
    setHoveredInitId(null);
    const id = requestAnimationFrame(() => fitView(false));
    return () => cancelAnimationFrame(id);
  }, [viewKey, fitView]);

  const zoomBy = useCallback((factor: number) => {
    const el = canvasRef.current;
    const vw = el?.clientWidth ?? window.innerWidth;
    const vh = el?.clientHeight ?? window.innerHeight;
    const cx = vw / 2;
    const cy = vh / 2;
    setCam((c) => {
      const next = Math.min(1.6, Math.max(0.32, c.scale * factor));
      const ratio = next / c.scale;
      return {
        x: cx - (cx - c.x) * ratio,
        y: cy - (cy - c.y) * ratio,
        scale: next,
      };
    });
  }, []);

  const onWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const rect = e.currentTarget.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * 0.0025);
      setCam((c) => {
        const next = Math.min(1.6, Math.max(0.32, c.scale * factor));
        const ratio = next / c.scale;
        return { x: mx - (mx - c.x) * ratio, y: my - (my - c.y) * ratio, scale: next };
      });
    } else {
      setCam((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY }));
    }
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest("button, a, input, select, .cl-card-host, .cl-edge-pop, .sb-detail, .sb-create-pop")) return;
      if (menuOpen) onCloseMenu?.();
      if (selectedClaimId) onSelectClaim?.(null);
      setScCtx(null);
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
      dragRef.current = { sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y, moved: false };
    },
    [cam.x, cam.y, menuOpen, onCloseMenu, selectedClaimId, onSelectClaim],
  );

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) d.moved = true;
    setCam((c) => ({ ...c, x: d.cx + dx, y: d.cy + dy }));
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      dragRef.current = null;
      setDragging(false);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  }, []);

  const parentSubsystem =
    target.kind === "subsystem" && subsystem?.parentKind === "subsystem" && subsystem.parentId
      ? schematic.subsystemsById[subsystem.parentId] ?? null
      : null;

  const stepUp = useCallback(() => {
    if (target.kind === "subsystem") {
      if (parentSubsystem) {
        onSelectSubsystem(parentSubsystem.id);
      } else if (product) {
        onSelectProduct(product.id);
      } else {
        onHome();
      }
    } else {
      onHome();
    }
  }, [target.kind, parentSubsystem, product, onSelectSubsystem, onSelectProduct, onHome]);

  const backLabel =
    target.kind === "subsystem"
      ? (parentSubsystem?.name ?? product?.name ?? "Home")
      : "Home";

  // Keyboard shortcuts: Esc steps up a level, + / - / 0 zoom & fit
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        if (menuOpen) return;
        stepUp();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomBy(1.16);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        zoomBy(1 / 1.16);
      } else if (e.key === "0") {
        e.preventDefault();
        fitView(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, stepUp, zoomBy, fitView]);

  const hotSubIds = useMemo(() => {
    const set = new Set<string>();
    if (target.kind === "subsystem" && target.highlightId) set.add(target.highlightId);
    if (hoveredInitId && l2) {
      const found = l2.initBoxes.find((b) => b.card.id === hoveredInitId);
      for (const sid of found?.targetSubIds ?? []) set.add(sid);
    }
    return set;
  }, [target, hoveredInitId, l2]);

  return (
    <div className="sc-shell" data-testid="ic-schematic-view" data-schematic-level={target.kind === "product" ? "1" : "2"}>
      {/* Quiet Floating Topbar — Breadcrumb + Search, ZERO Tabs */}
      <header className="sb-topbar has-right">
        <div className="sb-switch-spacer" aria-hidden="true" />
        <div className="sb-bar sb-bar-left" aria-label="Schematic breadcrumb" data-testid="ic-schematic-topbar">
          <button
            type="button"
            className="sb-btn"
            data-testid="ic-schematic-back"
            title={`Back to ${backLabel} (Esc)`}
            onClick={stepUp}
          >
            <ArrowLeft size={13} />
            {backLabel}
          </button>
          {target.kind === "product" && product && (
            <>
              <i className="sb-sep" />
              <span className="sb-btn" style={{ cursor: "default", fontWeight: 600 }}>
                <span>{product.name}</span>
              </span>
            </>
          )}
          {target.kind === "subsystem" && subsystem && (
            <>
              <i className="sb-sep" />
              <span className="sb-btn" style={{ cursor: "default", fontWeight: 600 }}>
                <span>{subsystem.name}</span>
              </span>
            </>
          )}
        </div>

        <div className="sb-bar sb-bar-right">
          {onStartCreateClaim && (
            <>
              <button
                type="button"
                className="sb-btn cl-topbar-btn"
                data-testid="ic-schematic-add-claim"
                title="Place a Claim anywhere on this schematic"
                onClick={(e) =>
                  openClaimHere({
                    anchor: {
                      x: Math.max(16, Math.min(e.clientX - 180, window.innerWidth - 360)),
                      y: Math.max(64, e.clientY + 12),
                    },
                  })
                }
              >
                <Diamond size={12} />
                + Claim
              </button>
              <i className="sb-sep" />
            </>
          )}
          <button type="button" className="sb-btn" data-testid="ic-schematic-search" onClick={onOpenSearch}>
            <Search size={13} />
            Search
          </button>
        </div>
      </header>

      {/* Spatial Engineering Canvas */}
      <div
        ref={canvasRef}
        className={`sc-canvas ${dragging ? "is-drag" : ""}`}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={onSchematicContext}
      >
        <div
          className={`sc-world ${flying ? "is-fly" : ""}`}
          style={{ transform: `translate3d(${cam.x}px, ${cam.y}px, 0) scale(${cam.scale})` }}
        >
          {/* LEVEL 1 — PRODUCT BLOCK DIAGRAM */}
          {target.kind === "product" && product && l1 && (
            <>
              <section ref={headerRef} className="sc-product-header" style={{ width: l1.worldW }} data-testid="ic-schematic-product-header" data-claim-target-id={product.id}>
                <div style={{ minWidth: 0 }}>
                  <div className="sc-meta">
                    <span className="sc-dot is-prog" />
                    <span className="sc-mono">
                      SYS-01 · {product.workspaces.length > 0 ? product.workspaces.join(" / ").toUpperCase() : "PRODUCT"}
                    </span>
                    {product.owners.length > 0 && (
                      <span className="sc-owner-pill" data-testid="ic-product-owner">
                        Owner: {product.owners.map((o) => o.personName || o.actor).join(", ")}
                      </span>
                    )}
                  </div>
                  <h1 className="sc-product-title">{product.name}</h1>
                  <p className="sc-product-mission">{product.mission || product.tagline}</p>
                </div>
                <div className="sc-stat-row">
                  <div className="sc-stat is-done">
                    <strong>{l1.productInitCards.filter((c) => c.state === "done").length}</strong>
                    <span>Done</span>
                  </div>
                  <div className="sc-stat is-prog">
                    <strong>{l1.productInitCards.filter((c) => c.state === "prog").length}</strong>
                    <span>In Progress</span>
                  </div>
                  <div className="sc-stat is-block">
                    <strong>{l1.productInitCards.filter((c) => c.state === "block").length}</strong>
                    <span>Blocked</span>
                  </div>
                  <div className="sc-stat">
                    <strong>{l1.productInitCards.filter((c) => c.state === "idle").length}</strong>
                    <span>Planned</span>
                  </div>
                </div>
              </section>

              {/* Orthogonal 90° System Bus Traces */}
              <svg className="sc-svg" aria-hidden="true">
                <defs>
                  <marker id="sc-l1-arrow-live" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--sb-road)" />
                  </marker>
                  <marker id="sc-l1-arrow-warn" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--sb-block)" />
                  </marker>
                </defs>
                {l1.traces.map((tr) => {
                  const cls = tr.kind === "live" ? "sc-bus-live" : tr.kind === "manual" ? "sc-bus-manual" : "sc-bus-open";
                  const marker = tr.kind === "live" ? "url(#sc-l1-arrow-live)" : "url(#sc-l1-arrow-warn)";
                  const dotColor = tr.kind === "live" ? "var(--sb-road)" : "var(--sb-block)";
                  return (
                    <g key={tr.id}>
                      <path d={tr.d} className={cls} markerEnd={marker} />
                      <circle cx={tr.x1} cy={tr.y1} r={3.5} fill={dotColor} />
                      {tr.kind === "manual" && (
                        <g transform={`translate(${tr.midX}, ${tr.midY})`}>
                          <rect x={-13} y={-7} width={26} height={14} rx={3} fill="var(--sb-desk)" />
                          <path
                            d="M -11 0 L -7 -5 L -3 5 L 1 -5 L 5 5 L 9 -5 L 11 0"
                            fill="none"
                            stroke="var(--sb-block)"
                            strokeWidth={1.8}
                            strokeLinejoin="round"
                          />
                        </g>
                      )}
                      {tr.kind === "open" && (
                        <g transform={`translate(${tr.midX}, ${tr.midY})`}>
                          <rect x={-13} y={-8} width={26} height={16} rx={3} fill="var(--sb-desk)" />
                          <circle cx={-8} cy={0} r={2.8} fill="var(--sb-paper)" stroke="var(--sb-block)" strokeWidth={1.8} />
                          <circle cx={8} cy={0} r={2.8} fill="var(--sb-paper)" stroke="var(--sb-block)" strokeWidth={1.8} />
                          <line x1={-6} y1={-1} x2={7} y2={-8} stroke="var(--sb-block)" strokeWidth={2} strokeLinecap="round" />
                        </g>
                      )}
                    </g>
                  );
                })}
              </svg>

              {l1.traces.map((tr) =>
                tr.signal ? (
                  <div
                    key={`lbl-${tr.id}`}
                    className={`sc-sig-tag is-${tr.kind}`}
                    style={{
                      left: tr.midX,
                      top: tr.kind === "live" ? (tr.horizontal ? tr.midY - 14 : tr.midY) : tr.midY + 17,
                    }}
                  >
                    {tr.signal.toUpperCase()}
                  </div>
                ) : null,
              )}

              {l1.boxes.map(({ subsystem: sub, x, y, w, h, initCards }, idx) => {
                const active = initCards.filter((c) => c.state === "prog").length;
                const blocked = initCards.filter((c) => c.state === "block").length;
                const done = initCards.filter((c) => c.state === "done").length;
                const planned = initCards.filter((c) => c.state === "idle").length;
                const hasActiveJob = !!workingGoalIds && initCards.some((c) => workingGoalIds.has(c.id));

                return (
                  <button
                    key={sub.id}
                    type="button"
                    className={`sc-area-card is-${sub.state}${hasActiveJob ? " sb-working" : ""}`}
                    data-testid={`ic-subsystem-card-${sub.ref || idx + 1}`}
                    data-claim-target-id={sub.id}
                    data-active-job={hasActiveJob ? "true" : undefined}
                    style={{ left: x, top: y, width: w, height: h }}
                    onClick={() => onSelectSubsystem(sub.id)}
                  >
                    {hasActiveJob && <span className="sb-active-bar" data-testid="ic-active-job-bar" aria-hidden="true" />}
                    <div>
                      <div className="sc-ic-head">
                        <span className="sc-ic-ref">{sub.ref || `S${idx + 1}`}</span>
                        <span className="sc-meta">
                          <span className={`sc-dot ${subStateDot(sub.state)}`} />
                          <span>{subStateLabel(sub.state)}</span>
                        </span>
                      </div>
                      <h2 className="sc-area-name">{sub.name}</h2>
                      <p className="sc-area-summary">{sub.summary}</p>
                    </div>

                    <div className="sc-area-foot">
                      <div className="sc-area-counts">
                        {active > 0 && <span className="sc-pill is-prog">{active} active</span>}
                        {blocked > 0 && <span className="sc-pill is-block">{blocked} blocked</span>}
                        {done > 0 && <span className="sc-pill is-done">{done} done</span>}
                        {planned > 0 && <span className="sc-pill">{planned} planned</span>}
                      </div>
                      <span className="sc-area-open">
                        SCHEMATIC <ArrowRight size={12} />
                      </span>
                    </div>
                  </button>
                );
              })}
            </>
          )}

          {/* LEVEL 2 — SUBSYSTEM CIRCUIT SCHEMATIC + WIRED INITIATIVES */}
          {target.kind === "subsystem" && subsystem && l2 && (
            <>
              <section ref={headerRef} className="sc-product-header" style={{ width: l2.worldW, padding: "14px 20px" }} data-testid="ic-schematic-subsystem-header" data-claim-target-id={subsystem.id}>
                <div style={{ minWidth: 0 }}>
                  <div className="sc-meta">
                    <span className={`sc-dot ${subStateDot(subsystem.state)}`} />
                    <span className="sc-mono">
                      {subsystem.ref ? `${subsystem.ref} · ` : ""}SCHEMATIC · {subStateLabel(subsystem.state).toUpperCase()}
                    </span>
                    {subsystem.owners.length > 0 && (
                      <span className="sc-owner-pill" data-testid="ic-subsystem-owner">
                        Owner: {subsystem.owners.map((o) => o.personName || o.actor).join(", ")}
                      </span>
                    )}
                  </div>
                  <h1 className="sc-product-title" style={{ fontSize: 22 }}>
                    {subsystem.name}
                  </h1>
                  <p className="sc-product-mission">{subsystem.summary}</p>
                  {(l2.siblingFlowsIn.length > 0 || l2.siblingFlowsOut.length > 0) && (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                      {l2.siblingFlowsIn.map((f) => {
                        const fromSub = schematic.subsystemsById[f.from];
                        if (!fromSub) return null;
                        return (
                          <button
                            key={`in-${f.id}`}
                            type="button"
                            className="sc-chip-btn"
                            onClick={() => onSelectSubsystem(fromSub.id)}
                          >
                            ← {fromSub.name}
                          </button>
                        );
                      })}
                      {l2.siblingFlowsOut.map((f) => {
                        const toSub = schematic.subsystemsById[f.to];
                        if (!toSub) return null;
                        return (
                          <button
                            key={`out-${f.id}`}
                            type="button"
                            className="sc-chip-btn"
                            onClick={() => onSelectSubsystem(toSub.id)}
                          >
                            {toSub.name} →
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div className="sc-stat-row">
                  <div className="sc-stat is-done">
                    <strong>{l2.liveCount}</strong>
                    <span>Live</span>
                  </div>
                  <div className="sc-stat is-block">
                    <strong>{l2.chokeCount}</strong>
                    <span>Choke</span>
                  </div>
                  <div className="sc-stat is-block">
                    <strong>{l2.openCount}</strong>
                    <span>Open Circuit</span>
                  </div>
                </div>
              </section>

              {/* Main Circuit Board Frame */}
              <div className="sc-board-frame" style={{ left: 0, top: l2.boardY, width: l2.worldW, height: l2.boardH }}>
                <span className="sc-board-frame-title">SYSTEM CIRCUIT · SUBSYSTEMS & SIGNAL BUSES</span>
              </div>

              {/* Initiatives Bus Frame */}
              <div className="sc-board-frame" style={{ left: 0, top: l2.initBoardY, width: l2.worldW, height: l2.initBoardH }}>
                <span className="sc-board-frame-title">
                  LIVE INITIATIVES · WIRED VIA BUILDS · CLICK TO OPEN IN INFINITE CANVAS
                </span>
              </div>

              {/* SVG Layer: Orthogonal Bus Traces, Open-Circuit Switches, Manual Resistors & Initiative Jumpers */}
              <svg className="sc-svg" aria-hidden="true">
                <defs>
                  <marker id="sc-arrow-live" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--sb-road)" />
                  </marker>
                  <marker id="sc-arrow-warn" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--sb-block)" />
                  </marker>
                  <marker id="sc-arrow-prog" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--sb-prog)" />
                  </marker>
                </defs>

                {/* Initiative -> Subsystem BUILDS Jumper Wires */}
                {l2.jumperTraces.map((j) => {
                  const isHot = hoveredInitId === j.initId;
                  return (
                    <g key={j.id}>
                      <path
                        d={j.d}
                        className={`sc-bus-jumper ${isHot ? "is-hot" : ""}`}
                        markerEnd="url(#sc-arrow-prog)"
                      />
                      <circle cx={j.x1} cy={j.y1} r={3.5} fill="var(--sb-prog)" opacity={isHot ? 1 : 0.6} />
                    </g>
                  );
                })}

                {/* Subsystem-to-Subsystem FLOWS_TO Orthogonal Bus Traces */}
                {l2.orthoTraces.map((tr) => {
                  const cls = tr.kind === "live" ? "sc-bus-live" : tr.kind === "manual" ? "sc-bus-manual" : "sc-bus-open";
                  const marker = tr.kind === "live" ? "url(#sc-arrow-live)" : "url(#sc-arrow-warn)";
                  const dotColor = tr.kind === "live" ? "var(--sb-road)" : "var(--sb-block)";
                  return (
                    <g key={tr.id}>
                      <path d={tr.d} className={cls} markerEnd={marker} />
                      <circle cx={tr.x1} cy={tr.y1} r={3.5} fill={dotColor} />

                      {/* Open-Circuit Switch Symbol on "open" traces */}
                      {tr.kind === "open" && (
                        <g transform={`translate(${tr.midX}, ${tr.midY})`}>
                          <rect x={-13} y={-8} width={26} height={16} rx={3} fill="var(--sb-desk)" />
                          <circle cx={-8} cy={0} r={2.8} fill="var(--sb-paper)" stroke="var(--sb-block)" strokeWidth={1.8} />
                          <circle cx={8} cy={0} r={2.8} fill="var(--sb-paper)" stroke="var(--sb-block)" strokeWidth={1.8} />
                          <line x1={-6} y1={-1} x2={7} y2={-8} stroke="var(--sb-block)" strokeWidth={2} strokeLinecap="round" />
                        </g>
                      )}

                      {/* Manual Choke / Resistor Symbol on "manual" traces */}
                      {tr.kind === "manual" && (
                        <g transform={`translate(${tr.midX}, ${tr.midY})`}>
                          <rect x={-13} y={-7} width={26} height={14} rx={3} fill="var(--sb-desk)" />
                          <path
                            d="M -11 0 L -7 -5 L -3 5 L 1 -5 L 5 5 L 9 -5 L 11 0"
                            fill="none"
                            stroke="var(--sb-block)"
                            strokeWidth={1.8}
                            strokeLinejoin="round"
                          />
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Initiative-to-Initiative DEPENDS_ON Traces */}
                {l2.depTraces.map((dt) => (
                  <g key={dt.id}>
                    <path d={dt.d} className="sc-road-dotted" markerEnd="url(#sc-arrow-live)" />
                    <circle cx={dt.x1} cy={dt.y1} r={3} fill="var(--sb-road)" />
                  </g>
                ))}
              </svg>

              {/* Signal Labels on Bus Wires */}
              {l2.orthoTraces.map((tr) =>
                tr.signal ? (
                  <div
                    key={`sig-${tr.id}`}
                    className={`sc-sig-tag is-${tr.kind}`}
                    style={{
                      left: tr.midX,
                      top: tr.kind === "live" ? (tr.horizontal ? tr.midY - 14 : tr.midY) : tr.midY + 17,
                    }}
                  >
                    {tr.signal}
                  </div>
                ) : null,
              )}

              {/* Child Subsystem IC Blocks */}
              {l2.icBoxes.length === 0 ? (
                <div
                  className="sc-empty-inits"
                  data-testid="ic-empty-subsystems"
                  style={{ left: 28, top: l2.boardY + 38, width: l2.worldW - 56 }}
                >
                  No child subsystems mapped yet.
                </div>
              ) : (
              l2.icBoxes.map(({ subsystem: block, x, y, w, h }) => {
                const isHot = hotSubIds.has(block.id);
                const stateText = block.state === "live" ? "LIVE" : block.state === "choke" ? "CHOKE" : "OPEN CIRCUIT";
                const dotCls = subStateDot(block.state);
                const canDrill = block.childIds.length > 0;

                return (
                  <div
                    key={block.id}
                    className={`sc-ic is-${block.state}${isHot ? " is-hot" : ""}${canDrill ? " is-clickable" : ""}`}
                    data-testid={`ic-circuit-block-${block.ref || block.id}`}
                    data-claim-target-id={block.id}
                    style={{ left: x, top: y, width: w, height: h }}
                    onClick={canDrill ? () => onSelectSubsystem(block.id) : undefined}
                  >
                    <div className="sc-ic-head">
                      <span className="sc-ic-ref">{block.ref || "U"}</span>
                      <span className={`sc-ic-state is-${block.state}`}>
                        <span className={`sc-dot ${dotCls}`} />
                        {stateText}
                      </span>
                    </div>
                    <div className="sc-ic-title">{block.name}</div>
                    <div className="sc-ic-sub" title={block.summary}>
                      {block.summary}
                    </div>
                  </div>
                );
              })
              )}

              {/* Clickable Initiative Nodes Wired to the Circuit — Opens Existing Infinite Canvas Initiative View */}
              {l2.initBoxes.length === 0 ? (
                <div
                  className="sc-empty-inits"
                  data-testid="ic-empty-initiatives"
                  style={{ left: 28, top: l2.initBoardY + 38, width: l2.worldW - 56 }}
                >
                  No active or planned initiatives linked to this subsystem yet.
                </div>
              ) : (
                l2.initBoxes.map(({ card, x, y, w, h, targetSubIds, milestonesCount, featuresDone, featuresTotal }) => {
                  const targetRefs = targetSubIds
                    .map((sid) => schematic.subsystemsById[sid]?.ref)
                    .filter(Boolean);
                  const prio = cardPriority(card);
                  const initOwners = schematic.ownersByInitiative?.[card.id] ?? [];
                  const contribs = contributorsByGoal?.[card.id] ?? [];
                  const hasActiveJob = !!workingGoalIds?.has(card.id);
                  return (
                    <div
                      key={card.id}
                      className={`sc-init-host${openCsInitId === card.id ? " is-cs-open" : ""}`}
                      style={{ left: x, top: y, width: w, height: h }}
                    >
                      <button
                        type="button"
                        className={`sc-init-node is-${card.state}${hasActiveJob ? " sb-working" : ""}`}
                        data-testid={`ic-schematic-init-${card.id}`}
                        data-claim-target-id={card.id}
                        data-active-job={hasActiveJob ? "true" : undefined}
                        style={{ left: 0, top: 0, width: "100%", height: "100%" }}
                        onMouseEnter={() => setHoveredInitId(card.id)}
                        onMouseLeave={() => setHoveredInitId((cur) => (cur === card.id ? null : cur))}
                        onClick={() =>
                          onOpenInitiative(card.id, {
                            kind: "subsystem",
                            id: subsystem.id,
                            label: subsystem.name,
                          })
                        }
                      >
                        {hasActiveJob && <span className="sb-active-bar" data-testid="ic-active-job-bar" aria-hidden="true" />}
                        <div className="sc-ic-head">
                          <span className="sc-meta">
                            {prio && (
                              <span
                                className={`sc-prio-badge is-${prio}`}
                                data-testid={`ic-prio-badge-${prio}`}
                              >
                                {prio.toUpperCase()}
                              </span>
                            )}
                            <span className={`sc-dot ${cardStateDot(card.state)}`} />
                            <span>{cardStateLabel(card)}</span>
                          </span>
                          {targetRefs.length > 0 && (
                            <span className="sc-target-pill">→ {targetRefs.join(", ")}</span>
                          )}
                        </div>
                        <div className="sc-init-title">{card.title}</div>
                        <div className="sc-init-foot">
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            {initOwners.length > 0 && (
                              <span className="sc-owner-pill" data-testid="ic-initiative-owner-pill">
                                Owner: {initOwners.map((o) => o.personName || o.actor).join(", ")}
                              </span>
                            )}
                            <span>
                              {milestonesCount} {milestonesCount === 1 ? "milestone" : "milestones"}
                              {featuresTotal > 0 ? ` · ${featuresDone}/${featuresTotal} features` : ""}
                            </span>
                          </span>
                          <span className="sc-area-open">
                            OPEN <ArrowRight size={11} />
                          </span>
                        </div>
                      </button>
                      {contribs.length > 0 && (
                        <ContributorStack
                          contributors={contribs}
                          placement="corner"
                          size="sm"
                          cardId={card.id}
                          onOpenChange={(isOpen) => setOpenCsInitId((cur) => (isOpen ? card.id : cur === card.id ? null : cur))}
                        />
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}

          {claims && act && (
            <ClaimLayer
              boardKey={boardKey}
              claims={claims}
              visibleObjectBoxes={visibleObjectBoxes}
              selectedClaimId={selectedClaimId ?? null}
              hoveredTargetId={hoveredInitId}
              scale={cam.scale}
              clientToWorld={clientToWorld}
              plan={plan}
              brainstorms={brainstorms}
              schematic={schematic}
              act={act}
              onSelectClaim={(cid) => onSelectClaim?.(cid)}
              onChainNext={(cl) => onChainNextClaim?.(cl)}
              onNavigateTarget={onNavigateTarget}
            />
          )}
        </div>
      </div>

      {scCtx && (
        <div
          className="sb-menu sb-ctx"
          role="menu"
          data-testid="ic-schematic-ctx"
          style={{ left: scCtx.x, top: scCtx.y, zIndex: 19 }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {scCtx.claim ? (
            <>
              <div className="sb-ctx-head">
                <span className="sb-ctx-role">Claim</span>
                <h4>{scCtx.claim.name}</h4>
              </div>
              <div className="sb-ctx-sec">
                <button
                  type="button"
                  role="menuitem"
                  className="sb-ctx-item sb-ctx-highlight"
                  onClick={() => {
                    const cl = scCtx.claim!;
                    setScCtx(null);
                    onChainNextClaim?.(cl);
                  }}
                >
                  Chain next claim
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="sb-ctx-item"
                  onClick={() => {
                    const cl = scCtx.claim!;
                    setScCtx(null);
                    onSelectClaim?.(cl.id, true);
                  }}
                >
                  Link to object…
                </button>
                <hr className="sb-ctx-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="sb-ctx-item sb-ctx-danger"
                  onClick={() => {
                    const cl = scCtx.claim!;
                    setScCtx(null);
                    onDeleteClaim?.(cl);
                  }}
                >
                  Delete
                </button>
              </div>
            </>
          ) : (
            <div className="sb-ctx-sec">
              {scCtx.targetId && scCtx.targetLabel && (
                <div className="sb-ctx-head">
                  <h4>{scCtx.targetLabel}</h4>
                </div>
              )}
              <button
                type="button"
                role="menuitem"
                className="sb-ctx-item sb-ctx-highlight"
                data-testid="ic-schematic-ctx-add-claim"
                onClick={() => {
                  const c = scCtx;
                  setScCtx(null);
                  openClaimHere({
                    worldX: c.worldX,
                    worldY: c.worldY,
                    ...(c.targetId ? { aboutId: c.targetId, aboutLabel: c.targetLabel ?? undefined } : {}),
                    anchor: { x: c.x, y: c.y },
                  });
                }}
              >
                {scCtx.targetId ? "Add linked claim" : "Add claim here"}
              </button>
            </div>
          )}
        </div>
      )}

      {claims && act && selectedClaimId && claims.byId[selectedClaimId] && (
        <ClaimDetailsPanel
          claim={claims.byId[selectedClaimId]!}
          claims={claims}
          plan={plan}
          brainstorms={brainstorms}
          schematic={schematic}
          act={act}
          initialLinkPickerOpen={claimLinkPickerOpen}
          zIndex={18}
          onClose={() => onSelectClaim?.(null)}
          onSelectClaim={(cid) => onSelectClaim?.(cid)}
          onChainNext={(cl) => onChainNextClaim?.(cl)}
          onNavigateTarget={(tid, ttype) => onNavigateTarget?.(tid, ttype)}
          onDelete={(cl) => onDeleteClaim?.(cl)}
        />
      )}

      {/* Quiet bottom-right zoom pill */}
      <div className="sb-bar sc-zoombar" aria-label="Zoom controls">
        <button type="button" className="sb-btn" title="Zoom out (-)" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.16)}>
          <Minus size={13} />
        </button>
        <span className="sc-zoom-pct">{Math.round(cam.scale * 100)}%</span>
        <button type="button" className="sb-btn" title="Zoom in (+)" aria-label="Zoom in" onClick={() => zoomBy(1.16)}>
          <Plus size={13} />
        </button>
        <i className="sb-sep" />
        <button type="button" className="sb-btn" title="Fit to view (0)" aria-label="Fit to view" onClick={() => fitView(true)}>
          <Crosshair size={13} />
          Fit
        </button>
      </div>
    </div>
  );
}
