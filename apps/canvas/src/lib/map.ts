// Where the map puts each card. Positions are computed from the plan, never
// stored: the home map rings the goals round the centre (those in progress
// nearest), and a goal's own map is a road running left to right through
// its groups in order (by `sequence`), each with a plot of its work beside it.
// Milestones with feature dependencies or explicit feature sequence lay their
// work out as a left-to-right mini-roadmap DAG inside the plot, spacing
// milestones dynamically along the road so wider plots never overlap.
// Pure.
import type { Plan, State } from "./plan";

export interface Spot {
  x: number;
  y: number;
  /** Optional explicit width/height for variable-sized tiles (e.g. mini-road tiles). */
  w?: number;
  h?: number;
}
export interface Road {
  a: Spot;
  b: Spot;
  /** The state of the card the road leads to; "stem" joins a group to its plot. */
  kind: State | "stem";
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
}

/** A goal or group card's width, a work tile's size, and the minimum road span between two groups. */
export const CARD_W = 264;
export const GROUP_W = 224;
export const TILE_W = 176;
export const TILE_H = 58;
export const MINI_TILE_W = 188;
export const MINI_TILE_H = 68;
export const MINI_COL_GAP = 46;
export const MINI_ROW_GAP = 10;
export const SPAN = 430;
const GAP = 8;
const PLOT_GAP = 56;
const MINI_PAD_X = 18;
const MINI_PAD_TOP = 30;
const MINI_PAD_BOTTOM = 16;

const empty = (): MapLayout => ({ spots: {}, roads: [], plots: [], rings: [], faded: [], labels: [], stageLabels: [], depArcs: [] });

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

  // Order within each column: explicit sequence first, then average row of prerequisites in prior columns
  // (barycenter, reducing edge crossings), then status, then title.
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

/** One goal's map: the goal at the gate, its groups along the road, each group's work in a plot above or below
 *  (as a left-to-right mini-road DAG when features carry dependencies or sequence, else a 2-column grid),
 *  dynamically spaced along the road so wider plots never overlap, and `shelf` — its brainstorms — under the gate. */
export function goalMap(plan: Plan, goal: string, shelf: string[] = []): MapLayout {
  const out = empty();
  if (!plan.cards[goal]) return out;
  const all = plan.kids[goal] ?? [];
  const groups = all.filter((k) => plan.cards[k]!.role === "group");
  // A goal whose work hangs straight off it is its own single stop.
  const stops = groups.length ? groups : [goal];

  // Pass 1: compute each stop's plot layout and dimensions before placing milestones along the road.
  const stopPlans: StopPlan[] = stops.map((m, i) => {
    const work = (plan.kids[m] ?? []).filter((k) => plan.cards[k]!.role === "work");
    const up = i % 2 === 1;
    if (!work.length) {
      return { id: m, work, up, miniRoad: false, columns: [], colOf: {}, plotW: 0, plotH: 0, tileH: TILE_H, colHeights: [], innerH: 0 };
    }
    const { miniRoad, columns, colOf } = miniRoadColumns(plan, work);
    if (miniRoad) {
      const colHeights = columns.map((col) => col.length * MINI_TILE_H + Math.max(0, col.length - 1) * MINI_ROW_GAP);
      const innerH = Math.max(MINI_TILE_H, ...colHeights);
      const innerW = columns.length * MINI_TILE_W + Math.max(0, columns.length - 1) * MINI_COL_GAP;
      return {
        id: m,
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
    // Classic 2-column grid (unchanged geometry for unsequenced milestones without dependencies).
    const inPlot = new Set(work);
    const hasCrossPrereq = work.some((f) => (plan.deps[f] ?? []).some((p) => !inPlot.has(p)));
    const tileH = hasCrossPrereq ? MINI_TILE_H : TILE_H;
    const rows = Math.ceil(work.length / 2);
    const h = rows * (tileH + GAP) - GAP;
    return {
      id: m,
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
  });

  // Pass 2: compute horizontal center `cx` for each stop so no same-side plots or milestone cards overlap.
  const centers: number[] = [];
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

  // Pass 3: place gate, milestone cards, roads, plots, tiles, and stage headers.
  let prev: Spot | null = null;
  if (groups.length) {
    out.spots[goal] = { x: -(CARD_W + 116), y: -56 };
    prev = { x: -116, y: 0 };
  }

  const colByFeature = new Map<string, number>();
  const plotByStop = new Map<string, Plot>();

  stopPlans.forEach((sp, i) => {
    const cx = centers[i]!;
    const x = Math.round(cx - GROUP_W / 2);
    out.spots[sp.id] = { x, y: -44 };
    if (prev) out.roads.push({ a: prev, b: { x, y: 0 }, kind: plan.cards[sp.id]!.state });
    prev = { x: x + GROUP_W, y: 0 };
    if (!sp.work.length) return;

    const plotX = Math.round(cx - sp.plotW / 2);
    const plotY = sp.up ? -90 - sp.plotH : 96;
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
      a: { x: Math.round(cx), y: sp.up ? -44 : 60 },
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
  });

  // Pass 4: build directional dependency arrows (prerequisite -> dependent) among placed features.
  for (const sp of stopPlans) {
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
          // Cross-milestone on opposite sides of the road (stacked vertically / overlapping horizontally):
          // exit facing the road and sweep cleanly into the dependent's left edge so it never collides
          // with outgoing intra-milestone arrows on the dependent's right edge.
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

  if (prev) {
    const addX = Math.round(prev.x + 96);
    out.spots[ADD_MILESTONE_SPOT] = { x: addX, y: -26, w: 156, h: 52 };
    out.roads.push({ a: prev, b: { x: addX, y: 0 }, kind: "idle" });
  }

  if (shelf.length) {
    // One card under the gate opens the brainstorm tree; the questions themselves are drawn there, not as a list here.
    out.spots[BRAINSTORM_SPOT] = { x: -(CARD_W + 116), y: groups.length ? 110 : -44 };
  }
  return out;
}

/** The map's one brainstorm card, under the gate: what the brainstorm holds, and the way into its tree. */
export const BRAINSTORM_SPOT = "__brainstorm";
/** Contextual "+ Milestone" card at the end of an initiative's roadmap track. */
export const ADD_MILESTONE_SPOT = "__add_milestone";

/** The box a layout fills, for fitting it to a window. Null when it shows nothing. */
export function boundsOf(layout: MapLayout): { x0: number; y0: number; x1: number; y1: number } | null {
  const spots = Object.values(layout.spots);
  if (!spots.length && !layout.plots.length) return null;
  const x0s = [...spots.map((s) => s.x), ...layout.plots.map((p) => p.x)];
  const y0s = [...spots.map((s) => s.y), ...layout.plots.map((p) => p.y)];
  const x1s = [...spots.map((s) => s.x + (s.w ?? CARD_W)), ...layout.plots.map((p) => p.x + p.w)];
  const y1s = [...spots.map((s) => s.y + (s.h ?? 130)), ...layout.plots.map((p) => p.y + p.h)];
  return {
    x0: Math.min(...x0s),
    y0: Math.min(...y0s),
    x1: Math.max(...x1s),
    y1: Math.max(...y1s),
  };
}
