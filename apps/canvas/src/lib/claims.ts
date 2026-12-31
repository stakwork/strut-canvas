// Claims on Infinite Canvas: graph-native Claim nodes placed anywhere on a
// canvas view, chained Claim -> Claim via PARENT_OF to form reasoning chains,
// and linked Claim -> any object via ABOUT (Initiatives, Milestones, Features,
// Brainstorms, Products, Subsystems). Pure: no React, no client.
import type { Brainstorms } from "./brainstorm";
import type { OpsInput, Plan } from "./plan";
import type { SchematicData } from "./schematic";

export const CLAIM_W = 248;
export const CLAIM_H = 104;

export interface RawClaimRow {
  ref_id: string;
  id: string;
  name: string;
  claim_text: string;
  speaker_name: string | null;
  canvas_board: string | null;
  canvas_x: number | null;
  canvas_y: number | null;
  created_at: number;
  updated_at: number;
}

export interface RawClaimChain {
  from: string;
  to: string;
}

export interface RawClaimLink {
  claim_id: string;
  target_id: string;
  target_type: string;
  target_name: string;
}

export interface RawClaimsResponse {
  claims?: RawClaimRow[];
  chains?: RawClaimChain[];
  links?: RawClaimLink[];
}

export interface ClaimItem {
  id: string;
  claimKey: string;
  name: string;
  text: string;
  speaker: string | null;
  board: string | null;
  x: number | null;
  y: number | null;
  createdAt: number;
  updatedAt: number;
  /** Downstream Claim ids this Claim leads to (Claim -[:PARENT_OF]-> Claim). */
  leadsTo: string[];
  /** Upstream Claim ids leading into this Claim. */
  fromClaims: string[];
  /** Non-Claim objects this Claim is linked to via ABOUT. */
  links: Array<{ targetId: string; targetType: string; targetName: string }>;
}

export interface ClaimsData {
  byId: Record<string, ClaimItem>;
  list: ClaimItem[];
  chains: Array<{ from: string; to: string }>;
  /** Target node ref_id -> Claim ref_ids linked ABOUT that target. */
  byTarget: Record<string, string[]>;
}

export interface CanvasObjectOption {
  id: string;
  kind: "Claim" | "Initiative" | "Milestone" | "Feature" | "Question" | "Option" | "Product" | "Subsystem";
  title: string;
  meta: string;
}

export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function boardKeyForGoal(goalId: string): string {
  return `goal:${goalId}`;
}

export function boardKeyForCompany(): string {
  return "company";
}

export function boardKeyForProduct(productId: string): string {
  return `product:${productId}`;
}

export function boardKeyForSubsystem(subsystemId: string): string {
  return `subsystem:${subsystemId}`;
}

export function boardKeyForBrainstorm(rootQuestionId: string): string {
  return `brainstorm:${rootQuestionId}`;
}

export const EMPTY_CLAIMS: ClaimsData = Object.freeze({
  byId: Object.freeze({}),
  list: Object.freeze([]) as unknown as ClaimItem[],
  chains: Object.freeze([]) as unknown as Array<{ from: string; to: string }>,
  byTarget: Object.freeze({}),
});

export function emptyClaims(): ClaimsData {
  return EMPTY_CLAIMS;
}

