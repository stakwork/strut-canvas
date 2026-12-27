// Pure helpers for drag-and-drop dependency linking, feature reordering/moving,
// and milestone reordering / track reassignment on the canvas.
import { goalOf, milestoneTrack, milestoneTrackParent, wouldCreateCycle, type Card, type Plan } from "./plan";
import { GROUP_W, type MapLayout, type Spot } from "./map";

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
  const withoutOld = planWithoutDep(plan, prereqId, dependentId);
  return !wouldCreateCycle(withoutOld, prereqId, dependentId);
}

/** Return a shallow copy of `plan` with the single dependency edge `dependentId -[:DEPENDS_ON]-> prereqId` removed. */
function planWithoutDep(plan: Plan, prereqId: string, dependentId: string): Plan {
  const nextDeps: Record<string, string[]> = { ...plan.deps };
  const pruned = (plan.deps[dependentId] ?? []).filter((x) => x !== prereqId);
  if (pruned.length) nextDeps[dependentId] = pruned;
  else delete nextDeps[dependentId];
  const nextBlocks: Record<string, string[]> = { ...plan.blocks };
  const prunedBlocks = (plan.blocks[prereqId] ?? []).filter((x) => x !== dependentId);
  if (prunedBlocks.length) nextBlocks[prereqId] = prunedBlocks;
  else delete nextBlocks[prereqId];
  return { ...plan, deps: nextDeps, blocks: nextBlocks };
}

export type ArcEndpoint = "from" | "to";

export type ArcReassignCheck =
  | {
      ok: true;
      unchanged: boolean;
      oldPrereqId: string;
      oldDependentId: string;
      newPrereqId: string;
      newDependentId: string;
      cross: boolean;
    }
  | {
      ok: false;
      reason: "invalid" | "self" | "different_initiative" | "duplicate" | "cycle";
      message: string;
    };

/** Validate dragging one endpoint (`from` = prerequisite tail, `to` = dependent arrowhead) of an existing
 *  dependency connector (`oldFromId -> oldToId`) onto `targetId`. Checks duplicates and cycles against
 *  the graph with the old edge removed so valid reassignments aren't falsely blocked by the old edge. */
export function validateArcReassign(
  plan: Plan,
  oldFromId: string,
  oldToId: string,
  endpoint: ArcEndpoint,
  targetId: string,
): ArcReassignCheck {
  const newPrereqId = endpoint === "from" ? targetId : oldFromId;
  const newDependentId = endpoint === "to" ? targetId : oldToId;
  const depCard = plan.cards[newDependentId];
  const preCard = plan.cards[newPrereqId];
  if (
    !depCard ||
    !preCard ||
    depCard.pencil ||
    preCard.pencil ||
    newDependentId.startsWith("__pending_") ||
    newPrereqId.startsWith("__pending_") ||
    depCard.role !== "work" ||
    preCard.role !== "work"
  ) {
    return { ok: false, reason: "invalid", message: "Drop on a feature card" };
  }
  if (newPrereqId === oldFromId && newDependentId === oldToId) {
    return {
      ok: true,
      unchanged: true,
      oldPrereqId: oldFromId,
      oldDependentId: oldToId,
      newPrereqId,
      newDependentId,
      cross: plan.parent[newDependentId] !== plan.parent[newPrereqId],
    };
  }
  if (newDependentId === newPrereqId) {
    return { ok: false, reason: "self", message: "A feature cannot depend on itself" };
  }
  const initA = goalOf(plan, newDependentId);
  const initB = goalOf(plan, newPrereqId);
  if (!initA || !initB || initA !== initB) {
    return { ok: false, reason: "different_initiative", message: "Features must belong to the same initiative" };
  }
  const withoutOld = planWithoutDep(plan, oldFromId, oldToId);
  if ((withoutOld.deps[newDependentId] ?? []).includes(newPrereqId)) {
    return { ok: false, reason: "duplicate", message: "Already linked" };
  }
  if (wouldCreateCycle(withoutOld, newDependentId, newPrereqId)) {
    return { ok: false, reason: "cycle", message: "Would create a circular dependency" };
  }
  return {
    ok: true,
    unchanged: false,
    oldPrereqId: oldFromId,
    oldDependentId: oldToId,
    newPrereqId,
    newDependentId,
    cross: plan.parent[newDependentId] !== plan.parent[newPrereqId],
  };
}

