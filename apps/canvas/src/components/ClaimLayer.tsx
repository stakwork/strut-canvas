// Reusable spatial Claim layer mounted inside any Infinite Canvas world container
// (Initiative map, Brainstorm spatial view, Product schematic, Subsystem schematic).
// Renders Claim cards at their world coordinates, supports dragging to reposition
// anywhere on the canvas, port-dragging to chain Claims (PARENT_OF) or link to ANY
// canvas object (ABOUT), and draws directional SVG connectors with click-to-unlink/reverse.
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Diamond, Link2, Plus } from "lucide-react";
import {
  canReverseClaimChain,
  CLAIM_H,
  CLAIM_W,
  connectBoxes,
  linkClaimRequest,
  moveClaimRequest,
  placedClaimsForBoard,
  resolveTargetLabel,
  unlinkClaimRequest,
  wouldClaimChainCycle,
  type ClaimItem,
  type ClaimsData,
  type RectBox,
} from "../lib/claims";
import { previewCurve } from "../lib/drag";
import type { Brainstorms } from "../lib/brainstorm";
import type { Plan } from "../lib/plan";
import type { SchematicData } from "../lib/schematic";
import type { Act } from "./Details";
import { toast } from "sonner";

export interface ClaimLayerProps {
  boardKey: string;
  claims: ClaimsData;
  visibleObjectBoxes: Record<string, RectBox>;
  selectedClaimId: string | null;
  hoveredTargetId?: string | null;
  scale: number;
  clientToWorld: (clientX: number, clientY: number) => { x: number; y: number } | null;
  plan?: Plan | null;
  brainstorms?: Brainstorms | null;
  schematic?: SchematicData | null;
  act: Act;
  onSelectClaim: (claimId: string) => void;
  onChainNext: (claim: ClaimItem) => void;
  onNavigateTarget?: (targetId: string, targetType: string) => void;
  onContextClaim?: (e: React.MouseEvent<HTMLElement>, claim: ClaimItem) => void;
  onTakeControl?: () => void;
}

