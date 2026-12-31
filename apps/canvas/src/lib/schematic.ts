// Pure data model and orthogonal schematic layout for Product & recursive Subsystem nodes.
// Built strictly from real graph nodes (Product, Subsystem, Initiative) and real graph edges
// (CONTAINS, FLOWS_TO, BUILDS, HAS_INITIATIVE, DEPENDS_ON) — zero JSON blobs, zero title matching.
import { progress, type Card, type Plan, type RawEdge, type RawNode } from "./plan.ts";

export type SubsystemState = "live" | "choke" | "open";
export type TraceKind = "live" | "manual" | "open";
export type InitiativePriority = "p0" | "p1" | "p2";

export interface OwnerRef {
  personId: string;
  personName: string;
  actor: string;
}

export interface OwnerEdge extends OwnerRef {
  targetId: string;
  targetType: "Product" | "Subsystem" | "Initiative";
}

export interface ViewerIdentity {
  actor: string;
  personId: string | null;
  personName: string | null;
}

export interface PersonProfile {
  personId: string;
  name: string;
  actor: string;
  altNames: string[];
  imageUrl: string | null;
}

export function cardPriority(card: Card | undefined | null): InitiativePriority | null {
  const raw = card?.props?.["priority"];
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (s === "p0" || s === "p1" || s === "p2") return s;
  return null;
}

export function priorityRank(p: InitiativePriority | null | undefined): number {
  if (p === "p0") return 0;
  if (p === "p1") return 1;
  if (p === "p2") return 2;
  return 3;
}

export interface ProductNode {
  id: string;
  name: string;
  tagline: string;
  mission: string;
  status: string;
  layer: string | null;
  layerOrder: number | null;
  order: number | null;
  workspaces: string[];
  subsystemIds: string[];
  initiativeIds: string[];
  owners: OwnerRef[];
}

export interface SubsystemNode {
  id: string;
  name: string;
  ref: string;
  summary: string;
  state: SubsystemState;
  col: number;
  row: number;
  order: number;
  featuredLayer: string | null;
  featuredLayerOrder: number | null;
  parentId: string | null;
  parentKind: "product" | "subsystem" | null;
  childIds: string[];
  initiativeIds: string[];
  owners: OwnerRef[];
}

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  signal: string;
  kind: TraceKind;
}

export interface FlowMetaRow {
  source: string;
  target: string;
  signal?: string | null;
  kind?: string | null;
}

export interface GoalNode {
  id: string;
  goalKey: string;
  name: string;
  description: string;
  target: number | null;
  targetUnit: string;
  targetDate: string;
  targetDateStatus: string;
  status: string;
  isPrimary: boolean;
  sequence: number | null;
  evidenceSummary: string;
  evidenceUrl: string;
  evidenceDate: string;
  parentId: string | null;
  childIds: string[];
  owners: OwnerRef[];
  organizationIds: string[];
  productIds: string[];
  initiativeIds: string[];
}

export interface GoalProgressNode {
  id: string;
  name: string;
  status: string;
  sequence?: number | null;
  target?: number | null;
}

export interface GoalProgress {
  goalId: string;
  isComplete: boolean;
  current: number;
  totalChildren: number;
  target: number | null;
  children: GoalProgress[];
  firstOpenLeafId: string | null;
}

export interface SchematicData {
  products: ProductNode[];
  productsById: Record<string, ProductNode>;
  subsystems: SubsystemNode[];
  subsystemsById: Record<string, SubsystemNode>;
  flows: FlowEdge[];
  /** Initiative ref_ids connected directly via Initiative -[:BUILDS]-> Subsystem. */
  buildsBySubsystem: Record<string, string[]>;
  /** Subsystem ref_ids built by each Initiative via Initiative -[:BUILDS]-> Subsystem. */
  buildsByInitiative: Record<string, string[]>;
  /** Initiative -[:DEPENDS_ON]-> Initiative edges. */
  initDepsByInit: Record<string, string[]>;
  /** Person -[:OWNS]-> Product / Subsystem / Initiative ownership edges. */
  owners: OwnerEdge[];
  /** Direct Person -[:OWNS]-> Initiative owners keyed by Initiative ref_id. */
  ownersByInitiative: Record<string, OwnerRef[]>;
  /** Signed-in viewer identity resolved on the server. */
  viewer: ViewerIdentity | null;
  /** Known Person nodes from the graph (name, actor, altNames, imageUrl). */
  people: PersonProfile[];
  /** Fractal Goal nodes (Goal -[:PARENT_OF]-> Goal). */
  goals: GoalNode[];
  goalsById: Record<string, GoalNode>;
  /** Primary company Goal ref_id (is_primary === true), if present. */
  primaryGoalId: string | null;
  /** Top-level Goal ref_ids linked to each Product via Goal -[:ABOUT]-> Product. */
  goalsByProduct: Record<string, string[]>;
}

function propStr(n: RawNode, key: string): string {
  const v = n.properties?.[key] ?? (n as unknown as Record<string, unknown>)[key];
  return typeof v === "string" ? v.trim() : "";
}

function propNum(n: RawNode, key: string): number | null {
  const v = n.properties?.[key];
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function propBool(n: RawNode, key: string): boolean {
  const v = n.properties?.[key];
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return v.trim().toLowerCase() === "true";
  return false;
}

function normState(raw: string): SubsystemState {
  const s = raw.trim().toLowerCase();
  if (s === "live" || s === "healthy" || s === "done") return "live";
  if (s === "choke" || s === "bottleneck" || s === "blocker" || s === "blocked") return "choke";
  return "open";
}

function normTraceKind(raw: unknown): TraceKind {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "manual" || s === "choke") return "manual";
  if (s === "open") return "open";
  return "live";
}

