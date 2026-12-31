// Where the map puts each card. Positions are computed from the plan, never
// stored: the home map rings the goals round the centre (those in progress
// nearest), and a goal's own map is a road running left to right through
// its groups in order (by `sequence`), each with a plot of its work beside it,
// and inline collapsed brainstorm pills anchored beside their cards/plots with
// curved lineage arcs to the features and milestones they produced.
// Milestones with feature dependencies or explicit feature sequence lay their
// work out as a left-to-right mini-roadmap DAG inside the plot, spacing
// milestones dynamically along the road so wider plots never overlap.
// Pure.
import { asksIn, brainstormSummary, type AnchorHint, type Brainstorms } from "./brainstorm";
import type { CardArtifact } from "./artifacts";
import { actionRequiredOf, isCompletionMilestone, milestoneTrack, milestoneTrackParent, type Plan, type State } from "./plan";

export interface Spot {
  x: number;
  y: number;
  /** Optional explicit width/height for variable-sized tiles (e.g. mini-road tiles). */
  w?: number;
  h?: number;
}
export interface TrackEdgeLabel {
  id: string;
  /** Displayed label text (empty track renders as "Name track" placeholder in UI when untitled). */
  text: string;
  /** World center point over the branching edge. */
  x: number;
  y: number;
  /** Initiative id. */
  goalId: string;
  /** Parent milestone id, or "" if branching directly from the initiative. */
  parentId: string;
  /** Stored track name on the milestones of this track. */
  track: string;
  /** First milestone id in this track. */
  firstMilestoneId: string;
}
export interface TrackAddSpot extends Spot {
  id: string;
  w: number;
  h: number;
  track: string;
  parentId: string;
}
export interface Road {
  a: Spot;
  b: Spot;
  /** The state of the card the road leads to; "stem" joins a group to its plot. */
  kind: State | "stem";
  /** Optional custom SVG path `d` (used for smooth curved parallel-track branches). */
  d?: string;
}
export interface Plot extends Spot {
  w: number;
  h: number;
  state: "done" | "prog" | "idle" | "block";
  /** True when the plot is laid out as a left-to-right mini-roadmap DAG. */
  miniRoad?: boolean;
  /** The group (milestone) or goal this plot belongs to. */
  groupId?: string;
}
export interface StageLabel {
  x: number;
  y: number;
  w: number;
  text: string;
  /** Milestone / group this stage belongs to, for drag-and-drop sequence zones. */
  groupId?: string;
  /** 1-based step number for this column. */
  step?: number;
  plotY?: number;
  plotH?: number;
}
export interface DepArc {
  id: string;
  /** Prerequisite feature id (arrow starts here). */
  from: string;
  /** Dependent feature id (arrow points here). */
  to: string;
  a: Spot;
  b: Spot;
  /** SVG path `d` in world coordinates. */
  d: string;
  /** True when prerequisite and dependent belong to different milestones. */
  cross: boolean;
  /** Visual state derived from the prerequisite feature's state. */
  kind: State;
}
export interface BrainstormPillSpot {
  /** Root Question id. */
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Effective anchor card id on the map (initiative or milestone). */
  anchorId: string;
  side: "left-of-plot" | "under-gate" | "above-ms" | "below-ms" | "above-plot" | "below-plot";
}
export interface BrainstormOverflowSpot {
  anchorId: string;
  /** Root Question ids folded into this "+N more" chip. */
  ids: string[];
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface LineageArc {
  id: string;
  /** Root Question id. */
  brainstormId: string;
  /** Produced Feature/Milestone id, or anchor card id. */
  targetId: string;
  kind: "produced" | "anchor";
  tone: "done" | "open";
  a: Spot;
  b: Spot;
  d: string;
}
export interface ArtifactPillSpot {
  anchorId: string;
  artifact: CardArtifact;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface ArtifactOverflowSpot {
  anchorId: string;
  /** Curated artifacts folded into this "+N more" chip. */
  artifacts: CardArtifact[];
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Ring {
  rx: number;
  ry: number;
}
export interface MapLayout {
  /** Top-left of every card the map shows. A card with no spot is not drawn. */
  spots: Record<string, Spot>;
  roads: Road[];
  plots: Plot[];
  rings: Ring[];
  /** Goals with nothing under them, drawn faint at the edge of the home map. */
  faded: string[];
  /** Small headings on the desk. */
  labels: Array<Spot & { text: string }>;
  /** Stage column headings inside mini-road milestone plots. */
  stageLabels: StageLabel[];
  /** Directional dependency arrows between features (prerequisite -> dependent). */
  depArcs: DepArc[];
  /** Collapsed inline brainstorm pills anchored beside their card or plot. */
  brainstormPills: BrainstormPillSpot[];
  /** Compact "+N more" overflow chips when one card holds more than MAX_PILLS_PER_ANCHOR brainstorms. */
  overflowPills: BrainstormOverflowSpot[];
  /** Curved lineage arcs from brainstorm pills to produced features/milestones (or anchor targets). */
  lineageArcs: LineageArc[];
  /** Compact deliverable pills tucked beside their Initiative or Milestone card. */
  artifactPills: ArtifactPillSpot[];
  /** Compact "+N more" overflow chips when an Initiative or Milestone holds more than MAX_ARTIFACT_PILLS_PER_ANCHOR deliverables. */
  artifactOverflowPills: ArtifactOverflowSpot[];
  /** Track name labels placed over branching edges from parent milestones. */
  trackLabels: TrackEdgeLabel[];
  /** Per-track "+ Milestone" buttons at the end of parallel milestone tracks. */
  trackAddSpots: TrackAddSpot[];
}

/** A goal or group card's width, a work tile's size, and the minimum road span between two groups. */
export const CARD_W = 264;
export const GROUP_W = 224;
export const COMPLETION_W = 244;
export const TILE_W = 176;
export const TILE_H = 58;
export const MINI_TILE_W = 188;
export const MINI_TILE_H = 68;
export const MINI_COL_GAP = 46;
export const MINI_ROW_GAP = 10;
export const SPAN = 430;
export const PILL_W = 228;
export const PILL_H = 48;
export const PILL_GAP = 8;
export const OVERFLOW_PILL_H = 30;
export const MAX_PILLS_PER_ANCHOR = 3;
export const ART_PILL_W = 212;
export const ART_PILL_H = 30;
export const ART_PILL_GAP = 6;
export const ART_OVERFLOW_H = 26;
export const MAX_ARTIFACT_PILLS_PER_ANCHOR = 2;
const GAP = 8;
const PLOT_GAP = 56;
const MINI_PAD_X = 18;
const MINI_PAD_TOP = 30;
const MINI_PAD_BOTTOM = 16;

const empty = (): MapLayout => ({
  spots: {},
  roads: [],
  plots: [],
  rings: [],
  faded: [],
  labels: [],
  stageLabels: [],
  depArcs: [],
  brainstormPills: [],
  overflowPills: [],
  lineageArcs: [],
  artifactPills: [],
  artifactOverflowPills: [],
  trackLabels: [],
  trackAddSpots: [],
});

/** Half a goal card's height on the home map, about. */
const GOAL_HALF_H = 54;

/** Where a road from `a` to a card centred on `c` meets the card's edge, so it ends at the card instead of running
 *  under it (a draft or faded card is see-through). */
export function toEdge(a: Spot, c: Spot, halfW = CARD_W / 2, halfH = GOAL_HALF_H): Spot {
  const dx = c.x - a.x;
  const dy = c.y - a.y;
  const s = Math.min(dx ? halfW / Math.abs(dx) : Infinity, dy ? halfH / Math.abs(dy) : Infinity);
  if (!Number.isFinite(s) || s >= 1) return c;
  return { x: Math.round(c.x - dx * s), y: Math.round(c.y - dy * s) };
}

/** A note on a goal's shelf: its width, and the room each takes. */
export const NOTE_W = 250;
export const NOTE_STEP = 116;

/** The home map: `shown` goals on rings round (0, 0), an ellipse wider than tall. With `oneRing` (a handful, the
 *  newest first) they go round one ring in the order given, clockwise from the top, whatever their state: the card
 *  says its state, the place says how recent it is. Otherwise those in progress go nearest, then the rest. */
export function homeMap(plan: Plan, shown: string[], oneRing = false): MapLayout {
  const out = empty();
  if (oneRing) {
    const radius = 430;
    const take = shown.filter((g) => plan.cards[g]);
    take.forEach((g, j) => {
      const a = -Math.PI / 2 + (2 * Math.PI * j) / take.length;
      const x = Math.cos(a) * radius * 1.6;
      const y = Math.sin(a) * radius;
      out.spots[g] = { x: Math.round(x - CARD_W / 2), y: Math.round(y - 56) };
      const kids = plan.kids[g] ?? [];
      if (!kids.length) out.faded.push(g);
      const kind: State = plan.cards[g]!.state === "done" ? "done" : kids.some((m) => plan.cards[m]?.state === "prog") || plan.cards[g]!.state === "prog" ? "prog" : "idle";
      const from = { x: Math.round(Math.cos(a) * 150), y: Math.round(Math.sin(a) * 95) };
      out.roads.push({ a: from, b: toEdge(from, { x: Math.round(x), y: Math.round(y) }), kind });
    });
    if (take.length) out.rings.push({ rx: Math.round(radius * 1.6), ry: radius });
    return out;
  }
  const rank = (g: string) => (plan.cards[g]!.state === "prog" ? 0 : plan.kids[g]?.length ? 1 : 2);
  let radius = 430;
  for (const k of [0, 1, 2]) {
    const group = shown.filter((g) => plan.cards[g] && rank(g) === k);
    while (group.length) {
      // As many as fit round the ring without touching.
      const cap = Math.max(3, Math.floor((2 * Math.PI * radius * 1.25) / (CARD_W + 66)));
      const take = group.splice(0, cap);
      take.forEach((g, j) => {
        const a = -Math.PI / 2 + (2 * Math.PI * (j + (k % 2 ? 0.5 : 0))) / take.length;
        const x = Math.cos(a) * radius * 1.6;
        const y = Math.sin(a) * radius;
        out.spots[g] = { x: Math.round(x - CARD_W / 2), y: Math.round(y - 56) };
        if (k === 2) out.faded.push(g);
        if (k === 0) {
          const busy = (plan.kids[g] ?? []).some((m) => plan.cards[m]?.state === "prog");
          const from = { x: Math.round(Math.cos(a) * 150), y: Math.round(Math.sin(a) * 95) };
          out.roads.push({ a: from, b: toEdge(from, { x: Math.round(x), y: Math.round(y) }), kind: busy ? "prog" : "idle" });
        }
      });
      out.rings.push({ rx: Math.round(radius * 1.6), ry: radius });
      radius += 400;
    }
  }
  return out;
}

/** What a plot of work looks like from what is in it: done when all is, blocked or in progress when any is. */
export function plotState(states: State[]): Plot["state"] {
  if (states.length && states.every((s) => s === "done")) return "done";
  if (states.includes("block")) return "block";
  if (states.includes("prog")) return "prog";
  return "idle";
}

const STATE_ORDER: Record<State, number> = { done: 0, prog: 1, block: 2, idle: 3 };

/** Partition a milestone's features into left-to-right topological stage columns when they carry
 *  intra-milestone DEPENDS_ON edges or explicit feature `sequence` values. Milestones with neither
 *  return `miniRoad: false` and keep the classic 2-column grid layout. */
export function miniRoadColumns(plan: Plan, work: string[]): { miniRoad: boolean; columns: string[][]; colOf: Record<string, number> } {
  if (!work.length) return { miniRoad: false, columns: [], colOf: {} };
  const inPlot = new Set(work);
  const intraDeps: Record<string, string[]> = {};
  let intraEdgeCount = 0;
  const explicitSeqs = new Set<number>();
  let unsequencedCount = 0;
  let hasCross = false;
  for (const id of work) {
    const c = plan.cards[id];
    const deps = (plan.deps[id] ?? []).filter((p) => inPlot.has(p) && p !== id);
    intraDeps[id] = deps;
    intraEdgeCount += deps.length;
    if ((plan.deps[id] ?? []).some((p) => !inPlot.has(p)) || (plan.blocks[id] ?? []).some((d) => !inPlot.has(d))) {
      hasCross = true;
    }
    if (c && typeof c.props["sequence"] === "number" && Number.isFinite(c.props["sequence"])) {
      explicitSeqs.add(c.props["sequence"]);
    } else {
      unsequencedCount++;
    }
  }
  const hasSeqStages = explicitSeqs.size >= 2 || (explicitSeqs.size === 1 && unsequencedCount > 0);
  const miniRoad = intraEdgeCount > 0 || hasSeqStages || (hasCross && work.length <= 2);
  if (!miniRoad) return { miniRoad: false, columns: [], colOf: {} };

  const colOf: Record<string, number> = {};
  if (intraEdgeCount > 0) {
    for (const id of work) colOf[id] = 0;
    // Longest-path topological layer assignment (cycle-guarded by < work.length).
    for (let pass = 0; pass < work.length; pass++) {
      let changed = false;
      for (const id of work) {
        for (const p of intraDeps[id]!) {
          const next = colOf[p]! + 1;
          if (next > colOf[id]! && next < work.length) {
            colOf[id] = next;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
  } else if (hasSeqStages) {
    const sortedSeqs = [...explicitSeqs].sort((a, b) => a - b);
    const seqToCol = new Map(sortedSeqs.map((s, idx) => [s, idx]));
    for (const id of work) {
      const c = plan.cards[id];
      const s = c && typeof c.props["sequence"] === "number" && Number.isFinite(c.props["sequence"]) ? c.props["sequence"] : null;
      colOf[id] = s !== null ? seqToCol.get(s)! : sortedSeqs.length;
    }
  } else {
    for (const id of work) colOf[id] = 0;
  }

  const maxCol = Math.max(0, ...Object.values(colOf));
  const columns: string[][] = Array.from({ length: maxCol + 1 }, () => []);
  for (const id of work) columns[colOf[id]!]!.push(id);

  const rowIndex = new Map<string, number>();
  for (let col = 0; col < columns.length; col++) {
    const items = columns[col]!;
    const bary = (id: string): number => {
      const ps = intraDeps[id]!.filter((p) => rowIndex.has(p));
      if (!ps.length) return Number.MAX_SAFE_INTEGER;
      return ps.reduce((sum, p) => sum + rowIndex.get(p)!, 0) / ps.length;
    };
    items.sort((x, y) => {
      const a = plan.cards[x]!, b = plan.cards[y]!;
      const sa = typeof a.props["sequence"] === "number" ? a.seq : Number.MAX_SAFE_INTEGER;
      const sb = typeof b.props["sequence"] === "number" ? b.seq : Number.MAX_SAFE_INTEGER;
      if (sa !== sb) return sa - sb;
      if (col > 0) {
        const ba = bary(x), bb = bary(y);
        if (ba !== bb) return ba - bb;
      }
      if (STATE_ORDER[a.state] !== STATE_ORDER[b.state]) return STATE_ORDER[a.state] - STATE_ORDER[b.state];
      return a.title.localeCompare(b.title);
    });
    items.forEach((id, r) => rowIndex.set(id, r));
  }

  return { miniRoad: true, columns, colOf };
}

interface StopPlan {
  id: string;
  work: string[];
  up: boolean;
  miniRoad: boolean;
  columns: string[][];
  colOf: Record<string, number>;
  plotW: number;
  plotH: number;
  tileH: number;
  colHeights: number[];
  innerH: number;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlaps(a: Rect, b: Rect, pad = 10): boolean {
  return a.x - pad < b.x + b.w && a.x + a.w + pad > b.x && a.y - pad < b.y + b.h && a.y + a.h + pad > b.y;
}

function buildLineageCurve(pill: BrainstormPillSpot, targetSpot: Spot, targetW: number, targetH: number, fanOffset = 0): { a: Spot; b: Spot; d: string } {
  const px1 = pill.x + pill.w;
  const py = Math.round(pill.y + pill.h / 2);
  const tcx = targetSpot.x + targetW / 2;
  const tcy = targetSpot.y + targetH / 2;

  if (px1 <= targetSpot.x - 10) {
    // Pill is to the left of the target card (primary case: ahead of milestone plot).
    const a = { x: px1, y: py };
    const b = { x: Math.round(targetSpot.x - 4), y: Math.round(tcy) };
    const dx = Math.max(26, b.x - a.x);
    const c1x = Math.round(a.x + dx * 0.44);
    const c2x = Math.round(b.x - dx * 0.36);
    const d = `M${a.x},${a.y} C${c1x},${Math.round(a.y + fanOffset)} ${c2x},${Math.round(b.y + fanOffset * 0.6)} ${b.x},${b.y}`;
    return { a, b, d };
  }
  if (pill.x >= targetSpot.x + targetW + 10) {
    // Pill is to the right of the target card.
    const a = { x: pill.x, y: py };
    const b = { x: Math.round(targetSpot.x + targetW + 4), y: Math.round(tcy) };
    const dx = Math.max(26, a.x - b.x);
    const d = `M${a.x},${a.y} C${Math.round(a.x - dx * 0.44)},${a.y} ${Math.round(b.x + dx * 0.36)},${b.y} ${b.x},${b.y}`;
    return { a, b, d };
  }
  if (pill.y + pill.h <= targetSpot.y) {
    // Pill is above target card.
    const a = { x: Math.round(pill.x + pill.w / 2), y: pill.y + pill.h };
    const b = { x: Math.round(tcx), y: Math.round(targetSpot.y - 4) };
    const my = Math.round((a.y + b.y) / 2);
    const d = `M${a.x},${a.y} C${a.x},${my} ${b.x},${my} ${b.x},${b.y}`;
    return { a, b, d };
  }
  // Pill is below target card.
  const a = { x: Math.round(pill.x + pill.w / 2), y: pill.y };
  const b = { x: Math.round(tcx), y: Math.round(targetSpot.y + targetH + 4) };
  const my = Math.round((a.y + b.y) / 2);
  const d = `M${a.x},${a.y} C${a.x},${my} ${b.x},${my} ${b.x},${b.y}`;
  return { a, b, d };
}

/** Determine the milestone-level (or gate-level) anchor card id for an inline brainstorm root. */
function effectiveAnchorFor(plan: Plan, b: Brainstorms, goal: string, rootId: string): { anchorId: string; preferredFeatureId: string | null } {
  const ask = b.asks[rootId];
  if (!ask) return { anchorId: goal, preferredFeatureId: null };

  // 1. If this brainstorm produced features in a milestone, anchor beside that milestone's plot.
  for (const tid of ask.produced) {
    const c = plan.cards[tid];
    if (!c || c.pencil) continue;
    if (c.role === "work") {
      const p = plan.parent[tid];
      if (p && plan.cards[p]?.role === "group") return { anchorId: p, preferredFeatureId: tid };
    }
    if (c.role === "group") return { anchorId: tid, preferredFeatureId: null };
  }

  // 2. Optional anchor hint stored when started on bare canvas (e.g. before/after a milestone).
  if (ask.anchorHint?.target && plan.cards[ask.anchorHint.target]) {
    const hc = plan.cards[ask.anchorHint.target]!;
    if (hc.role === "group") return { anchorId: hc.id, preferredFeatureId: null };
    if (hc.role === "work") {
      const p = plan.parent[hc.id];
      if (p && plan.cards[p]?.role === "group") return { anchorId: p, preferredFeatureId: hc.id };
    }
  }

  // 3. The card this brainstorm is ABOUT.
  if (ask.about && plan.cards[ask.about]) {
    const ac = plan.cards[ask.about]!;
    if (ac.role === "group") return { anchorId: ac.id, preferredFeatureId: null };
    if (ac.role === "work") {
      const p = plan.parent[ac.id];
      if (p && plan.cards[p]?.role === "group") return { anchorId: p, preferredFeatureId: ac.id };
    }
  }
  return { anchorId: goal, preferredFeatureId: null };
}

const BRANCH_GAP = 280;
const LANE_GAP = 72;

function buildStopPlan(plan: Plan, id: string, up: boolean): StopPlan {
  const work = (plan.kids[id] ?? []).filter((k) => plan.cards[k]!.role === "work");
  if (!work.length) {
    return { id, work, up, miniRoad: false, columns: [], colOf: {}, plotW: 0, plotH: 0, tileH: TILE_H, colHeights: [], innerH: 0 };
  }
  const { miniRoad, columns, colOf } = miniRoadColumns(plan, work);
  if (miniRoad) {
    const colHeights = columns.map((col) => col.length * MINI_TILE_H + Math.max(0, col.length - 1) * MINI_ROW_GAP);
    const innerH = Math.max(MINI_TILE_H, ...colHeights);
    const innerW = columns.length * MINI_TILE_W + Math.max(0, columns.length - 1) * MINI_COL_GAP;
    return {
      id,
      work,
      up,
      miniRoad: true,
      columns,
      colOf,
      plotW: innerW + MINI_PAD_X * 2,
      plotH: innerH + MINI_PAD_TOP + MINI_PAD_BOTTOM,
      tileH: MINI_TILE_H,
      colHeights,
      innerH,
    };
  }
  const inPlot = new Set(work);
  const hasCrossPrereq = work.some((f) => (plan.deps[f] ?? []).some((p) => !inPlot.has(p)));
  const hasActionReq = work.some((f) => !!actionRequiredOf(plan.cards[f]));
  const tileH = hasCrossPrereq || hasActionReq ? MINI_TILE_H : TILE_H;
  const rows = Math.ceil(work.length / 2);
  const h = rows * (tileH + GAP) - GAP;
  return {
    id,
    work,
    up,
    miniRoad: false,
    columns: [],
    colOf: {},
    plotW: 2 * TILE_W + GAP + 28,
    plotH: h + 28,
    tileH,
    colHeights: [],
    innerH: h,
  };
}

/** One goal's map: the goal at the gate, its groups along the road (or branching into named parallel tracks),
 *  each group's work in a plot above or below (as a left-to-right mini-road DAG when features carry dependencies
 *  or sequence, else a 2-column grid), dynamically spaced along the road so wider plots never overlap, plus
 *  inline collapsed brainstorm pills anchored beside their cards/plots and curved lineage arcs to produced features/milestones. */
export function goalMap(
  plan: Plan,
  goal: string,
  brainstorms?: Brainstorms | null,
  artifactsByCard?: Record<string, CardArtifact[]> | null,
): MapLayout {
  const out = empty();
  if (!plan.cards[goal]) return out;
  const all = plan.kids[goal] ?? [];
  const groups = all.filter((k) => plan.cards[k]!.role === "group");
  const groupSet = new Set(groups);

  // Detect whether this initiative uses named/branched parallel milestone tracks.
  const hasTracks = groups.some((id) => {
    const c = plan.cards[id];
    const tp = milestoneTrackParent(c);
    return !!milestoneTrack(c) || (!!tp && groupSet.has(tp));
  });

  // Helper to place a stop's plot, stem, tiles, and stage headers around centerline `laneY`.
  const colByFeature = new Map<string, number>();
  const plotByStop = new Map<string, Plot>();
  const stopById = new Map<string, StopPlan>();
  const allStopPlans: StopPlan[] = [];
  const roadCorridors: Rect[] = [];

  const placeStopPlot = (sp: StopPlan, cx: number, laneY: number) => {
    if (!sp.work.length) return;
    const plotX = Math.round(cx - sp.plotW / 2);
    const plotY = sp.up ? laneY - 90 - sp.plotH : laneY + 96;
    const plot: Plot = {
      x: plotX,
      y: plotY,
      w: sp.plotW,
      h: sp.plotH,
      state: plotState(sp.work.filter((f) => !plan.cards[f]!.pencil).map((f) => plan.cards[f]!.state)),
      miniRoad: sp.miniRoad,
      groupId: sp.id,
    };
    out.plots.push(plot);
    plotByStop.set(sp.id, plot);
    out.roads.push({
      a: { x: Math.round(cx), y: sp.up ? laneY - 44 : laneY + 60 },
      b: { x: Math.round(cx), y: sp.up ? plotY + sp.plotH : plotY },
      kind: "stem",
    });

    if (sp.miniRoad) {
      sp.columns.forEach((col, colIdx) => {
        const colX = plotX + MINI_PAD_X + colIdx * (MINI_TILE_W + MINI_COL_GAP);
        const colH = sp.colHeights[colIdx]!;
        const colTopY = plotY + MINI_PAD_TOP + Math.round((sp.innerH - colH) / 2);
        const labelText = col.length > 1 ? `Step ${colIdx + 1} · Parallel (${col.length})` : `Step ${colIdx + 1}`;
        out.stageLabels.push({ x: colX, y: plotY + 10, w: MINI_TILE_W, text: labelText, groupId: sp.id, step: colIdx + 1, plotY, plotH: sp.plotH });
        col.forEach((f, r) => {
          colByFeature.set(f, colIdx);
          out.spots[f] = {
            x: colX,
            y: colTopY + r * (MINI_TILE_H + MINI_ROW_GAP),
            w: MINI_TILE_W,
            h: MINI_TILE_H,
          };
        });
      });
    } else {
      const y0 = plotY + 14;
      const x0 = plotX + 14;
      sp.work.forEach((f, k) => {
        out.spots[f] = {
          x: x0 + (k % 2) * (TILE_W + GAP),
          y: y0 + Math.floor(k / 2) * (sp.tileH + GAP),
          ...(sp.tileH !== TILE_H ? { w: TILE_W, h: sp.tileH } : {}),
        };
      });
    }
  };

  let prev: Spot | null = null;
  const centers: number[] = [];
  const stops = groups.length ? groups : [goal];

  if (!hasTracks) {
    // Classic single-road layout (unchanged geometry).
    const stopPlans: StopPlan[] = stops.map((m, i) => buildStopPlan(plan, m, i % 2 === 1));
    allStopPlans.push(...stopPlans);

    let prevCx: number | null = null;
    let lastRightAbove: number | null = null;
    let lastRightBelow: number | null = null;
    const gateEdge = groups.length ? -82 : -Infinity;

    for (let i = 0; i < stopPlans.length; i++) {
      const sp = stopPlans[i]!;
      const minByGate = sp.plotW > 0 && Number.isFinite(gateEdge) ? Math.ceil(gateEdge + sp.plotW / 2) : GROUP_W / 2;
      let cx: number;
      if (prevCx === null) {
        cx = Math.max(GROUP_W / 2, minByGate);
      } else {
        const minByRoad = prevCx + SPAN;
        const prevSameRight = sp.up ? lastRightAbove : lastRightBelow;
        const minBySameSide = sp.plotW > 0 && prevSameRight !== null ? Math.ceil(prevSameRight + PLOT_GAP + sp.plotW / 2) : -Infinity;
        cx = Math.max(minByRoad, minBySameSide, minByGate);
      }
      centers.push(cx);
      prevCx = cx;
      if (sp.plotW > 0) {
        if (sp.up) lastRightAbove = cx + sp.plotW / 2;
        else lastRightBelow = cx + sp.plotW / 2;
      }
    }

    if (groups.length) {
      out.spots[goal] = { x: -(CARD_W + 116), y: -56 };
      prev = { x: -116, y: 0 };
    }

    stopPlans.forEach((sp, i) => {
      stopById.set(sp.id, sp);
      const isComp = isCompletionMilestone(plan.cards[sp.id]);
      const cardW = isComp ? COMPLETION_W : GROUP_W;
      const cx = centers[i]!;
      const x = Math.round(cx - cardW / 2);
      out.spots[sp.id] = isComp ? { x, y: -52, w: COMPLETION_W } : { x, y: -44 };
      if (prev) out.roads.push({ a: prev, b: { x, y: 0 }, kind: isComp ? (plan.cards[sp.id]!.state === "done" ? "done" : "done") : plan.cards[sp.id]!.state });
      prev = { x: x + cardW, y: 0 };
      placeStopPlot(sp, cx, 0);
    });
  } else {
    // Parallel milestone tracks layout.
    // 1. Resolve each milestone's effective track and track_parent.
    const parentByTrackName = new Map<string, string>();
    for (const id of groups) {
      const c = plan.cards[id]!;
      const tr = milestoneTrack(c);
      const tp = milestoneTrackParent(c);
      if (tr && tp && groupSet.has(tp) && tp !== id && !parentByTrackName.has(tr)) {
        parentByTrackName.set(tr, tp);
      }
    }

    const trunkIds: string[] = [];
    const trackedByParent = new Map<string, Map<string, string[]>>();
    for (const id of groups) {
      const c = plan.cards[id]!;
      const tr = milestoneTrack(c);
      let tp = milestoneTrackParent(c);
      if (tp && (!groupSet.has(tp) || tp === id)) tp = "";
      if (!tp && tr && parentByTrackName.has(tr)) tp = parentByTrackName.get(tr)!;
      if (!tr && !tp) {
        trunkIds.push(id);
      } else {
        const parentKey = tp; // "" = branches from initiative gate
        let byTrack = trackedByParent.get(parentKey);
        if (!byTrack) {
          byTrack = new Map();
          trackedByParent.set(parentKey, byTrack);
        }
        let list = byTrack.get(tr);
        if (!list) {
          list = [];
          byTrack.set(tr, list);
        }
        list.push(id);
      }
    }

    // Place the initiative gate card at the left.
    out.spots[goal] = { x: -(CARD_W + 116), y: -56 };
    let trunkPrev: Spot = { x: -116, y: 0 };

    // 2. Place trunk milestones along y = 0.
    const trunkPlans: StopPlan[] = trunkIds.map((m, i) => buildStopPlan(plan, m, i % 2 === 1));
    allStopPlans.push(...trunkPlans);
    let prevCx: number | null = null;
    let lastRightAbove: number | null = null;
    let lastRightBelow: number | null = null;
    const gateEdge = -82;
    for (let i = 0; i < trunkPlans.length; i++) {
      const sp = trunkPlans[i]!;
      const minByGate = sp.plotW > 0 ? Math.ceil(gateEdge + sp.plotW / 2) : GROUP_W / 2;
      let cx: number;
      if (prevCx === null) {
        cx = Math.max(GROUP_W / 2, minByGate);
      } else {
        const minByRoad = prevCx + SPAN;
        const prevSameRight = sp.up ? lastRightAbove : lastRightBelow;
        const minBySameSide = sp.plotW > 0 && prevSameRight !== null ? Math.ceil(prevSameRight + PLOT_GAP + sp.plotW / 2) : -Infinity;
        cx = Math.max(minByRoad, minBySameSide, minByGate);
      }
      centers.push(cx);
      prevCx = cx;
      if (sp.plotW > 0) {
        if (sp.up) lastRightAbove = cx + sp.plotW / 2;
        else lastRightBelow = cx + sp.plotW / 2;
      }
      stopById.set(sp.id, sp);
      const isComp = isCompletionMilestone(plan.cards[sp.id]);
      const cardW = isComp ? COMPLETION_W : GROUP_W;
      const x = Math.round(cx - cardW / 2);
      out.spots[sp.id] = isComp ? { x, y: -52, w: COMPLETION_W } : { x, y: -44 };
      out.roads.push({ a: trunkPrev, b: { x, y: 0 }, kind: isComp ? "done" : plan.cards[sp.id]!.state });
      trunkPrev = { x: x + cardW, y: 0 };
      placeStopPlot(sp, cx, 0);
    }

    // Track centerline Y for every placed milestone so nested tracks also work.
    const laneYOf = new Map<string, number>();
    for (const id of trunkIds) laneYOf.set(id, 0);

    // 3. Place branching tracks in BFS order from "" (initiative) and trunk milestones.
    const placedParents = new Set<string>();
    const queue: string[] = ["", ...trunkIds];

    while (queue.length) {
      const parentKey = queue.shift()!;
      if (placedParents.has(parentKey)) continue;
      placedParents.add(parentKey);
      const byTrack = trackedByParent.get(parentKey);
      if (!byTrack || !byTrack.size) continue;

      const parentSpot = parentKey ? out.spots[parentKey] : null;
      const parentRight = parentSpot ? parentSpot.x + GROUP_W : -116;
      const parentY = parentKey ? (laneYOf.get(parentKey) ?? 0) : 0;
      const parentPlot = parentKey ? plotByStop.get(parentKey) : undefined;

      const entries = [...byTrack.entries()];
      const trackInfos = entries.map(([trackName, msIds], trackIdx) => {
        const preferUp = entries.length >= 2 ? trackIdx === 0 : false;
        const plans = msIds.map((id, i) => buildStopPlan(plan, id, entries.length >= 2 ? preferUp : i % 2 === 1));
        const above = Math.max(44, ...plans.map((sp) => (sp.up && sp.plotH > 0 ? 90 + sp.plotH : 44)));
        const below = Math.max(60, ...plans.map((sp) => (!sp.up && sp.plotH > 0 ? 96 + sp.plotH : 60)));
        return { trackName, msIds, plans, above, below };
      });

      const totalH = trackInfos.reduce((sum, t) => sum + t.above + t.below, 0) + Math.max(0, trackInfos.length - 1) * LANE_GAP;
      const trunkBottom =
        !parentKey && trunkPlans.length > 0
          ? Math.max(60, ...trunkPlans.map((sp) => (!sp.up && sp.plotH > 0 ? 96 + sp.plotH : 60)))
          : null;
      let cursorY = trunkBottom !== null ? trunkBottom + LANE_GAP : parentY - totalH / 2;
      const laneYs = trackInfos.map((t) => {
        const y = Math.round(cursorY + t.above);
        cursorY += t.above + t.below + LANE_GAP;
        return y;
      });

      // Keep all sibling tracks aligned at the same starting X, clear of any overlapping parent plot.
      let startX = parentRight + BRANCH_GAP;
      if (parentPlot) {
        const pTop = parentPlot.y - 20;
        const pBot = parentPlot.y + parentPlot.h + 20;
        const anyOverlapsParentPlot = trackInfos.some((t, idx) => {
          const ly = laneYs[idx]!;
          const tTop = ly - t.above;
          const tBot = ly + t.below;
          return tTop < pBot && tBot > pTop;
        });
        if (anyOverlapsParentPlot) {
          startX = Math.max(startX, parentPlot.x + parentPlot.w + PLOT_GAP);
        }
      }

      trackInfos.forEach((t, trackIdx) => {
        const laneY = laneYs[trackIdx]!;
        let trackPrevCx: number | null = null;
        let trackLastRightAbove: number | null = null;
        let trackLastRightBelow: number | null = null;
        let trackPrevSpot: Spot = { x: parentRight, y: parentY };
        let firstX = startX;

        t.plans.forEach((sp, i) => {
          allStopPlans.push(sp);
          stopById.set(sp.id, sp);
          let cx: number;
          if (trackPrevCx === null) {
            const minByFirstPlot = sp.plotW > 0 ? Math.ceil(startX - GROUP_W / 2 + sp.plotW / 2) : startX + GROUP_W / 2;
            cx = Math.max(startX + GROUP_W / 2, minByFirstPlot);
            firstX = Math.round(cx - GROUP_W / 2);
          } else {
            const minByRoad = trackPrevCx + SPAN;
            const prevSameRight = sp.up ? trackLastRightAbove : trackLastRightBelow;
            const minBySameSide = sp.plotW > 0 && prevSameRight !== null ? Math.ceil(prevSameRight + PLOT_GAP + sp.plotW / 2) : -Infinity;
            cx = Math.max(minByRoad, minBySameSide);
          }
          trackPrevCx = cx;
          if (sp.plotW > 0) {
            if (sp.up) trackLastRightAbove = cx + sp.plotW / 2;
            else trackLastRightBelow = cx + sp.plotW / 2;
          }
          const x = Math.round(cx - GROUP_W / 2);
          out.spots[sp.id] = { x, y: laneY - 44 };
          laneYOf.set(sp.id, laneY);
          queue.push(sp.id);

          if (i === 0) {
            // Smooth cubic Bezier branch from parent milestone (or initiative) to first milestone on track.
            const a = trackPrevSpot;
            const b = { x, y: laneY };
            const mx = Math.round((a.x + b.x) / 2);
            const d = `M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`;
            out.roads.push({ a, b, kind: plan.cards[sp.id]!.state, d });
            // Place track label over the branching edge at t = 0.62 so sibling labels never collide.
            const tv = 0.62;
            const uv = 1 - tv;
            const lx = Math.round(uv * uv * uv * a.x + 3 * uv * uv * tv * mx + 3 * uv * tv * tv * mx + tv * tv * tv * b.x);
            const ly = Math.round(uv * uv * uv * a.y + 3 * uv * uv * tv * a.y + 3 * uv * tv * tv * b.y + tv * tv * tv * b.y);
            out.trackLabels.push({
              id: `track:${parentKey || goal}:${t.trackName || sp.id}`,
              text: t.trackName,
              x: lx,
              y: ly,
              goalId: goal,
              parentId: parentKey,
              track: t.trackName,
              firstMilestoneId: sp.id,
            });
          } else {
            out.roads.push({ a: trackPrevSpot, b: { x, y: laneY }, kind: plan.cards[sp.id]!.state });
          }

          trackPrevSpot = { x: x + GROUP_W, y: laneY };
          placeStopPlot(sp, cx, laneY);
        });

        // Per-track "+ Milestone" button at the end of the track (if this track's last milestone doesn't itself branch).
        const lastId = t.msIds[t.msIds.length - 1]!;
        if (!trackedByParent.has(lastId)) {
          const addX = Math.round(trackPrevSpot.x + 96);
          const addId = `${ADD_MILESTONE_SPOT}:${parentKey || goal}:${t.trackName || lastId}`;
          out.trackAddSpots.push({
            id: addId,
            x: addX,
            y: laneY - 26,
            w: 164,
            h: 52,
            track: t.trackName,
            parentId: parentKey,
          });
          out.roads.push({ a: trackPrevSpot, b: { x: addX, y: laneY }, kind: "idle" });
          roadCorridors.push({ x: firstX - BRANCH_GAP, y: laneY - 50, w: addX + 164 - (firstX - BRANCH_GAP), h: 112 });
        } else {
          roadCorridors.push({ x: firstX - BRANCH_GAP, y: laneY - 50, w: trackPrevSpot.x - (firstX - BRANCH_GAP), h: 112 });
        }
      });
    }

    // If trunk ends without branching, keep a classic "+ Milestone" at the end of trunk.
    const lastTrunk = trunkIds[trunkIds.length - 1];
    if (lastTrunk && !trackedByParent.has(lastTrunk)) {
      prev = trunkPrev;
    }
  }

  // Pass 4: build directional dependency arrows (prerequisite -> dependent) among placed features.
  for (const sp of allStopPlans) {
    for (const toId of sp.work) {
      const toSpot = out.spots[toId];
      if (!toSpot) continue;
      const toW = toSpot.w ?? TILE_W;
      const toH = toSpot.h ?? TILE_H;
      for (const fromId of plan.deps[toId] ?? []) {
        const fromSpot = out.spots[fromId];
        const fromCard = plan.cards[fromId];
        if (!fromSpot || !fromCard) continue;
        const fromW = fromSpot.w ?? TILE_W;
        const fromH = fromSpot.h ?? TILE_H;
        const cross = plan.parent[fromId] !== plan.parent[toId];
        let a: Spot;
        let b: Spot;
        let d: string;
        if (!cross) {
          a = { x: Math.round(fromSpot.x + fromW), y: Math.round(fromSpot.y + fromH / 2) };
          b = { x: Math.round(toSpot.x - 4), y: Math.round(toSpot.y + toH / 2) };
          const colDiff = (colByFeature.get(toId) ?? 0) - (colByFeature.get(fromId) ?? 0);
          if (colDiff > 1) {
            const plot = plotByStop.get(sp.id);
            const midPlotY = plot ? plot.y + plot.h / 2 : (a.y + b.y) / 2;
            const arch = (a.y + b.y) / 2 <= midPlotY ? -34 : 34;
            const c1x = Math.round(a.x + (b.x - a.x) * 0.28);
            const c2x = Math.round(a.x + (b.x - a.x) * 0.72);
            d = `M${a.x},${a.y} C${c1x},${Math.round(a.y + arch)} ${c2x},${Math.round(b.y + arch)} ${b.x},${b.y}`;
          } else {
            const mx = Math.round((a.x + b.x) / 2);
            d = `M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`;
          }
        } else if (fromSpot.x + fromW <= toSpot.x - 20) {
          a = { x: Math.round(fromSpot.x + fromW), y: Math.round(fromSpot.y + fromH / 2) };
          b = { x: Math.round(toSpot.x - 4), y: Math.round(toSpot.y + toH / 2) };
          const span = Math.max(72, Math.round(Math.abs(b.x - a.x) * 0.42));
          d = `M${a.x},${a.y} C${a.x + span},${a.y} ${b.x - span},${b.y} ${b.x},${b.y}`;
        } else if ((fromSpot.y + fromH / 2 > 0) !== (toSpot.y + toH / 2 > 0)) {
          const fromBelow = fromSpot.y + fromH / 2 > 0;
          a = { x: Math.round(fromSpot.x + fromW * 0.65), y: Math.round(fromBelow ? fromSpot.y : fromSpot.y + fromH) };
          b = { x: Math.round(toSpot.x - 4), y: Math.round(toSpot.y + toH / 2) };
          const dy = fromBelow ? -100 : 100;
          const pullX = Math.max(85, Math.round(Math.abs(a.x - b.x) * 0.55));
          d = `M${a.x},${a.y} C${a.x},${a.y + dy} ${b.x - pullX},${b.y} ${b.x},${b.y}`;
        } else {
          a = { x: Math.round(fromSpot.x), y: Math.round(fromSpot.y + fromH / 2) };
          b = { x: Math.round(toSpot.x + toW + 4), y: Math.round(toSpot.y + toH / 2) };
          const span = Math.max(72, Math.round(Math.abs(b.x - a.x) * 0.4));
          const archY = a.y >= 0 ? Math.max(a.y, b.y) + 64 : Math.min(a.y, b.y) - 64;
          d = `M${a.x},${a.y} C${a.x - span},${Math.round(archY)} ${b.x + span},${Math.round(archY)} ${b.x},${b.y}`;
        }
        out.depArcs.push({
          id: `${fromId}->${toId}`,
          from: fromId,
          to: toId,
          a,
          b,
          d,
          cross,
          kind: fromCard.state,
        });
      }
    }
  }

  const lastRoadStopId = groups.length ? groups[groups.length - 1] : null;
  const endsWithCompletion = !!lastRoadStopId && isCompletionMilestone(plan.cards[lastRoadStopId]);
  if (prev && !endsWithCompletion) {
    const addX = Math.round(prev.x + 96);
    out.spots[ADD_MILESTONE_SPOT] = { x: addX, y: -52, w: COMPLETION_W, h: 112 };
    out.roads.push({ a: prev, b: { x: addX, y: 0 }, kind: "idle" });
  }

  // Shared collision rectangles for floating pills (brainstorms + deliverables).
  const occupied: Rect[] = [];
  const initOccupied = () => {
    if (occupied.length) return;
    for (const [id, sp] of Object.entries(out.spots)) {
      const role = plan.cards[id]?.role;
      const w = sp.w ?? (role === "work" ? TILE_W : role === "group" ? GROUP_W : CARD_W);
      const h = sp.h ?? (role === "work" ? TILE_H : role === "group" ? 104 : 118);
      occupied.push({ x: sp.x, y: sp.y, w, h });
    }
    for (const pl of out.plots) {
      occupied.push({ x: pl.x, y: pl.y, w: pl.w, h: pl.h });
    }
    // Keep the road centerline corridor clear so pills never sit on top of horizontal road connectors.
    if (groups.length && centers.length) {
      const roadLeft = -(CARD_W + 116);
      const roadRight = (out.spots[ADD_MILESTONE_SPOT]?.x ?? centers[centers.length - 1]! + COMPLETION_W / 2) + COMPLETION_W;
      occupied.push({ x: roadLeft, y: -50, w: roadRight - roadLeft, h: 112 });
    }
    for (const rc of roadCorridors) occupied.push(rc);
    for (const tl of out.trackLabels) {
      occupied.push({ x: tl.x - 100, y: tl.y - 18, w: 200, h: 36 });
    }
    for (const ta of out.trackAddSpots) {
      occupied.push({ x: ta.x, y: ta.y, w: ta.w, h: ta.h });
    }
  };
  const fits = (r: Rect, pad = 10) => !occupied.some((o) => overlaps(r, o, pad));

  // Pass 5: Place inline collapsed brainstorm pills cleanly beside/ahead of their anchor card/plot,
  // with collision avoidance and bounded stacking, plus curved lineage arcs.
  if (brainstorms) {
    const roots = asksIn(plan, brainstorms, goal);
    if (roots.length) {
      initOccupied();

      // Group root brainstorms by effective anchor card (milestone or initiative).
      const grouped = new Map<string, Array<{ id: string; preferredFeatureId: string | null }>>();
      for (const rid of roots) {
        const { anchorId, preferredFeatureId } = effectiveAnchorFor(plan, brainstorms, goal, rid);
        const list = grouped.get(anchorId) ?? [];
        list.push({ id: rid, preferredFeatureId });
        grouped.set(anchorId, list);
      }

      // Order anchors left-to-right (milestones in road order, then gate) so milestone pills get prime spots first.
      const anchorOrder = [...stops.filter((id) => grouped.has(id)), ...(grouped.has(goal) && !stops.includes(goal) ? [goal] : [])];

      for (const anchorId of anchorOrder) {
        const items = grouped.get(anchorId)!;
        const visible = items.slice(0, MAX_PILLS_PER_ANCHOR);
        const hiddenIds = items.slice(MAX_PILLS_PER_ANCHOR).map((x) => x.id);
        const stackH =
          visible.length * PILL_H +
          Math.max(0, visible.length - 1) * PILL_GAP +
          (hiddenIds.length ? PILL_GAP + OVERFLOW_PILL_H : 0);

        const isGate = anchorId === goal && groups.length > 0;
        const plot = plotByStop.get(anchorId);
        const msSpot = out.spots[anchorId];
        const sp = stopById.get(anchorId);

        let chosenRect: Rect | null = null;
        let chosenSide: BrainstormPillSpot["side"] = "under-gate";

        if (isGate) {
          const gateSpot = out.spots[goal]!;
          const cands: Array<{ rect: Rect; side: BrainstormPillSpot["side"] }> = [
            { rect: { x: gateSpot.x, y: 90, w: PILL_W, h: stackH }, side: "under-gate" },
            { rect: { x: gateSpot.x, y: -56 - stackH - 22, w: PILL_W, h: stackH }, side: "above-ms" },
          ];
          for (const c of cands) {
            if (fits(c.rect)) {
              chosenRect = c.rect;
              chosenSide = c.side;
              break;
            }
          }
          if (!chosenRect) {
            let y = 90;
            while (!fits({ x: gateSpot.x, y, w: PILL_W, h: stackH }) && y < 1200) y += PILL_H + 14;
            chosenRect = { x: gateSpot.x, y, w: PILL_W, h: stackH };
            chosenSide = "under-gate";
          }
        } else if (msSpot) {
          const cands: Array<{ rect: Rect; side: BrainstormPillSpot["side"] }> = [];
          if (plot) {
            // Preferred: just to the left of the milestone's feature plot (matches approved prototype!).
            const firstFeat = visible[0]?.preferredFeatureId ? out.spots[visible[0].preferredFeatureId] : null;
            const idealY = firstFeat
              ? Math.round(firstFeat.y + (firstFeat.h ?? TILE_H) / 2 - stackH / 2)
              : Math.round(plot.y + plot.h / 2 - stackH / 2);
            const clampedY = Math.max(plot.y, Math.min(idealY, Math.max(plot.y, plot.y + plot.h - stackH)));
            cands.push({
              rect: { x: plot.x - PILL_W - 28, y: clampedY, w: PILL_W, h: stackH },
              side: "left-of-plot",
            });
            // Alternative: opposite side of the milestone card from its plot (keeps map compact horizontally!).
            const msCenterX = Math.round(msSpot.x + (GROUP_W - PILL_W) / 2);
            if (plot.y > 0) {
              cands.push({ rect: { x: msCenterX, y: -44 - stackH - 22, w: PILL_W, h: stackH }, side: "above-ms" });
              cands.push({ rect: { x: Math.round(plot.x + (plot.w - PILL_W) / 2), y: plot.y + plot.h + 16, w: PILL_W, h: stackH }, side: "below-plot" });
            } else {
              cands.push({ rect: { x: msCenterX, y: 74, w: PILL_W, h: stackH }, side: "below-ms" });
              cands.push({ rect: { x: Math.round(plot.x + (plot.w - PILL_W) / 2), y: plot.y - stackH - 16, w: PILL_W, h: stackH }, side: "above-plot" });
            }
          } else {
            // Milestone with no features yet: sit neatly on its plot side (or opposite if busy).
            const msCenterX = Math.round(msSpot.x + (GROUP_W - PILL_W) / 2);
            const up = sp?.up ?? false;
            if (up) {
              cands.push({ rect: { x: msCenterX, y: -90 - stackH, w: PILL_W, h: stackH }, side: "above-ms" });
              cands.push({ rect: { x: msCenterX, y: 92, w: PILL_W, h: stackH }, side: "below-ms" });
            } else {
              cands.push({ rect: { x: msCenterX, y: 92, w: PILL_W, h: stackH }, side: "below-ms" });
              cands.push({ rect: { x: msCenterX, y: -90 - stackH, w: PILL_W, h: stackH }, side: "above-ms" });
            }
          }

          for (const c of cands) {
            if (fits(c.rect)) {
              chosenRect = c.rect;
              chosenSide = c.side;
              break;
            }
          }
          if (!chosenRect) {
            const base = cands[cands.length - 1] ?? { rect: { x: msSpot.x, y: 96, w: PILL_W, h: stackH }, side: "below-ms" as const };
            const dir = base.rect.y < 0 ? -1 : 1;
            let y = base.rect.y;
            for (let step = 0; step < 12 && !fits({ ...base.rect, y }); step++) y += dir * (PILL_H + 14);
            chosenRect = { ...base.rect, y };
            chosenSide = base.side;
          }
        }

        if (!chosenRect) continue;
        occupied.push(chosenRect);

        visible.forEach((item, idx) => {
          const pill: BrainstormPillSpot = {
            id: item.id,
            x: chosenRect!.x,
            y: chosenRect!.y + idx * (PILL_H + PILL_GAP),
            w: PILL_W,
            h: PILL_H,
            anchorId,
            side: chosenSide,
          };
          out.brainstormPills.push(pill);

          const ask = brainstorms.asks[item.id];
          if (!ask) return;
          const summary = brainstormSummary(brainstorms, item.id);
          const producedTargets = ask.produced.filter((tid) => !!out.spots[tid]);

          if (producedTargets.length > 0) {
            producedTargets.forEach((tid, tIdx) => {
              const ts = out.spots[tid]!;
              const role = plan.cards[tid]?.role;
              const tw = ts.w ?? (role === "work" ? TILE_W : role === "group" ? GROUP_W : CARD_W);
              const th = ts.h ?? (role === "work" ? TILE_H : 96);
              const fan = producedTargets.length > 1 ? (tIdx - (producedTargets.length - 1) / 2) * 14 : 0;
              const curve = buildLineageCurve(pill, ts, tw, th, fan);
              out.lineageArcs.push({
                id: `prod:${pill.id}->${tid}`,
                brainstormId: pill.id,
                targetId: tid,
                kind: "produced",
                tone: "done",
                ...curve,
              });
            });
          } else {
            // Subtle anchor connector when placed beside a feature or milestone (skip cluttering gate stack).
            const directTarget =
              (item.preferredFeatureId && out.spots[item.preferredFeatureId] ? item.preferredFeatureId : null) ??
              (ask.about && ask.about !== goal && out.spots[ask.about] ? ask.about : null) ??
              (anchorId !== goal && out.spots[anchorId] ? anchorId : null);
            if (directTarget) {
              const ts = out.spots[directTarget]!;
              const role = plan.cards[directTarget]?.role;
              const tw = ts.w ?? (role === "work" ? TILE_W : role === "group" ? GROUP_W : CARD_W);
              const th = ts.h ?? (role === "work" ? TILE_H : 92);
              const curve = buildLineageCurve(pill, ts, tw, th, 0);
              out.lineageArcs.push({
                id: `anc:${pill.id}->${directTarget}`,
                brainstormId: pill.id,
                targetId: directTarget,
                kind: "anchor",
                tone: summary.open ? "open" : "done",
                ...curve,
              });
            }
          }
        });

        if (hiddenIds.length > 0) {
          out.overflowPills.push({
            anchorId,
            ids: hiddenIds,
            x: chosenRect.x,
            y: chosenRect.y + visible.length * (PILL_H + PILL_GAP),
            w: PILL_W,
            h: OVERFLOW_PILL_H,
          });
        }
      }
    }
  }

  // Pass 6: Place compact deliverable pills cleanly beside Initiatives and Milestones
  // (features render their own compact deliverable chip right on the tile inside their plot).
  if (artifactsByCard) {
    const anchors = [...(groups.length ? [goal] : []), ...stops].filter(
      (id) => (artifactsByCard[id]?.length ?? 0) > 0 && !!out.spots[id],
    );
    if (anchors.length) {
      initOccupied();
      for (const anchorId of anchors) {
        const items = artifactsByCard[anchorId] ?? [];
        if (!items.length) continue;
        const visible = items.slice(0, MAX_ARTIFACT_PILLS_PER_ANCHOR);
        const hidden = items.slice(MAX_ARTIFACT_PILLS_PER_ANCHOR);
        const stackH =
          visible.length * ART_PILL_H +
          Math.max(0, visible.length - 1) * ART_PILL_GAP +
          (hidden.length ? ART_PILL_GAP + ART_OVERFLOW_H : 0);

        const isGate = anchorId === goal && groups.length > 0;
        const plot = plotByStop.get(anchorId);
        const msSpot = out.spots[anchorId]!;
        const sp = stopById.get(anchorId);

        let chosenRect: Rect | null = null;
        if (isGate) {
          const gateSpot = out.spots[goal]!;
          const cands: Rect[] = [
            { x: gateSpot.x, y: 106, w: ART_PILL_W, h: stackH },
            { x: gateSpot.x, y: -56 - stackH - 18, w: ART_PILL_W, h: stackH },
          ];
          for (const r of cands) {
            if (fits(r, 8)) {
              chosenRect = r;
              break;
            }
          }
          if (!chosenRect) {
            // Stack neatly below any existing pills under the gate.
            let y = 106;
            while (!fits({ x: gateSpot.x, y, w: ART_PILL_W, h: stackH }, 8) && y < 1200) y += ART_PILL_H + 10;
            chosenRect = { x: gateSpot.x, y, w: ART_PILL_W, h: stackH };
          }
        } else {
          const msCenterX = Math.round(msSpot.x + (GROUP_W - ART_PILL_W) / 2);
          const cands: Rect[] = [];
          if (plot) {
            // Prefer the clean opposite side of the milestone card from its plot, then beside/outside the plot.
            if (plot.y > 0) {
              cands.push({ x: msCenterX, y: -44 - stackH - 18, w: ART_PILL_W, h: stackH });
              cands.push({ x: Math.round(plot.x + (plot.w - ART_PILL_W) / 2), y: plot.y + plot.h + 14, w: ART_PILL_W, h: stackH });
            } else {
              cands.push({ x: msCenterX, y: 82, w: ART_PILL_W, h: stackH });
              cands.push({ x: Math.round(plot.x + (plot.w - ART_PILL_W) / 2), y: plot.y - stackH - 14, w: ART_PILL_W, h: stackH });
            }
          } else {
            const up = sp?.up ?? false;
            if (up) {
              cands.push({ x: msCenterX, y: -64 - stackH, w: ART_PILL_W, h: stackH });
              cands.push({ x: msCenterX, y: 118, w: ART_PILL_W, h: stackH });
            } else {
              cands.push({ x: msCenterX, y: 118, w: ART_PILL_W, h: stackH });
              cands.push({ x: msCenterX, y: -64 - stackH, w: ART_PILL_W, h: stackH });
            }
          }
          for (const r of cands) {
            if (fits(r, 8)) {
              chosenRect = r;
              break;
            }
          }
          if (!chosenRect) {
            const base = cands[0] ?? { x: msCenterX, y: 90, w: ART_PILL_W, h: stackH };
            const dir = base.y < 0 ? -1 : 1;
            let y = base.y;
            for (let step = 0; step < 12 && !fits({ ...base, y }, 8); step++) y += dir * (ART_PILL_H + 10);
            chosenRect = { ...base, y };
          }
        }

        if (!chosenRect) continue;
        occupied.push(chosenRect);

        visible.forEach((artifact, idx) => {
          out.artifactPills.push({
            anchorId,
            artifact,
            x: chosenRect!.x,
            y: chosenRect!.y + idx * (ART_PILL_H + ART_PILL_GAP),
            w: ART_PILL_W,
            h: ART_PILL_H,
          });
        });

        if (hidden.length > 0) {
          out.artifactOverflowPills.push({
            anchorId,
            artifacts: hidden,
            x: chosenRect.x,
            y: chosenRect.y + visible.length * (ART_PILL_H + ART_PILL_GAP),
            w: ART_PILL_W,
            h: ART_OVERFLOW_H,
          });
        }
      }
    }
  }

  return out;
}

/** Compute an optional anchor placement hint when starting a brainstorm on bare canvas inside an initiative. */
export function anchorHintForPoint(plan: Plan, layout: MapLayout, goal: string, worldX: number): AnchorHint | null {
  const milestones = (plan.kids[goal] ?? [])
    .filter((id) => plan.cards[id]?.role === "group" && !plan.cards[id]!.pencil && layout.spots[id])
    .map((id, idx) => ({ id, seq: Number.isFinite(plan.cards[id]!.seq) && plan.cards[id]!.seq < Number.MAX_SAFE_INTEGER ? plan.cards[id]!.seq : idx + 1, x: layout.spots[id]!.x }));
  if (!milestones.length) return null;
  if (worldX < milestones[0]!.x) {
    return { target: milestones[0]!.id, placement: "before", label: `Before M${milestones[0]!.seq}` };
  }
  for (let i = 0; i < milestones.length - 1; i++) {
    const a = milestones[i]!;
    const b = milestones[i + 1]!;
    if (worldX >= a.x && worldX < b.x) {
      return { target: b.id, placement: "before", label: `Between M${a.seq} & M${b.seq}` };
    }
  }
  const last = milestones[milestones.length - 1]!;
  return { target: last.id, placement: "after", label: `After M${last.seq}` };
}

/** Contextual "+ Milestone" card at the end of an initiative's roadmap track. */
export const ADD_MILESTONE_SPOT = "__add_milestone";

/** The box a layout fills, for fitting it to a window. Null when it shows nothing. */
export function boundsOf(layout: MapLayout): { x0: number; y0: number; x1: number; y1: number } | null {
  const spots = Object.values(layout.spots);
  if (!spots.length && !layout.plots.length && !layout.brainstormPills.length && !layout.artifactPills.length) return null;
  const x0s = [
    ...spots.map((s) => s.x),
    ...layout.plots.map((p) => p.x),
    ...layout.brainstormPills.map((p) => p.x),
    ...layout.overflowPills.map((p) => p.x),
    ...layout.artifactPills.map((p) => p.x),
    ...layout.artifactOverflowPills.map((p) => p.x),
    ...layout.trackAddSpots.map((p) => p.x),
    ...layout.trackLabels.map((l) => l.x - 90),
  ];
  const y0s = [
    ...spots.map((s) => s.y),
    ...layout.plots.map((p) => p.y),
    ...layout.brainstormPills.map((p) => p.y),
    ...layout.overflowPills.map((p) => p.y),
    ...layout.artifactPills.map((p) => p.y),
    ...layout.artifactOverflowPills.map((p) => p.y),
    ...layout.trackAddSpots.map((p) => p.y),
    ...layout.trackLabels.map((l) => l.y - 18),
  ];
  const x1s = [
    ...spots.map((s) => s.x + (s.w ?? CARD_W)),
    ...layout.plots.map((p) => p.x + p.w),
    ...layout.brainstormPills.map((p) => p.x + p.w),
    ...layout.overflowPills.map((p) => p.x + p.w),
    ...layout.artifactPills.map((p) => p.x + p.w),
    ...layout.artifactOverflowPills.map((p) => p.x + p.w),
    ...layout.trackAddSpots.map((p) => p.x + p.w),
    ...layout.trackLabels.map((l) => l.x + 90),
  ];
  const y1s = [
    ...spots.map((s) => s.y + (s.h ?? 130)),
    ...layout.plots.map((p) => p.y + p.h),
    ...layout.brainstormPills.map((p) => p.y + p.h),
    ...layout.overflowPills.map((p) => p.y + p.h),
    ...layout.artifactPills.map((p) => p.y + p.h),
    ...layout.artifactOverflowPills.map((p) => p.y + p.h),
    ...layout.trackAddSpots.map((p) => p.y + p.h),
    ...layout.trackLabels.map((l) => l.y + 18),
  ];
  return {
    x0: Math.min(...x0s),
    y0: Math.min(...y0s),
    x1: Math.max(...x1s),
    y1: Math.max(...y1s),
  };
}