export function ClaimLayer({
  boardKey,
  claims,
  visibleObjectBoxes,
  selectedClaimId,
  hoveredTargetId,
  scale,
  clientToWorld,
  plan,
  brainstorms,
  schematic,
  act,
  onSelectClaim,
  onChainNext,
  onNavigateTarget,
  onContextClaim,
  onTakeControl,
}: ClaimLayerProps) {
  const placed = useMemo(
    () => placedClaimsForBoard(claims, boardKey, visibleObjectBoxes),
    [claims, boardKey, visibleObjectBoxes],
  );

  // Live drag offset for repositioning a Claim card cleanly before saving `move_claim`.
  const [draggingPos, setDraggingPos] = useState<{ id: string; x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);

  // Live port drag for chaining Claim -> Claim (PARENT_OF) or linking Claim -> any object (ABOUT).
  const [linkDrag, setLinkDrag] = useState<{
    sourceId: string;
    port: "out" | "in";
    start: { x: number; y: number };
    pointer: { x: number; y: number };
    hoverTargetId: string | null;
    hoverTargetLabel: string | null;
    hoverIsClaim: boolean;
    valid: boolean;
    reason?: string;
  } | null>(null);

  const [hoveredClaimId, setHoveredClaimId] = useState<string | null>(null);
  const [pickedEdge, setPickedEdge] = useState<{
    kind: "chain" | "about";
    from: string;
    to: string;
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    if (!pickedEdge) return;
    const away = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest(".cl-edge-pop, .cl-edge-hit")) return;
      setPickedEdge(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPickedEdge(null);
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc);
    };
  }, [pickedEdge]);

  const boxes = useMemo(() => {
    const out: Record<string, RectBox> = {};
    for (const p of placed) {
      const livePos = draggingPos?.id === p.claim.id ? draggingPos : null;
      out[p.claim.id] = { x: livePos ? livePos.x : p.x, y: livePos ? livePos.y : p.y, w: p.w, h: p.h };
    }
    return out;
  }, [placed, draggingPos]);

  const startCardDrag = (e: ReactPointerEvent<HTMLElement>, item: { claim: ClaimItem; x: number; y: number }) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button.cl-port, button.cl-card-action, button.cl-chip")) return;
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    const baseX = item.x;
    const baseY = item.y;
    let moved = false;
    let latestX = baseX;
    let latestY = baseY;

    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (!moved) {
        if (Math.hypot(dx, dy) < 5) return;
        moved = true;
        suppressClickRef.current = true;
        onTakeControl?.();
        setPickedEdge(null);
      }
      const z = scale > 0.05 ? scale : 1;
      latestX = Math.round(baseX + dx / z);
      latestY = Math.round(baseY + dy / z);
      setDraggingPos({ id: item.claim.id, x: latestX, y: latestY });
    };

    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setDraggingPos(null);
      if (moved) {
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
      if (commit && moved) {
        void act(moveClaimRequest(item.claim.id, { board: boardKey, x: latestX, y: latestY }), "Moving claim");
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const startLinkDrag = (e: ReactPointerEvent<HTMLButtonElement>, sourceClaim: ClaimItem, port: "out" | "in") => {
    if (e.button !== 0) return;
    const box = boxes[sourceClaim.id];
    if (!box) return;
    e.stopPropagation();
    e.preventDefault();
    onTakeControl?.();
    setPickedEdge(null);
    const start = { x: port === "out" ? box.x + box.w : box.x, y: Math.round(box.y + box.h / 2) };
    const initPt = clientToWorld(e.clientX, e.clientY) ?? start;

    let latestTargetId: string | null = null;
    let latestIsClaim = false;
    let latestValid = false;
    let latestReason: string | undefined;

    setLinkDrag({
      sourceId: sourceClaim.id,
      port,
      start,
      pointer: initPt,
      hoverTargetId: null,
      hoverTargetLabel: null,
      hoverIsClaim: false,
      valid: false,
    });

    const move = (ev: PointerEvent) => {
      const pw = clientToWorld(ev.clientX, ev.clientY) ?? start;
      const els = document.elementsFromPoint(ev.clientX, ev.clientY);
      const claimHit = els.find((el) => {
        const cid = (el as HTMLElement).dataset?.["claimId"];
        return cid && cid !== sourceClaim.id;
      }) as HTMLElement | undefined;
      const objHit = !claimHit
        ? (els.find((el) => {
            const tid = (el as HTMLElement).dataset?.["claimTargetId"] ?? (el as HTMLElement).dataset?.["id"];
            return tid && tid !== sourceClaim.id && !tid.startsWith("__");
          }) as HTMLElement | undefined)
        : undefined;

      const targetId = claimHit?.dataset["claimId"] ?? objHit?.dataset["claimTargetId"] ?? objHit?.dataset["id"] ?? null;
      const isClaim = Boolean(claimHit?.dataset["claimId"]) || Boolean(targetId && claims.byId[targetId]);
      let valid = false;
      let reason: string | undefined;
      let label: string | null = null;
      let snapPt = pw;

      if (targetId && targetId !== sourceClaim.id) {
        const info = resolveTargetLabel(targetId, isClaim ? "Claim" : "Object", "", { plan, brainstorms, schematic, claims });
        label = `${info.type}: ${info.title.slice(0, 36)}`;
        if (isClaim) {
          const fromId = port === "out" ? sourceClaim.id : targetId;
          const toId = port === "out" ? targetId : sourceClaim.id;
          if (claims.byId[fromId]?.leadsTo.includes(toId)) {
            valid = false;
            reason = "Already chained";
          } else if (wouldClaimChainCycle(claims, fromId, toId)) {
            valid = false;
            reason = "Would create a circular loop";
          } else {
            valid = true;
          }
          const tb = boxes[targetId];
          if (tb) snapPt = { x: port === "out" ? tb.x : tb.x + tb.w, y: Math.round(tb.y + tb.h / 2) };
        } else {
          if (sourceClaim.links.some((l) => l.targetId === targetId)) {
            valid = false;
            reason = "Already linked";
          } else {
            valid = true;
          }
          const tb = visibleObjectBoxes[targetId];
          if (tb) snapPt = { x: Math.round(tb.x + tb.w / 2), y: Math.round(tb.y + tb.h / 2) };
        }
      }

      latestTargetId = targetId;
      latestIsClaim = isClaim;
      latestValid = valid;
      latestReason = reason;

      setLinkDrag({
        sourceId: sourceClaim.id,
        port,
        start,
        pointer: snapPt,
        hoverTargetId: targetId,
        hoverTargetLabel: label,
        hoverIsClaim: isClaim,
        valid,
        reason,
      });
    };

    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setLinkDrag(null);
      if (!commit || !latestTargetId) return;
      if (!latestValid) {
        if (latestReason) toast.error(latestReason, { duration: 3500 });
        return;
      }
      if (latestIsClaim) {
        const reverse = port === "in";
        void act(linkClaimRequest(sourceClaim.id, latestTargetId, reverse ? { reverse: true } : undefined), "Chaining claims");
      } else {
        void act(linkClaimRequest(sourceClaim.id, latestTargetId), "Linking claim to object");
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  // Compute SVG connectors for chains (Claim -> Claim on this board) and links (Claim -> visible object).
  const chainArcs = useMemo(() => {
    const out: Array<{ id: string; from: string; to: string; d: string; x1: number; y1: number; x2: number; y2: number }> = [];
    for (const ch of claims.chains) {
      const a = boxes[ch.from];
      const b = boxes[ch.to];
      if (!a || !b) continue;
      const geo = connectBoxes(a, b);
      out.push({ id: `chain:${ch.from}->${ch.to}`, from: ch.from, to: ch.to, ...geo });
    }
    return out;
  }, [claims.chains, boxes]);

  const linkArcs = useMemo(() => {
    const out: Array<{ id: string; claimId: string; targetId: string; d: string; x1: number; y1: number; x2: number; y2: number }> = [];
    for (const p of placed) {
      const a = boxes[p.claim.id];
      if (!a) continue;
      for (const l of p.claim.links) {
        const b = visibleObjectBoxes[l.targetId];
        if (!b) continue;
        const geo = connectBoxes(a, b);
        out.push({ id: `about:${p.claim.id}->${l.targetId}`, claimId: p.claim.id, targetId: l.targetId, ...geo });
      }
    }
    return out;
  }, [placed, boxes, visibleObjectBoxes]);

  if (!placed.length && !linkDrag) return null;

  return (
    <>
      <svg className="cl-svg" aria-hidden="true">
        <defs>
          <marker id="cl-arr-chain" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto">
            <path className="cl-arr-chain" d="M0,1 L7,4 L0,7 Z" />
          </marker>
          <marker id="cl-arr-about" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5.5" markerHeight="5.5" orient="auto">
            <path className="cl-arr-about" d="M0,1.5 L7,4 L0,6.5 Z" />
          </marker>
          <marker id="cl-arr-bad" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path className="cl-arr-bad" d="M0,1 L7,4 L0,7 Z" />
          </marker>
        </defs>

        {linkArcs.map((arc) => {
          const isLit =
            selectedClaimId === arc.claimId ||
            hoveredClaimId === arc.claimId ||
            hoveredTargetId === arc.targetId ||
            (pickedEdge?.kind === "about" && pickedEdge.from === arc.claimId && pickedEdge.to === arc.targetId);
          return (
            <g key={arc.id}>
              <path
                className={`cl-arc-about${isLit ? " is-lit" : ""}`}
                d={arc.d}
                markerEnd="url(#cl-arr-about)"
              />
              <path
                className="cl-edge-hit"
                d={arc.d}
                data-testid={`ic-claim-link-arc-${arc.claimId}-${arc.targetId}`}
                onPointerDown={(ev) => ev.stopPropagation()}
                onClick={(ev) => {
                  ev.stopPropagation();
                  setPickedEdge({
                    kind: "about",
                    from: arc.claimId,
                    to: arc.targetId,
                    x: Math.round((arc.x1 + arc.x2) / 2),
                    y: Math.round((arc.y1 + arc.y2) / 2),
                  });
                }}
              />
            </g>
          );
        })}

        {chainArcs.map((arc) => {
          const isLit =
            selectedClaimId === arc.from ||
            selectedClaimId === arc.to ||
            hoveredClaimId === arc.from ||
            hoveredClaimId === arc.to ||
            (pickedEdge?.kind === "chain" && pickedEdge.from === arc.from && pickedEdge.to === arc.to);
          return (
            <g key={arc.id}>
              <path
                className={`cl-arc-chain${isLit ? " is-lit" : ""}`}
                d={arc.d}
                markerEnd="url(#cl-arr-chain)"
              />
              <path
                className="cl-edge-hit"
                d={arc.d}
                data-testid={`ic-claim-chain-arc-${arc.from}-${arc.to}`}
                onPointerDown={(ev) => ev.stopPropagation()}
                onClick={(ev) => {
                  ev.stopPropagation();
                  setPickedEdge({
                    kind: "chain",
                    from: arc.from,
                    to: arc.to,
                    x: Math.round((arc.x1 + arc.x2) / 2),
                    y: Math.round((arc.y1 + arc.y2) / 2),
                  });
                }}
              />
            </g>
          );
        })}

        {linkDrag && (() => {
          const a = linkDrag.port === "out" ? linkDrag.start : linkDrag.pointer;
          const b = linkDrag.port === "out" ? linkDrag.pointer : linkDrag.start;
          const bad = Boolean(linkDrag.hoverTargetId) && !linkDrag.valid;
          return (
            <>
              <path
                className={`cl-arc-preview${bad ? " is-bad" : ""}`}
                d={previewCurve(a, b)}
                markerEnd={bad ? "url(#cl-arr-bad)" : "url(#cl-arr-chain)"}
              />
              <circle className={`cl-preview-dot${bad ? " is-bad" : ""}`} cx={linkDrag.pointer.x} cy={linkDrag.pointer.y} r={5} />
            </>
          );
        })()}
      </svg>

      {pickedEdge && (() => {
        const fromClaim = claims.byId[pickedEdge.from];
        const toInfo = resolveTargetLabel(pickedEdge.to, pickedEdge.kind === "chain" ? "Claim" : "Object", "", {
          plan,
          brainstorms,
          schematic,
          claims,
        });
        const reversible = pickedEdge.kind === "chain" && canReverseClaimChain(claims, pickedEdge.from, pickedEdge.to);
        return (
          <div
            className="cl-edge-pop"
            data-testid="ic-claim-edge-pop"
            style={{ left: pickedEdge.x, top: pickedEdge.y }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cl-edge-pop-title">
              <span>{fromClaim?.name.slice(0, 26) ?? "Claim"}</span>
              <span aria-hidden="true"> → </span>
              <span>{toInfo.title.slice(0, 26)}</span>
            </div>
            <div className="cl-edge-pop-actions">
              {reversible && (
                <button
                  type="button"
                  className="sb-btn sb-small"
                  data-testid="ic-claim-edge-reverse"
                  onClick={() => {
                    const { from, to } = pickedEdge;
                    setPickedEdge(null);
                    void (async () => {
                      const ok = await act(unlinkClaimRequest(from, to), "Reversing reasoning chain");
                      if (ok) await act(linkClaimRequest(to, from), "Reversing reasoning chain");
                    })();
                  }}
                >
                  Reverse
                </button>
              )}
              <button
                type="button"
                className="sb-btn sb-small sb-danger"
                data-testid="ic-claim-edge-unlink"
                onClick={() => {
                  const { from, to } = pickedEdge;
                  setPickedEdge(null);
                  void act(unlinkClaimRequest(from, to), "Removing link");
                }}
              >
                Unlink
              </button>
            </div>
          </div>
        );
      })()}

      {placed.map((p) => {
        const box = boxes[p.claim.id]!;
        const isSelected = selectedClaimId === p.claim.id;
        const isDragging = draggingPos?.id === p.claim.id;
        const isLinkHover = linkDrag?.hoverTargetId === p.claim.id;
        const linkCls = isLinkHover ? (linkDrag!.valid ? " cl-drop-ok" : " cl-drop-bad") : "";
        const totalLinks = p.claim.links.length;
        const chainCount = p.claim.fromClaims.length + p.claim.leadsTo.length;
        // Show compact chips on the card for links that are NOT visually drawn on this board (cross-board links)
        const offBoardLinks = p.claim.links.filter((l) => !visibleObjectBoxes[l.targetId]);

        return (
          <div
            key={p.claim.id}
            className={`cl-card-host${isDragging ? " is-dragging" : ""}${isSelected ? " is-selected" : ""}${linkCls}`}
            data-id={p.claim.id}
            data-claim-id={p.claim.id}
            data-claim-target-id={p.claim.id}
            data-testid={`ic-claim-card-${p.claim.id}`}
            style={{ left: box.x, top: box.y, width: CLAIM_W, minHeight: CLAIM_H }}
            onPointerDown={(e) => startCardDrag(e, { claim: p.claim, x: box.x, y: box.y })}
            onMouseEnter={() => setHoveredClaimId(p.claim.id)}
            onMouseLeave={() => setHoveredClaimId((cur) => (cur === p.claim.id ? null : cur))}
            onContextMenu={(e) => {
              if (onContextClaim) onContextClaim(e, p.claim);
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (suppressClickRef.current) return;
              onTakeControl?.();
              setPickedEdge(null);
              onSelectClaim(p.claim.id);
            }}
          >
            <div className="cl-card-head">
              <span className="cl-card-eyebrow">
                <Diamond size={10} aria-hidden="true" />
                CLAIM
              </span>
              <span className="cl-card-counts">
                {chainCount > 0 && <span title="Chained claims">{chainCount} chain</span>}
                {totalLinks > 0 && (
                  <span title="Linked objects">
                    <Link2 size={10} aria-hidden="true" /> {totalLinks}
                  </span>
                )}
                <button
                  type="button"
                  className="cl-card-action"
                  data-testid={`ic-claim-quick-chain-${p.claim.id}`}
                  title="Chain next claim"
                  aria-label="Chain next claim"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onTakeControl?.();
                    onChainNext(p.claim);
                  }}
                >
                  <Plus size={11} />
                </button>
              </span>
            </div>
            <div className="cl-card-text">{p.claim.text}</div>
            {offBoardLinks.length > 0 && (
              <div className="cl-card-chips">
                {offBoardLinks.slice(0, 2).map((l) => {
                  const info = resolveTargetLabel(l.targetId, l.targetType, l.targetName, { plan, brainstorms, schematic, claims });
                  return (
                    <button
                      key={l.targetId}
                      type="button"
                      className="cl-chip"
                      title={`Jump to ${info.type}: ${info.title}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onNavigateTarget?.(l.targetId, info.type);
                      }}
                    >
                      <span>{info.type}:</span> {info.title.length > 20 ? `${info.title.slice(0, 19)}…` : info.title}
                    </button>
                  );
                })}
                {offBoardLinks.length > 2 && <span className="cl-chip-more">+{offBoardLinks.length - 2}</span>}
              </div>
            )}

            {/* Left and Right Connector Ports */}
            <button
              type="button"
              className="cl-port cl-port-in"
              data-testid={`ic-claim-port-in-${p.claim.id}`}
              aria-label="Drag to link an upstream premise claim or canvas object"
              title="Drag to an upstream Claim (premise) or any canvas object"
              onPointerDown={(e) => startLinkDrag(e, p.claim, "in")}
              onClick={(e) => e.stopPropagation()}
            />
            <button
              type="button"
              className="cl-port cl-port-out"
              data-testid={`ic-claim-port-out-${p.claim.id}`}
              aria-label="Drag to chain a downstream claim or link to any canvas object"
              title="Drag to another Claim to chain, or onto any object to link"
              onPointerDown={(e) => startLinkDrag(e, p.claim, "out")}
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        );
      })}
    </>
  );
}