export function buildSchematic(
  rawProducts: RawNode[],
  rawSubsystems: RawNode[],
  rawEdges: RawEdge[],
  flowMeta: FlowMetaRow[],
  liveInitIds: ReadonlySet<string>,
  owners: OwnerEdge[] = [],
  viewer: ViewerIdentity | null = null,
  people: PersonProfile[] = [],
  rawGoals: RawNode[] = [],
  rawOrganizations: RawNode[] = [],
): SchematicData {
  const productsById: Record<string, ProductNode> = {};
  const products: ProductNode[] = [];

  for (const n of rawProducts) {
    if (!n.ref_id) continue;
    const name = propStr(n, "name") || n.name || "Untitled Product";
    const wsRaw = propStr(n, "workspaces");
    const workspaces = wsRaw
      ? wsRaw.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean)
      : [];
    const p: ProductNode = {
      id: n.ref_id,
      name,
      tagline: propStr(n, "tagline"),
      mission: propStr(n, "mission") || propStr(n, "description"),
      status: propStr(n, "status") || "active",
      layer: propStr(n, "layer") || null,
      layerOrder: propNum(n, "layer_order"),
      order: propNum(n, "order"),
      workspaces,
      subsystemIds: [],
      initiativeIds: [],
      owners: [],
    };
    productsById[p.id] = p;
    products.push(p);
  }
  products.sort((a, b) => a.name.localeCompare(b.name));

  const subsystemsById: Record<string, SubsystemNode> = {};
  const subsystems: SubsystemNode[] = [];

  for (const n of rawSubsystems) {
    if (!n.ref_id) continue;
    const name = propStr(n, "name") || n.name || "Untitled Subsystem";
    const order = propNum(n, "order") ?? 999;
    const colRaw = propNum(n, "col");
    const rowRaw = propNum(n, "row");
    const zeroIdx = order < 999 && order >= 1 ? order - 1 : 0;
    const col = colRaw !== null ? colRaw : zeroIdx % 3;
    const row = rowRaw !== null ? rowRaw : Math.floor(zeroIdx / 3);
    const sub: SubsystemNode = {
      id: n.ref_id,
      name,
      ref: propStr(n, "ref"),
      summary: propStr(n, "summary") || propStr(n, "description"),
      state: normState(propStr(n, "state")),
      col,
      row,
      order,
      featuredLayer: propStr(n, "featured_layer") || null,
      featuredLayerOrder: propNum(n, "featured_layer_order"),
      parentId: null,
      parentKind: null,
      childIds: [],
      initiativeIds: [],
      owners: [],
    };
    subsystemsById[sub.id] = sub;
    subsystems.push(sub);
  }

  const buildsBySubsystem: Record<string, string[]> = {};
  const buildsByInitiative: Record<string, string[]> = {};
  const initDepsByInit: Record<string, string[]> = {};

  // Index FLOWS_TO metadata (signal, kind) from Cypher query
  const flowMetaMap = new Map<string, { signal: string; kind: TraceKind }>();
  for (const row of flowMeta) {
    if (!row.source || !row.target) continue;
    flowMetaMap.set(`${row.source}|${row.target}`, {
      signal: typeof row.signal === "string" ? row.signal.trim() : "",
      kind: normTraceKind(row.kind),
    });
  }

  const flows: FlowEdge[] = [];
  const seenFlows = new Set<string>();
  const addUnique = (arr: string[], id: string) => {
    if (!arr.includes(id)) arr.push(id);
  };

  for (const e of rawEdges) {
    if (e.edge_type === "CONTAINS") {
      if (productsById[e.source] && subsystemsById[e.target]) {
        addUnique(productsById[e.source]!.subsystemIds, e.target);
        subsystemsById[e.target]!.parentId = e.source;
        subsystemsById[e.target]!.parentKind = "product";
      } else if (subsystemsById[e.source] && subsystemsById[e.target]) {
        addUnique(subsystemsById[e.source]!.childIds, e.target);
        subsystemsById[e.target]!.parentId = e.source;
        subsystemsById[e.target]!.parentKind = "subsystem";
      }
    } else if (e.edge_type === "HAS_INITIATIVE") {
      if (productsById[e.source] && liveInitIds.has(e.target)) {
        addUnique(productsById[e.source]!.initiativeIds, e.target);
      }
    } else if (e.edge_type === "BUILDS") {
      if (liveInitIds.has(e.source) && subsystemsById[e.target]) {
        addUnique(subsystemsById[e.target]!.initiativeIds, e.source);
        if (!buildsBySubsystem[e.target]) buildsBySubsystem[e.target] = [];
        addUnique(buildsBySubsystem[e.target]!, e.source);
        if (!buildsByInitiative[e.source]) buildsByInitiative[e.source] = [];
        addUnique(buildsByInitiative[e.source]!, e.target);
      }
    } else if (e.edge_type === "DEPENDS_ON") {
      if (liveInitIds.has(e.source) && liveInitIds.has(e.target)) {
        if (!initDepsByInit[e.source]) initDepsByInit[e.source] = [];
        addUnique(initDepsByInit[e.source]!, e.target);
      }
    } else if (e.edge_type === "FLOWS_TO") {
      if (subsystemsById[e.source] && subsystemsById[e.target]) {
        const k = `${e.source}|${e.target}`;
        if (!seenFlows.has(k)) {
          seenFlows.add(k);
          const meta = flowMetaMap.get(k);
          flows.push({
            id: k,
            from: e.source,
            to: e.target,
            signal: meta?.signal ?? "",
            kind: meta?.kind ?? "live",
          });
        }
      }
    }
  }

  // Also include any FLOWS_TO rows from Cypher that weren't in rawEdges
  for (const row of flowMeta) {
    if (!subsystemsById[row.source] || !subsystemsById[row.target]) continue;
    const k = `${row.source}|${row.target}`;
    if (seenFlows.has(k)) continue;
    seenFlows.add(k);
    flows.push({
      id: k,
      from: row.source,
      to: row.target,
      signal: typeof row.signal === "string" ? row.signal.trim() : "",
      kind: normTraceKind(row.kind),
    });
  }

  const sortSubIds = (ids: string[]) =>
    ids.sort((a, b) => {
      const sa = subsystemsById[a]!;
      const sb = subsystemsById[b]!;
      if (sa.order !== sb.order) return sa.order - sb.order;
      if (sa.ref !== sb.ref) return sa.ref.localeCompare(sb.ref);
      return sa.name.localeCompare(sb.name);
    });

  const ownersByInitiative: Record<string, OwnerRef[]> = {};
  for (const o of owners) {
    const ref: OwnerRef = { personId: o.personId, personName: o.personName, actor: o.actor };
    if (o.targetType === "Product" && productsById[o.targetId]) {
      if (!productsById[o.targetId]!.owners.some((x) => x.personId === o.personId)) {
        productsById[o.targetId]!.owners.push(ref);
      }
    } else if (o.targetType === "Subsystem" && subsystemsById[o.targetId]) {
      if (!subsystemsById[o.targetId]!.owners.some((x) => x.personId === o.personId)) {
        subsystemsById[o.targetId]!.owners.push(ref);
      }
    } else if (o.targetType === "Initiative" && liveInitIds.has(o.targetId)) {
      const list = (ownersByInitiative[o.targetId] ??= []);
      if (!list.some((x) => x.personId === o.personId)) {
        list.push(ref);
      }
    }
  }

  for (const p of products) sortSubIds(p.subsystemIds);
  for (const s of subsystems) sortSubIds(s.childIds);
  subsystems.sort((a, b) => (a.order !== b.order ? a.order - b.order : a.name.localeCompare(b.name)));

  // Fractal Goal nodes & edges (PARENT_OF, OWNS, ABOUT)
  const companyOrgIds = new Set<string>();
  const allOrgIds = new Set<string>();
  for (const org of rawOrganizations) {
    if (!org.ref_id) continue;
    allOrgIds.add(org.ref_id);
    if (propStr(org, "org_kind").toLowerCase() === "company") {
      companyOrgIds.add(org.ref_id);
    }
  }

  const peopleById = new Map<string, PersonProfile>();
  for (const person of people) {
    if (person.personId) peopleById.set(person.personId, person);
  }

  const goalsById: Record<string, GoalNode> = {};
  const goals: GoalNode[] = [];
  for (const n of rawGoals) {
    if (!n.ref_id) continue;
    const g: GoalNode = {
      id: n.ref_id,
      goalKey: propStr(n, "goal_key"),
      name: propStr(n, "name") || n.name || "Untitled Goal",
      description: propStr(n, "description"),
      target: propNum(n, "target"),
      targetUnit: propStr(n, "target_unit"),
      targetDate: propStr(n, "target_date"),
      targetDateStatus: propStr(n, "target_date_status").toLowerCase(),
      status: propStr(n, "status").toLowerCase() || "active",
      isPrimary: propBool(n, "is_primary"),
      sequence: propNum(n, "sequence"),
      evidenceSummary: propStr(n, "evidence_summary"),
      evidenceUrl: propStr(n, "evidence_url"),
      evidenceDate: propStr(n, "evidence_date"),
      parentId: null,
      childIds: [],
      owners: [],
      organizationIds: [],
      productIds: [],
      initiativeIds: [],
    };
    goalsById[g.id] = g;
    goals.push(g);
  }

  const goalsByProduct: Record<string, string[]> = {};
  for (const e of rawEdges) {
    if (e.edge_type === "PARENT_OF") {
      if (goalsById[e.source] && goalsById[e.target] && e.source !== e.target) {
        addUnique(goalsById[e.source]!.childIds, e.target);
        goalsById[e.target]!.parentId = e.source;
      }
    } else if (e.edge_type === "ABOUT") {
      if (goalsById[e.source] && productsById[e.target]) {
        addUnique(goalsById[e.source]!.productIds, e.target);
        const list = (goalsByProduct[e.target] ??= []);
        addUnique(list, e.source);
      } else if (goalsById[e.source] && allOrgIds.has(e.target)) {
        addUnique(goalsById[e.source]!.organizationIds, e.target);
      } else if (liveInitIds.has(e.source) && goalsById[e.target]) {
        addUnique(goalsById[e.target]!.initiativeIds, e.source);
      }
    } else if (e.edge_type === "OWNS") {
      const targetGoal = goalsById[e.target];
      const person = peopleById.get(e.source);
      if (targetGoal && person) {
        if (!targetGoal.owners.some((x) => x.personId === person.personId)) {
          targetGoal.owners.push({
            personId: person.personId,
            personName: person.name,
            actor: person.actor,
          });
        }
      }
    }
  }

  const sortGoalIds = (ids: string[]) =>
    ids.sort((a, b) => {
      const ga = goalsById[a]!;
      const gb = goalsById[b]!;
      const sa = ga.sequence ?? Number.POSITIVE_INFINITY;
      const sb = gb.sequence ?? Number.POSITIVE_INFINITY;
      if (sa !== sb) return sa - sb;
      const nameCmp = ga.name.localeCompare(gb.name);
      return nameCmp !== 0 ? nameCmp : ga.id.localeCompare(gb.id);
    });

  for (const g of goals) sortGoalIds(g.childIds);
  for (const ids of Object.values(goalsByProduct)) sortGoalIds(ids);
  goals.sort((a, b) => {
    const sa = a.sequence ?? Number.POSITIVE_INFINITY;
    const sb = b.sequence ?? Number.POSITIVE_INFINITY;
    if (sa !== sb) return sa - sb;
    return a.name.localeCompare(b.name);
  });

  // Pick the primary company Goal: isPrimary === true, preferring one linked to a company Organization
  const primaryCandidates = goals.filter((g) => g.isPrimary && g.status !== "dropped");
  primaryCandidates.sort((a, b) => {
    const aCompany = a.organizationIds.some((oid) => companyOrgIds.has(oid)) ? 0 : a.organizationIds.length > 0 ? 1 : a.productIds.length > 0 ? 2 : 3;
    const bCompany = b.organizationIds.some((oid) => companyOrgIds.has(oid)) ? 0 : b.organizationIds.length > 0 ? 1 : b.productIds.length > 0 ? 2 : 3;
    if (aCompany !== bCompany) return aCompany - bCompany;
    return a.name.localeCompare(b.name);
  });
  const primaryGoalId = primaryCandidates[0]?.id ?? null;

  return {
    products,
    productsById,
    subsystems,
    subsystemsById,
    flows,
    buildsBySubsystem,
    buildsByInitiative,
    initDepsByInit,
    owners,
    ownersByInitiative,
    viewer,
    people,
    goals,
    goalsById,
    primaryGoalId,
    goalsByProduct,
  };
}

/** Collect all Products, Subsystems, and Initiatives owned by the signed-in viewer. */
export function ownedScopeForViewer(data: SchematicData): {
  products: ProductNode[];
  subsystems: SubsystemNode[];
  initiativeIds: Set<string>;
} {
  const viewer = data.viewer;
  if (!viewer || (!viewer.actor && !viewer.personId)) {
    return { products: [], subsystems: [], initiativeIds: new Set() };
  }
  const matches = (o: OwnerRef) =>
    (viewer.personId && o.personId === viewer.personId) ||
    (viewer.actor && o.actor && o.actor === viewer.actor);

  const ownedProducts = data.products.filter((p) => p.owners.some(matches));
  const ownedProductIds = new Set(ownedProducts.map((p) => p.id));
  const ownedSubsystems = data.subsystems.filter((s) => s.owners.some(matches));

  const initiativeIds = new Set<string>();
  for (const [iid, list] of Object.entries(data.ownersByInitiative ?? {})) {
    if (list.some(matches)) initiativeIds.add(iid);
  }
  for (const p of ownedProducts) {
    for (const iid of p.initiativeIds) initiativeIds.add(iid);
    for (const sid of p.subsystemIds) {
      for (const iid of descendantInitiatives(data, sid)) initiativeIds.add(iid);
    }
  }
  for (const s of ownedSubsystems) {
    const parentProd = productOfSubsystem(data, s.id);
    if (parentProd && ownedProductIds.has(parentProd.id)) continue;
    for (const iid of descendantInitiatives(data, s.id)) initiativeIds.add(iid);
  }
  return { products: ownedProducts, subsystems: ownedSubsystems, initiativeIds };
}

/** Collect all unique Initiative ids building a Subsystem or any of its recursive descendants. */
export function descendantInitiatives(data: SchematicData, subsystemId: string): string[] {
  const out: string[] = [];
  const seenInits = new Set<string>();
  const seenSubs = new Set<string>();
  const walk = (sid: string) => {
    if (seenSubs.has(sid)) return;
    seenSubs.add(sid);
    const s = data.subsystemsById[sid];
    if (!s) return;
    for (const iid of s.initiativeIds) {
      if (!seenInits.has(iid)) {
        seenInits.add(iid);
        out.push(iid);
      }
    }
    for (const cid of s.childIds) walk(cid);
  };
  walk(subsystemId);
  return out;
}

/** Walk up CONTAINS parents to find the root Product of a Subsystem. */
export function productOfSubsystem(data: SchematicData, subsystemId: string): ProductNode | null {
  const seen = new Set<string>();
  let cur: SubsystemNode | undefined = data.subsystemsById[subsystemId];
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.parentKind === "product" && cur.parentId) {
      return data.productsById[cur.parentId] ?? null;
    }
    cur = cur.parentId ? data.subsystemsById[cur.parentId] : undefined;
  }
  return null;
}