export function buildClaims(raw: RawClaimsResponse | null | undefined): ClaimsData {
  const byId: Record<string, ClaimItem> = {};
  const list: ClaimItem[] = [];
  for (const r of raw?.claims ?? []) {
    if (!r?.ref_id || byId[r.ref_id]) continue;
    const text = (r.claim_text || r.name || "").trim();
    const item: ClaimItem = {
      id: r.ref_id,
      claimKey: r.id || r.ref_id,
      name: (r.name || text.slice(0, 120)).trim() || "Untitled claim",
      text: text || "Untitled claim",
      speaker: r.speaker_name?.trim() || null,
      board: r.canvas_board?.trim() || null,
      x: typeof r.canvas_x === "number" && Number.isFinite(r.canvas_x) ? r.canvas_x : null,
      y: typeof r.canvas_y === "number" && Number.isFinite(r.canvas_y) ? r.canvas_y : null,
      createdAt: typeof r.created_at === "number" ? r.created_at : 0,
      updatedAt: typeof r.updated_at === "number" ? r.updated_at : 0,
      leadsTo: [],
      fromClaims: [],
      links: [],
    };
    byId[item.id] = item;
    list.push(item);
  }

  const chains: Array<{ from: string; to: string }> = [];
  const seenChain = new Set<string>();
  for (const c of raw?.chains ?? []) {
    if (!c?.from || !c?.to || c.from === c.to) continue;
    if (!byId[c.from] || !byId[c.to]) continue;
    const k = `${c.from}|${c.to}`;
    if (seenChain.has(k)) continue;
    seenChain.add(k);
    chains.push({ from: c.from, to: c.to });
    byId[c.from]!.leadsTo.push(c.to);
    byId[c.to]!.fromClaims.push(c.from);
  }

  const byTarget: Record<string, string[]> = {};
  const seenLink = new Set<string>();
  for (const l of raw?.links ?? []) {
    if (!l?.claim_id || !l?.target_id || !byId[l.claim_id]) continue;
    const k = `${l.claim_id}|${l.target_id}`;
    if (seenLink.has(k)) continue;
    seenLink.add(k);
    byId[l.claim_id]!.links.push({
      targetId: l.target_id,
      targetType: l.target_type || "Node",
      targetName: l.target_name || "",
    });
    (byTarget[l.target_id] ??= []).push(l.claim_id);
  }

  return { byId, list, chains, byTarget };
}

/** True if adding `fromId -> toId` (Claim chain) would create a self-edge or cycle. */
export function wouldClaimChainCycle(data: ClaimsData, fromId: string, toId: string): boolean {
  if (fromId === toId) return true;
  const seen = new Set<string>([toId]);
  const q: string[] = [toId];
  while (q.length) {
    const cur = q.shift()!;
    for (const next of data.byId[cur]?.leadsTo ?? []) {
      if (next === fromId) return true;
      if (!seen.has(next)) {
        seen.add(next);
        q.push(next);
      }
    }
  }
  return false;
}

export function canReverseClaimChain(data: ClaimsData, fromId: string, toId: string): boolean {
  if (!data.byId[fromId] || !data.byId[toId] || fromId === toId) return false;
  if (data.byId[toId]!.leadsTo.includes(fromId)) return false;
  // Removing fromId -> toId and adding toId -> fromId creates a cycle iff fromId reaches toId via another path.
  const seen = new Set<string>([fromId]);
  const q: string[] = [fromId];
  while (q.length) {
    const cur = q.shift()!;
    for (const next of data.byId[cur]?.leadsTo ?? []) {
      if (cur === fromId && next === toId) continue;
      if (next === toId) return false;
      if (!seen.has(next)) {
        seen.add(next);
        q.push(next);
      }
    }
  }
  return true;
}

/** Return all Claims visible on a given canvas board, with resolved world positions.
 *  Includes Claims explicitly placed on `boardKey` AND any Claim without a board (or linked ABOUT
 *  an object whose box is in `visibleObjectBoxes`) so externally linked Claims also surface cleanly. */
export function placedClaimsForBoard(
  data: ClaimsData,
  boardKey: string,
  visibleObjectBoxes: Record<string, RectBox>,
  fallbackOrigin: { x: number; y: number } = { x: 80, y: 180 },
): Array<{ claim: ClaimItem; x: number; y: number; w: number; h: number }> {
  const included: ClaimItem[] = [];
  const seen = new Set<string>();

  for (const c of data.list) {
    if (c.board === boardKey) {
      included.push(c);
      seen.add(c.id);
    }
  }

  // Also surface Claims without an explicit board that are linked ABOUT an object visible on this board.
  for (const c of data.list) {
    if (seen.has(c.id)) continue;
    if (!c.board && c.links.some((l) => Boolean(visibleObjectBoxes[l.targetId]))) {
      included.push(c);
      seen.add(c.id);
    }
  }

  let autoIdx = 0;
  return included.map((claim) => {
    if (claim.x !== null && claim.y !== null) {
      return { claim, x: claim.x, y: claim.y, w: CLAIM_W, h: CLAIM_H };
    }
    const linkedTarget = claim.links.find((l) => Boolean(visibleObjectBoxes[l.targetId]));
    const box = linkedTarget ? visibleObjectBoxes[linkedTarget.targetId]! : null;
    const idx = autoIdx++;
    const x = box ? Math.round(box.x) : Math.round(fallbackOrigin.x + (idx % 3) * (CLAIM_W + 28));
    const y = box ? Math.round(box.y - CLAIM_H - 36 - idx * 24) : Math.round(fallbackOrigin.y + Math.floor(idx / 3) * (CLAIM_H + 24));
    return { claim, x, y, w: CLAIM_W, h: CLAIM_H };
  });
}