/** Return the set of live feature card IDs that are eligible new targets when dragging `endpoint`
 *  of an existing dependency connector (`oldFromId -> oldToId`). Excludes the original endpoint,
 *  the fixed endpoint, duplicates, cross-initiative cards, and cycle-inducing targets. */
export function eligibleArcTargets(
  plan: Plan,
  oldFromId: string,
  oldToId: string,
  endpoint: ArcEndpoint,
): Set<string> {
  const fixedId = endpoint === "from" ? oldToId : oldFromId;
  const initId = goalOf(plan, fixedId);
  const eligible = new Set<string>();
  if (!initId) return eligible;
  for (const [id, card] of Object.entries(plan.cards)) {
    if (card.role !== "work" || card.pencil || id.startsWith("__pending_")) continue;
    if (goalOf(plan, id) !== initId) continue;
    const check = validateArcReassign(plan, oldFromId, oldToId, endpoint, id);
    if (check.ok && !check.unchanged) eligible.add(id);
  }
  return eligible;
}

/** Return the set of live feature card IDs that are eligible drop targets when dragging a new
 *  dependency from `sourceId`'s `port`. */
export function eligibleDepTargets(plan: Plan, sourceId: string, port: DepPort): Set<string> {
  const initId = goalOf(plan, sourceId);
  const eligible = new Set<string>();
  if (!initId) return eligible;
  for (const [id, card] of Object.entries(plan.cards)) {
    if (card.role !== "work" || card.pencil || id.startsWith("__pending_")) continue;
    if (goalOf(plan, id) !== initId) continue;
    const check = validateDepLink(plan, sourceId, id, port);
    if (check.ok) eligible.add(id);
  }
  return eligible;
}

export type SeqDropTarget =
  | { kind: "stage"; groupId: string; step: number }
  | { kind: "feature"; targetId: string; position: "before" | "after" }
  | { kind: "milestone"; groupId: string };

export interface SeqUpdate {
  refId: string;
  sequence: number;
}

export type SeqDropResult =
  | { ok: true; moveToGroupId?: string; updates: SeqUpdate[]; label: string }
  | { ok: false; reason: "invalid" | "self" | "different_initiative" | "different_milestone"; message: string };

function explicitSeq(c: Card): number | null {
  return typeof c.props["sequence"] === "number" && Number.isFinite(c.props["sequence"]) ? c.seq : null;
}

/** Compute the move and/or minimal sequence edit(s) needed when dragging `draggedId` onto a
 *  stage column, sibling/other-milestone feature, or another milestone card/plot. */