/** Ancestor breadcrumb chain of Subsystems from top-level down to `subsystemId` (inclusive). */
export function subsystemChain(data: SchematicData, subsystemId: string): SubsystemNode[] {
  const chain: SubsystemNode[] = [];
  const seen = new Set<string>();
  let cur: SubsystemNode | undefined = data.subsystemsById[subsystemId];
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    if (cur.parentKind === "subsystem" && cur.parentId) {
      cur = data.subsystemsById[cur.parentId];
    } else {
      break;
    }
  }
  return chain;
}

/** Orthogonal 90-degree Manhattan bus routing between two grid-aligned boxes. */
export function routeOrthogonal(
  from: { x: number; y: number; w: number; h: number; col: number; row: number },
  to: { x: number; y: number; w: number; h: number; col: number; row: number },
  laneOffsetY = 0,
  labelShiftX = 0,
): { d: string; x1: number; y1: number; x2: number; y2: number; midX: number; midY: number; horizontal: boolean } {
  if (from.row === to.row) {
    const goRight = to.col > from.col;
    const x1 = goRight ? from.x + from.w : from.x;
    const x2 = goRight ? to.x - 6 : to.x + to.w + 6;
    const y = Math.round(from.y + from.h / 2);
    return {
      d: `M ${x1} ${y} H ${x2}`,
      x1,
      y1: y,
      x2,
      y2: y,
      midX: Math.round((x1 + x2) / 2),
      midY: y,
      horizontal: true,
    };
  }

  const goDown = to.row > from.row;
  const y1 = goDown ? from.y + from.h : from.y;
  const y2 = goDown ? to.y - 6 : to.y + to.h + 6;
  const colDelta = to.col - from.col;
  const x1 = Math.round(from.x + from.w / 2 + (colDelta < 0 ? -56 : colDelta > 0 ? 56 : 0));
  const x2 = Math.round(to.x + to.w / 2 + (colDelta < 0 ? 56 : colDelta > 0 ? -56 : 0));
  const midY = Math.round((y1 + y2) / 2 + laneOffsetY);

  if (Math.abs(x1 - x2) < 4) {
    return {
      d: `M ${x1} ${y1} V ${y2}`,
      x1,
      y1,
      x2: x1,
      y2,
      midX: x1,
      midY: Math.round((y1 + y2) / 2),
      horizontal: false,
    };
  }

  return {
    d: `M ${x1} ${y1} V ${midY} H ${x2} V ${y2}`,
    x1,
    y1,
    x2,
    y2,
    midX: Math.round((x1 + x2) / 2 + labelShiftX),
    midY,
    horizontal: true,
  };
}

/** Route a set of flows between grid boxes, staggering cross-row buses in the same vertical channel
 *  so neither wires nor signal labels overlap. */
function routeFlowTraces(
  flows: FlowEdge[],
  byId: Record<string, { x: number; y: number; w: number; h: number; col: number; row: number }>,
): OrthoTrace[] {
  const valid = flows.filter((f) => Boolean(byId[f.from] && byId[f.to]));
  // Group cross-row non-vertical traces by vertical channel (minRow) to assign distinct Y lanes.
  const channelMembers = new Map<number, FlowEdge[]>();
  const verticalColsByChannel = new Map<number, Set<number>>();

  for (const f of valid) {
    const a = byId[f.from]!;
    const b = byId[f.to]!;
    if (a.row === b.row) continue;
    const ch = Math.min(a.row, b.row);
    if (a.col === b.col) {
      if (!verticalColsByChannel.has(ch)) verticalColsByChannel.set(ch, new Set());
      verticalColsByChannel.get(ch)!.add(a.col);
    } else {
      if (!channelMembers.has(ch)) channelMembers.set(ch, []);
      channelMembers.get(ch)!.push(f);
    }
  }

  const laneByFlow = new Map<string, number>();
  for (const [, list] of channelMembers) {
    // Sort by horizontal span so wider spans sit on an outer lane and shorter ones sit cleanly apart
    const sorted = [...list].sort((f1, f2) => {
      const a1 = byId[f1.from]!;
      const b1 = byId[f1.to]!;
      const a2 = byId[f2.from]!;
      const b2 = byId[f2.to]!;
      return Math.abs(a1.col - b1.col) - Math.abs(a2.col - b2.col);
    });
    const n = sorted.length;
    sorted.forEach((f, idx) => {
      const step = n <= 2 ? 26 : 22;
      const offset = n === 1 ? 0 : Math.round((idx - (n - 1) / 2) * step);
      laneByFlow.set(f.id, offset);
    });
  }

  return valid.map((f) => {
    const a = byId[f.from]!;
    const b = byId[f.to]!;
    const ch = Math.min(a.row, b.row);
    const laneY = laneByFlow.get(f.id) ?? 0;
    // If a cross-row trace spans across a column that has a straight vertical trace, shift its symbol/label
    // cleanly into the side gap so it never collides with the vertical trace's label.
    let labelShiftX = 0;
    if (a.row !== b.row && Math.abs(a.col - b.col) >= 2) {
      const midCol = Math.round((a.col + b.col) / 2);
      if (verticalColsByChannel.get(ch)?.has(midCol)) {
        labelShiftX = b.col > a.col ? 190 : -190;
      }
    }
    const r = routeOrthogonal(a, b, laneY, labelShiftX);
    return { id: f.id, ...r, signal: f.signal, kind: f.kind };
  });
}

export interface ProductModuleBox {
  subsystem: SubsystemNode;
  x: number;
  y: number;
  w: number;
  h: number;
  col: number;
  row: number;
  initCards: Card[];
}

export interface OrthoTrace {
  id: string;
  d: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  midX: number;
  midY: number;
  horizontal: boolean;
  signal: string;
  kind: TraceKind;
}

const L1_CARD_W = 330;
const L1_CARD_H = 186;
const L1_GAP_X = 148;
const L1_GAP_Y = 112;
const L1_MAP_W = 3 * L1_CARD_W + 2 * L1_GAP_X; // 1286

export function layoutProductDiagram(product: ProductNode, data: SchematicData, plan: Plan, measuredHeaderH?: number) {
  const missionText = product.mission || product.tagline || "";
  const estLines = Math.max(1, Math.ceil(missionText.length / 86));
  const fallbackH = 90 + estLines * 21;
  const headerH = measuredHeaderH && measuredHeaderH > 0 ? measuredHeaderH : fallbackH;
  const startY = headerH + 40;
  const topSubs = product.subsystemIds.map((id) => data.subsystemsById[id]).filter((s): s is SubsystemNode => Boolean(s));
  const cols = topSubs.length <= 2 ? Math.max(1, topSubs.length) : 3;

  const boxes: ProductModuleBox[] = topSubs.map((sub, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const initIds = descendantInitiatives(data, sub.id);
    const initCards = initIds.map((id) => plan.cards[id]).filter((c): c is Card => Boolean(c && !c.pencil));
    return {
      subsystem: sub,
      col,
      row,
      x: col * (L1_CARD_W + L1_GAP_X),
      y: startY + row * (L1_CARD_H + L1_GAP_Y),
      w: L1_CARD_W,
      h: L1_CARD_H,
      initCards,
    };
  });

  const byId: Record<string, ProductModuleBox> = {};
  for (const b of boxes) byId[b.subsystem.id] = b;

  const topIdSet = new Set(topSubs.map((s) => s.id));
  const topFlows = data.flows.filter((f) => topIdSet.has(f.from) && topIdSet.has(f.to));
  const traces = routeFlowTraces(topFlows, byId);

  const rows = Math.max(1, Math.ceil(topSubs.length / cols));
  const worldW = L1_MAP_W;
  const worldH = startY + rows * L1_CARD_H + (rows - 1) * L1_GAP_Y;

  const productInitCards = product.initiativeIds
    .map((id) => plan.cards[id])
    .filter((c): c is Card => Boolean(c && !c.pencil));

  return { boxes, byId, traces, worldW, worldH, productInitCards };
}

export interface CircuitBlockBox {
  subsystem: SubsystemNode;
  x: number;
  y: number;
  w: number;
  h: number;
  col: number;
  row: number;
}

export interface CircuitInitBox {
  card: Card;
  x: number;
  y: number;
  w: number;
  h: number;
  col: number;
  targetSubIds: string[];
  milestonesCount: number;
  featuresDone: number;
  featuresTotal: number;
  dependsOn: string[];
}