/** Build a smooth directional cubic Bezier curve between two rectangles in world coordinates. */
export function connectBoxes(a: RectBox, b: RectBox): { x1: number; y1: number; x2: number; y2: number; d: string } {
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;

  let x1: number;
  let y1: number;
  let x2: number;
  let y2: number;

  if (Math.abs(dx) >= Math.abs(dy) * 0.65) {
    if (dx >= 0) {
      x1 = Math.round(a.x + a.w);
      y1 = Math.round(acy);
      x2 = Math.round(b.x - 4);
      y2 = Math.round(bcy);
    } else {
      x1 = Math.round(a.x);
      y1 = Math.round(acy);
      x2 = Math.round(b.x + b.w + 4);
      y2 = Math.round(bcy);
    }
    const span = Math.max(42, Math.min(180, Math.round(Math.abs(x2 - x1) * 0.45)));
    const c1x = dx >= 0 ? x1 + span : x1 - span;
    const c2x = dx >= 0 ? x2 - span : x2 + span;
    return { x1, y1, x2, y2, d: `M${x1},${y1} C${c1x},${y1} ${c2x},${y2} ${x2},${y2}` };
  }

  if (dy >= 0) {
    x1 = Math.round(acx);
    y1 = Math.round(a.y + a.h);
    x2 = Math.round(bcx);
    y2 = Math.round(b.y - 4);
  } else {
    x1 = Math.round(acx);
    y1 = Math.round(a.y);
    x2 = Math.round(bcx);
    y2 = Math.round(b.y + b.h + 4);
  }
  const span = Math.max(40, Math.min(160, Math.round(Math.abs(y2 - y1) * 0.45)));
  const c1y = dy >= 0 ? y1 + span : y1 - span;
  const c2y = dy >= 0 ? y2 - span : y2 + span;
  return { x1, y1, x2, y2, d: `M${x1},${y1} C${x1},${c1y} ${x2},${c2y} ${x2},${y2}` };
}

/** Collect all linkable canvas objects across Initiatives, Milestones, Features, Brainstorms, Products, Subsystems, and Claims. */
export function allLinkableObjects(opts: {
  plan?: Plan | null;
  brainstorms?: Brainstorms | null;
  schematic?: SchematicData | null;
  claims?: ClaimsData | null;
  excludeId?: string;
}): CanvasObjectOption[] {
  const out: CanvasObjectOption[] = [];
  const seen = new Set<string>();
  const push = (item: CanvasObjectOption) => {
    if (!item.id || item.id === opts.excludeId || seen.has(item.id)) return;
    seen.add(item.id);
    out.push(item);
  };

  if (opts.claims) {
    for (const c of opts.claims.list) {
      push({ id: c.id, kind: "Claim", title: c.text, meta: "Chain reasoning" });
    }
  }
  if (opts.schematic) {
    for (const p of opts.schematic.products) {
      push({ id: p.id, kind: "Product", title: p.name, meta: `${p.subsystemIds.length} subsystems` });
    }
    for (const s of opts.schematic.subsystems) {
      const parentName =
        s.parentKind === "subsystem" && s.parentId
          ? opts.schematic.subsystemsById[s.parentId]?.name ?? ""
          : s.parentKind === "product" && s.parentId
            ? opts.schematic.productsById[s.parentId]?.name ?? ""
            : "";
      push({ id: s.id, kind: "Subsystem", title: s.name, meta: [s.ref, parentName].filter(Boolean).join(" · ") });
    }
  }
  if (opts.plan) {
    const roleKind = { goal: "Initiative", group: "Milestone", work: "Feature" } as const;
    for (const c of Object.values(opts.plan.cards)) {
      if (c.pencil) continue;
      const parentId = opts.plan.parent[c.id];
      const parentTitle = parentId ? opts.plan.cards[parentId]?.title ?? "" : "";
      push({ id: c.id, kind: roleKind[c.role], title: c.title, meta: parentTitle });
    }
  }
  if (opts.brainstorms) {
    for (const a of Object.values(opts.brainstorms.asks)) {
      if (a.dismissed) continue;
      const aboutTitle = a.about && opts.plan?.cards[a.about] ? opts.plan.cards[a.about]!.title : "";
      push({ id: a.id, kind: "Question", title: a.text, meta: aboutTitle || "Brainstorm" });
    }
  }
  return out;
}

