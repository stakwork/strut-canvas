// Pure helpers for drag-and-drop dependency linking and sequence reordering on the canvas.
import { goalOf, wouldCreateCycle, type Card, type Plan } from "./plan";
import type { Spot } from "./map";

export type DepPort = "out" | "in";

export type DepDropCheck =
  | { ok: true; dependentId: string; prereqId: string; cross: boolean }
  | { ok: false; reason: "invalid" | "self" | "different_initiative" | "duplicate" | "cycle"; message: string };

/** Validate dropping a dependency drag from `sourceId` (via `port`) onto `targetId`.
 *  - `port === "out"` (right handle): `sourceId` is the prerequisite, `targetId` depends on it (`sourceId -> targetId`).
 *  - `port === "in"`  (left handle):  `sourceId` depends on `targetId` (`targetId -> sourceId`). */
export function validateDepLink(plan: Plan, sourceId: string, targetId: string, port: DepPort): DepDropCheck {
  const prereqId = port === "out" ? sourceId : targetId;
  const dependentId = port === "out" ? targetId : sourceId;
  const depCard = plan.cards[dependentId];
  const preCard = plan.cards[prereqId];
  if (!depCard || !preCard || depCard.pencil || preCard.pencil || depCard.role !== "work" || preCard.role !== "work") {
    return { ok: false, reason: "invalid", message: "Drop on a feature card" };
  }
  if (dependentId === prereqId) {
    return { ok: false, reason: "self", message: "A feature cannot depend on itself" };
  }
  const initA = goalOf(plan, dependentId);
  const initB = goalOf(plan, prereqId);
  if (!initA || !initB || initA !== initB) {
    return { ok: false, reason: "different_initiative", message: "Features must belong to the same initiative" };
  }
  if ((plan.deps[dependentId] ?? []).includes(prereqId)) {
    return { ok: false, reason: "duplicate", message: "Already linked" };
  }
  if (wouldCreateCycle(plan, dependentId, prereqId)) {
    return { ok: false, reason: "cycle", message: "Would create a circular dependency" };
  }
  return { ok: true, dependentId, prereqId, cross: plan.parent[dependentId] !== plan.parent[prereqId] };
}

/** True when an existing dependency (`prereqId -> dependentId`, i.e. `dependentId` DEPENDS_ON `prereqId`)
 *  can be reversed to `dependentId -> prereqId` without creating a cycle. */
export function canReverseDep(plan: Plan, prereqId: string, dependentId: string): boolean {
  if (prereqId === dependentId) return false;
  const nextDeps: Record<string, string[]> = { ...plan.deps };
  const pruned = (plan.deps[dependentId] ?? []).filter((x) => x !== prereqId);
  if (pruned.length) nextDeps[dependentId] = pruned;
  else delete nextDeps[dependentId];
  const withoutOld: Plan = { ...plan, deps: nextDeps };
  return !wouldCreateCycle(withoutOld, prereqId, dependentId);
}

export type SeqDropTarget =
  | { kind: "stage"; groupId: string; step: number }
  | { kind: "feature"; targetId: string; position: "before" | "after" };

export interface SeqUpdate {
  refId: string;
  sequence: number;
}

export type SeqDropResult =
  | { ok: true; updates: SeqUpdate[]; label: string }
  | { ok: false; reason: "invalid" | "self" | "different_milestone"; message: string };

function explicitSeq(c: Card): number | null {
  return typeof c.props["sequence"] === "number" && Number.isFinite(c.props["sequence"]) ? c.seq : null;
}

/** Compute the minimal sequence edit(s) needed when dragging `draggedId` onto a stage column or sibling feature. */
export function computeSequenceDrop(plan: Plan, draggedId: string, target: SeqDropTarget): SeqDropResult {
  const dragged = plan.cards[draggedId];
  if (!dragged || dragged.pencil || dragged.role !== "work") {
    return { ok: false, reason: "invalid", message: "Only live features can be reordered" };
  }
  const draggedGroup = plan.parent[draggedId];
  const dSeq = explicitSeq(dragged);

  if (target.kind === "stage") {
    if (!draggedGroup || draggedGroup !== target.groupId) {
      return { ok: false, reason: "different_milestone", message: "Features can only be reordered within their milestone" };
    }
    const step = Math.max(1, Math.round(target.step));
    if (dSeq === step) {
      return { ok: true, updates: [], label: `Already in Step ${step}` };
    }
    return { ok: true, updates: [{ refId: draggedId, sequence: step }], label: `Set Step ${step}` };
  }

  if (target.targetId === draggedId) {
    return { ok: false, reason: "self", message: "Drop on another feature or step column" };
  }
  const targetCard = plan.cards[target.targetId];
  if (!targetCard || targetCard.pencil || targetCard.role !== "work") {
    return { ok: false, reason: "invalid", message: "Drop on a feature or step column" };
  }
  const targetGroup = plan.parent[target.targetId];
  if (!draggedGroup || !targetGroup || draggedGroup !== targetGroup) {
    return { ok: false, reason: "different_milestone", message: "Drag from the connector dot to link across milestones" };
  }

  const tSeq = explicitSeq(targetCard);
  if (target.position === "after") {
    if (tSeq !== null) {
      const next = tSeq + 1;
      if (dSeq === next) return { ok: true, updates: [], label: `Already in Step ${next}` };
      return { ok: true, updates: [{ refId: draggedId, sequence: next }], label: `Set Step ${next}` };
    }
    return {
      ok: true,
      updates: [
        { refId: target.targetId, sequence: 1 },
        { refId: draggedId, sequence: 2 },
      ],
      label: `Place after ${targetCard.title} (Step 2)`,
    };
  }

  // target.position === "before"
  if (tSeq !== null) {
    if (tSeq > 1) {
      const next = tSeq - 1;
      if (dSeq === next) return { ok: true, updates: [], label: `Already in Step ${next}` };
      return { ok: true, updates: [{ refId: draggedId, sequence: next }], label: `Set Step ${next}` };
    }
    return {
      ok: true,
      updates: [
        { refId: draggedId, sequence: 1 },
        { refId: target.targetId, sequence: 2 },
      ],
      label: `Move to Step 1 (before ${targetCard.title})`,
    };
  }
  return {
    ok: true,
    updates: [{ refId: draggedId, sequence: 1 }],
    label: "Move to Step 1",
  };
}

/** Smooth cubic Bezier path in world coordinates for the live dependency drag preview. */
export function previewCurve(a: Spot, b: Spot): string {
  const dx = b.x - a.x;
  const span = Math.max(40, Math.min(180, Math.round(Math.abs(dx) * 0.45)));
  const c1x = Math.round(a.x + (dx >= 0 ? span : -span));
  const c2x = Math.round(b.x - (dx >= 0 ? span : -span));
  return `M${Math.round(a.x)},${Math.round(a.y)} C${c1x},${Math.round(a.y)} ${c2x},${Math.round(b.y)} ${Math.round(b.x)},${Math.round(b.y)}`;
}