export function layoutSubsystemCircuit(subsystem: SubsystemNode, data: SchematicData, plan: Plan, measuredHeaderH?: number) {
  const siblingFlowsIn = data.flows.filter((f) => f.to === subsystem.id && data.subsystemsById[f.from]?.parentId === subsystem.parentId);
  const siblingFlowsOut = data.flows.filter((f) => f.from === subsystem.id && data.subsystemsById[f.to]?.parentId === subsystem.parentId);
  const hasSiblingFlows = siblingFlowsIn.length > 0 || siblingFlowsOut.length > 0;
  const estLines = Math.max(1, Math.ceil((subsystem.summary || "").length / 86));
  const fallbackH = (hasSiblingFlows ? 108 : 76) + estLines * 20;
  const headerH = measuredHeaderH && measuredHeaderH > 0 ? measuredHeaderH : fallbackH;

  const boardY = headerH + 38;
  const padX = 28;
  const padTop = 34;
  const icW = 296;
  const icH = 114;
  const gapX = 148;
  const gapY = 116;

  const children = subsystem.childIds
    .map((id) => data.subsystemsById[id])
    .filter((s): s is SubsystemNode => Boolean(s));

  const icBoxes: CircuitBlockBox[] = children.map((child, idx) => {
    const col = child.col >= 0 && child.col <= 4 ? child.col : idx % 3;
    const row = child.row >= 0 && child.row <= 8 ? child.row : Math.floor(idx / 3);
    return {
      subsystem: child,
      col,
      row,
      x: padX + col * (icW + gapX),
      y: boardY + padTop + row * (icH + gapY),
      w: icW,
      h: icH,
    };
  });

  const icById: Record<string, CircuitBlockBox> = {};
  for (const box of icBoxes) icById[box.subsystem.id] = box;

  const maxCol = icBoxes.reduce((m, b) => Math.max(m, b.col), 2);
  const maxRow = icBoxes.reduce((m, b) => Math.max(m, b.row), 1);
  const boardW = Math.max(1240, padX * 2 + (maxCol + 1) * icW + maxCol * gapX);
  const boardH = icBoxes.length > 0 ? padTop + (maxRow + 1) * icH + maxRow * gapY + 28 : 96;

  const childIdSet = new Set(children.map((c) => c.id));
  const childFlows = data.flows.filter((f) => childIdSet.has(f.from) && childIdSet.has(f.to));
  const orthoTraces = routeFlowTraces(childFlows, icById);

  // Initiatives building this subsystem or any of its children (real BUILDS edges)
  const initBoardY = boardY + boardH + 46;
  const localInitIds = descendantInitiatives(data, subsystem.id);
  const localInitCards = localInitIds
    .map((id) => plan.cards[id])
    .filter((c): c is Card => Boolean(c && !c.pencil));
  const localInitSet = new Set(localInitCards.map((c) => c.id));

  // Column layout by DEPENDS_ON DAG among local initiatives
  const colMemo = new Map<string, number>();
  const getCol = (id: string, stack = new Set<string>()): number => {
    if (colMemo.has(id)) return colMemo.get(id)!;
    if (stack.has(id)) return 0;
    stack.add(id);
    const deps = (data.initDepsByInit[id] ?? []).filter((d) => localInitSet.has(d));
    const col = deps.length === 0 ? 0 : 1 + Math.max(...deps.map((d) => getCol(d, stack)));
    colMemo.set(id, col);
    return col;
  };

  const columns: Card[][] = [];
  for (const card of localInitCards) {
    const c = getCol(card.id);
    while (columns.length <= c) columns.push([]);
    columns[c]!.push(card);
  }

  const stateOrder = (s: Card["state"]) => (s === "block" ? 0 : s === "prog" ? 1 : s === "idle" ? 2 : 3);
  for (const colItems of columns) {
    colItems.sort((a, b) => {
      const pa = priorityRank(cardPriority(a));
      const pb = priorityRank(cardPriority(b));
      if (pa !== pb) return pa - pb;
      const sa = stateOrder(a.state);
      const sb = stateOrder(b.state);
      if (sa !== sb) return sa - sb;
      return a.title.localeCompare(b.title);
    });
  }

  const initW = 312;
  const initH = 124;
  const initGapX = 96;
  const initGapY = 20;
  const initStartY = initBoardY + 30;

  const initBoxes: CircuitInitBox[] = [];
  const initById: Record<string, CircuitInitBox> = {};
  let maxInitBottom = initStartY + initH;
  let maxInitRight = boardW;

  columns.forEach((colItems, colIdx) => {
    const x = padX + colIdx * (initW + initGapX);
    colItems.forEach((card, rowIdx) => {
      const y = initStartY + rowIdx * (initH + initGapY);
      const targetSubIds = (data.buildsByInitiative[card.id] ?? []).filter((sid) => childIdSet.has(sid));
      const p = progress(plan, card.id);
      const milestonesCount = (plan.kids[card.id] ?? []).filter((kid) => !plan.cards[kid]?.pencil).length;
      const box: CircuitInitBox = {
        card,
        x,
        y,
        w: initW,
        h: initH,
        col: colIdx,
        targetSubIds,
        milestonesCount,
        featuresDone: p.done,
        featuresTotal: p.total,
        dependsOn: data.initDepsByInit[card.id] ?? [],
      };
      initBoxes.push(box);
      initById[card.id] = box;
      maxInitBottom = Math.max(maxInitBottom, y + initH);
      maxInitRight = Math.max(maxInitRight, x + initW + padX);
    });
  });

  // Orthogonal DEPENDS_ON traces between local initiatives
  const depTraces: Array<{ id: string; d: string; x1: number; y1: number }> = [];
  for (const box of initBoxes) {
    for (const depId of box.dependsOn) {
      const upstream = initById[depId];
      if (!upstream) continue;
      const x1 = upstream.x + upstream.w;
      const y1 = Math.round(upstream.y + upstream.h / 2);
      const x2 = box.x - 6;
      const y2 = Math.round(box.y + box.h / 2);
      const midX = Math.round((x1 + x2) / 2);
      depTraces.push({
        id: `dep-${upstream.card.id}-${box.card.id}`,
        d: `M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`,
        x1,
        y1,
      });
    }
  }

  // Orthogonal blue BUILDS jumper wires from each Initiative up to its target child Subsystem(s)
  const jumperTraces: Array<{ id: string; initId: string; subId: string; d: string; x1: number; y1: number; x2: number; y2: number }> = [];
  initBoxes.forEach((ibox, iIdx) => {
    ibox.targetSubIds.forEach((subId, tIdx) => {
      const ic = icById[subId];
      if (!ic) return;
      const x1 = Math.round(ibox.x + ibox.w / 2 + (tIdx === 0 ? -18 : 18));
      const y1 = ibox.y;
      const x2 = Math.round(ic.x + ic.w / 2 + (iIdx % 2 === 0 ? -24 : 24));
      const y2 = ic.y + ic.h;
      const busY = Math.round(boardY + boardH + 14 + ((iIdx * 2 + tIdx) % 4) * 7);
      jumperTraces.push({
        id: `jmp-${ibox.card.id}-${subId}`,
        initId: ibox.card.id,
        subId,
        d: `M ${x1} ${y1} V ${busY} H ${x2} V ${y2}`,
        x1,
        y1,
        x2,
        y2,
      });
    });
  });

  const worldW = Math.max(boardW, maxInitRight);
  const initBoardH = initBoxes.length > 0 ? Math.max(150, maxInitBottom - initBoardY + 20) : 96;
  const worldH = initBoardY + initBoardH;

  return {
    boardY,
    boardW,
    boardH,
    icBoxes,
    orthoTraces,
    initBoardY,
    initBoardH,
    initBoxes,
    depTraces,
    jumperTraces,
    siblingFlowsIn,
    siblingFlowsOut,
    worldW,
    worldH,
    liveCount: children.filter((c) => c.state === "live").length,
    chokeCount: children.filter((c) => c.state === "choke").length,
    openCount: children.filter((c) => c.state === "open").length,
  };
}

export interface SubsystemHealthCounts {
  live: number;
  choke: number;
  open: number;
  total: number;
}

/** Recursively count live / choke / open Subsystems contained by a Product. */
export function productSubsystemHealth(data: SchematicData, productId: string): SubsystemHealthCounts {
  const product = data.productsById[productId];
  if (!product) return { live: 0, choke: 0, open: 0, total: 0 };
  const seen = new Set<string>();
  let live = 0;
  let choke = 0;
  let open = 0;
  const walk = (sid: string) => {
    if (seen.has(sid)) return;
    seen.add(sid);
    const s = data.subsystemsById[sid];
    if (!s) return;
    if (s.state === "live") live += 1;
    else if (s.state === "choke") choke += 1;
    else open += 1;
    for (const cid of s.childIds) walk(cid);
  };
  for (const sid of product.subsystemIds) walk(sid);
  return { live, choke, open, total: live + choke + open };
}

export interface CompanyCardBox {
  id: string;
  cardKind: "product" | "subsystem";
  name: string;
  summary: string;
  order: number;
  bandKey: string;
  bandIndex: number;
  bandRowIndex: number;
  row: number;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
  isBar?: boolean;
  product?: ProductNode;
  health?: SubsystemHealthCounts;
  topSubsystems?: SubsystemNode[];
  subsystem?: SubsystemNode;
  parentProduct?: ProductNode | null;
  connectionCount: number;
  hiddenConnectionCount: number;
}

export interface CompanyBandBox {
  key: string;
  label: string;
  isFallback: boolean;
  isFoundation: boolean;
  minOrder: number;
  rowIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
  cards: CompanyCardBox[];
}

export interface CompanyFlowDetail {
  fromSubId: string;
  fromSubName: string;
  toSubId: string;
  toSubName: string;
  fromCardId: string;
  toCardId: string;
  signal: string;
  kind: TraceKind;
}

export interface CompanyFlowEdge {
  id: string;
  from: string;
  to: string;
  signal: string;
  signals: string[];
  details: CompanyFlowDetail[];
  kind: TraceKind;
  edgeCount: number;
}

export interface CompanyFlowBundle {
  id: string;
  a: string;
  b: string;
  from: string;
  to: string;
  bidirectional: boolean;
  signal: string;
  signals: string[];
  details: CompanyFlowDetail[];
  kind: TraceKind;
  edgeCount: number;
  inDefaultView: boolean;
  rowSpan: number;
}

export interface CompanyTrace extends OrthoTrace {
  from: string;
  to: string;
  bidirectional?: boolean;
  signals: string[];
  details: CompanyFlowDetail[];
  edgeCount: number;
  tier: "default" | "band" | "detail";
  cardIds: string[];
}

export interface CompanySchematicLayout {
  bands: CompanyBandBox[];
  cards: CompanyCardBox[];
  cardsById: Record<string, CompanyCardBox>;
  flows: CompanyFlowEdge[];
  bundles: CompanyFlowBundle[];
  traces: CompanyTrace[];
  detailTraces: CompanyTrace[];
  worldW: number;
  worldH: number;
  productCount: number;
  pinnedCount: number;
  health: SubsystemHealthCounts;
}

const L0_PRODUCT_MIN_W = 360;
const L0_PRODUCT_SINGLE_MAX_W = 640;
const L0_PRODUCT_BASE_H = 158;
const L0_MINI_H = 44;
const L0_MINI_GAP = 8;
const L0_SUB_W = 248;
const L0_SUB_H = 152;
const L0_BAR_H = 82;
const L0_PRODUCT_GAP_X = 128;
const L0_SUB_GAP_X = 20;
const L0_SIDE_BAND_GAP_X = 128;
const L0_CARD_GAP_Y = 24;
const L0_BAND_PAD_X = 26;
const L0_SIDE_BAND_PAD_X = 22;
const L0_BAND_PAD_TOP = 32;
const L0_BAND_PAD_BOTTOM = 22;
const L0_BAND_GAP_Y = 92;
const L0_MAX_COLS = 5;
const L0_MIN_WORLD_W = 1340;

/** Resolve the Level 0 card id that represents a Subsystem: the closest pinned
 *  ancestor (or itself) on Level 0, falling back to its root Product. */
function level0OwnerOfSubsystem(
  data: SchematicData,
  subsystemId: string,
  featuredIds: ReadonlySet<string>,
): string | null {
  const seen = new Set<string>();
  let cur: SubsystemNode | undefined = data.subsystemsById[subsystemId];
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (featuredIds.has(cur.id)) return cur.id;
    if (cur.parentKind === "product" && cur.parentId) {
      return data.productsById[cur.parentId]?.id ?? null;
    }
    cur = cur.parentId ? data.subsystemsById[cur.parentId] : undefined;
  }
  return null;
}

function combineFlowKinds(kinds: readonly TraceKind[]): TraceKind {
  if (kinds.length === 0) return "live";
  const allLive = kinds.every((k) => k === "live");
  if (allLive) return "live";
  const allOpen = kinds.every((k) => k === "open");
  if (allOpen) return "open";
  return "manual";
}