/** Resolve a human-readable title and type for any target node id. */
export function resolveTargetLabel(
  targetId: string,
  fallbackType: string,
  fallbackName: string,
  ctx: { plan?: Plan | null; brainstorms?: Brainstorms | null; schematic?: SchematicData | null; claims?: ClaimsData | null },
): { title: string; type: string } {
  const claim = ctx.claims?.byId[targetId];
  if (claim) return { title: claim.text, type: "Claim" };
  const card = ctx.plan?.cards[targetId];
  if (card) {
    const type = card.role === "goal" ? "Initiative" : card.role === "group" ? "Milestone" : "Feature";
    return { title: card.title, type };
  }
  const prod = ctx.schematic?.productsById[targetId];
  if (prod) return { title: prod.name, type: "Product" };
  const sub = ctx.schematic?.subsystemsById[targetId];
  if (sub) return { title: sub.name, type: "Subsystem" };
  const ask = ctx.brainstorms?.asks[targetId];
  if (ask) return { title: ask.text, type: "Brainstorm" };
  const opt = ctx.brainstorms?.choices[targetId];
  if (opt) return { title: opt.text, type: "Option" };
  return { title: fallbackName || targetId.slice(0, 8), type: fallbackType || "Object" };
}

/** Ops workflow request builders for Claims. */
export function addClaimRequest(opts: {
  text: string;
  board?: string;
  x?: number;
  y?: number;
  parentClaimId?: string;
  aboutId?: string;
}): OpsInput {
  const placement: Record<string, unknown> = {};
  if (opts.board) placement["board"] = opts.board;
  if (typeof opts.x === "number" && Number.isFinite(opts.x)) placement["x"] = Math.round(opts.x);
  if (typeof opts.y === "number" && Number.isFinite(opts.y)) placement["y"] = Math.round(opts.y);
  return {
    op: "add_claim",
    text: opts.text,
    ...(Object.keys(placement).length ? { value: JSON.stringify(placement) } : {}),
    ...(opts.parentClaimId ? { parent: opts.parentClaimId } : {}),
    ...(opts.aboutId ? { about: opts.aboutId } : {}),
  };
}

export function moveClaimRequest(claimId: string, pos: { board?: string; x: number; y: number }): OpsInput {
  return {
    op: "move_claim",
    ref_id: claimId,
    value: JSON.stringify({
      ...(pos.board ? { board: pos.board } : {}),
      x: Math.round(pos.x),
      y: Math.round(pos.y),
    }),
  };
}

export function linkClaimRequest(claimId: string, targetId: string, opts?: { reverse?: boolean }): OpsInput {
  return {
    op: "link_claim",
    ref_id: claimId,
    target: targetId,
    ...(opts?.reverse ? { field: "reverse" } : {}),
  };
}

export function unlinkClaimRequest(claimId: string, targetId: string, opts?: { reverse?: boolean }): OpsInput {
  return {
    op: "unlink_claim",
    ref_id: claimId,
    target: targetId,
    ...(opts?.reverse ? { field: "reverse" } : {}),
  };
}

export function editClaimTextRequest(claimId: string, text: string): OpsInput {
  return {
    op: "edit",
    ref_id: claimId,
    field: "claim_text",
    value: text,
  };
}

