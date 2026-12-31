// Layered engineering schematic view for Company (Level 0), Product (Level 1), and Subsystem circuit (Level 2).
// Zero tabs, quiet floating breadcrumb topbar, pan/zoom spatial canvas, and click-through into
// Infinite Canvas's built-in Initiative view (Level 3).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { useHost } from "@strut/kit";
import { ArrowLeft, ArrowLeftRight, ArrowRight, Check, Crosshair, Diamond, ExternalLink, Minus, Plus, Search, X } from "lucide-react";
import type { Brainstorms } from "../lib/brainstorm";
import {
  boardKeyForCompany,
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
  computeGoalProgress,
  formatGoalDate,
  goalChildrenMap,
  layoutCompanySchematic,
  layoutProductDiagram,
  layoutSubsystemCircuit,
  productOfSubsystem,
  subsystemChain,
  type CompanyTrace,
  type GoalNode,
  type ProductNode,
  type SchematicData,
  type SubsystemNode,
  type SubsystemState,
} from "../lib/schematic";

export type SchematicTarget =
  | { kind: "company" }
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

function evidenceLinkLabel(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/jobs/")) return "View job";
  if (trimmed.startsWith("/")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const path = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
    return `${parsed.host}${path}`;
  } catch {
    return trimmed;
  }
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
  onSelectCompany,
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
  onSelectCompany: () => void;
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
  const host = useHost();
  const canvasRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [measuredHeaderH, setMeasuredHeaderH] = useState<number>(0);
  const [cam, setCam] = useState<Camera>({ x: 40, y: 80, scale: 1 });
  const [flying, setFlying] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ sx: number; sy: number; cx: number; cy: number; moved: boolean } | null>(null);
  const [hoveredInitId, setHoveredInitId] = useState<string | null>(null);
  const [openCsInitId, setOpenCsInitId] = useState<string | null>(null);
  const [hoveredL0CardId, setHoveredL0CardId] = useState<string | null>(null);
  const [selectedL0CardId, setSelectedL0CardId] = useState<string | null>(null);
  const [selectedL0TraceId, setSelectedL0TraceId] = useState<string | null>(null);
  const [openGoalId, setOpenGoalId] = useState<string | null>(null);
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
    if (target.kind === "company") return null;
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

  const goalChildren = useMemo(() => goalChildrenMap(schematic.goals), [schematic.goals]);

  const primaryGoal: GoalNode | null = useMemo(() => {
    if (!schematic.primaryGoalId) return null;
    return schematic.goalsById[schematic.primaryGoalId] ?? null;
  }, [schematic.primaryGoalId, schematic.goalsById]);

  const primaryGoalProgress = useMemo(
    () => (primaryGoal ? computeGoalProgress(primaryGoal, goalChildren) : null),
    [primaryGoal, goalChildren],
  );

  const primaryGoalProduct: ProductNode | null = useMemo(() => {
    if (!primaryGoal) return null;
    for (const pid of primaryGoal.productIds) {
      const p = schematic.productsById[pid];
      if (p) return p;
    }
    return null;
  }, [primaryGoal, schematic.productsById]);

  const productGoals: GoalNode[] = useMemo(() => {
    if (target.kind !== "product" || !product) return [];
    const ids = schematic.goalsByProduct[product.id] ?? [];
    return ids.map((id) => schematic.goalsById[id]).filter((g): g is GoalNode => Boolean(g));
  }, [target.kind, product, schematic.goalsByProduct, schematic.goalsById]);

  const viewKey = target.kind === "company" ? "company" : `${target.kind}:${target.id}`;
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
  }, [viewKey, product?.mission, product?.tagline, subsystem?.summary, primaryGoal?.id, productGoals.length]);

  const l0 = useMemo(
    () => (target.kind === "company" ? layoutCompanySchematic(schematic, plan, measuredHeaderH) : null),
    [target.kind, schematic, plan, measuredHeaderH],
  );

  const l1 = useMemo(
    () => (target.kind === "product" && product ? layoutProductDiagram(product, schematic, plan, measuredHeaderH) : null),
    [target.kind, product, schematic, plan, measuredHeaderH],
  );

  const l2 = useMemo(
    () => (target.kind === "subsystem" && subsystem ? layoutSubsystemCircuit(subsystem, schematic, plan, measuredHeaderH) : null),
    [target.kind, subsystem, schematic, plan, measuredHeaderH],
  );

  const worldSize = useMemo(() => {
    if (l0) return { w: l0.worldW, h: l0.worldH };
    if (l1) return { w: l1.worldW, h: l1.worldH };
    if (l2) return { w: l2.worldW, h: l2.worldH };
    return { w: 1140, h: 640 };
  }, [l0, l1, l2]);

  const boardKey = useMemo(
    () =>
      target.kind === "company"
        ? boardKeyForCompany()
        : target.kind === "product"
          ? boardKeyForProduct(target.id)
          : boardKeyForSubsystem(target.id),
    [target],
  );

  const visibleObjectBoxes = useMemo(() => {
    const out: Record<string, RectBox> = {};
    const hdrH = measuredHeaderH > 0 ? measuredHeaderH : 112;
    if (target.kind === "company" && l0) {
      for (const c of l0.cards) out[c.id] = { x: c.x, y: c.y, w: c.w, h: c.h };
    } else if (target.kind === "product" && product && l1) {
      out[product.id] = { x: 0, y: 0, w: l1.worldW, h: hdrH };
      for (const b of l1.boxes) out[b.subsystem.id] = { x: b.x, y: b.y, w: b.w, h: b.h };
    } else if (target.kind === "subsystem" && subsystem && l2) {
      out[subsystem.id] = { x: 0, y: 0, w: l2.worldW, h: hdrH };
      for (const b of l2.icBoxes) out[b.subsystem.id] = { x: b.x, y: b.y, w: b.w, h: b.h };
      for (const b of l2.initBoxes) out[b.card.id] = { x: b.x, y: b.y, w: b.w, h: b.h };
    }
    return out;
  }, [target.kind, product, subsystem, l0, l1, l2, measuredHeaderH]);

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
      const topPad = vw < 720 ? 116 : 78;
      const padX = vw < 720 ? 16 : 44;
      const padBottom = 56;
      const availW = Math.max(240, vw - padX * 2);
      const availH = Math.max(240, vh - topPad - padBottom);
      const minScale = vw < 720 ? 0.2 : 0.38;
      const scale = Math.min(1, Math.max(minScale, Math.min(availW / worldSize.w, availH / worldSize.h)));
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
    setHoveredL0CardId(null);
    setSelectedL0CardId(null);
    setSelectedL0TraceId(null);
    setOpenGoalId(null);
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
      if (
        (e.target as HTMLElement).closest(
          "button, a, input, select, [role='button'], .sc-area-card, .sc-ic.is-clickable, .sc-flow-pop, .cl-card-host, .cl-edge-pop, .sb-detail, .sb-create-pop",
        )
      ) {
        return;
      }
      if (menuOpen) onCloseMenu?.();
      if (selectedClaimId) onSelectClaim?.(null);
      setSelectedL0CardId(null);
      setSelectedL0TraceId(null);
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
        onSelectCompany();
      }
    } else if (target.kind === "product") {
      onSelectCompany();
    } else {
      onHome();
    }
  }, [target.kind, parentSubsystem, product, onSelectSubsystem, onSelectProduct, onSelectCompany, onHome]);

  const backLabel =
    target.kind === "subsystem"
      ? (parentSubsystem?.name ?? product?.name ?? "Company")
      : target.kind === "product"
        ? "Company"
        : "Home";

  // Keyboard shortcuts: Esc steps up a level, + / - / 0 zoom & fit
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        if (menuOpen) return;
        if (openGoalId) {
          setOpenGoalId(null);
          return;
        }
        if (selectedL0TraceId || selectedL0CardId) {
          setSelectedL0TraceId(null);
          setSelectedL0CardId(null);
          return;
        }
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
  }, [menuOpen, openGoalId, stepUp, zoomBy, fitView, selectedL0TraceId, selectedL0CardId]);

  const hotSubIds = useMemo(() => {
    const set = new Set<string>();
    if (target.kind === "subsystem" && target.highlightId) set.add(target.highlightId);
    if (hoveredInitId && l2) {
      const found = l2.initBoxes.find((b) => b.card.id === hoveredInitId);
      for (const sid of found?.targetSubIds ?? []) set.add(sid);
    }
    return set;
  }, [target, hoveredInitId, l2]);

  const activeL0CardId = selectedL0CardId ?? hoveredL0CardId;

  const connectedL0CardIds = useMemo(() => {
    const set = new Set<string>();
    if (!l0 || !activeL0CardId) return set;
    set.add(activeL0CardId);
    for (const b of l0.bundles) {
      if (b.from === activeL0CardId) set.add(b.to);
      else if (b.to === activeL0CardId) set.add(b.from);
    }
    return set;
  }, [l0, activeL0CardId]);

  const visibleL0Traces: CompanyTrace[] = useMemo(() => {
    if (!l0) return [];
    if (!activeL0CardId) return l0.traces;
    const keptDefault = l0.traces.filter(
      (tr) => tr.tier !== "band" && tr.cardIds.includes(activeL0CardId),
    );
    const keptDetail = l0.detailTraces.filter((tr) => tr.cardIds.includes(activeL0CardId));
    return [...keptDefault, ...keptDetail];
  }, [l0, activeL0CardId]);

  const selectedL0Trace: CompanyTrace | null = useMemo(() => {
    if (!l0 || !selectedL0TraceId) return null;
    return (
      l0.traces.find((t) => t.id === selectedL0TraceId) ??
      l0.detailTraces.find((t) => t.id === selectedL0TraceId) ??
      null
    );
  }, [l0, selectedL0TraceId]);

  const selectedL0CardBundles = useMemo(() => {
    if (!l0 || !selectedL0CardId) return [];
    return l0.bundles.filter((b) => b.from === selectedL0CardId || b.to === selectedL0CardId);
  }, [l0, selectedL0CardId]);

  return (
    <div
      className="sc-shell"
      data-testid="ic-schematic-view"
      data-schematic-level={target.kind === "company" ? "0" : target.kind === "product" ? "1" : "2"}
    >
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
          {target.kind === "company" && (
            <>
              <i className="sb-sep" />
              <span className="sb-btn" style={{ cursor: "default", fontWeight: 600 }}>
                <span>Company schematic</span>
              </span>
            </>
          )}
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
          {/* LEVEL 0 — COMPANY SCHEMATIC (GRAPH-DRIVEN SWIMLANES) */}
          {target.kind === "company" && l0 && (
            <>
              <section
                ref={headerRef}
                className={`sc-product-header${primaryGoal ? " has-goal" : ""}`}
                style={{ width: l0.worldW }}
                data-testid="ic-schematic-company-header"
              >
                <div className="sc-header-top">
                  <div style={{ minWidth: 0 }}>
                    <div className="sc-meta">
                      <span className="sc-dot is-prog" />
                      <span className="sc-mono">
                        SYS-00 · COMPANY SCHEMATIC · {l0.bands.length} {l0.bands.length === 1 ? "BAND" : "BANDS"}
                      </span>
                    </div>
                    <h1 className="sc-product-title">Company Schematic</h1>
                    <p className="sc-product-mission">
                      How products and shared subsystems connect across the organization.
                    </p>
                  </div>
                  <div className="sc-stat-row">
                    <div className="sc-stat">
                      <strong>{l0.productCount}</strong>
                      <span>{l0.productCount === 1 ? "Product" : "Products"}</span>
                    </div>
                    <div className="sc-stat is-done">
                      <strong>{l0.health.live}</strong>
                      <span>Live</span>
                    </div>
                    <div className="sc-stat is-block">
                      <strong>{l0.health.choke}</strong>
                      <span>Choke</span>
                    </div>
                    <div className="sc-stat is-block">
                      <strong>{l0.health.open}</strong>
                      <span>Open Circuit</span>
                    </div>
                  </div>
                </div>

                {primaryGoal && primaryGoalProgress && (
                  primaryGoalProduct ? (
                    <button
                      type="button"
                      className="sc-goal-strip is-clickable"
                      data-testid="ic-company-primary-goal"
                      title={`Open ${primaryGoalProduct.name} product schematic`}
                      onClick={() => onSelectProduct(primaryGoalProduct.id)}
                    >
                      <div className="sc-goal-strip-left">
                        <span className="sc-goal-badge">Main goal</span>
                        <span className="sc-goal-headline">
                          {primaryGoal.targetUnit || primaryGoal.name}:{" "}
                          <span className={`sc-goal-count${primaryGoalProgress.isComplete ? " is-done" : ""}`}>
                            {primaryGoalProgress.current} of {primaryGoal.target ?? primaryGoalProgress.totalChildren}
                          </span>
                        </span>
                      </div>
                      <div className="sc-goal-meta">
                        {primaryGoal.owners.length > 0 && (
                          <span>
                            Owner:{" "}
                            <strong>{primaryGoal.owners.map((o) => o.personName || o.actor).join(", ")}</strong>
                          </span>
                        )}
                        {primaryGoal.targetDate && (
                          <span>
                            Target: <strong>{formatGoalDate(primaryGoal.targetDate)}</strong>
                            {primaryGoal.targetDateStatus === "proposed" && (
                              <>{" "}<span className="sc-goal-proposed">proposed</span></>
                            )}
                          </span>
                        )}
                        <span className="sc-goal-open-cue">
                          Open {primaryGoalProduct.name} <ArrowRight size={13} />
                        </span>
                      </div>
                    </button>
                  ) : (
                    <div className="sc-goal-strip" data-testid="ic-company-primary-goal">
                      <div className="sc-goal-strip-left">
                        <span className="sc-goal-badge">Main goal</span>
                        <span className="sc-goal-headline">
                          {primaryGoal.targetUnit || primaryGoal.name}:{" "}
                          <span className={`sc-goal-count${primaryGoalProgress.isComplete ? " is-done" : ""}`}>
                            {primaryGoalProgress.current} of {primaryGoal.target ?? primaryGoalProgress.totalChildren}
                          </span>
                        </span>
                      </div>
                      <div className="sc-goal-meta">
                        {primaryGoal.owners.length > 0 && (
                          <span>
                            Owner:{" "}
                            <strong>{primaryGoal.owners.map((o) => o.personName || o.actor).join(", ")}</strong>
                          </span>
                        )}
                        {primaryGoal.targetDate && (
                          <span>
                            Target: <strong>{formatGoalDate(primaryGoal.targetDate)}</strong>
                            {primaryGoal.targetDateStatus === "proposed" && (
                              <>{" "}<span className="sc-goal-proposed">proposed</span></>
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                )}
              </section>

              {/* Swimlane Band Frames */}
              {l0.bands.map((band) => (
                <div
                  key={band.key}
                  className={`sc-band-frame${band.isFallback ? " is-fallback" : ""}${band.isFoundation ? " is-foundation" : ""}`}
                  data-testid="ic-company-band"
                  data-band-label={band.label}
                  data-band-row={band.rowIndex}
                  style={{ left: band.x, top: band.y, width: band.w, height: band.h }}
                >
                  <span className="sc-band-title">
                    {band.label}
                    <span className="sc-band-count">{band.cards.length}</span>
                  </span>
                </div>
              ))}

              {/* Rolled-Up Cross-Product Orthogonal Bus Traces */}
              <svg className="sc-svg" aria-hidden="true">
                <defs>
                  <marker id="sc-l0-arrow-live" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--sb-road)" />
                  </marker>
                  <marker id="sc-l0-arrow-warn" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--sb-block)" />
                  </marker>
                  <marker id="sc-l0-arrow-hi" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--sb-prog)" />
                  </marker>
                </defs>
                {visibleL0Traces.map((tr) => {
                  const isDetail = tr.tier === "detail";
                  const isSelected = selectedL0TraceId === tr.id;
                  const cls = isSelected || isDetail
                    ? `sc-bus-${tr.kind === "live" ? "live" : tr.kind === "manual" ? "manual" : "open"} is-highlight`
                    : tr.kind === "live"
                      ? "sc-bus-live"
                      : tr.kind === "manual"
                        ? "sc-bus-manual"
                        : "sc-bus-open";
                  const marker =
                    isSelected
                      ? "url(#sc-l0-arrow-hi)"
                      : tr.kind === "live"
                        ? "url(#sc-l0-arrow-live)"
                        : "url(#sc-l0-arrow-warn)";
                  const dotColor = isSelected ? "var(--sb-prog)" : tr.kind === "live" ? "var(--sb-road)" : "var(--sb-block)";
                  return (
                    <g key={tr.id}>
                      <path
                        d={tr.d}
                        className={cls}
                        markerStart={tr.bidirectional ? marker : undefined}
                        markerEnd={marker}
                      />
                      {!tr.bidirectional && <circle cx={tr.x1} cy={tr.y1} r={3.5} fill={dotColor} />}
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

              {/* Clickable Plain-English Signal Labels on Cross-Product Wires */}
              {visibleL0Traces.map((tr) =>
                tr.signal ? (
                  <button
                    key={`l0-lbl-${tr.id}`}
                    type="button"
                    className={`sc-sig-tag sc-sig-tag-plain sc-sig-tag-btn is-${tr.kind}${selectedL0TraceId === tr.id ? " is-selected" : ""}`}
                    data-testid="ic-company-flow-label"
                    title={`${tr.signals.join(" · ")} — click to inspect flows`}
                    style={{
                      left: tr.midX,
                      top: tr.kind === "live" ? (tr.horizontal ? tr.midY - 15 : tr.midY) : tr.midY + 15,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedL0CardId(null);
                      setSelectedL0TraceId((cur) => (cur === tr.id ? null : tr.id));
                    }}
                  >
                    {tr.signal}
                  </button>
                ) : null,
              )}

              {/* Empty State */}
              {l0.cards.length === 0 && (
                <div
                  className="sc-empty-inits"
                  data-testid="ic-company-empty"
                  style={{ left: 0, top: (measuredHeaderH > 0 ? measuredHeaderH : 112) + 42, width: l0.worldW }}
                >
                  No products or shared subsystems mapped yet.
                </div>
              )}

              {/* Product & Pinned Subsystem Cards */}
              {l0.cards.map((card) => {
                const isDimmed = Boolean(activeL0CardId && !connectedL0CardIds.has(card.id));
                const isFocused = activeL0CardId === card.id;

                if (card.cardKind === "product" && card.product) {
                  const p = card.product;
                  const h = card.health ?? { live: 0, choke: 0, open: 0, total: 0 };
                  const topSubs = card.topSubsystems ?? [];
                  const miniCols = topSubs.length <= 1 ? 1 : topSubs.length <= 4 ? 2 : 3;
                  return (
                    <div
                      key={card.id}
                      role="button"
                      tabIndex={0}
                      className={`sc-area-card sc-company-product${isDimmed ? " is-dimmed" : ""}${isFocused ? " is-focused" : ""}`}
                      data-testid="ic-company-product-card"
                      data-product-name={p.name}
                      data-claim-target-id={p.id}
                      style={{ left: card.x, top: card.y, width: card.w, height: card.h }}
                      onPointerEnter={(e) => {
                        if (e.pointerType !== "touch" && !selectedL0CardId) setHoveredL0CardId(card.id);
                      }}
                      onPointerLeave={(e) => {
                        if (e.pointerType !== "touch") setHoveredL0CardId((cur) => (cur === card.id ? null : cur));
                      }}
                      onClick={() => onSelectProduct(p.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelectProduct(p.id);
                        }
                      }}
                    >
                      <div className="sc-company-prod-top">
                        <div className="sc-ic-head">
                          <span className="sc-ic-ref">PRODUCT</span>
                          {p.owners.length > 0 ? (
                            <span className="sc-company-owner">
                              {p.owners.map((o) => o.personName || o.actor).join(", ")}
                            </span>
                          ) : (
                            <span className="sc-meta">
                              {p.subsystemIds.length} {p.subsystemIds.length === 1 ? "area" : "areas"}
                            </span>
                          )}
                        </div>
                        <h2 className="sc-area-name">{p.name}</h2>
                        <p className="sc-area-summary sc-company-summary-clamp">
                          {card.summary || "Open product schematic"}
                        </p>
                      </div>

                      {topSubs.length > 0 && (
                        <div
                          className="sc-mini-sub-grid"
                          data-testid="ic-company-product-subsystems"
                          style={{ gridTemplateColumns: `repeat(${miniCols}, minmax(0, 1fr))` }}
                        >
                          {topSubs.map((sub) => (
                            <button
                              key={sub.id}
                              type="button"
                              className={`sc-mini-sub is-${sub.state}`}
                              data-testid="ic-company-mini-subsystem"
                              data-subsystem-name={sub.name}
                              title={`${sub.name} (${subStateLabel(sub.state)}) — open circuit`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectSubsystem(sub.id);
                              }}
                            >
                              <span className={`sc-dot ${subStateDot(sub.state)}`} />
                              <span className="sc-mini-sub-name">{sub.name}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="sc-area-foot">
                        <div className="sc-area-counts" data-testid="ic-product-health">
                          {h.total > 0 ? (
                            <span className="sc-health-line">
                              <span className="sc-health-item is-done">{h.live} live</span>
                              <span className="sc-health-sep">·</span>
                              <span className="sc-health-item is-block">{h.choke} choke</span>
                              <span className="sc-health-sep">·</span>
                              <span className="sc-health-item">{h.open} open</span>
                            </span>
                          ) : (
                            <span className="sc-pill">0 subsystems</span>
                          )}
                          {card.connectionCount > 0 && (
                            <button
                              type="button"
                              className={`sc-conn-pill${selectedL0CardId === card.id ? " is-active" : ""}`}
                              data-testid="ic-company-conn-badge"
                              title={`Inspect ${card.connectionCount} cross-product ${card.connectionCount === 1 ? "connection" : "connections"}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedL0TraceId(null);
                                setSelectedL0CardId((cur) => (cur === card.id ? null : card.id));
                              }}
                            >
                              <ArrowLeftRight size={10} />
                              {card.connectionCount}
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          className="sc-area-open"
                          data-testid="ic-company-open-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectProduct(p.id);
                          }}
                        >
                          OPEN <ArrowRight size={12} />
                        </button>
                      </div>
                    </div>
                  );
                }

                if (card.cardKind === "subsystem" && card.subsystem) {
                  const sub = card.subsystem;
                  if (card.isBar) {
                    return (
                      <div
                        key={card.id}
                        role="button"
                        tabIndex={0}
                        className={`sc-area-card sc-company-bar is-${sub.state}${isDimmed ? " is-dimmed" : ""}${isFocused ? " is-focused" : ""}`}
                        data-testid="ic-company-subsystem-bar"
                        data-subsystem-name={sub.name}
                        data-claim-target-id={sub.id}
                        style={{ left: card.x, top: card.y, width: card.w, height: card.h }}
                        onPointerEnter={(e) => {
                          if (e.pointerType !== "touch" && !selectedL0CardId) setHoveredL0CardId(card.id);
                        }}
                        onPointerLeave={(e) => {
                          if (e.pointerType !== "touch") setHoveredL0CardId((cur) => (cur === card.id ? null : cur));
                        }}
                        onClick={() => onSelectSubsystem(sub.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSelectSubsystem(sub.id);
                          }
                        }}
                      >
                        <div className="sc-company-bar-main">
                          <div className="sc-company-bar-head">
                            <span className="sc-ic-ref">{sub.ref || "SHARED"}</span>
                            <h2 className="sc-area-name sc-company-bar-name">{sub.name}</h2>
                            <span className="sc-meta">
                              <span className={`sc-dot ${subStateDot(sub.state)}`} />
                              <span>{subStateLabel(sub.state)}</span>
                            </span>
                          </div>
                          {sub.summary && <p className="sc-company-bar-summary">{sub.summary}</p>}
                        </div>
                        <div className="sc-company-bar-right">
                          {card.parentProduct && <span className="sc-pill">{card.parentProduct.name}</span>}
                          {card.connectionCount > 0 && (
                            <button
                              type="button"
                              className={`sc-conn-pill${selectedL0CardId === card.id ? " is-active" : ""}`}
                              data-testid="ic-company-conn-badge"
                              title={`Inspect ${card.connectionCount} cross-product ${card.connectionCount === 1 ? "connection" : "connections"}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedL0TraceId(null);
                                setSelectedL0CardId((cur) => (cur === card.id ? null : card.id));
                              }}
                            >
                              <ArrowLeftRight size={10} />
                              {card.connectionCount}
                            </button>
                          )}
                          <button
                            type="button"
                            className="sc-area-open"
                            data-testid="ic-company-circuit-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectSubsystem(sub.id);
                            }}
                          >
                            CIRCUIT <ArrowRight size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={card.id}
                      role="button"
                      tabIndex={0}
                      className={`sc-area-card sc-company-sub is-${sub.state}${isDimmed ? " is-dimmed" : ""}${isFocused ? " is-focused" : ""}`}
                      data-testid="ic-company-subsystem-card"
                      data-subsystem-name={sub.name}
                      data-claim-target-id={sub.id}
                      style={{ left: card.x, top: card.y, width: card.w, height: card.h }}
                      onPointerEnter={(e) => {
                        if (e.pointerType !== "touch" && !selectedL0CardId) setHoveredL0CardId(card.id);
                      }}
                      onPointerLeave={(e) => {
                        if (e.pointerType !== "touch") setHoveredL0CardId((cur) => (cur === card.id ? null : cur));
                      }}
                      onClick={() => onSelectSubsystem(sub.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelectSubsystem(sub.id);
                        }
                      }}
                    >
                      <div>
                        <div className="sc-ic-head">
                          <span className="sc-ic-ref">{sub.ref || "SHARED"}</span>
                          <span className="sc-meta">
                            <span className={`sc-dot ${subStateDot(sub.state)}`} />
                            <span>{subStateLabel(sub.state)}</span>
                          </span>
                        </div>
                        <h2 className="sc-area-name sc-company-sub-name">{sub.name}</h2>
                        <p className="sc-area-summary sc-company-summary-clamp">{sub.summary}</p>
                      </div>

                      <div className="sc-area-foot">
                        <div className="sc-area-counts">
                          {card.parentProduct && (
                            <span className="sc-pill">{card.parentProduct.name}</span>
                          )}
                          {card.connectionCount > 0 && (
                            <button
                              type="button"
                              className={`sc-conn-pill${selectedL0CardId === card.id ? " is-active" : ""}`}
                              data-testid="ic-company-conn-badge"
                              title={`Inspect ${card.connectionCount} ${card.connectionCount === 1 ? "connection" : "connections"}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedL0TraceId(null);
                                setSelectedL0CardId((cur) => (cur === card.id ? null : card.id));
                              }}
                            >
                              <ArrowLeftRight size={10} />
                              {card.connectionCount}
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          className="sc-area-open"
                          data-testid="ic-company-circuit-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSubsystem(sub.id);
                          }}
                        >
                          CIRCUIT <ArrowRight size={12} />
                        </button>
                      </div>
                    </div>
                  );
                }

                return null;
              })}
            </>
          )}

          {/* LEVEL 1 — PRODUCT BLOCK DIAGRAM */}
          {target.kind === "product" && product && l1 && (
            <>
              <section
                ref={headerRef}
                className={`sc-product-header${productGoals.length > 0 ? " has-goal" : ""}`}
                style={{ width: l1.worldW }}
                data-testid="ic-schematic-product-header"
                data-claim-target-id={product.id}
              >
                <div className="sc-header-top">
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
                </div>

                {productGoals.map((goal) => {
                  const gProgress = computeGoalProgress(goal, goalChildren);
                  return (
                    <button
                      key={goal.id}
                      type="button"
                      className="sc-goal-strip is-clickable"
                      data-testid="ic-product-goal-strip"
                      title="Open goal checklist and linked initiatives"
                      onClick={() => setOpenGoalId(goal.id)}
                    >
                      <div className="sc-goal-strip-left">
                        <span className="sc-goal-badge">{goal.isPrimary ? "Main goal" : "Goal"}</span>
                        <span className="sc-goal-headline">
                          {goal.targetUnit || goal.name}:{" "}
                          <span className={`sc-goal-count${gProgress.isComplete ? " is-done" : ""}`}>
                            {gProgress.current} of {goal.target ?? gProgress.totalChildren}
                          </span>
                        </span>
                      </div>
                      <div className="sc-goal-meta">
                        {goal.owners.length > 0 && (
                          <span>
                            Owner:{" "}
                            <strong>{goal.owners.map((o) => o.personName || o.actor).join(", ")}</strong>
                          </span>
                        )}
                        {goal.targetDate && (
                          <span>
                            Target: <strong>{formatGoalDate(goal.targetDate)}</strong>
                            {goal.targetDateStatus === "proposed" && (
                              <>{" "}<span className="sc-goal-proposed">proposed</span></>
                            )}
                          </span>
                        )}
                        <span className="sc-goal-open-cue">
                          View details <ArrowRight size={13} />
                        </span>
                      </div>
                    </button>
                  );
                })}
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
                          <span>
                            {milestonesCount} {milestonesCount === 1 ? "milestone" : "milestones"}
                            {featuresTotal > 0 ? ` · ${featuresDone}/${featuresTotal} features` : ""}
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

      {/* Level 0 Flow / Connection Details Popover */}
      {target.kind === "company" && l0 && (selectedL0Trace || (selectedL0CardId && l0.cardsById[selectedL0CardId])) && (
        <aside
          className="sc-flow-pop"
          data-testid="ic-company-flow-popover"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="sc-flow-pop-head">
            <div style={{ minWidth: 0 }}>
              <span className="sc-ic-ref">
                {selectedL0Trace
                  ? `${selectedL0Trace.edgeCount} ${selectedL0Trace.edgeCount === 1 ? "FLOW" : "FLOWS"}`
                  : `${selectedL0CardBundles.length} ${selectedL0CardBundles.length === 1 ? "CONNECTION" : "CONNECTIONS"}`}
              </span>
              <h3 className="sc-flow-pop-title">
                {selectedL0Trace
                  ? `${l0.cardsById[selectedL0Trace.from]?.name ?? l0.bands.find((b) => b.key === selectedL0Trace.from)?.label ?? selectedL0Trace.from} ${selectedL0Trace.bidirectional ? "↔" : "→"} ${l0.cardsById[selectedL0Trace.to]?.name ?? l0.bands.find((b) => b.key === selectedL0Trace.to)?.label ?? selectedL0Trace.to}`
                  : l0.cardsById[selectedL0CardId!]!.name}
              </h3>
            </div>
            <button
              type="button"
              className="sb-btn"
              aria-label="Close flow details"
              onClick={() => {
                setSelectedL0TraceId(null);
                setSelectedL0CardId(null);
              }}
            >
              <X size={13} />
            </button>
          </div>

          <div className="sc-flow-pop-body">
            {selectedL0Trace ? (
              selectedL0Trace.details.map((d, idx) => (
                <div key={`${d.fromSubId}-${d.toSubId}-${idx}`} className="sc-flow-row">
                  <div className="sc-flow-row-top">
                    <span className={`sc-dot ${d.kind === "live" ? "is-done" : "is-block"}`} />
                    <span className="sc-flow-sig">{d.signal || "Connection"}</span>
                  </div>
                  <div className="sc-flow-endpoints">
                    <button type="button" className="sc-flow-link" onClick={() => onSelectSubsystem(d.fromSubId)}>
                      {d.fromSubName}
                    </button>
                    <span className="sc-flow-arrow">→</span>
                    <button type="button" className="sc-flow-link" onClick={() => onSelectSubsystem(d.toSubId)}>
                      {d.toSubName}
                    </button>
                  </div>
                </div>
              ))
            ) : (
              selectedL0CardBundles.map((bundle) => {
                const partnerId = bundle.from === selectedL0CardId ? bundle.to : bundle.from;
                const partner = l0.cardsById[partnerId];
                return (
                  <div key={bundle.id} className="sc-flow-group">
                    <div className="sc-flow-group-head">
                      <span className="sc-flow-group-partner">
                        {bundle.bidirectional ? "↔" : bundle.from === selectedL0CardId ? "→" : "←"}{" "}
                        {partner?.name ?? partnerId}
                      </span>
                      <span className="sc-pill">
                        {bundle.edgeCount} {bundle.edgeCount === 1 ? "flow" : "flows"}
                      </span>
                    </div>
                    {bundle.details.map((d, idx) => (
                      <div key={`${d.fromSubId}-${d.toSubId}-${idx}`} className="sc-flow-row">
                        <div className="sc-flow-row-top">
                          <span className={`sc-dot ${d.kind === "live" ? "is-done" : "is-block"}`} />
                          <span className="sc-flow-sig">{d.signal || "Connection"}</span>
                        </div>
                        <div className="sc-flow-endpoints">
                          <button type="button" className="sc-flow-link" onClick={() => onSelectSubsystem(d.fromSubId)}>
                            {d.fromSubName}
                          </button>
                          <span className="sc-flow-arrow">→</span>
                          <button type="button" className="sc-flow-link" onClick={() => onSelectSubsystem(d.toSubId)}>
                            {d.toSubName}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })
            )}
          </div>
        </aside>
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

      {/* Goal Details Modal (opened by clicking the compact Goal strip on a Product schematic) */}
      {openGoalId && schematic.goalsById[openGoalId] && product && typeof document !== "undefined" && (() => {
        const goal = schematic.goalsById[openGoalId]!;
        const gProgress = computeGoalProgress(goal, goalChildren);
        const linkedCards = goal.initiativeIds
          .map((id) => plan.cards[id])
          .filter((c): c is Card => Boolean(c && !c.pencil))
          .sort((a, b) => {
            const rank = (s: State) => (s === "prog" ? 0 : s === "block" ? 1 : s === "idle" ? 2 : 3);
            const d = rank(a.state) - rank(b.state);
            return d !== 0 ? d : a.title.localeCompare(b.title);
          });

        return createPortal(
          <div
            className="sc-goal-modal-backdrop"
            data-testid="ic-goal-modal-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget) setOpenGoalId(null);
            }}
          >
            <div
              className="sc-goal-modal"
              role="dialog"
              aria-modal="true"
              aria-label={goal.name}
              data-testid="ic-goal-modal"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="sc-goal-modal-head">
                <div style={{ minWidth: 0 }}>
                  <div className="sc-goal-modal-kicker">
                    <span className="sc-goal-badge">{goal.isPrimary ? "Main goal" : "Goal"}</span>
                    <div className="sc-goal-meta">
                      {goal.owners.length > 0 && (
                        <span>
                          Owner: <strong>{goal.owners.map((o) => o.personName || o.actor).join(", ")}</strong>
                        </span>
                      )}
                      {goal.targetDate && (
                        <span>
                          Target: <strong>{formatGoalDate(goal.targetDate)}</strong>
                          {goal.targetDateStatus === "proposed" && (
                            <>{" "}<span className="sc-goal-proposed">proposed</span></>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                  <h2 className="sc-product-goal-title">
                    {goal.name}:{" "}
                    <span className={`sc-goal-count${gProgress.isComplete ? " is-done" : ""}`}>
                      {gProgress.current} of {goal.target ?? gProgress.totalChildren}
                    </span>
                  </h2>
                  {goal.description && <p className="sc-product-goal-rule">{goal.description}</p>}
                </div>
                <button
                  type="button"
                  className="sc-goal-modal-close"
                  data-testid="ic-goal-modal-close"
                  aria-label="Close goal details"
                  title="Close (Esc)"
                  onClick={() => setOpenGoalId(null)}
                >
                  <X size={16} />
                </button>
              </div>

              {gProgress.children.length > 0 && (
                <div
                  className="sc-candidates-grid"
                  style={{
                    gridTemplateColumns:
                      gProgress.children.length === 1
                        ? "1fr"
                        : `repeat(${Math.min(2, gProgress.children.length)}, minmax(0, 1fr))`,
                  }}
                >
                  {gProgress.children.map((candProg) => {
                    const cand = schematic.goalsById[candProg.goalId];
                    if (!cand) return null;
                    return (
                      <div key={cand.id} className="sc-candidate-card" data-testid="ic-goal-candidate-card">
                        <div className="sc-candidate-head">
                          <h3 className="sc-candidate-name">{cand.name}</h3>
                          <span className={`sc-candidate-score${candProg.isComplete ? " is-done" : ""}`}>
                            {candProg.current} / {candProg.totalChildren} checks done
                          </span>
                        </div>
                        {candProg.children.length > 0 && (
                          <ol className="sc-check-list">
                            {candProg.children.map((leafProg, idx) => {
                              const leaf = schematic.goalsById[leafProg.goalId];
                              if (!leaf) return null;
                              const isDone = leafProg.isComplete;
                              const isUnknown = !isDone && leaf.status === "unknown";
                              const isFirstOpen = candProg.firstOpenLeafId === leaf.id;
                              const seqNum = leaf.sequence ?? idx + 1;
                              return (
                                <li
                                  key={leaf.id}
                                  className={`sc-check-item${isDone ? " is-done" : ""}${isFirstOpen ? " is-first-open" : ""}`}
                                  data-testid="ic-goal-check-item"
                                  data-check-status={leaf.status}
                                  data-first-open={isFirstOpen ? "true" : undefined}
                                >
                                  <span
                                    className={`sc-check-icon${isDone ? " is-done" : isUnknown ? " is-unknown" : " is-not-done"}`}
                                    aria-hidden="true"
                                  >
                                    {isDone ? <Check size={11} strokeWidth={2.6} /> : isUnknown ? "?" : seqNum}
                                  </span>
                                  <div className="sc-check-body">
                                    <div className="sc-check-title-row">
                                      <span className="sc-check-label">{leaf.name}</span>
                                      {isFirstOpen ? (
                                        <span className="sc-blocker-pill">First blocker</span>
                                      ) : (
                                        <span className={`sc-check-status-pill${isDone ? " is-done" : ""}`}>
                                          {isDone ? "Done" : isUnknown ? "Unknown" : "Not done"}
                                        </span>
                                      )}
                                    </div>
                                    {leaf.evidenceSummary && (
                                      <div className="sc-check-evidence">{leaf.evidenceSummary}</div>
                                    )}
                                    {(leaf.evidenceUrl || leaf.evidenceDate) && (
                                      <div className="sc-check-evidence-meta">
                                        {leaf.evidenceUrl && (
                                          <button
                                            type="button"
                                            className="sc-evidence-link"
                                            title={leaf.evidenceUrl}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              host.openLink(leaf.evidenceUrl);
                                            }}
                                          >
                                            {evidenceLinkLabel(leaf.evidenceUrl)}
                                            <ExternalLink size={10} />
                                          </button>
                                        )}
                                        {leaf.evidenceUrl && leaf.evidenceDate && <span> · </span>}
                                        {leaf.evidenceDate && <span>{formatGoalDate(leaf.evidenceDate)}</span>}
                                      </div>
                                    )}
                                  </div>
                                </li>
                              );
                            })}
                          </ol>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {linkedCards.length > 0 && (
                <div className="sc-linked-inits" data-testid="ic-goal-linked-initiatives">
                  <span className="sc-linked-inits-label">
                    Linked initiatives ({linkedCards.length}):
                  </span>
                  {linkedCards.map((card) => (
                    <button
                      key={card.id}
                      type="button"
                      className="sc-init-pill"
                      title={`${card.title} (${cardStateLabel(card)}) — open initiative`}
                      onClick={() => {
                        setOpenGoalId(null);
                        onOpenInitiative(card.id, {
                          kind: "product",
                          id: product.id,
                          label: product.name,
                        });
                      }}
                    >
                      <span className={`sc-dot ${cardStateDot(card.state)}`} />
                      <span>{card.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>,
          document.body,
        );
      })()}
    </div>
  );
}