function summarizeSignals(signals: readonly string[], maxItems = 1): string {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const s of signals) {
    const t = s.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(t);
    }
  }
  if (unique.length === 0) return "";
  if (unique.length <= maxItems) return unique.join(" · ");
  const head = unique.slice(0, maxItems).join(" · ");
  return `${head} · +${unique.length - maxItems}`;
}

function productCardHeight(topSubCount: number): number {
  if (topSubCount <= 0) return L0_PRODUCT_BASE_H;
  const cols = topSubCount <= 1 ? 1 : topSubCount <= 4 ? 2 : 3;
  const rows = Math.ceil(topSubCount / cols);
  return L0_PRODUCT_BASE_H + 10 + rows * L0_MINI_H + (rows - 1) * L0_MINI_GAP;
}

/** Check whether two cards in the same visual row are horizontally adjacent with room for a label. */
function areHorizontallyAdjacent(
  a: CompanyCardBox,
  b: CompanyCardBox,
  allCards: readonly CompanyCardBox[],
): { adjacent: boolean; gap: number; left: CompanyCardBox; right: CompanyCardBox } {
  const left = a.x <= b.x ? a : b;
  const right = a.x <= b.x ? b : a;
  if (a.bandRowIndex !== b.bandRowIndex || Math.abs(a.y - b.y) > 40) {
    return { adjacent: false, gap: 0, left, right };
  }
  const gap = right.x - (left.x + left.w);
  if (gap < 64) return { adjacent: false, gap, left, right };
  // Ensure no other card lies horizontally between left and right on the same row.
  const blocked = allCards.some(
    (c) =>
      c.id !== left.id &&
      c.id !== right.id &&
      c.bandRowIndex === left.bandRowIndex &&
      c.x >= left.x + left.w - 4 &&
      c.x + c.w <= right.x + 4,
  );
  return { adjacent: !blocked, gap, left, right };
}