export function computeSequenceDrop(plan: Plan, draggedId: string, target: SeqDropTarget): SeqDropResult {
  const dragged = plan.cards[draggedId];
  if (!dragged || dragged.pencil || dragged.role !== "work") {
    return { ok: false, reason: "invalid", message: "Only live features can be reordered" };
  }
  const draggedGroup = plan.parent[draggedId];
  const draggedGoal = goalOf(plan, draggedId);
  const dSeq = explicitSeq(dragged);

  if (target.kind === "milestone") {
    const dest = plan.cards[target.groupId];
    if (!dest || dest.pencil || dest.role !== "group") {
      return { ok: false, reason: "invalid", message: "Drop on a live milestone" };
    }
    const destGoal = goalOf(plan, target.groupId);
    if (!draggedGoal || !destGoal || draggedGoal !== destGoal) {
      return { ok: false, reason: "different_initiative", message: "Features can only move within the same initiative" };
    }
    if (draggedGroup === target.groupId) {
      return { ok: true, updates: [], label: `Already in "${dest.title}"` };
    }
    return {
      ok: true,
      moveToGroupId: target.groupId,
      updates: [],
      label: `Move to "${dest.title}"`,
    };
  }

  if (target.kind === "stage") {
    const dest = plan.cards[target.groupId];
    if (!dest || dest.pencil || dest.role !== "group") {
      return { ok: false, reason: "invalid", message: "Drop on a milestone step column" };
    }
    const destGoal = goalOf(plan, target.groupId);
    if (!draggedGoal || !destGoal || draggedGoal !== destGoal) {
      return { ok: false, reason: "different_initiative", message: "Features can only move within the same initiative" };
    }
    const step = Math.max(1, Math.round(target.step));
    const crossMilestone = draggedGroup !== target.groupId;
    if (!crossMilestone && dSeq === step) {
      return { ok: true, updates: [], label: `Already in Step ${step}` };
    }
    const updates: SeqUpdate[] = dSeq === step ? [] : [{ refId: draggedId, sequence: step }];
    return {
      ok: true,
      ...(crossMilestone ? { moveToGroupId: target.groupId } : {}),
      updates,
      label: crossMilestone ? `Move to "${dest.title}" · Step ${step}` : `Set Step ${step}`,
    };
  }

  if (target.targetId === draggedId) {
    return { ok: false, reason: "self", message: "Drop on another feature, step column, or milestone" };
  }
  const targetCard = plan.cards[target.targetId];
  if (!targetCard || targetCard.pencil || targetCard.role !== "work") {
    return { ok: false, reason: "invalid", message: "Drop on a feature, step column, or milestone" };
  }
  const targetGroup = plan.parent[target.targetId];
  const targetGoal = goalOf(plan, target.targetId);
  if (!draggedGoal || !targetGoal || draggedGoal !== targetGoal) {
    return { ok: false, reason: "different_initiative", message: "Features can only move within the same initiative" };
  }
  if (!targetGroup || plan.cards[targetGroup]?.role !== "group") {
    return { ok: false, reason: "invalid", message: "Target feature has no milestone" };
  }
  const crossMilestone = draggedGroup !== targetGroup;
  const destTitle = plan.cards[targetGroup]?.title ?? "milestone";
  const prefix = crossMilestone ? `Move to "${destTitle}" · ` : "";

  const tSeq = explicitSeq(targetCard);
  if (target.position === "after") {
    if (tSeq !== null) {
      const next = tSeq + 1;
      if (!crossMilestone && dSeq === next) return { ok: true, updates: [], label: `Already in Step ${next}` };
      return {
        ok: true,
        ...(crossMilestone ? { moveToGroupId: targetGroup } : {}),
        updates: dSeq === next ? [] : [{ refId: draggedId, sequence: next }],
        label: crossMilestone ? `${prefix}Step ${next}` : `Set Step ${next}`,
      };
    }
    return {
      ok: true,
      ...(crossMilestone ? { moveToGroupId: targetGroup } : {}),
      updates: [
        { refId: target.targetId, sequence: 1 },
        { refId: draggedId, sequence: 2 },
      ],
      label: `${prefix}Place after ${targetCard.title} (Step 2)`,
    };
  }

  // target.position === "before"
  if (tSeq !== null) {
    if (tSeq > 1) {
      const next = tSeq - 1;
      if (!crossMilestone && dSeq === next) return { ok: true, updates: [], label: `Already in Step ${next}` };
      return {
        ok: true,
        ...(crossMilestone ? { moveToGroupId: targetGroup } : {}),
        updates: dSeq === next ? [] : [{ refId: draggedId, sequence: next }],
        label: crossMilestone ? `${prefix}Step ${next}` : `Set Step ${next}`,
      };
    }
    return {
      ok: true,
      ...(crossMilestone ? { moveToGroupId: targetGroup } : {}),
      updates: [
        { refId: draggedId, sequence: 1 },
        { refId: target.targetId, sequence: 2 },
      ],
      label: `${prefix}Step 1 (before ${targetCard.title})`,
    };
  }
  return {
    ok: true,
    ...(crossMilestone ? { moveToGroupId: targetGroup } : {}),
    updates: dSeq === 1 ? [] : [{ refId: draggedId, sequence: 1 }],
    label: crossMilestone ? `${prefix}Step 1` : "Move to Step 1",
  };
}

export interface TrackKey {
  /** Track name, or "" for trunk (or untitled branch). */
  track: string;
  /** Parent milestone ref_id that this track branches from, or "" for trunk / initiative-level branch. */
  trackParent: string;
}

export type MilestoneDropTarget =
  | { kind: "milestone"; targetId: string; position: "before" | "after" }
  | { kind: "track_end"; goalId: string; track: string; trackParent: string }
  | { kind: "track_slot"; goalId: string; track: string; trackParent: string; index: number };

export interface MilestoneFieldUpdate {
  refId: string;
  sequence?: number;
  track?: string;
  trackParent?: string;
}

export type MilestoneDropResult =
  | {
      ok: true;
      updates: MilestoneFieldUpdate[];
      trackChanged: boolean;
      label: string;
    }
  | {
      ok: false;
      reason: "invalid" | "self" | "different_initiative" | "cycle";
      message: string;
    };

