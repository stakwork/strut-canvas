// Spatial left-to-right layout for Infinite Canvas brainstorms:
// - `brainstormSpatialLayout`: full-canvas spatial drill-down for ONE single
//   brainstorm (Root Question -> Options -> chained follow-up Questions ->
//   their Options -> far-right Downstream Features / On Map + Outcome Review).
//   Handles direct-option roots, multi-level follow-up chains, topic roots
//   with sub-questions, empty brand-new brainstorms, and inline add cards.
// - Also retains `parentsOf`, `asksUnder`, `asksAbove`, `subtreeBox`, and
//   `thinkTree` helpers for navigation and backward compatibility. Pure.
import { asksIn, brainstormSummary, type Brainstorms } from "./brainstorm";
import type { Plan } from "./plan";

export type TKind = "goal" | "group" | "work" | "ask" | "option";
export type Show = "all" | "open" | "decided";

export interface TNode {
  id: string;
  kind: TKind;
  x: number;
  y: number;
  w: number;
  h: number;
  parent: string | null;
  depth: number;
  /** Its children as drawn (empty when folded or closed). */
  kids: string[];
}
export interface TEdge {
  from: string;
  to: string;
  kind: "plan" | "ask" | "asked" | "option" | "chosen" | "rejected" | "follow";
}
export interface Tally {
  open: number;
  decided: number;
}
export interface ThinkLayout {
  nodes: Record<string, TNode>;
  order: string[];
  edges: TEdge[];
  box: { x0: number; y0: number; x1: number; y1: number } | null;
  tally: Record<string, Tally>;
  all: Tally;
  shownAsks: string[];
  everyAsk: string[];
}

export const TW: Record<TKind, number> = { goal: 264, group: 236, work: 210, ask: 300, option: 320 };
const HGAP = 76;
const VGAP = 16;
const PLAN_GAP = 30;

const lines = (text: string, per: number) => Math.max(1, Math.ceil(text.length / per));

/** How tall a node will draw before it has been measured. */
export function estimate(kind: TKind, text: string, extra = 0): number {
  if (kind === "goal") return 110;
  if (kind === "group") return 88;
  if (kind === "work") return 64;
  if (kind === "ask") return 78 + lines(text, 34) * 21 + extra;
  return 92 + lines(text, 36) * 20 + extra * 17;
}

export interface ThinkOpts {
  folded: ReadonlySet<string>;
  expanded: ReadonlySet<string>;
  show: Show;
  /** Measured heights, by node id. */
  sizes: Readonly<Record<string, number>>;
}

/** Each question's place: the option that leads to it or the question it is under, and each option's question. */
export function parentsOf(b: Brainstorms): Record<string, string> {
  const up: Record<string, string> = {};
  for (const q of Object.values(b.asks)) for (const o of q.options) up[o] ??= q.id;
  for (const q of Object.values(b.asks)) for (const k of q.subs) up[k] ??= q.id;
  for (const o of Object.values(b.choices)) for (const q of o.asks) up[q] ??= o.id;
  return up;
}

/** A question and every question under it: its sub-questions, and the follow-ups its options lead to. */
export function asksUnder(b: Brainstorms, id: string, out: string[] = []): string[] {
  if (!b.asks[id] || out.includes(id)) return out;
  out.push(id);
  for (const k of b.asks[id]!.subs) asksUnder(b, k, out);
  for (const o of b.asks[id]!.options) for (const f of b.choices[o]?.asks ?? []) asksUnder(b, f, out);
  return out;
}

/** The chain of questions above a follow-up, nearest last (the question itself not included). */
export function asksAbove(b: Brainstorms, id: string): string[] {
  const up = parentsOf(b);
  const out: string[] = [];
  let at = up[id];
  const seen = new Set<string>([id]);
  while (at && !seen.has(at)) {
    seen.add(at);
    if (b.asks[at]) out.unshift(at);
    at = up[at];
  }
  return out;
}