/** Route bundled Level 0 flows into calm default traces + non-crossing detail traces. */
function routeCompanyBundles(
  bundles: CompanyFlowBundle[],
  bands: CompanyBandBox[],
  cards: CompanyCardBox[],
  byId: Record<string, CompanyCardBox>,
  worldW: number,
  worldBottomY: number,
): { traces: CompanyTrace[]; detailTraces: CompanyTrace[] } {
  const bandsByRow = new Map<number, CompanyBandBox[]>();
  for (const b of bands) {
    let arr = bandsByRow.get(b.rowIndex);
    if (!arr) {
      arr = [];
      bandsByRow.set(b.rowIndex, arr);
    }
    arr.push(b);
  }
  const foundationBand = bands.find((b) => b.isFoundation) ?? null;
  const foundationCardIds = new Set(foundationBand ? foundationBand.cards.map((c) => c.id) : []);

  const traces: CompanyTrace[] = [];
  const detailTraces: CompanyTrace[] = [];

  // Track which upper cards receive aggregated foundation band connectors in the default view.
  const foundationToUpper = new Map<
    string,
    {
      upperCard: CompanyCardBox;
      details: CompanyFlowDetail[];
      signals: string[];
      kinds: TraceKind[];
      hasUp: boolean;
      hasDown: boolean;
      cardIds: Set<string>;
      edgeCount: number;
    }
  >();

  // Collect adjacent-row non-bar, non-foundation bundles for channel staggering.
  const adjRowNormal: CompanyFlowBundle[] = [];
  const detailOnlyBundles: CompanyFlowBundle[] = [];

  for (const b of bundles) {
    const ca = byId[b.from];
    const cb = byId[b.to];
    if (!ca || !cb || ca.id === cb.id) continue;

    const aIsFound = foundationCardIds.has(ca.id);
    const bIsFound = foundationCardIds.has(cb.id);
    const touchesFoundation = aIsFound || bIsFound;

    // 1. Same-row horizontally adjacent with generous gap -> calm horizontal arrow.
    if (ca.bandRowIndex === cb.bandRowIndex) {
      const horiz = areHorizontallyAdjacent(ca, cb, cards);
      if (horiz.adjacent && !touchesFoundation) {
        const goRight = cb.x >= ca.x;
        const y = Math.round((ca.y + ca.h / 2 + cb.y + cb.h / 2) / 2);
        const startInset = b.bidirectional ? 6 : 0;
        const endInset = 6;
        const x1 = goRight ? ca.x + ca.w + startInset : ca.x - startInset;
        const x2 = goRight ? cb.x - endInset : cb.x + cb.w + endInset;
        const trace: CompanyTrace = {
          id: b.id,
          from: b.from,
          to: b.to,
          bidirectional: b.bidirectional,
          d: `M ${x1} ${y} H ${x2}`,
          x1,
          y1: y,
          x2,
          y2: y,
          midX: Math.round((x1 + x2) / 2),
          midY: y,
          horizontal: true,
          signal: b.signal,
          signals: b.signals,
          details: b.details,
          kind: b.kind,
          edgeCount: b.edgeCount,
          tier: "default",
          cardIds: [ca.id, cb.id],
        };
        b.inDefaultView = true;
        traces.push(trace);
        continue;
      }
      detailOnlyBundles.push(b);
      continue;
    }

    // 2. Adjacent-row bundles (rowSpan === 1)
    if (b.rowSpan === 1) {
      // 2a. Foundation band -> row directly above: aggregate into calm band-level connector per upper card,
      //     and keep individual card-to-card trace in detailTraces for hover/click!
      if (touchesFoundation && foundationBand) {
        const upperCard = aIsFound ? cb : ca;
        const foundCard = aIsFound ? ca : cb;
        let bucket = foundationToUpper.get(upperCard.id);
        if (!bucket) {
          bucket = {
            upperCard,
            details: [],
            signals: [],
            kinds: [],
            hasUp: false,
            hasDown: false,
            cardIds: new Set([upperCard.id]),
            edgeCount: 0,
          };
          foundationToUpper.set(upperCard.id, bucket);
        }
        bucket.cardIds.add(foundCard.id);
        bucket.details.push(...b.details);
        bucket.signals.push(...b.signals);
        bucket.kinds.push(b.kind);
        bucket.edgeCount += b.edgeCount;
        if (b.bidirectional) {
          bucket.hasUp = true;
          bucket.hasDown = true;
        } else if (b.from === foundCard.id) {
          bucket.hasUp = true;
        } else {
          bucket.hasDown = true;
        }
        detailOnlyBundles.push(b);
        continue;
      }

      // 2b. One side is a full-width connector bar -> pure straight vertical line aligned with partner center X!
      if (ca.isBar || cb.isBar) {
        const bar = ca.isBar ? ca : cb;
        const other = ca.isBar ? cb : ca;
        const goDown = cb.bandRowIndex > ca.bandRowIndex;
        const rawX = Math.round(other.x + other.w / 2);
        const x = Math.max(bar.x + 48, Math.min(bar.x + bar.w - 48, rawX));
        const startInset = b.bidirectional ? 6 : 0;
        const endInset = 6;
        const y1 = goDown ? ca.y + ca.h + startInset : ca.y - startInset;
        const y2 = goDown ? cb.y - endInset : cb.y + cb.h + endInset;
        const trace: CompanyTrace = {
          id: b.id,
          from: b.from,
          to: b.to,
          bidirectional: b.bidirectional,
          d: `M ${x} ${y1} V ${y2}`,
          x1: x,
          y1,
          x2: x,
          y2,
          midX: x,
          midY: Math.round((y1 + y2) / 2),
          horizontal: false,
          signal: b.signal,
          signals: b.signals,
          details: b.details,
          kind: b.kind,
          edgeCount: b.edgeCount,
          tier: "default",
          cardIds: [ca.id, cb.id],
        };
        b.inDefaultView = true;
        traces.push(trace);
        continue;
      }

      // 2c. General adjacent-row card-to-card
      b.inDefaultView = true;
      adjRowNormal.push(b);
      continue;
    }

    // 3. Skip-row bundles (rowSpan >= 2) -> keep default view calm, reveal cleanly via outer gutters on hover/select.
    detailOnlyBundles.push(b);
  }

  // Emit aggregated foundation band-level connectors (straight vertical lines from foundation band top to each upper card)
  if (foundationBand) {
    for (const [upperId, bucket] of foundationToUpper) {
      const u = bucket.upperCard;
      const x = Math.round(u.x + u.w / 2);
      const bidir = bucket.hasUp && bucket.hasDown;
      const upFromFound = bucket.hasUp || !bucket.hasDown;
      const startInset = bidir ? 6 : 0;
      const endInset = 6;
      const y1 = upFromFound ? foundationBand.y - startInset : u.y + u.h + startInset;
      const y2 = upFromFound ? u.y + u.h + endInset : foundationBand.y - endInset;
      traces.push({
        id: `l0-band-${foundationBand.key}-${upperId}`,
        from: upFromFound ? foundationBand.key : upperId,
        to: upFromFound ? upperId : foundationBand.key,
        bidirectional: bidir,
        d: `M ${x} ${y1} V ${y2}`,
        x1: x,
        y1,
        x2: x,
        y2,
        midX: x,
        midY: Math.round((y1 + y2) / 2),
        horizontal: false,
        signal: summarizeSignals(bucket.signals, 1),
        signals: bucket.signals,
        details: bucket.details,
        kind: combineFlowKinds(bucket.kinds),
        edgeCount: bucket.edgeCount,
        tier: "band",
        cardIds: [...bucket.cardIds],
      });
    }
  }

  // Route general adjacent-row bundles strictly inside the inter-row gap (zero card crossings).
  const gapBuckets = new Map<number, CompanyFlowBundle[]>();
  for (const b of adjRowNormal) {
    const ch = Math.min(byId[b.from]!.bandRowIndex, byId[b.to]!.bandRowIndex);
    let arr = gapBuckets.get(ch);
    if (!arr) {
      arr = [];
      gapBuckets.set(ch, arr);
    }
    arr.push(b);
  }
  for (const [ch, list] of gapBuckets) {
    const upperBands = bandsByRow.get(ch) ?? [];
    const lowerBands = bandsByRow.get(ch + 1) ?? [];
    const gapTop = upperBands.reduce((m, band) => Math.max(m, band.y + band.h), 0);
    const gapBottom = lowerBands.reduce((m, band) => Math.min(m, band.y), Number.POSITIVE_INFINITY);
    const usableBottom = Number.isFinite(gapBottom) ? gapBottom : gapTop + L0_BAND_GAP_Y;
    list.forEach((b, idx) => {
      const ca = byId[b.from]!;
      const cb = byId[b.to]!;
      const goDown = cb.bandRowIndex > ca.bandRowIndex;
      const startInset = b.bidirectional ? 6 : 0;
      const endInset = 6;
      const x1 = Math.round(ca.x + ca.w / 2);
      const x2 = Math.round(cb.x + cb.w / 2);
      const y1 = goDown ? ca.y + ca.h + startInset : ca.y - startInset;
      const y2 = goDown ? cb.y - endInset : cb.y + cb.h + endInset;
      if (Math.abs(x1 - x2) < 6) {
        traces.push({
          id: b.id,
          from: b.from,
          to: b.to,
          bidirectional: b.bidirectional,
          d: `M ${x1} ${y1} V ${y2}`,
          x1,
          y1,
          x2: x1,
          y2,
          midX: x1,
          midY: Math.round((y1 + y2) / 2),
          horizontal: false,
          signal: b.signal,
          signals: b.signals,
          details: b.details,
          kind: b.kind,
          edgeCount: b.edgeCount,
          tier: "default",
          cardIds: [ca.id, cb.id],
        });
      } else {
        const step = list.length <= 2 ? 20 : 14;
        const offset = list.length === 1 ? 0 : Math.round((idx - (list.length - 1) / 2) * step);
        const midY = Math.max(gapTop + 14, Math.min(usableBottom - 14, Math.round((gapTop + usableBottom) / 2 + offset)));
        traces.push({
          id: b.id,
          from: b.from,
          to: b.to,
          bidirectional: b.bidirectional,
          d: `M ${x1} ${y1} V ${midY} H ${x2} V ${y2}`,
          x1,
          y1,
          x2,
          y2,
          midX: Math.round((x1 + x2) / 2),
          midY,
          horizontal: true,
          signal: b.signal,
          signals: b.signals,
          details: b.details,
          kind: b.kind,
          edgeCount: b.edgeCount,
          tier: "default",
          cardIds: [ca.id, cb.id],
        });
      }
    });
  }

  // Route detail-only bundles (revealed on card hover/select) with GUARANTEED zero card crossings:
  // - Same-row dense cards: shallow bus below the band.
  // - Adjacent-row foundation->upper: cleanly through the inter-row gap.
  // - Skip-row (rowSpan >= 2): cleanly via left/right outer gutters outside [0, worldW].
  let leftGutterIdx = 0;
  let rightGutterIdx = 0;
  let foundGapIdx = 0;
  let sameRowBelowIdx = 0;

  const isOuterCardOnSide = (card: CompanyCardBox, side: "left" | "right"): boolean => {
    const rowCards = cards.filter((c) => c.bandRowIndex === card.bandRowIndex);
    if (side === "left") {
      return rowCards.every((c) => c.id === card.id || c.x >= card.x + card.w - 4);
    }
    return rowCards.every((c) => c.id === card.id || c.x + c.w <= card.x + 4);
  };

  for (const b of detailOnlyBundles) {
    const ca = byId[b.from]!;
    const cb = byId[b.to]!;
    const startInset = b.bidirectional ? 6 : 0;
    const endInset = 6;

    // Same-row dense cards (e.g. two cards in Connect): route in bottom gutter below the row.
    if (ca.bandRowIndex === cb.bandRowIndex) {
      const rowBands = bandsByRow.get(ca.bandRowIndex) ?? [];
      const rowBottom = rowBands.reduce((m, band) => Math.max(m, band.y + band.h), Math.max(ca.y + ca.h, cb.y + cb.h));
      const busY = Math.round(rowBottom + 18 + sameRowBelowIdx * 20);
      sameRowBelowIdx += 1;
      const x1 = Math.round(ca.x + ca.w / 2);
      const x2 = Math.round(cb.x + cb.w / 2);
      const y1 = ca.y + ca.h + startInset;
      const y2 = cb.y + cb.h + endInset;
      detailTraces.push({
        id: `detail-${b.id}`,
        from: b.from,
        to: b.to,
        bidirectional: b.bidirectional,
        d: `M ${x1} ${y1} V ${busY} H ${x2} V ${y2}`,
        x1,
        y1,
        x2,
        y2,
        midX: Math.round((x1 + x2) / 2),
        midY: busY,
        horizontal: true,
        signal: b.signal,
        signals: b.signals,
        details: b.details,
        kind: b.kind,
        edgeCount: b.edgeCount,
        tier: "detail",
        cardIds: [ca.id, cb.id],
      });
      continue;
    }

    // Adjacent-row foundation card <-> upper card: route strictly inside the inter-row gap.
    if (b.rowSpan === 1) {
      const upper = ca.bandRowIndex < cb.bandRowIndex ? ca : cb;
      const lower = ca.bandRowIndex < cb.bandRowIndex ? cb : ca;
      const upperBands = bandsByRow.get(upper.bandRowIndex) ?? [];
      const lowerBands = bandsByRow.get(lower.bandRowIndex) ?? [];
      const gapTop = upperBands.reduce((m, band) => Math.max(m, band.y + band.h), upper.y + upper.h);
      const gapBottom = lowerBands.reduce((m, band) => Math.min(m, band.y), lower.y);
      const midY = Math.max(
        gapTop + 12,
        Math.min(gapBottom - 12, Math.round(gapTop + 16 + (foundGapIdx % 4) * 14)),
      );
      foundGapIdx += 1;
      const goDown = cb.bandRowIndex > ca.bandRowIndex;
      const x1 = Math.round(ca.x + ca.w / 2);
      const x2 = Math.round(cb.x + cb.w / 2);
      const y1 = goDown ? ca.y + ca.h + startInset : ca.y - startInset;
      const y2 = goDown ? cb.y - endInset : cb.y + cb.h + endInset;
      const d = Math.abs(x1 - x2) < 6 ? `M ${x1} ${y1} V ${y2}` : `M ${x1} ${y1} V ${midY} H ${x2} V ${y2}`;
      detailTraces.push({
        id: `detail-${b.id}`,
        from: b.from,
        to: b.to,
        bidirectional: b.bidirectional,
        d,
        x1,
        y1,
        x2,
        y2,
        midX: Math.round((x1 + x2) / 2),
        midY,
        horizontal: Math.abs(x1 - x2) >= 6,
        signal: b.signal,
        signals: b.signals,
        details: b.details,
        kind: b.kind,
        edgeCount: b.edgeCount,
        tier: "detail",
        cardIds: [ca.id, cb.id],
      });
      continue;
    }

    // Skip-row (rowSpan >= 2): route via nearest outer side gutter (left < 0 or right > worldW) so it NEVER crosses any card.
    const avgCenterX = (ca.x + ca.w / 2 + cb.x + cb.w / 2) / 2;
    const side: "left" | "right" = avgCenterX <= worldW / 2 ? "left" : "right";
    const gutterX =
      side === "left"
        ? -26 - leftGutterIdx++ * 20
        : worldW + 26 + rightGutterIdx++ * 20;

    // Build path from ca to gutterX, vertically along gutterX, then into cb.
    const exitToGutter = (card: CompanyCardBox, inset: number): { sx: number; sy: number; toGutter: string; gutterY: number } => {
      if (isOuterCardOnSide(card, side)) {
        const sx = side === "left" ? card.x - inset : card.x + card.w + inset;
        const sy = Math.round(card.y + card.h / 2);
        return { sx, sy, toGutter: `H ${gutterX}`, gutterY: sy };
      }
      // Interior card: exit vertically into its own empty gap (bottom gutter if last row, else gap above).
      const rowBands = bandsByRow.get(card.bandRowIndex) ?? [];
      const isLastRow = card.bandRowIndex === Math.max(...bands.map((bb) => bb.rowIndex));
      const sx = Math.round(card.x + card.w / 2);
      if (isLastRow) {
        const sy = card.y + card.h + inset;
        const laneY = Math.round(worldBottomY + 14 + ((leftGutterIdx + rightGutterIdx) % 4) * 14);
        return { sx, sy, toGutter: `V ${laneY} H ${gutterX}`, gutterY: laneY };
      }
      const bandTop = rowBands.reduce((m, band) => Math.min(m, band.y), card.y);
      const sy = card.y - inset;
      const laneY = Math.round(bandTop - 16);
      return { sx, sy, toGutter: `V ${laneY} H ${gutterX}`, gutterY: laneY };
    };

    const enterFromGutter = (card: CompanyCardBox, inset: number): { ex: number; ey: number; fromGutter: string; gutterY: number } => {
      if (isOuterCardOnSide(card, side)) {
        const ex = side === "left" ? card.x - inset : card.x + card.w + inset;
        const ey = Math.round(card.y + card.h / 2);
        return { ex, ey, fromGutter: `V ${ey} H ${ex}`, gutterY: ey };
      }
      const rowBands = bandsByRow.get(card.bandRowIndex) ?? [];
      const isLastRow = card.bandRowIndex === Math.max(...bands.map((bb) => bb.rowIndex));
      const ex = Math.round(card.x + card.w / 2);
      if (isLastRow) {
        const ey = card.y + card.h + inset;
        const laneY = Math.round(worldBottomY + 14 + ((leftGutterIdx + rightGutterIdx) % 4) * 14);
        return { ex, ey, fromGutter: `V ${laneY} H ${ex} V ${ey}`, gutterY: laneY };
      }
      const bandTop = rowBands.reduce((m, band) => Math.min(m, band.y), card.y);
      const ey = card.y - inset;
      const laneY = Math.round(bandTop - 16);
      return { ex, ey, fromGutter: `V ${laneY} H ${ex} V ${ey}`, gutterY: laneY };
    };

    const start = exitToGutter(ca, startInset);
    const end = enterFromGutter(cb, endInset);
    const d = `M ${start.sx} ${start.sy} ${start.toGutter} ${end.fromGutter}`;
    detailTraces.push({
      id: `detail-${b.id}`,
      from: b.from,
      to: b.to,
      bidirectional: b.bidirectional,
      d,
      x1: start.sx,
      y1: start.sy,
      x2: end.ex,
      y2: end.ey,
      midX: gutterX,
      midY: Math.round((start.gutterY + end.gutterY) / 2),
      horizontal: false,
      signal: b.signal,
      signals: b.signals,
      details: b.details,
      kind: b.kind,
      edgeCount: b.edgeCount,
      tier: "detail",
      cardIds: [ca.id, cb.id],
    });
  }

  return { traces, detailTraces };
}

/** Build the 100% generic, graph-driven Level 0 Company Schematic layout.
 *  Zero hardcoded band or product names:
 *  - Bands come strictly from Product.layer and Subsystem.featured_layer.
 *  - Bands sharing the same finite layer_order / featured_layer_order sit side by side in one row.
 *  - A middle single-item subsystem band renders as a full-width horizontal connector bar.
 *  - Product cards embed their top-level Subsystem areas as clickable mini-blocks.
 *  - Cross-card FLOWS_TO edges are bundled per pair (with bidirectional merging) and routed without crossing any card. */