/** Resolve every live milestone's effective `(track, trackParent)` under `goalId`,
 *  matching `goalMap`'s track partitioning rules. */
export function resolveMilestoneTracks(plan: Plan, goalId: string): Map<string, TrackKey> {
  const groups = (plan.kids[goalId] ?? []).filter((id) => {
    const c = plan.cards[id];
    return !!c && !c.pencil && c.role === "group";
  });
  const groupSet = new Set(groups);
  const parentByTrackName = new Map<string, string>();
  for (const id of groups) {
    const c = plan.cards[id]!;
    const tr = milestoneTrack(c);
    const tp = milestoneTrackParent(c);
    if (tr && tp && groupSet.has(tp) && tp !== id && !parentByTrackName.has(tr)) {
      parentByTrackName.set(tr, tp);
    }
  }
  const out = new Map<string, TrackKey>();
  for (const id of groups) {
    const c = plan.cards[id]!;
    const tr = milestoneTrack(c);
    let tp = milestoneTrackParent(c);
    if (tp && (!groupSet.has(tp) || tp === id)) tp = "";
    if (!tp && tr && parentByTrackName.has(tr)) tp = parentByTrackName.get(tr)!;
    out.set(id, { track: tr, trackParent: tp });
  }
  return out;
}

/** Return the effective `(track, trackParent)` of a single milestone. */
export function effectiveTrackOf(plan: Plan, goalId: string, milestoneId: string): TrackKey {
  return resolveMilestoneTracks(plan, goalId).get(milestoneId) ?? { track: "", trackParent: "" };
}

/** True when moving `draggedId` onto a track branching from `targetTrackParent` would create a cycle
 *  (i.e. `targetTrackParent` is `draggedId` itself or a descendant track of `draggedId`). */
export function wouldCreateTrackCycle(plan: Plan, goalId: string, draggedId: string, targetTrackParent: string): boolean {
  if (!targetTrackParent) return false;
  const tracks = resolveMilestoneTracks(plan, goalId);
  const seen = new Set<string>();
  let cur: string | undefined = targetTrackParent;
  while (cur && !seen.has(cur)) {
    if (cur === draggedId) return true;
    seen.add(cur);
    cur = tracks.get(cur)?.trackParent || undefined;
  }
  return false;
}

function trackDisplayName(track: string, trackParent: string, plan: Plan): string {
  if (track) return `"${track}"`;
  if (trackParent) {
    const p = plan.cards[trackParent];
    return p ? `branch from "${p.title}"` : "parallel track";
  }
  return "main road";
}

/** Compute the minimal sequence + track/track_parent edits when dragging milestone `draggedId`
 *  onto another milestone (before/after), a gap slot on any track, or the end of a track. */