export function thinkTree(plan: Plan, b: Brainstorms, goal: string, o: ThinkOpts): ThinkLayout {
  const roots = asksIn(plan, b, goal);
  const keep = (id: string) => o.show === "all" || (o.show === "open" ? b.asks[id]!.open : !b.asks[id]!.open);
  const about: Record<string, string[]> = {};
  for (const id of roots) if (keep(id)) (about[b.asks[id]!.about!] ??= []).push(id);

  const tally: Record<string, Tally> = {};
  const all: Tally = { open: 0, decided: 0 };
  for (const id of roots) {
    const q = b.asks[id]!;
    const k = q.open ? "open" : "decided";
    all[k]++;
    let at: string | undefined = q.about!;
    while (at) {
      (tally[at] ??= { open: 0, decided: 0 })[k]++;
      if (at === goal) break;
      at = plan.parent[at];
    }
  }

  const live = (id: string) => !!plan.cards[id] && !plan.cards[id]!.pencil;
  const features = (under: string) => (plan.kids[under] ?? []).filter((k) => live(k) && plan.cards[k]!.role === "work" && (about[k]?.length ?? 0) > 0);
  const kidsOf = (id: string, kind: TKind): Array<[string, TKind]> => {
    if (kind === "goal") {
      const groups = (plan.kids[id] ?? []).filter((k) => live(k) && plan.cards[k]!.role === "group");
      return [...(about[id] ?? []).map((q) => [q, "ask"] as [string, TKind]), ...groups.map((g) => [g, "group"] as [string, TKind]), ...features(id).map((f) => [f, "work"] as [string, TKind])];
    }
    if (kind === "group" || kind === "work") {
      if (o.folded.has(id)) return [];
      return [...(about[id] ?? []).map((q) => [q, "ask"] as [string, TKind]), ...features(id).map((f) => [f, "work"] as [string, TKind])];
    }
    if (kind === "ask") {
      if (!o.expanded.has(id)) return [];
      const q = b.asks[id]!;
      return [...q.options.filter((c) => b.choices[c]).map((c) => [c, "option"] as [string, TKind]), ...q.subs.filter((k) => b.asks[k]).map((k) => [k, "ask"] as [string, TKind])];
    }
    return (b.choices[id]?.asks ?? []).filter((q) => b.asks[q]).map((q) => [q, "ask"] as [string, TKind]);
  };
  const textOf = (id: string, kind: TKind) => (kind === "ask" ? b.asks[id]!.text : kind === "option" ? b.choices[id]!.text : plan.cards[id]?.title ?? "");
  const extraOf = (id: string, kind: TKind) => {
    if (kind === "ask") {
      const q = b.asks[id]!;
      const chosen = q.options.map((c) => b.choices[c]).find((c) => c?.state === "chosen");
      return (chosen ? 26 + lines(chosen.text, 40) * 17 : 0) + (o.expanded.has(id) ? 44 : 0);
    }
    return kind === "option" ? 3 : 0;
  };

  const nodes: Record<string, TNode> = {};
  const order: string[] = [];
  const edges: TEdge[] = [];
  const shownAsks: string[] = [];
  const place = (id: string, kind: TKind, x: number, y: number, depth: number, parent: string | null): number => {
    if (nodes[id]) return y - VGAP;
    const w = TW[kind];
    const h = o.sizes[id] ?? estimate(kind, textOf(id, kind), extraOf(id, kind));
    const node: TNode = { id, kind, x, y, w, h, parent, depth, kids: [] };
    nodes[id] = node;
    order.push(id);
    if (kind === "ask") shownAsks.push(id);
    let cy = y;
    let bottom = y + h;
    const kids = kidsOf(id, kind);
    kids.forEach(([k, kk], i) => {
      if (nodes[k]) return;
      const gap = i === 0 ? 0 : kk === "group" || kk === "work" ? PLAN_GAP : VGAP;
      cy += gap;
      const end = place(k, kk, x + w + HGAP, cy, depth + 1, id);
      node.kids.push(k);
      edges.push({ from: id, to: k, kind: edgeKind(b, id, kind, k, kk) });
      cy = end;
      bottom = Math.max(bottom, end);
    });
    return bottom;
  };
  place(goal, "goal", 0, 0, 0, null);

  const list = Object.values(nodes);
  const box = list.length ? { x0: Math.min(...list.map((n) => n.x)), y0: Math.min(...list.map((n) => n.y)), x1: Math.max(...list.map((n) => n.x + n.w)), y1: Math.max(...list.map((n) => n.y + n.h)) } : null;
  const everyAsk: string[] = [];
  for (const list of Object.values(about)) for (const id of list) asksUnder(b, id, everyAsk);
  return { nodes, order, edges, box, tally, all, shownAsks, everyAsk };
}