export function layoutCompanySchematic(
  data: SchematicData,
  _plan: Plan,
  measuredHeaderH?: number,
): CompanySchematicLayout {
  const fallbackHeaderH = 112;
  const headerH = measuredHeaderH && measuredHeaderH > 0 ? measuredHeaderH : fallbackHeaderH;

  interface PendingCard {
    id: string;
    cardKind: "product" | "subsystem";
    name: string;
    summary: string;
    order: number;
    bandName: string | null;
    bandOrder: number | null;
    product?: ProductNode;
    health?: SubsystemHealthCounts;
    topSubsystems?: SubsystemNode[];
    subsystem?: SubsystemNode;
    parentProduct?: ProductNode | null;
  }

  const pending: PendingCard[] = [];
  const featuredIds = new Set<string>();

  for (const p of data.products) {
    const topSubsystems = p.subsystemIds
      .map((sid) => data.subsystemsById[sid])
      .filter((s): s is SubsystemNode => Boolean(s));
    pending.push({
      id: p.id,
      cardKind: "product",
      name: p.name,
      summary: p.tagline || p.mission,
      order: p.order ?? 999,
      bandName: p.layer?.trim() || null,
      bandOrder: p.layerOrder,
      product: p,
      health: productSubsystemHealth(data, p.id),
      topSubsystems,
    });
  }

  for (const s of data.subsystems) {
    const fl = s.featuredLayer?.trim() || null;
    if (!fl) continue;
    featuredIds.add(s.id);
    pending.push({
      id: s.id,
      cardKind: "subsystem",
      name: s.name,
      summary: s.summary,
      order: s.order,
      bandName: fl,
      bandOrder: s.featuredLayerOrder,
      subsystem: s,
      parentProduct: productOfSubsystem(data, s.id),
    });
  }

  // Group into explicit bands (case-insensitive key, preserving first display casing) + optional unlayered fallback band.
  interface BandSpec {
    key: string;
    label: string;
    isFallback: boolean;
    minOrder: number;
    minItemOrder: number;
    items: PendingCard[];
  }

  const explicitMap = new Map<string, BandSpec>();
  const unlayered: PendingCard[] = [];

  for (const item of pending) {
    if (!item.bandName) {
      unlayered.push(item);
      continue;
    }
    const key = item.bandName.toLowerCase();
    let bucket = explicitMap.get(key);
    if (!bucket) {
      bucket = {
        key,
        label: item.bandName,
        isFallback: false,
        minOrder: Number.POSITIVE_INFINITY,
        minItemOrder: Number.POSITIVE_INFINITY,
        items: [],
      };
      explicitMap.set(key, bucket);
    }
    if (item.bandOrder !== null && item.bandOrder < bucket.minOrder) {
      bucket.minOrder = item.bandOrder;
    }
    if (item.order < bucket.minItemOrder) {
      bucket.minItemOrder = item.order;
    }
    bucket.items.push(item);
  }

  const sortedExplicit = [...explicitMap.values()].sort((a, b) => {
    if (a.minOrder !== b.minOrder) return a.minOrder - b.minOrder;
    if (a.minItemOrder !== b.minItemOrder) return a.minItemOrder - b.minItemOrder;
    return a.label.localeCompare(b.label);
  });

  // Group bands with the SAME finite minOrder into side-by-side BandRows!
  // Bands with omitted layer_order (Infinity) stay in their own individual rows sorted alphabetically.
  const bandRows: BandSpec[][] = [];
  for (const spec of sortedExplicit) {
    spec.items.sort((a, bItem) => {
      if (a.order !== bItem.order) return a.order - bItem.order;
      return a.name.localeCompare(bItem.name);
    });
    const prevRow = bandRows[bandRows.length - 1];
    if (
      Number.isFinite(spec.minOrder) &&
      prevRow &&
      prevRow.length > 0 &&
      prevRow[0]!.minOrder === spec.minOrder
    ) {
      prevRow.push(spec);
    } else {
      bandRows.push([spec]);
    }
  }

  if (unlayered.length > 0) {
    unlayered.sort((a, bItem) => {
      if (a.order !== bItem.order) return a.order - bItem.order;
      return a.name.localeCompare(bItem.name);
    });
    bandRows.push([
      {
        key: "__ungrouped__",
        label: sortedExplicit.length > 0 ? "Other products" : "Products",
        isFallback: true,
        minOrder: Number.POSITIVE_INFINITY,
        minItemOrder: Number.POSITIVE_INFINITY,
        items: unlayered,
      },
    ]);
  }

  // Compute uniform world width wide enough for every band row.
  let widestRowW = L0_MIN_WORLD_W;
  for (const rowSpecs of bandRows) {
    if (rowSpecs.length === 1) {
      const b = rowSpecs[0]!;
      const cols = Math.min(L0_MAX_COLS, Math.max(1, b.items.length));
      const allSubs = b.items.every((it) => it.cardKind === "subsystem");
      const gapX = allSubs && cols >= 3 ? L0_SUB_GAP_X : L0_PRODUCT_GAP_X;
      for (let r = 0; r < b.items.length; r += cols) {
        const slice = b.items.slice(r, r + cols);
        const rowW =
          slice.reduce((acc, it) => acc + (it.cardKind === "product" ? L0_PRODUCT_MIN_W : L0_SUB_W), 0) +
          Math.max(0, slice.length - 1) * gapX +
          L0_BAND_PAD_X * 2;
        if (rowW > widestRowW) widestRowW = rowW;
      }
    } else {
      const minMultiW =
        rowSpecs.reduce((acc, b) => {
          const cols = Math.min(3, Math.max(1, b.items.length));
          const cardMin = b.items[0]?.cardKind === "product" ? L0_PRODUCT_MIN_W : L0_SUB_W;
          return acc + cols * cardMin + Math.max(0, cols - 1) * L0_SUB_GAP_X + L0_SIDE_BAND_PAD_X * 2;
        }, 0) +
        (rowSpecs.length - 1) * L0_SIDE_BAND_GAP_X;
      if (minMultiW > widestRowW) widestRowW = minMultiW;
    }
  }
  const worldW = widestRowW;

  const bands: CompanyBandBox[] = [];
  const cards: CompanyCardBox[] = [];
  const cardsById: Record<string, CompanyCardBox> = {};

  let curY = headerH + 38;
  let globalRow = 0;
  let bandIndex = 0;

  bandRows.forEach((rowSpecs, bandRowIndex) => {
    const bandTop = curY;
    const isSideBySide = rowSpecs.length > 1;
    const isMiddleSingleSubBar =
      !isSideBySide &&
      bandRowIndex > 0 &&
      bandRowIndex < bandRows.length - 1 &&
      rowSpecs[0]!.items.length === 1 &&
      rowSpecs[0]!.items[0]!.cardKind === "subsystem";

    // Allocate horizontal widths to each band in this row.
    const totalSideGaps = isSideBySide ? (rowSpecs.length - 1) * L0_SIDE_BAND_GAP_X : 0;
    const weights = rowSpecs.map((s) => Math.max(1, Math.min(3, s.items.length)));
    const totalWeight = weights.reduce((a, b) => a + b, 0);

    let bandX = 0;
    const rowBandBoxes: CompanyBandBox[] = [];
    let maxBandH = 0;
    let maxSubRows = 1;

    rowSpecs.forEach((spec, sIdx) => {
      const bandW = isSideBySide
        ? sIdx === rowSpecs.length - 1
          ? worldW - bandX
          : Math.round(((worldW - totalSideGaps) * weights[sIdx]!) / totalWeight)
        : worldW;
      const padX = isSideBySide ? L0_SIDE_BAND_PAD_X : L0_BAND_PAD_X;
      const innerW = bandW - padX * 2;
      const cols = Math.min(isSideBySide ? 3 : L0_MAX_COLS, Math.max(1, spec.items.length));
      const allSubs = spec.items.every((it) => it.cardKind === "subsystem");
      const gapX =
        spec.items.length <= 2 && !allSubs
          ? L0_PRODUCT_GAP_X
          : allSubs && spec.items.length >= 3
            ? L0_SUB_GAP_X
            : 32;

      const bandCards: CompanyCardBox[] = [];
      let rowY = bandTop + L0_BAND_PAD_TOP;
      let subRows = 0;

      for (let i = 0; i < spec.items.length; i += cols) {
        const slice = spec.items.slice(i, i + cols);
        const slotCount = slice.length;
        const cardHList = slice.map((it) => {
          if (isMiddleSingleSubBar) return L0_BAR_H;
          if (it.cardKind === "product") return productCardHeight(it.topSubsystems?.length ?? 0);
          return L0_SUB_H;
        });
        const rowH = cardHList.reduce((m, h) => Math.max(m, h), 0);

        // Compute card widths so cards fill their band cleanly without awkward floating whitespace.
        let cardW: number;
        if (isMiddleSingleSubBar) {
          cardW = innerW;
        } else if (slotCount === 1 && !isSideBySide && slice[0]!.cardKind === "product") {
          cardW = Math.min(L0_PRODUCT_SINGLE_MAX_W, innerW);
        } else {
          cardW = Math.floor((innerW - Math.max(0, slotCount - 1) * gapX) / slotCount);
        }

        const totalContentW = slotCount * cardW + Math.max(0, slotCount - 1) * gapX;
        let x = bandX + padX + Math.round((innerW - totalContentW) / 2);

        slice.forEach((it, colIdx) => {
          const box: CompanyCardBox = {
            id: it.id,
            cardKind: it.cardKind,
            name: it.name,
            summary: it.summary,
            order: it.order,
            bandKey: spec.key,
            bandIndex,
            bandRowIndex,
            row: globalRow + subRows,
            col: colIdx,
            x,
            y: rowY,
            w: cardW,
            h: rowH,
            ...(isMiddleSingleSubBar ? { isBar: true } : {}),
            ...(it.product
              ? { product: it.product, health: it.health, topSubsystems: it.topSubsystems ?? [] }
              : {}),
            ...(it.subsystem ? { subsystem: it.subsystem, parentProduct: it.parentProduct } : {}),
            connectionCount: 0,
            hiddenConnectionCount: 0,
          };
          bandCards.push(box);
          cards.push(box);
          cardsById[box.id] = box;
          x += cardW + gapX;
        });

        rowY += rowH + L0_CARD_GAP_Y;
        subRows += 1;
      }

      const bandH =
        spec.items.length > 0
          ? rowY - L0_CARD_GAP_Y + L0_BAND_PAD_BOTTOM - bandTop
          : 96;

      if (bandH > maxBandH) maxBandH = bandH;
      if (subRows > maxSubRows) maxSubRows = subRows;

      const bandBox: CompanyBandBox = {
        key: spec.key,
        label: spec.label,
        isFallback: spec.isFallback,
        isFoundation: false,
        minOrder: spec.minOrder,
        rowIndex: bandRowIndex,
        x: bandX,
        y: bandTop,
        w: bandW,
        h: bandH,
        cards: bandCards,
      };
      rowBandBoxes.push(bandBox);
      bands.push(bandBox);
      bandIndex += 1;
      bandX += bandW + L0_SIDE_BAND_GAP_X;
    });

    // Equalize heights of side-by-side bands and single-card heights inside them for crisp symmetry.
    if (isSideBySide) {
      for (const b of rowBandBoxes) {
        b.h = maxBandH;
        if (b.cards.length === 1) {
          b.cards[0]!.h = maxBandH - L0_BAND_PAD_TOP - L0_BAND_PAD_BOTTOM;
        }
      }
    }

    globalRow += maxSubRows;
    curY = bandTop + maxBandH + L0_BAND_GAP_Y;
  });

  // Roll up cross-product / cross-card FLOWS_TO edges with full underlying flow details.
  const agg = new Map<
    string,
    { from: string; to: string; signals: string[]; details: CompanyFlowDetail[]; kinds: TraceKind[]; edgeCount: number }
  >();
  for (const f of data.flows) {
    const fromOwner = level0OwnerOfSubsystem(data, f.from, featuredIds);
    const toOwner = level0OwnerOfSubsystem(data, f.to, featuredIds);
    if (!fromOwner || !toOwner || fromOwner === toOwner) continue;
    if (!cardsById[fromOwner] || !cardsById[toOwner]) continue;
    const key = `${fromOwner}|${toOwner}`;
    let entry = agg.get(key);
    if (!entry) {
      entry = { from: fromOwner, to: toOwner, signals: [], details: [], kinds: [], edgeCount: 0 };
      agg.set(key, entry);
    }
    const sig = f.signal.trim();
    if (sig) entry.signals.push(sig);
    entry.details.push({
      fromSubId: f.from,
      fromSubName: data.subsystemsById[f.from]?.name ?? f.from,
      toSubId: f.to,
      toSubName: data.subsystemsById[f.to]?.name ?? f.to,
      fromCardId: fromOwner,
      toCardId: toOwner,
      signal: sig,
      kind: f.kind,
    });
    entry.kinds.push(f.kind);
    entry.edgeCount += 1;
  }

  const flows: CompanyFlowEdge[] = [...agg.entries()].map(([key, e]) => ({
    id: `l0-${key}`,
    from: e.from,
    to: e.to,
    signal: summarizeSignals(e.signals, 1),
    signals: e.signals,
    details: e.details,
    kind: combineFlowKinds(e.kinds),
    edgeCount: e.edgeCount,
  }));

  // Bundle opposing directed flows between the same pair of cards into one bidirectional-aware bundle.
  const bundleMap = new Map<string, CompanyFlowBundle>();
  for (const fl of flows) {
    const [a, b] = fl.from < fl.to ? [fl.from, fl.to] : [fl.to, fl.from];
    const pairKey = `${a}::${b}`;
    const existing = bundleMap.get(pairKey);
    const rowSpan = Math.abs(cardsById[fl.from]!.bandRowIndex - cardsById[fl.to]!.bandRowIndex);
    if (!existing) {
      bundleMap.set(pairKey, {
        id: `l0-bundle-${pairKey}`,
        a,
        b,
        from: fl.from,
        to: fl.to,
        bidirectional: false,
        signal: fl.signal,
        signals: [...fl.signals],
        details: [...fl.details],
        kind: fl.kind,
        edgeCount: fl.edgeCount,
        inDefaultView: false,
        rowSpan,
      });
    } else {
      existing.bidirectional = true;
      existing.signals.push(...fl.signals);
      existing.details.push(...fl.details);
      existing.edgeCount += fl.edgeCount;
      existing.kind = combineFlowKinds([existing.kind, fl.kind]);
      existing.signal = summarizeSignals(existing.signals, 1);
    }
  }
  const bundles = [...bundleMap.values()];

  // Detect a bottom shared foundation band generically:
  // last band row (when >= 3 rows), single band of >= 3 subsystem cards connecting to >= 2 upper band rows.
  if (bandRows.length >= 3) {
    const lastRowIdx = bandRows.length - 1;
    const lastRowBands = bands.filter((b) => b.rowIndex === lastRowIdx);
    if (lastRowBands.length === 1) {
      const candidate = lastRowBands[0]!;
      const allSubs = candidate.cards.length >= 3 && candidate.cards.every((c) => c.cardKind === "subsystem");
      if (allSubs) {
        const candIds = new Set(candidate.cards.map((c) => c.id));
        const targetUpperRows = new Set<number>();
        for (const b of bundles) {
          if (candIds.has(b.from) && !candIds.has(b.to)) {
            targetUpperRows.add(cardsById[b.to]!.bandRowIndex);
          } else if (candIds.has(b.to) && !candIds.has(b.from)) {
            targetUpperRows.add(cardsById[b.from]!.bandRowIndex);
          }
        }
        if (targetUpperRows.size >= 2) {
          candidate.isFoundation = true;
        }
      }
    }
  }

  const worldBottomY = bands.length > 0 ? curY - L0_BAND_GAP_Y : headerH + 120;
  const { traces, detailTraces } = routeCompanyBundles(bundles, bands, cards, cardsById, worldW, worldBottomY);

  // Populate per-card connection counts (total partner cards + hidden cross-band/detail partner cards).
  for (const b of bundles) {
    const ca = cardsById[b.from];
    const cb = cardsById[b.to];
    if (!ca || !cb) continue;
    ca.connectionCount += 1;
    cb.connectionCount += 1;
    if (!b.inDefaultView) {
      ca.hiddenConnectionCount += 1;
      cb.hiddenConnectionCount += 1;
    }
  }

  const health: SubsystemHealthCounts = {
    live: data.subsystems.filter((s) => s.state === "live").length,
    choke: data.subsystems.filter((s) => s.state === "choke").length,
    open: data.subsystems.filter((s) => s.state === "open").length,
    total: data.subsystems.length,
  };

  const maxTraceBottom = traces.reduce((m, t) => Math.max(m, t.midY + 24, t.y1, t.y2), 0);
  const worldH = Math.max(bands.length > 0 ? worldBottomY + 36 : headerH + 160, maxTraceBottom + 24);

  return {
    bands,
    cards,
    cardsById,
    flows,
    bundles,
    traces,
    detailTraces,
    worldW,
    worldH,
    productCount: data.products.length,
    pinnedCount: featuredIds.size,
    health,
  };
}