export function computeMilestoneDrop(plan: Plan, draggedId: string, target: MilestoneDropTarget): MilestoneDropResult {
  const dragged = plan.cards[draggedId];
  if (!dragged || dragged.pencil || dragged.role !== "group") {
    return { ok: false, reason: "invalid", message: "Only live milestones can be reordered" };
  }
  const goalId = plan.parent[draggedId];
  if (!goalId || plan.cards[goalId]?.role !== "goal") {
    return { ok: false, reason: "invalid", message: "Milestone has no parent initiative" };
  }

  const tracks = resolveMilestoneTracks(plan, goalId);
  const groups = (plan.kids[goalId] ?? []).filter((id) => {
    const c = plan.cards[id];
    return !!c && !c.pencil && c.role === "group";
  });
  const srcTrack = tracks.get(draggedId) ?? { track: "", trackParent: "" };

  let destTrack = "";
  let destTrackParent = "";
  let insertIndex = 0;
  let targetCard: Card | undefined;

  if (target.kind === "milestone") {
    if (target.targetId === draggedId) {
      return { ok: false, reason: "self", message: "Drop on another milestone or track slot" };
    }
    targetCard = plan.cards[target.targetId];
    if (!targetCard || targetCard.pencil || targetCard.role !== "group") {
      return { ok: false, reason: "invalid", message: "Drop on a live milestone or track slot" };
    }
    if (plan.parent[target.targetId] !== goalId) {
      return { ok: false, reason: "different_initiative", message: "Milestones can only move within the same initiative" };
    }
    const tk = tracks.get(target.targetId) ?? { track: "", trackParent: "" };
    destTrack = tk.track;
    destTrackParent = tk.trackParent;
    const withoutDragged = groups.filter((id) => {
      if (id === draggedId) return false;
      const t = tracks.get(id)!;
      return t.track === destTrack && t.trackParent === destTrackParent;
    });
    const idx = withoutDragged.indexOf(target.targetId);
    if (idx < 0) return { ok: false, reason: "invalid", message: "Target milestone not found on track" };
    insertIndex = target.position === "before" ? idx : idx + 1;
  } else {
    if (target.goalId !== goalId) {
      return { ok: false, reason: "different_initiative", message: "Milestones can only move within the same initiative" };
    }
    destTrack = target.track.trim();
    destTrackParent = target.trackParent.trim();
    const withoutDragged = groups.filter((id) => {
      if (id === draggedId) return false;
      const t = tracks.get(id)!;
      return t.track === destTrack && t.trackParent === destTrackParent;
    });
    insertIndex = target.kind === "track_end" ? withoutDragged.length : Math.max(0, Math.min(target.index, withoutDragged.length));
  }

  if (wouldCreateTrackCycle(plan, goalId, draggedId, destTrackParent)) {
    return { ok: false, reason: "cycle", message: "Cannot move a milestone into a track branching from itself" };
  }

  const sameTrack = srcTrack.track === destTrack && srcTrack.trackParent === destTrackParent;
  const origList = groups.filter((id) => {
    const t = tracks.get(id)!;
    return t.track === destTrack && t.trackParent === destTrackParent;
  });
  const withoutDragged = origList.filter((id) => id !== draggedId);
  const nextList = [...withoutDragged.slice(0, insertIndex), draggedId, ...withoutDragged.slice(insertIndex)];

  if (sameTrack && origList.length === nextList.length && origList.every((id, i) => id === nextList[i])) {
    return { ok: true, updates: [], trackChanged: false, label: "Already in this position" };
  }

  // Preserve the track's base sequence so parallel tracks keep their vertical ordering relative to siblings.
  const isTrunk = !destTrack && !destTrackParent;
  const existingSeqs = origList
    .map((id) => explicitSeq(plan.cards[id]!))
    .filter((s): s is number => s !== null && s >= 1);
  const baseSeq = isTrunk ? 1 : existingSeqs.length ? Math.min(...existingSeqs) : 1;

  const updates: MilestoneFieldUpdate[] = [];
  nextList.forEach((id, i) => {
    const c = plan.cards[id]!;
    const wantSeq = baseSeq + i;
    const curSeq = explicitSeq(c);
    const upd: MilestoneFieldUpdate = { refId: id };
    let dirty = false;
    if (curSeq !== wantSeq) {
      upd.sequence = wantSeq;
      dirty = true;
    }
    if (id === draggedId && !sameTrack) {
      if (milestoneTrack(c) !== destTrack) {
        upd.track = destTrack;
        dirty = true;
      }
      if (milestoneTrackParent(c) !== destTrackParent) {
        upd.trackParent = destTrackParent;
        dirty = true;
      }
    }
    if (dirty) updates.push(upd);
  });

  // Safeguard: if moving `draggedId` off a branched track where another remaining milestone relied
  // on `draggedId` for `track_parent`, stamp `track_parent` onto the first remaining milestone.
  if (!sameTrack && srcTrack.track && srcTrack.trackParent) {
    const remaining = groups.filter((id) => {
      if (id === draggedId) return false;
      const t = tracks.get(id)!;
      return t.track === srcTrack.track && t.trackParent === srcTrack.trackParent;
    });
    const anyExplicitParent = remaining.some((id) => milestoneTrackParent(plan.cards[id]!) === srcTrack.trackParent);
    if (remaining.length > 0 && !anyExplicitParent) {
      updates.push({ refId: remaining[0]!, trackParent: srcTrack.trackParent });
    }
  }

  const trName = trackDisplayName(destTrack, destTrackParent, plan);
  let label: string;
  if (!sameTrack) {
    if (target.kind === "milestone" && targetCard) {
      label = `Move to ${trName} (${target.position} "${targetCard.title}")`;
    } else {
      label = `Move to ${trName}`;
    }
  } else if (target.kind === "milestone" && targetCard) {
    label = `Move ${target.position} "${targetCard.title}"`;
  } else {
    label = `Move to position ${insertIndex + 1}`;
  }

  return { ok: true, updates, trackChanged: !sameTrack, label };
}