/** Optimistically apply a Claim op to the cached ClaimsData so dragging, editing, chaining, and linking feel instant. */
export function patchClaims(data: ClaimsData, input: OpsInput): ClaimsData | null {
  if (input.op === "move_claim" && input.ref_id && input.value) {
    const existing = data.byId[input.ref_id];
    if (!existing) return null;
    try {
      const p = JSON.parse(input.value) as { board?: string; x?: number; y?: number };
      if (typeof p.x !== "number" || typeof p.y !== "number") return null;
      const updated: ClaimItem = {
        ...existing,
        x: Math.round(p.x),
        y: Math.round(p.y),
        ...(p.board ? { board: p.board } : {}),
      };
      const byId = { ...data.byId, [updated.id]: updated };
      return { ...data, byId, list: data.list.map((c) => (c.id === updated.id ? updated : c)) };
    } catch {
      return null;
    }
  }

  if (input.op === "edit" && input.ref_id && input.field === "claim_text" && input.value?.trim()) {
    const existing = data.byId[input.ref_id];
    if (!existing) return null;
    const text = input.value.trim();
    const updated: ClaimItem = { ...existing, text, name: text.slice(0, 120) };
    const byId = { ...data.byId, [updated.id]: updated };
    return { ...data, byId, list: data.list.map((c) => (c.id === updated.id ? updated : c)) };
  }

  if (input.op === "remove" && input.ref_id && data.byId[input.ref_id]) {
    const gone = input.ref_id;
    const byId: Record<string, ClaimItem> = {};
    for (const [id, c] of Object.entries(data.byId)) {
      if (id === gone) continue;
      byId[id] = {
        ...c,
        leadsTo: c.leadsTo.filter((x) => x !== gone),
        fromClaims: c.fromClaims.filter((x) => x !== gone),
      };
    }
    const list = Object.values(byId);
    const chains = data.chains.filter((e) => e.from !== gone && e.to !== gone);
    const byTarget: Record<string, string[]> = {};
    for (const [tid, cids] of Object.entries(data.byTarget)) {
      const next = cids.filter((id) => id !== gone);
      if (next.length) byTarget[tid] = next;
    }
    return { byId, list, chains, byTarget };
  }

  if (input.op === "link_claim" && input.ref_id && input.target) {
    const a = data.byId[input.ref_id];
    if (!a || input.ref_id === input.target) return null;
    const b = data.byId[input.target];
    if (b) {
      const reverse = input.field === "reverse";
      const fromId = reverse ? b.id : a.id;
      const toId = reverse ? a.id : b.id;
      if (data.byId[fromId]!.leadsTo.includes(toId) || wouldClaimChainCycle(data, fromId, toId)) return null;
      const nextFrom: ClaimItem = { ...data.byId[fromId]!, leadsTo: [...data.byId[fromId]!.leadsTo, toId] };
      const nextTo: ClaimItem = { ...data.byId[toId]!, fromClaims: [...data.byId[toId]!.fromClaims, fromId] };
      const byId = { ...data.byId, [fromId]: nextFrom, [toId]: nextTo };
      return {
        ...data,
        byId,
        list: data.list.map((c) => byId[c.id]!),
        chains: [...data.chains, { from: fromId, to: toId }],
      };
    }
    if (a.links.some((l) => l.targetId === input.target)) return null;
    const nextA: ClaimItem = {
      ...a,
      links: [...a.links, { targetId: input.target, targetType: "Object", targetName: "" }],
    };
    const byId = { ...data.byId, [a.id]: nextA };
    const byTarget = { ...data.byTarget, [input.target]: [...(data.byTarget[input.target] ?? []), a.id] };
    return { ...data, byId, list: data.list.map((c) => (c.id === a.id ? nextA : c)), byTarget };
  }

  if (input.op === "unlink_claim" && input.ref_id && input.target) {
    const a = data.byId[input.ref_id];
    if (!a) return null;
    const b = data.byId[input.target];
    if (b) {
      const reverse = input.field === "reverse";
      const hasForward = a.leadsTo.includes(b.id);
      const hasReverse = b.leadsTo.includes(a.id);
      const fromId = reverse ? (hasReverse ? b.id : a.id) : (hasForward ? a.id : b.id);
      const toId = fromId === a.id ? b.id : a.id;
      if (!data.byId[fromId]!.leadsTo.includes(toId)) return null;
      const nextFrom: ClaimItem = { ...data.byId[fromId]!, leadsTo: data.byId[fromId]!.leadsTo.filter((x) => x !== toId) };
      const nextTo: ClaimItem = { ...data.byId[toId]!, fromClaims: data.byId[toId]!.fromClaims.filter((x) => x !== fromId) };
      const byId = { ...data.byId, [fromId]: nextFrom, [toId]: nextTo };
      return {
        ...data,
        byId,
        list: data.list.map((c) => byId[c.id]!),
        chains: data.chains.filter((e) => !(e.from === fromId && e.to === toId)),
      };
    }
    if (!a.links.some((l) => l.targetId === input.target)) return null;
    const nextA: ClaimItem = { ...a, links: a.links.filter((l) => l.targetId !== input.target) };
    const byId = { ...data.byId, [a.id]: nextA };
    const nextTargetList = (data.byTarget[input.target] ?? []).filter((id) => id !== a.id);
    const byTarget = { ...data.byTarget };
    if (nextTargetList.length) byTarget[input.target] = nextTargetList;
    else delete byTarget[input.target];
    return { ...data, byId, list: data.list.map((c) => (c.id === a.id ? nextA : c)), byTarget };
  }

  return null;
}