/** Build a parentId -> child GoalNode[] lookup table from SchematicData.goals for `computeGoalProgress`. */
export function goalChildrenMap(goals: readonly GoalNode[]): Record<string, GoalNode[]> {
  const byParent: Record<string, GoalNode[]> = {};
  for (const g of goals) {
    if (!g.parentId) continue;
    (byParent[g.parentId] ??= []).push(g);
  }
  for (const list of Object.values(byParent)) {
    list.sort((a, b) => {
      const sa = a.sequence ?? Number.POSITIVE_INFINITY;
      const sb = b.sequence ?? Number.POSITIVE_INFINITY;
      if (sa !== sb) return sa - sb;
      const nameCmp = a.name.localeCompare(b.name);
      return nameCmp !== 0 ? nameCmp : a.id.localeCompare(b.id);
    });
  }
  return byParent;
}

function normGoalStatus(raw: string | undefined | null): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

/**
 * Pure recursive progress calculator for fractal Goal trees (Goal -[:PARENT_OF]-> Goal).
 * - A leaf Goal (no child Goals) is complete iff `status === "done"`.
 * - A branch Goal without `target` (such as a candidate) is complete iff it has >= 1 child and every child is complete.
 * - An aggregate Goal with `target > 0` computes `current` as the count of complete direct children and is complete when `current >= target`.
 * - `firstOpenLeafId` is the first non-done leaf Goal in `sequence` asc order under this subtree.
 */
export function computeGoalProgress(
  goal: GoalProgressNode,
  childrenByParent: Readonly<Record<string, readonly GoalProgressNode[]>>,
  visited: ReadonlySet<string> = new Set(),
): GoalProgress {
  const target = typeof goal.target === "number" && Number.isFinite(goal.target) ? goal.target : null;
  if (visited.has(goal.id)) {
    return {
      goalId: goal.id,
      isComplete: false,
      current: 0,
      totalChildren: 0,
      target,
      children: [],
      firstOpenLeafId: null,
    };
  }

  const rawChildren = childrenByParent[goal.id] ?? [];
  const nextVisited = new Set(visited);
  nextVisited.add(goal.id);

  const sortedChildren = [...rawChildren]
    .filter((c) => !nextVisited.has(c.id))
    .sort((a, b) => {
      const sa = typeof a.sequence === "number" && Number.isFinite(a.sequence) ? a.sequence : Number.POSITIVE_INFINITY;
      const sb = typeof b.sequence === "number" && Number.isFinite(b.sequence) ? b.sequence : Number.POSITIVE_INFINITY;
      if (sa !== sb) return sa - sb;
      const nameCmp = a.name.localeCompare(b.name);
      return nameCmp !== 0 ? nameCmp : a.id.localeCompare(b.id);
    });

  if (sortedChildren.length === 0) {
    const isComplete = normGoalStatus(goal.status) === "done";
    return {
      goalId: goal.id,
      isComplete,
      current: 0,
      totalChildren: 0,
      target,
      children: [],
      firstOpenLeafId: isComplete ? null : goal.id,
    };
  }

  const childProgresses = sortedChildren.map((c) => computeGoalProgress(c, childrenByParent, nextVisited));
  const current = childProgresses.filter((c) => c.isComplete).length;
  const isComplete =
    target !== null && target > 0
      ? current >= target
      : childProgresses.length > 0 && childProgresses.every((c) => c.isComplete);
  const firstOpenLeafId = childProgresses.find((c) => c.firstOpenLeafId !== null)?.firstOpenLeafId ?? null;

  return {
    goalId: goal.id,
    isComplete,
    current,
    totalChildren: childProgresses.length,
    target,
    children: childProgresses,
    firstOpenLeafId,
  };
}

const GOAL_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Format an ISO date string (YYYY-MM-DD) as "31 Jan 2027" without timezone drift. */
export function formatGoalDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return iso.trim();
  const year = m[1];
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIdx < 0 || monthIdx > 11 || !Number.isFinite(day)) return iso.trim();
  return `${day} ${GOAL_MONTHS[monthIdx]} ${year}`;
}