export interface MilestoneDropSlot {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  goalId: string;
  track: string;
  trackParent: string;
  index: number;
  isEnd: boolean;
  valid: boolean;
}

/** Compute world-space drop slots along every track (before first, between milestones, and at track end)
 *  while dragging a milestone, so the canvas can show crisp, magnetic road insertion targets. */
export function computeMilestoneDropSlots(
  plan: Plan,
  goalId: string,
  layout: MapLayout,
  draggedId: string,
): MilestoneDropSlot[] {
  const tracks = resolveMilestoneTracks(plan, goalId);
  const groups = (plan.kids[goalId] ?? []).filter((id) => {
    const c = plan.cards[id];
    return !!c && !c.pencil && c.role === "group" && !!layout.spots[id];
  });
  if (!groups.length) return [];

  // Partition milestones into ordered track lists (trunk first, then each parallel track).
  const byTrack = new Map<string, { track: string; trackParent: string; ids: string[] }>();
  const keyOf = (t: TrackKey) => `${t.trackParent}|${t.track}`;
  for (const id of groups) {
    const tk = tracks.get(id) ?? { track: "", trackParent: "" };
    const k = keyOf(tk);
    let entry = byTrack.get(k);
    if (!entry) {
      entry = { track: tk.track, trackParent: tk.trackParent, ids: [] };
      byTrack.set(k, entry);
    }
    entry.ids.push(id);
  }

  const slots: MilestoneDropSlot[] = [];
  const SLOT_W = 44;
  const SLOT_H = 76;

  for (const entry of byTrack.values()) {
    const valid = !wouldCreateTrackCycle(plan, goalId, draggedId, entry.trackParent);
    const ids = entry.ids;
    const withoutDragged = ids.filter((id) => id !== draggedId);
    if (!ids.length) continue;

    // Between consecutive milestones (using visual positions of every milestone on the track).
    for (let i = 0; i < ids.length - 1; i++) {
      const aId = ids[i]!;
      const bId = ids[i + 1]!;
      if (aId === draggedId || bId === draggedId) continue;
      const a = layout.spots[aId]!;
      const b = layout.spots[bId]!;
      const cx = Math.round((a.x + GROUP_W + b.x) / 2);
      const cy = Math.round((a.y + b.y) / 2 + 44);
      const idxInWithout = withoutDragged.indexOf(bId);
      slots.push({
        id: `slot:${entry.trackParent}:${entry.track}:gap:${i}`,
        x: cx - Math.round(SLOT_W / 2),
        y: cy - Math.round(SLOT_H / 2),
        w: SLOT_W,
        h: SLOT_H,
        goalId,
        track: entry.track,
        trackParent: entry.trackParent,
        index: idxInWithout >= 0 ? idxInWithout : i + 1,
        isEnd: false,
        valid,
      });
    }

    // End of track slot (aligned with the track's "+ Milestone" button if present, else right of last milestone).
    const lastId = ids[ids.length - 1]!;
    if (lastId !== draggedId) {
      const last = layout.spots[lastId]!;
      const endX = last.x + GROUP_W + 76;
      const endY = last.y + 44;
      slots.push({
        id: `slot:${entry.trackParent}:${entry.track}:end`,
        x: endX,
        y: endY - Math.round(SLOT_H / 2),
        w: 112,
        h: SLOT_H,
        goalId,
        track: entry.track,
        trackParent: entry.trackParent,
        index: withoutDragged.length,
        isEnd: true,
        valid,
      });
    }
  }

  return slots;
}

/** Smooth cubic Bezier path in world coordinates for the live dependency drag preview. */
export function previewCurve(a: Spot, b: Spot): string {
  const dx = b.x - a.x;
  const span = Math.max(40, Math.min(180, Math.round(Math.abs(dx) * 0.45)));
  const c1x = Math.round(a.x + (dx >= 0 ? span : -span));
  const c2x = Math.round(b.x - (dx >= 0 ? span : -span));
  return `M${Math.round(a.x)},${Math.round(a.y)} C${c1x},${Math.round(a.y)} ${c2x},${Math.round(b.y)} ${Math.round(b.x)},${Math.round(b.y)}`;
}