function edgeKind(b: Brainstorms, _from: string, fromKind: TKind, to: string, toKind: TKind): TEdge["kind"] {
  if (toKind === "option") {
    const s = b.choices[to]!.state;
    return s === "chosen" ? "chosen" : s === "rejected" ? "rejected" : "option";
  }
  if (toKind === "ask") return fromKind === "option" ? "follow" : b.asks[to]!.open ? "ask" : "asked";
  return "plan";
}

/** The box a node and everything drawn under it fill. */
export function subtreeBox(t: ThinkLayout, id: string) {
  const n = t.nodes[id];
  if (!n) return null;
  let x0 = n.x, y0 = n.y, x1 = n.x + n.w, y1 = n.y + n.h;
  const walk = (k: string) => {
    const m = t.nodes[k]!;
    x0 = Math.min(x0, m.x);
    y0 = Math.min(y0, m.y);
    x1 = Math.max(x1, m.x + m.w);
    y1 = Math.max(y1, m.y + m.h);
    m.kids.forEach(walk);
  };
  n.kids.forEach(walk);
  return { x0, y0, x1, y1 };
}

/* ============================================================================
   Single-Brainstorm Full-Canvas Spatial Layout (Left-to-Right Drill-Down)
   ============================================================================ */

export type SpatialNodeKind = "ask" | "option" | "inline-option" | "inline-follow" | "brainstorming" | "downstream" | "outcome";

export interface SpatialNode {
  id: string;
  /** Underlying graph ref_id when a multi-parent option appears under more than one question. */
  refId?: string;
  kind: SpatialNodeKind;
  x: number;
  y: number;
  w: number;
  h: number;
  col: number;
  /** Decision number (1, 2, ...) for ask cards. */
  stepNum?: number;
  /** Topic root card (holds sub-questions rather than direct options). */
  isTopic?: boolean;
  /** Parent ask or option id for inline add nodes. */
  parentId?: string;
  /** For options with follow-ups: whether this option's branch is expanded right now. */
  branchShown?: boolean;
  /** Whether this node sits along the chosen (or currently previewed) path. */
  onPath?: boolean;
}

export interface SpatialEdge {
  id: string;
  from: string;
  to: string;
  kind: "chosen" | "open" | "rejected" | "follow-chosen" | "follow-open" | "downstream-done" | "downstream-open";
  d: string;
}

export interface CandidateFeature {
  title: string;
  optionId: string;
  step: number;
  depsIdx: number[];
}

export interface PathTrace {
  decisions: string[];
  chosenOptions: string[];
  terminalOptionIds: string[];
  allChosen: boolean;
  anyChosen: boolean;
  openCount: number;
  dismissed: boolean;
  candidateFeatures: CandidateFeature[];
  producedCards: string[];
}

export interface SpatialOpts {
  /** For open questions where multiple options lead to follow-ups, which option is previewed. */
  previewByAsk: Readonly<Record<string, string>>;
  /** Measured DOM heights by spatial node id. */
  sizes: Readonly<Record<string, number>>;
  /** Question id currently showing an inline "+ Option" composer card. */
  addingOptionFor: string | null;
  /** Option id currently showing an inline "+ Follow-up" composer card. */
  addingFollowFor: string | null;
  /** Question ids where Jamie is actively brainstorming options right now. */
  brainstormingFor?: ReadonlySet<string>;
}

export interface SpatialLayout {
  rootId: string;
  nodes: Record<string, SpatialNode>;
  order: string[];
  edges: SpatialEdge[];
  trace: PathTrace;
  box: { x0: number; y0: number; x1: number; y1: number } | null;
}

export const SPATIAL_DOWNSTREAM_ID = "__downstream";
export const SPATIAL_OUTCOME_ID = "__outcome";
export const SPATIAL_ASK_W = 276;
export const SPATIAL_OPT_W = 308;
export const SPATIAL_OUT_W = 316;
const SPATIAL_COL_GAP = 64;
const SPATIAL_ROW_GAP = 14;
const SPATIAL_SUB_GAP = 26;

/** Smooth rounded outline elbow matching ThinkTree's calm geometry. */
export function elbowPath(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): string {
  const x1 = a.x + a.w;
  const y1 = Math.round(a.y + Math.min(a.h / 2, 34));
  const x2 = b.x;
  const y2 = Math.round(b.y + Math.min(b.h / 2, 34));
  const mid = Math.round(x1 + Math.min(30, (x2 - x1) / 2));
  const r = Math.min(10, Math.abs(y2 - y1) / 2);
  if (r < 1) return `M${x1},${y1} H${x2}`;
  const s = y2 > y1 ? 1 : -1;
  return `M${x1},${y1} H${mid - r} Q${mid},${y1} ${mid},${y1 + s * r} V${y2 - s * r} Q${mid},${y2} ${mid + r},${y2} H${x2}`;
}

function estSpatialH(kind: SpatialNodeKind, text: string, extra = 0): number {
  if (kind === "ask") return 112 + lines(text, 28) * 20 + extra;
  if (kind === "option") return 134 + lines(text, 30) * 19 + extra * 18;
  if (kind === "inline-option") return 174;
  if (kind === "inline-follow") return 146;
  if (kind === "brainstorming") return 98;
  if (kind === "outcome") return 172;
  return 240 + extra * 34;
}

/** Order options for a question: chosen option first, then active options, then minimized options at the bottom. */
function orderedOptions(b: Brainstorms, qId: string): string[] {
  const q = b.asks[qId];
  if (!q) return [];
  const opts = q.options.filter((oid) => !!b.choices[oid]);
  const chosen: string[] = [];
  const active: string[] = [];
  const minimized: string[] = [];
  for (const oid of opts) {
    const c = b.choices[oid]!;
    if (c.state === "chosen") chosen.push(oid);
    else if (c.minimized) minimized.push(oid);
    else active.push(oid);
  }
  return [...chosen, ...active, ...minimized];
}

/** Pick which option of a question expands its follow-up branch rightwards. */
function expandedOptionFor(b: Brainstorms, qId: string, opts: SpatialOpts): string | null {
  const q = b.asks[qId];
  if (!q) return null;
  const all = q.options.filter((oid) => !!b.choices[oid]);
  if (!all.length) return null;
  // Prefer active (non-minimized) options unless every option is minimized.
  const active = all.filter((oid) => !b.choices[oid]!.minimized);
  const list = active.length ? active : all;
  // If user clicked "+ Follow-up" on one of these options, expand that option right away.
  if (opts.addingFollowFor && all.includes(opts.addingFollowFor)) return opts.addingFollowFor;
  // If one option is chosen, its branch is authoritative.
  const chosen = all.find((oid) => b.choices[oid]!.state === "chosen");
  if (chosen) return chosen;
  // Otherwise use preview selection, or recommended option with follow-ups, or first option with follow-ups.
  const preview = opts.previewByAsk[qId];
  if (preview && list.includes(preview) && (b.choices[preview]!.asks.length > 0 || opts.addingFollowFor === preview)) {
    return preview;
  }
  const recWithFollow = list.find((oid) => b.choices[oid]!.recommended && b.choices[oid]!.asks.length > 0);
  if (recWithFollow) return recWithFollow;
  const firstWithFollow = list.find((oid) => b.choices[oid]!.asks.length > 0);
  if (firstWithFollow) return firstWithFollow;
  // For candidate preview (makes): prefer preview, recommended, or first.
  if (preview && list.includes(preview)) return preview;
  return list.find((oid) => b.choices[oid]!.recommended) ?? list[0]!;
}

/** Compute the full-canvas left-to-right spatial layout for ONE root brainstorm. */
export function brainstormSpatialLayout(
  plan: Plan,
  b: Brainstorms,
  rootId: string,
  opts: SpatialOpts,
): SpatialLayout {
  const emptyOut: SpatialLayout = {
    rootId,
    nodes: {},
    order: [],
    edges: [],
    trace: {
      decisions: [],
      chosenOptions: [],
      terminalOptionIds: [],
      allChosen: false,
      anyChosen: false,
      openCount: 0,
      dismissed: false,
      candidateFeatures: [],
      producedCards: [],
    },
    box: null,
  };
  const root = b.asks[rootId];
  if (!root) return emptyOut;

  const nodes: Record<string, SpatialNode> = {};
  const order: string[] = [];
  const edges: SpatialEdge[] = [];
  const decisions: string[] = [];
  const chosenOptions: string[] = [];
  const terminalOptionIds: string[] = [];
  const candidateFeatures: CandidateFeature[] = [];
  const seenMakes = new Set<string>();
  const visited = new Set<string>();
  let decisionCounter = 0;

  const addNode = (node: SpatialNode) => {
    nodes[node.id] = node;
    order.push(node.id);
    return node;
  };

  const pushMakes = (optId: string) => {
    const ch = b.choices[optId];
    if (!ch) return;
    for (const rawTitle of ch.makes) {
      const title = rawTitle.trim();
      const key = title.toLowerCase();
      if (!title || seenMakes.has(key)) continue;
      seenMakes.add(key);
      const idx = candidateFeatures.length;
      candidateFeatures.push({
        title,
        optionId: optId,
        step: idx === 0 ? 1 : 2,
        depsIdx: idx === 0 ? [] : [0],
      });
    }
  };

  /** Place a question and its options (and follow-ups / sub-questions) recursively left-to-right.
   *  Returns the bottom y coordinate claimed by the subtree. */
  const placeQuestion = (qId: string, x: number, y: number, col: number, onPath: boolean): number => {
    if (visited.has(qId) || !b.asks[qId]) return y;
    visited.add(qId);
    const q = b.asks[qId]!;
    const isTopic = q.options.length === 0 && q.subs.length > 0;
    const stepNum = isTopic ? undefined : ++decisionCounter;
    if (q.dismissed) {
      const qH = opts.sizes[qId] ?? (64 + lines(q.text, 30) * 18);
      addNode({
        id: qId,
        kind: "ask",
        x,
        y,
        w: SPATIAL_ASK_W,
        h: qH,
        col,
        stepNum,
        isTopic,
        onPath: false,
      });
      return y + qH;
    }
    const chosenOptId = q.options.find((oid) => b.choices[oid]?.state === "chosen") ?? null;
    if (!isTopic && onPath) {
      decisions.push(qId);
      if (chosenOptId) chosenOptions.push(chosenOptId);
    }

    const qH = opts.sizes[qId] ?? estSpatialH("ask", q.text, chosenOptId ? 34 : 0);
    const qNode = addNode({
      id: qId,
      kind: "ask",
      x,
      y,
      w: SPATIAL_ASK_W,
      h: qH,
      col,
      stepNum,
      isTopic,
      onPath,
    });

    let bottom = y + qH;
    const childX = x + SPATIAL_ASK_W + SPATIAL_COL_GAP;

    if (isTopic) {
      // Topic root: lay out its sub-questions stacked cleanly in the next column (active before dismissed).
      const orderedSubs = [
        ...q.subs.filter((sqId) => b.asks[sqId] && !b.asks[sqId]!.dismissed),
        ...q.subs.filter((sqId) => b.asks[sqId] && b.asks[sqId]!.dismissed),
      ];
      let subY = y;
      orderedSubs.forEach((sqId, idx) => {
        if (idx > 0) subY += SPATIAL_SUB_GAP;
        const sqEnd = placeQuestion(sqId, childX, subY, col + 1, onPath);
        const sqNode = nodes[sqId];
        if (sqNode) {
          const sq = b.asks[sqId]!;
          const sqSummary = brainstormSummary(b, sqId);
          edges.push({
            id: `${qId}->${sqId}`,
            from: qId,
            to: sqId,
            kind: sq.dismissed ? "rejected" : sqSummary.open ? "open" : "chosen",
            d: elbowPath(qNode, sqNode),
          });
        }
        subY = sqEnd;
        bottom = Math.max(bottom, sqEnd);
      });
      if (opts.brainstormingFor?.has(qId)) {
        const bsId = `__brainstorming_${qId}`;
        const by = q.subs.length ? subY + SPATIAL_ROW_GAP : y;
        const bh = opts.sizes[bsId] ?? estSpatialH("brainstorming", "");
        const bsNode = addNode({ id: bsId, kind: "brainstorming", x: childX, y: by, w: SPATIAL_OPT_W, h: bh, col: col + 1, parentId: qId });
        edges.push({ id: `${qId}->${bsId}`, from: qId, to: bsId, kind: "open", d: elbowPath(qNode, bsNode) });
        subY = by + bh;
        bottom = Math.max(bottom, subY);
      }
      if (opts.addingOptionFor === qId) {
        const inlineId = `__add_opt_${qId}`;
        const iy = q.subs.length || opts.brainstormingFor?.has(qId) ? subY + SPATIAL_ROW_GAP : y;
        const ih = opts.sizes[inlineId] ?? estSpatialH("inline-option", "");
        const inNode = addNode({ id: inlineId, kind: "inline-option", x: childX, y: iy, w: SPATIAL_OPT_W, h: ih, col: col + 1, parentId: qId });
        edges.push({ id: `${qId}->${inlineId}`, from: qId, to: inlineId, kind: "open", d: elbowPath(qNode, inNode) });
        bottom = Math.max(bottom, iy + ih);
      }
      return bottom;
    }

    // Standard decision question: options stacked vertically in `childX`.
    const optList = orderedOptions(b, qId);
    const expandedOptId = expandedOptionFor(b, qId, opts);
    let optY = y;

    // Track follow-up subtrees so if a question's option spawns follow-ups taller than the option column,
    // the returned bottom respects both columns (critical for topic roots with multiple sub-questions!).
    const followBlocks: Array<{ optId: string; optNode: SpatialNode; followIds: string[]; showInlineFollow: boolean }> = [];

    optList.forEach((oid, idx) => {
      const ch = b.choices[oid]!;
      const nodeKey = nodes[oid] ? `${qId}::${oid}` : oid;
      const extraLines = ch.effects.length + (ch.ratings ? 1 : 0) + (ch.said ? 1 : 0);
      const estH = ch.minimized ? 56 + lines(ch.text, 30) * 18 : estSpatialH("option", ch.text, extraLines);
      const oH = opts.sizes[nodeKey] ?? opts.sizes[oid] ?? estH;
      const isExpanded = !ch.minimized && oid === expandedOptId;
      const isChosen = ch.state === "chosen";
      const isRejected = ch.minimized || (!q.open && !isChosen);
      const hasFollow = ch.asks.filter((fq) => !!b.asks[fq]).length > 0;
      const showInlineFollow = opts.addingFollowFor === oid;
      const oNode = addNode({
        id: nodeKey,
        refId: oid,
        kind: "option",
        x: childX,
        y: optY,
        w: SPATIAL_OPT_W,
        h: oH,
        col: col + 1,
        branchShown: isExpanded && (hasFollow || showInlineFollow),
        onPath: onPath && (isChosen || (!chosenOptId && isExpanded)),
      });
      edges.push({
        id: `${qId}->${nodeKey}`,
        from: qId,
        to: nodeKey,
        kind: isChosen ? "chosen" : isRejected ? "rejected" : "open",
        d: elbowPath(qNode, oNode),
      });
      if (isExpanded && (hasFollow || showInlineFollow)) {
        const followIds = ch.asks.filter((fq) => !!b.asks[fq]);
        const activeFollowIds = followIds.filter((fq) => !b.asks[fq]!.dismissed);
        followBlocks.push({
          optId: oid,
          optNode: oNode,
          followIds: [...activeFollowIds, ...followIds.filter((fq) => b.asks[fq]!.dismissed)],
          showInlineFollow,
        });
        if (onPath && activeFollowIds.length === 0 && !showInlineFollow) {
          terminalOptionIds.push(nodeKey);
          pushMakes(oid);
        }
      } else if (onPath && isExpanded && !hasFollow) {
        terminalOptionIds.push(nodeKey);
        pushMakes(oid);
      }
      optY += oH + (idx < optList.length - 1 ? SPATIAL_ROW_GAP : 0);
    });

    if (opts.brainstormingFor?.has(qId)) {
      const bsId = `__brainstorming_${qId}`;
      const by = optList.length > 0 ? optY + SPATIAL_ROW_GAP : y;
      const bh = opts.sizes[bsId] ?? estSpatialH("brainstorming", "");
      const bsNode = addNode({ id: bsId, kind: "brainstorming", x: childX, y: by, w: SPATIAL_OPT_W, h: bh, col: col + 1, parentId: qId });
      edges.push({ id: `${qId}->${bsId}`, from: qId, to: bsId, kind: "open", d: elbowPath(qNode, bsNode) });
      optY = by + bh;
    }

    if (opts.addingOptionFor === qId) {
      const inlineId = `__add_opt_${qId}`;
      const iy = optList.length > 0 || opts.brainstormingFor?.has(qId) ? optY + SPATIAL_ROW_GAP : y;
      const ih = opts.sizes[inlineId] ?? estSpatialH("inline-option", "");
      const inNode = addNode({ id: inlineId, kind: "inline-option", x: childX, y: iy, w: SPATIAL_OPT_W, h: ih, col: col + 1, parentId: qId });
      edges.push({ id: `${qId}->${inlineId}`, from: qId, to: inlineId, kind: "open", d: elbowPath(qNode, inNode) });
      optY = iy + ih;
    }

    bottom = Math.max(bottom, optY);

    // Place follow-up question(s) for the expanded option rightwards.
    const followX = childX + SPATIAL_OPT_W + SPATIAL_COL_GAP;
    for (const fb of followBlocks) {
      const ch = b.choices[fb.optId]!;
      const isChosenBranch = ch.state === "chosen";
      let fy = fb.optNode.y;
      fb.followIds.forEach((fqId, fIdx) => {
        if (fIdx > 0) fy += SPATIAL_SUB_GAP;
        const fEnd = placeQuestion(fqId, followX, fy, col + 2, onPath);
        const fqNode = nodes[fqId];
        if (fqNode) {
          const fq = b.asks[fqId];
          edges.push({
            id: `${fb.optId}->${fqId}`,
            from: fb.optId,
            to: fqId,
            kind: fq?.dismissed ? "rejected" : isChosenBranch ? "follow-chosen" : "follow-open",
            d: elbowPath(fb.optNode, fqNode),
          });
        }
        fy = fEnd;
        bottom = Math.max(bottom, fEnd);
      });
      if (fb.showInlineFollow) {
        const inFId = `__add_follow_${fb.optId}`;
        const iy = fb.followIds.length ? fy + SPATIAL_ROW_GAP : fb.optNode.y;
        const ih = opts.sizes[inFId] ?? estSpatialH("inline-follow", "");
        const inFNode = addNode({ id: inFId, kind: "inline-follow", x: followX, y: iy, w: SPATIAL_ASK_W, h: ih, col: col + 2, parentId: fb.optId });
        edges.push({
          id: `${fb.optId}->${inFId}`,
          from: fb.optId,
          to: inFId,
          kind: isChosenBranch ? "follow-chosen" : "follow-open",
          d: elbowPath(fb.optNode, inFNode),
        });
        bottom = Math.max(bottom, iy + ih);
      }
    }

    // Any sub-questions sitting directly beside options on a mixed question.
    if (q.subs.length > 0) {
      let subY = bottom + SPATIAL_SUB_GAP;
      for (const sqId of q.subs) {
        if (!b.asks[sqId] || visited.has(sqId)) continue;
        const sqEnd = placeQuestion(sqId, childX, subY, col + 1, onPath);
        const sqNode = nodes[sqId];
        if (sqNode) {
          edges.push({
            id: `${qId}->${sqId}`,
            from: qId,
            to: sqId,
            kind: brainstormSummary(b, sqId).open ? "open" : "chosen",
            d: elbowPath(qNode, sqNode),
          });
        }
        subY = sqEnd + SPATIAL_SUB_GAP;
        bottom = Math.max(bottom, sqEnd);
      }
    }

    return bottom;
  };

  placeQuestion(rootId, 0, 0, 0, true);

  // Far-right column: Downstream features / On Map card + compact Outcome Review card.
  const producedCards = root.produced.filter((cid) => !!plan.cards[cid] && !plan.cards[cid]!.pencil);
  const openCount = root.dismissed
    ? 0
    : decisions.filter((dId) => {
        const q = b.asks[dId];
        return !q || q.open || !q.options.some((o) => b.choices[o]?.state === "chosen");
      }).length;
  const allChosen = !root.dismissed && decisions.length > 0 && openCount === 0;
  const anyChosen = !root.dismissed && chosenOptions.length > 0;
  // Show the feature-creation / created-features card only once every open question has a chosen option,
  // or when feature cards (or an outcome review) have already been created from this brainstorm.
  const showDownstream = allChosen || producedCards.length > 0 || !!root.outcome || !!root.outcomeNote;

  if (showDownstream) {
    const existingNodes = Object.values(nodes);
    const maxRight = existingNodes.length ? Math.max(...existingNodes.map((n) => n.x + n.w)) : SPATIAL_ASK_W;
    const outX = maxRight + SPATIAL_COL_GAP;
    const maxCol = existingNodes.length ? Math.max(...existingNodes.map((n) => n.col)) + 1 : 1;

    // Keep Downstream card top-aligned at y = 0 (like the approved prototype) so it is always immediately visible.
    const outY = 0;
    const itemCount = producedCards.length || candidateFeatures.length;
    const downH = opts.sizes[SPATIAL_DOWNSTREAM_ID] ?? estSpatialH("downstream", "", itemCount);
    const downNode = addNode({
      id: SPATIAL_DOWNSTREAM_ID,
      kind: "downstream",
      x: outX,
      y: outY,
      w: SPATIAL_OUT_W,
      h: downH,
      col: maxCol,
      onPath: allChosen,
    });

    // Connect terminal options (or root if empty) to Downstream card.
    const sources = terminalOptionIds.filter((id) => !!nodes[id]);
    if (sources.length) {
      for (const sid of sources) {
        const sNode = nodes[sid]!;
        const optRef = sNode.refId ?? sid;
        const isChosen = b.choices[optRef]?.state === "chosen";
        edges.push({
          id: `${sid}->${SPATIAL_DOWNSTREAM_ID}`,
          from: sid,
          to: SPATIAL_DOWNSTREAM_ID,
          kind: isChosen && (allChosen || producedCards.length > 0) ? "downstream-done" : "downstream-open",
          d: elbowPath(sNode, downNode),
        });
      }
    } else if (nodes[rootId]) {
      edges.push({
        id: `${rootId}->${SPATIAL_DOWNSTREAM_ID}`,
        from: rootId,
        to: SPATIAL_DOWNSTREAM_ID,
        kind: root.dismissed ? "rejected" : "downstream-open",
        d: elbowPath(nodes[rootId]!, downNode),
      });
    }

    // Show compact Outcome Review card under Downstream whenever decided, merged, or already carrying an outcome.
    if (allChosen || !root.open || producedCards.length > 0 || root.outcome || root.outcomeNote) {
      const outcomeY = outY + downH + 16;
      const outcomeH = opts.sizes[SPATIAL_OUTCOME_ID] ?? estSpatialH("outcome", "");
      addNode({
        id: SPATIAL_OUTCOME_ID,
        kind: "outcome",
        x: outX,
        y: outcomeY,
        w: SPATIAL_OUT_W,
        h: outcomeH,
        col: maxCol,
      });
    }
  }

  const allPlaced = Object.values(nodes);
  const box = allPlaced.length
    ? {
        x0: Math.min(...allPlaced.map((n) => n.x)),
        y0: Math.min(...allPlaced.map((n) => n.y)),
        x1: Math.max(...allPlaced.map((n) => n.x + n.w)),
        y1: Math.max(...allPlaced.map((n) => n.y + n.h)),
      }
    : null;

  return {
    rootId,
    nodes,
    order,
    edges,
    trace: {
      decisions,
      chosenOptions,
      terminalOptionIds,
      allChosen,
      anyChosen,
      openCount,
      dismissed: root.dismissed,
      candidateFeatures,
      producedCards,
    },
    box,
  };
}
