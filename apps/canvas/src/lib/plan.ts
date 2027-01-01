// The plan the canvas draws: goals, the groups under each, the work under each
// group. Built from typed graph nodes and the edges among them, with no
// knowledge of which types those are — `Roles` says which type plays which
// part, which statuses it has, where its date and description live, and how a
// new card of it is asked for. Pure: no React, no client.

export type Role = "goal" | "group" | "work";
/** What a card's status means on the canvas, whatever the type calls it. */
export type State = "idle" | "prog" | "done" | "block";

/** Which node types play which role, and everything else about them that is data. */
export interface Roles {
  goal: string;
  group: string;
  work: string;
  contains: string[];
  /** Each role's statuses in the type's own words, in the order work moves through them. */
  statuses: Record<Role, string[]>;
  /** The property that holds each role's date to be done by, where it has one. */
  due: Partial<Record<Role, string>>;
  /** The property that holds a card's longer words. */
  description: string;
  /** The flag and its reason that say a card is blocked (they sit beside the status). */
  blocked: string;
  blockedReason: string;
  /** The edge type for feature dependencies: (dependent)-[:DEPENDS_ON]->(prerequisite). */
  dependsOn?: string;
  /** How a person adds a card of each role: the kind the write path (the `ops` workflow's `add`) takes. */
  make: Record<Role, { kind: string }>;
}

/** The plan the canvas writes: an initiative's milestones and their features. */
export const PLAN: Roles = {
  goal: "Initiative",
  group: "Milestone",
  work: "Feature",
  contains: ["HAS_MILESTONE", "HAS_FEATURE"],
  dependsOn: "DEPENDS_ON",
  statuses: {
    goal: ["planned", "active", "done", "dropped"],
    group: ["planned", "active", "done", "dropped"],
    work: ["planned", "active", "done", "dropped"],
  },
  due: { goal: "target_date", group: "due_date" },
  description: "description",
  blocked: "blocked",
  blockedReason: "blocked_reason",
  make: { goal: { kind: "initiative" }, group: { kind: "milestone" }, work: { kind: "feature" } },
};

export interface RawNode {
  ref_id: string;
  name?: string;
  properties?: Record<string, unknown>;
}
export interface RawEdge {
  source: string;
  target: string;
  edge_type: string;
}

/** A change waiting on a person's yes or no, drawn in pencil where it would land. */
export interface Pencil {
  proposalId: string;
  title: string;
  rationale?: string;
}

export interface Card {
  id: string;
  role: Role;
  title: string;
  state: State;
  /** The type's own word for its status, lower case ("planned", "active"); "" when it has none. */
  status: string;
  /** Its place among its siblings; cards without one sort after those with. */
  seq: number;
  /** When it was written (epoch ms), 0 when unknown. */
  at: number;
  /** Who wrote it, when the graph says. */
  by: "person" | "agent" | null;
  /** Everything the graph holds on it, as written: what its details show and a person edits. */
  props: Record<string, unknown>;
  /** A proposed card nobody has accepted yet: not in the graph, drawn in pencil. */
  pencil?: Pencil;
  /** A proposed new title for this card, waiting on a yes or no. */
  pencilEdit?: Pencil & { name: string };
}

export interface Plan {
  cards: Record<string, Card>;
  /** A card's children, in order. */
  kids: Record<string, string[]>;
  parent: Record<string, string>;
  /** Feature dependencies within the same goal: dependent id -> prerequisite ids. */
  deps: Record<string, string[]>;
  /** Reverse dependencies within the same goal: prerequisite id -> dependent ids. */
  blocks: Record<string, string[]>;
  /** Every goal: the ones in progress first, then the fullest, then the newest. */
  goals: string[];
}

const DONE = new Set(["completed", "complete", "done"]);
const PROG = new Set(["in_progress", "active", "started"]);

/** A status in the type's own words, as the canvas's four states. `blocked` wins over the status. */
export function stateOf(status: string, blocked = false): State {
  if (blocked || status === "blocked") return "block";
  if (DONE.has(status)) return "done";
  if (PROG.has(status)) return "prog";
  return "idle";
}

/** A removed card stays in the graph (so it can be restored); the canvas never draws it. */
export function isLive(props: Record<string, unknown> | undefined): boolean {
  return !props?.["removed_at"];
}

const AGENTS = new Set(["jamie", "strut", "model", "agent"]);
const PEOPLE = new Set(["person", "user", "human"]);

export function byOf(p: Record<string, unknown>): "person" | "agent" | null {
  const kind = String(p["created_by_kind"] ?? p["made_by"] ?? "").toLowerCase();
  return AGENTS.has(kind) ? "agent" : PEOPLE.has(kind) ? "person" : null;
}

export function cardOf(role: Role, n: RawNode, roles: Roles = PLAN): Card {
  const p = n.properties ?? {};
  const status = typeof p["status"] === "string" ? p["status"].toLowerCase() : "";
  const added = p["date_added_to_graph"];
  return {
    id: n.ref_id,
    role,
    title: (n.name || (typeof p["name"] === "string" ? p["name"] : "") || n.ref_id.slice(0, 8)).trim(),
    state: stateOf(status, p[roles.blocked] === true || p[roles.blocked] === "true"),
    status,
    seq: typeof p["sequence"] === "number" ? p["sequence"] : Number.MAX_SAFE_INTEGER,
    at: typeof added === "number" ? added : 0,
    by: byOf(p),
    props: p,
  };
}

/** What may sit under what: a goal holds groups (and work with no group), a group holds work. */
const HOLDS: Record<Role, Role[]> = { goal: ["group", "work"], group: ["work"], work: [] };

const orderOf = (cards: Record<string, Card>) => (x: string, y: string) => cards[x]!.seq - cards[y]!.seq || cards[x]!.title.localeCompare(cards[y]!.title);

function goalsOf(cards: Record<string, Card>, kids: Record<string, string[]>): string[] {
  return Object.values(cards)
    .filter((c) => c.role === "goal")
    .sort((x, y) => Number(y.state === "prog") - Number(x.state === "prog") || (kids[y.id]?.length ?? 0) - (kids[x.id]?.length ?? 0) || y.at - x.at || x.title.localeCompare(y.title))
    .map((c) => c.id);
}

export function buildPlan(nodes: Record<Role, RawNode[]>, edges: RawEdge[], roles: Roles = PLAN): Plan {
  const cards: Record<string, Card> = {};
  for (const role of ["goal", "group", "work"] as const) {
    for (const n of nodes[role] ?? []) if (isLive(n.properties) && !cards[n.ref_id]) cards[n.ref_id] = cardOf(role, n, roles);
  }
  const contains = new Set(roles.contains);
  const kids: Record<string, string[]> = {};
  const parent: Record<string, string> = {};
  for (const e of edges) {
    const a = cards[e.source];
    const b = cards[e.target];
    // The first parent wins: a card is drawn once.
    if (!a || !b || !contains.has(e.edge_type) || !HOLDS[a.role].includes(b.role) || parent[b.id]) continue;
    parent[b.id] = a.id;
    (kids[a.id] ??= []).push(b.id);
  }
  for (const id of Object.keys(kids)) {
    // Features (work): an explicit `sequence` first and winning; the rest by status, started or done before pending.
    // Array.sort is stable, so equal ones keep the existing (title) order.
    const base = orderOf(cards);
    kids[id]!.sort((x, y) => {
      const a = cards[x]!, b = cards[y]!;
      if (a.role === "group" && b.role === "group") {
        const ac = isCompletionMilestone(a) ? 1 : 0;
        const bc = isCompletionMilestone(b) ? 1 : 0;
        if (ac !== bc) return ac - bc;
        return base(x, y);
      }
      if (a.role !== "work" || b.role !== "work") return base(x, y);
      const sa = typeof a.props["sequence"] === "number", sb = typeof b.props["sequence"] === "number";
      if (sa !== sb) return sa ? -1 : 1;
      if (sa && sb && a.seq !== b.seq) return a.seq - b.seq;
      if (!sa) {
        const pa = stateOf(a.status) === "idle" ? 1 : 0, pb = stateOf(b.status) === "idle" ? 1 : 0;
        if (pa !== pb) return pa - pb;
      }
      return base(x, y);
    });
  }
  const depEdge = roles.dependsOn ?? "DEPENDS_ON";
  const deps: Record<string, string[]> = {};
  const blocks: Record<string, string[]> = {};
  const goalOfRaw = (id: string): string | null => {
    let at: string | undefined = id;
    for (let i = 0; at && i < 8; i++) {
      if (cards[at]?.role === "goal") return at;
      at = parent[at];
    }
    return null;
  };
  const depSeen = new Set<string>();
  for (const e of edges) {
    if (e.edge_type !== depEdge) continue;
    const a = cards[e.source];
    const b = cards[e.target];
    if (!a || !b || a.role !== "work" || b.role !== "work" || a.id === b.id) continue;
    const ga = goalOfRaw(a.id);
    const gb = goalOfRaw(b.id);
    if (!ga || ga !== gb) continue;
    const k = `${a.id}|${b.id}`;
    if (depSeen.has(k)) continue;
    depSeen.add(k);
    (deps[a.id] ??= []).push(b.id);
    (blocks[b.id] ??= []).push(a.id);
  }
  const depOrder = (x: string, y: string) => {
    const px = parent[x] ? cards[parent[x]!] : undefined;
    const py = parent[y] ? cards[parent[y]!] : undefined;
    const msDiff = (px?.role === "group" ? px.seq : Number.MAX_SAFE_INTEGER) - (py?.role === "group" ? py.seq : Number.MAX_SAFE_INTEGER);
    if (msDiff !== 0) return msDiff;
    return cards[x]!.seq - cards[y]!.seq || cards[x]!.title.localeCompare(cards[y]!.title);
  };
  for (const list of Object.values(deps)) list.sort(depOrder);
  for (const list of Object.values(blocks)) list.sort(depOrder);
  return { cards, kids, parent, deps, blocks, goals: goalsOf(cards, kids) };
}

/** The plan with proposed cards drawn in (in pencil, after their siblings) and proposed renames on their cards. */
export function withPencils(plan: Plan, made: Array<{ id: string; role: Role; title: string; parent?: string; pencil: Pencil }>, edits: Record<string, Pencil & { name: string }>): Plan {
  if (!made.length && !Object.keys(edits).length) return plan;
  const cards = { ...plan.cards };
  const kids: Record<string, string[]> = { ...plan.kids };
  const parent = { ...plan.parent };
  for (const [id, e] of Object.entries(edits)) if (cards[id]) cards[id] = { ...cards[id]!, pencilEdit: e };
  for (const m of made) {
    if (m.parent && !cards[m.parent]) continue;
    if (m.role !== "goal" && !m.parent) continue;
    cards[m.id] = { id: m.id, role: m.role, title: m.title, state: "idle", status: "proposed", seq: Number.MAX_SAFE_INTEGER, at: Date.now(), by: "agent", props: {}, pencil: m.pencil };
    if (m.parent) {
      parent[m.id] = m.parent;
      kids[m.parent] = [...(kids[m.parent] ?? []), m.id];
    }
  }
  return { cards, kids, parent, deps: plan.deps, blocks: plan.blocks, goals: goalsOf(cards, kids) };
}

/** Prerequisite feature ids of `id` that are not yet done. */
export function waitingOn(plan: Plan, id: string): string[] {
  return (plan.deps[id] ?? []).filter((p) => {
    const c = plan.cards[p];
    return !!c && !c.pencil && c.state !== "done";
  });
}

/** True when a planned (idle) feature is waiting on one or more unfinished prerequisites.
 *  Manual `blocked`, active (`prog`), and `done` states stay distinct. */
export function isWaiting(plan: Plan, id: string): boolean {
  const c = plan.cards[id];
  if (!c || c.role !== "work" || c.pencil || c.state !== "idle") return false;
  return waitingOn(plan, id).length > 0;
}

/** True if adding `fromId -> toId` (fromId depends on toId) would create a self-edge or cycle. */
export function wouldCreateCycle(plan: Plan, fromId: string, toId: string): boolean {
  if (fromId === toId) return true;
  const seen = new Set<string>([toId]);
  const q: string[] = [toId];
  while (q.length) {
    const cur = q.shift()!;
    for (const next of plan.deps[cur] ?? []) {
      if (next === fromId) return true;
      if (!seen.has(next)) {
        seen.add(next);
        q.push(next);
      }
    }
  }
  return false;
}

/** All live (non-pencil) work card ids in the same goal as `id`, ordered by milestone then feature order. */
export function initiativeWorkIds(plan: Plan, id: string): string[] {
  const g = goalOf(plan, id);
  if (!g) return [];
  const out: string[] = [];
  for (const k of plan.kids[g] ?? []) {
    const c = plan.cards[k];
    if (!c || c.pencil) continue;
    if (c.role === "group") {
      for (const f of plan.kids[k] ?? []) {
        const fc = plan.cards[f];
        if (fc && fc.role === "work" && !fc.pencil) out.push(f);
      }
    } else if (c.role === "work") {
      out.push(k);
    }
  }
  return out;
}

/** Short label for a feature's milestone (e.g. "M2"), or null if it hangs directly off the initiative. */
export function milestoneTag(plan: Plan, featureId: string): string | null {
  const p = plan.parent[featureId];
  const ms = p ? plan.cards[p] : undefined;
  if (!ms || ms.role !== "group") return null;
  if (Number.isFinite(ms.seq) && ms.seq < Number.MAX_SAFE_INTEGER) return `M${ms.seq}`;
  const g = goalOf(plan, featureId);
  if (g) {
    const groups = (plan.kids[g] ?? []).filter((k) => plan.cards[k]?.role === "group");
    const idx = groups.indexOf(ms.id);
    if (idx >= 0) return `M${idx + 1}`;
  }
  return ms.title.length > 16 ? `${ms.title.slice(0, 15)}…` : ms.title;
}

/** The goal a card belongs to (itself, for a goal); null for a card under no goal. */
export function goalOf(plan: Plan, id: string): string | null {
  let at: string | undefined = id;
  for (let i = 0; at && i < 8; i++) {
    if (plan.cards[at]?.role === "goal") return at;
    at = plan.parent[at];
  }
  return null;
}

/** How much of a card's children is done. */
export function progress(plan: Plan, id: string): { done: number; total: number } {
  const ks = (plan.kids[id] ?? []).filter((k) => !plan.cards[k]?.pencil);
  return { done: ks.filter((k) => plan.cards[k]?.state === "done").length, total: ks.length };
}

/** A time as the graph writes it: epoch ms or seconds, or an ISO string. 0 when it is none of those. */
export function timeOf(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v > 0 && v < 1e12 ? v * 1000 : v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n)) return timeOf(n);
    const t = Date.parse(v);
    return Number.isNaN(t) ? 0 : t;
  }
  return 0;
}

/** The fields a card's times are kept in: added to the graph, written, changed, done. */
const TIME_FIELDS = ["date_added_to_graph", "created_at", "updated_at", "completed_at"];

/** When a card last moved: the latest of its own times. */
export function cardTime(c: Card): number {
  return Math.max(c.at, ...TIME_FIELDS.map((k) => timeOf(c.props[k])));
}

/** When anything in a goal last moved: the latest time of the goal and every card under it. */
export function lastActivity(plan: Plan, goal: string): number {
  let latest = 0;
  const walk = (id: string, depth: number) => {
    const c = plan.cards[id];
    if (!c || depth > 8) return;
    latest = Math.max(latest, cardTime(c));
    for (const k of plan.kids[id] ?? []) walk(k, depth + 1);
  };
  walk(goal, 0);
  return latest;
}

/** A goal kept out of the home map: a test made by a check, named as checks name theirs. Data, not a rule about one plan. */
export const TEST_GOAL = /\(safe to delete\)/i;

/** The goals the home map is about: every goal but the tests. */
export function mapGoals(plan: Plan, isTest: (c: Card) => boolean = (c) => TEST_GOAL.test(c.title)): string[] {
  return plan.goals.filter((g) => !isTest(plan.cards[g]!));
}

/** The goals the canvas opens on: the `most` most recently active, drafts included (soft-deleted ones are never in
 *  the plan), the newest first. A handful, so the centre of the map can be read at a glance. */
export function openingGoals(plan: Plan, most = 5, isTest?: (c: Card) => boolean): string[] {
  const goals = mapGoals(plan, isTest);
  const when = new Map(goals.map((g) => [g, lastActivity(plan, g)]));
  return [...goals].sort((x, y) => when.get(y)! - when.get(x)! || plan.cards[x]!.title.localeCompare(plan.cards[y]!.title)).slice(0, most);
}

/** One write through the `ops` workflow: the run's input. */
export type OpsInput = Record<string, string>;

/** Maximum number of parallel tracks allowed to branch from one source milestone. */
export const MAX_PARALLEL_TRACKS = 25;

/** One parallel track branching from a parent milestone (or initiative when parentId is ""). */
export interface ParallelTrackSummary {
  name: string;
  parentId: string;
  milestones: Card[];
}

/** Lightweight PR info from `stadeum/canvas/work` used to detect finished work awaiting human review/merge. */
export interface WorkPrHint {
  url?: string;
  repo?: string | null;
  number?: number | null;
  state: string;
  failing: string[];
  title?: string;
}

/** Lightweight per-feature work summary from `stadeum/canvas/work`. */
export interface WorkActionHint {
  state: "not_started" | "in_progress" | "done" | "blocked";
  jobs: Array<{ state: "running" | "done" | "failed" }>;
  prs: WorkPrHint[];
}

/** Structured human-action-required state on a Feature (distinct from a broken build or generic active state). */
export interface FeatureAction {
  action: string;
  why?: string;
  label?: string;
  url?: string;
  details?: string;
  /** "explicit" from card.props.action_required, or "pr" when automated work is done with open PR(s) awaiting review/merge. */
  source?: "explicit" | "pr";
  /** Open PRs waiting for human review/merge (when source === "pr"). */
  prs?: Array<{ label: string; url?: string; state: string }>;
}

/** Short human-readable label for a pull request, e.g. "stakwork/strut#1577". */
export function prShortLabel(pr: WorkPrHint): string {
  if (pr.repo && pr.number != null) return `${pr.repo}#${pr.number}`;
  if (pr.url) {
    const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/i.exec(pr.url);
    if (m) return `${m[1]}#${m[2]}`;
  }
  if (pr.title) {
    const head = pr.title.split(":")[0]?.trim() ?? "";
    if (/^[a-z0-9_.-]+\/[a-z0-9_.-]+#\d+$/i.test(head)) return head;
    const trimmed = pr.title.trim();
    if (trimmed) return trimmed.length > 48 ? `${trimmed.slice(0, 47)}…` : trimmed;
  }
  return "pull request";
}

/** Pending human action on a live, unfinished Feature — either explicit `action_required` or
 *  automated work that finished with open PR(s) awaiting human review/merge (with no job running). */
export function actionRequiredOf(
  card: Card | undefined,
  work?: WorkActionHint | null,
  isWorking = false,
): FeatureAction | null {
  if (!card || card.role !== "work" || card.pencil) return null;
  if (card.status === "done" || card.status === "dropped" || card.state === "done") return null;
  const p = card.props ?? {};
  const action = typeof p["action_required"] === "string" ? p["action_required"].trim() : "";
  if (action) {
    const why = typeof p["action_why"] === "string" ? p["action_why"].trim() : "";
    const label = typeof p["action_label"] === "string" ? p["action_label"].trim() : "";
    const url = typeof p["action_url"] === "string" ? p["action_url"].trim() : "";
    const details = typeof p["action_details"] === "string" ? p["action_details"].trim() : "";
    return {
      action,
      ...(why ? { why } : {}),
      ...(label ? { label } : {}),
      ...(url ? { url } : {}),
      ...(details ? { details } : {}),
      source: "explicit",
    };
  }
  if (!work || isWorking || work.state === "blocked") return null;
  const jobs = work.jobs ?? [];
  if (jobs.some((j) => j.state === "running" || j.state === "failed")) return null;
  const openPrs = (work.prs ?? []).filter(
    (pr) => (pr.state === "open" || pr.state === "draft") && !(pr.failing?.length),
  );
  if (!openPrs.length) return null;
  const prs = openPrs.map((pr) => ({
    label: prShortLabel(pr),
    ...(pr.url ? { url: pr.url } : {}),
    state: pr.state,
  }));
  const first = prs[0]!;
  return {
    action: prs.length === 1 ? `Review and merge ${first.label}` : `Review and merge ${prs.length} pull requests`,
    why: "Automated work is complete and waiting on your review to merge.",
    label: prs.length === 1 ? "Review PR" : `Review ${first.label}`,
    ...(first.url ? { url: first.url } : {}),
    source: "pr",
    prs,
  };
}

/** Unfinished descendant Features under a Milestone or Initiative that require human action. */
export function descendantActionsOf(
  plan: Plan,
  id: string,
  workByRef?: Record<string, WorkActionHint> | null,
  workingIds?: ReadonlySet<string> | null,
): Array<{ id: string; title: string; action: FeatureAction }> {
  const root = plan.cards[id];
  if (!root || root.pencil || root.state === "done" || root.status === "dropped") return [];
  const out: Array<{ id: string; title: string; action: FeatureAction }> = [];
  const walk = (curId: string, depth: number) => {
    if (depth > 6) return;
    for (const kidId of plan.kids[curId] ?? []) {
      const c = plan.cards[kidId];
      if (!c || c.pencil || c.status === "dropped") continue;
      if (c.role === "work") {
        const act = actionRequiredOf(c, workByRef?.[kidId], workingIds?.has(kidId) ?? false);
        if (act) out.push({ id: kidId, title: c.title, action: act });
      } else {
        walk(kidId, depth + 1);
      }
    }
  };
  walk(id, 0);
  return out;
}

/** True when a milestone card is a Completion milestone ("Done" box at the end of an initiative). */
export function isCompletionMilestone(card: Card | undefined): boolean {
  if (!card || card.role !== "group") return false;
  return String(card.props["kind"] ?? "").trim().toLowerCase() === "completion";
}

/** First live Completion milestone under `goalId`, or null when the initiative has none yet. */
export function completionMilestoneOf(plan: Plan, goalId: string): Card | null {
  for (const id of plan.kids[goalId] ?? []) {
    const c = plan.cards[id];
    if (c && !c.pencil && isCompletionMilestone(c)) return c;
  }
  return null;
}

/** The track name on a milestone, or "" when on the default single road. */
export function milestoneTrack(card: Card | undefined): string {
  if (!card || card.role !== "group") return "";
  return typeof card.props["track"] === "string" ? card.props["track"].trim() : "";
}

/** The parent milestone ref_id a milestone's track branches from, or "" when none. */
export function milestoneTrackParent(card: Card | undefined): string {
  if (!card || card.role !== "group") return "";
  return typeof card.props["track_parent"] === "string" ? card.props["track_parent"].trim() : "";
}

/** Existing parallel tracks branching from `parentMilestoneId` under `initiativeId`, in milestone order. */
export function parallelTracksFrom(plan: Plan, initiativeId: string, parentMilestoneId: string): ParallelTrackSummary[] {
  const groupIds = (plan.kids[initiativeId] ?? []).filter((id) => plan.cards[id]?.role === "group");
  const groupSet = new Set(groupIds);
  const parentByTrackName = new Map<string, string>();
  for (const id of groupIds) {
    const c = plan.cards[id]!;
    const tr = milestoneTrack(c);
    const tp = milestoneTrackParent(c);
    if (tr && tp && groupSet.has(tp) && tp !== id && !parentByTrackName.has(tr)) {
      parentByTrackName.set(tr, tp);
    }
  }
  const byTrack = new Map<string, Card[]>();
  for (const id of groupIds) {
    const c = plan.cards[id]!;
    const tr = milestoneTrack(c);
    let tp = milestoneTrackParent(c);
    if (tp && (!groupSet.has(tp) || tp === id)) tp = "";
    if (!tp && tr && parentByTrackName.has(tr)) tp = parentByTrackName.get(tr)!;
    if (!tr && !tp) continue;
    if (tp !== parentMilestoneId) continue;
    const key = tr || c.title;
    let list = byTrack.get(key);
    if (!list) {
      list = [];
      byTrack.set(key, list);
    }
    list.push(c);
  }
  return [...byTrack.entries()].map(([name, milestones]) => ({
    name,
    parentId: parentMilestoneId,
    milestones,
  }));
}

/** A new card of `role` (under `under`, unless it is a goal): what `ops` `add` is given. */
export function addRequest(roles: Roles, role: Role, title: string, under?: Card): OpsInput {
  return { op: "add", kind: roles.make[role].kind, text: title, ...(under ? { parent: under.id } : {}) };
}

/** Add a milestone, optionally on a named parallel track or as a Completion milestone with an achievement description. */
export function addMilestoneRequest(
  roles: Roles,
  title: string,
  initiative: Card,
  opts?: { afterId?: string; track?: string; trackParent?: string; kind?: "completion"; description?: string },
): OpsInput {
  const track = opts?.track?.trim() || "";
  const trackParent = opts?.trackParent?.trim() || "";
  const kind = opts?.kind?.trim() || "";
  const description = opts?.description?.trim() || "";
  const payload: Record<string, string> = {};
  if (track) payload["track"] = track;
  if (trackParent) payload["track_parent"] = trackParent;
  if (kind) payload["kind"] = kind;
  if (description) payload["description"] = description;
  const value = Object.keys(payload).length ? JSON.stringify(payload) : undefined;
  return {
    op: "add",
    kind: roles.make.group.kind,
    text: title,
    parent: initiative.id,
    ...(opts?.afterId ? { target: opts.afterId } : {}),
    ...(value ? { value } : {}),
  };
}

/** Rename a milestone track across every milestone in that track under `initiativeId`. */
export function renameTrackRequest(initiativeId: string, oldTrack: string, newTrack: string, trackParent?: string): OpsInput {
  return {
    op: "rename_track",
    ref_id: initiativeId,
    field: oldTrack,
    value: newTrack,
    ...(trackParent ? { target: trackParent } : {}),
  };
}

/** A person's change to one of a card's facts, as the `ops` call that makes it. */
export type Fact =
  | { name: string }
  | { status: string }
  | { description: string }
  | { due: string }
  | { sequence: string }
  | { track: string }
  | { track_parent: string }
  | { kind: string }
  | { action_required: string }
  | { blocked: boolean; reason?: string };

export function editRequest(roles: Roles, card: Card, fact: Fact): OpsInput {
  if ("name" in fact) return { op: "edit", ref_id: card.id, field: "name", value: fact.name };
  if ("description" in fact) return { op: "edit", ref_id: card.id, field: roles.description, value: fact.description };
  if ("sequence" in fact) return { op: "edit", ref_id: card.id, field: "sequence", value: fact.sequence };
  if ("track" in fact) return { op: "edit", ref_id: card.id, field: "track", value: fact.track };
  if ("track_parent" in fact) return { op: "edit", ref_id: card.id, field: "track_parent", value: fact.track_parent };
  if ("kind" in fact) return { op: "edit", ref_id: card.id, field: "kind", value: fact.kind };
  if ("action_required" in fact) return { op: "edit", ref_id: card.id, field: "action_required", value: fact.action_required };
  if ("due" in fact) {
    const field = roles.due[card.role];
    if (!field) throw new Error(`A ${card.role} has no date to set`);
    return { op: "edit", ref_id: card.id, field, value: fact.due };
  }
  if ("status" in fact) return { op: "set_status", ref_id: card.id, value: fact.status };
  // Blocked sits beside the status: setting it keeps the status; clearing it sets the status it already has.
  if (fact.blocked) return { op: "set_status", ref_id: card.id, value: "BLOCKED", ...(fact.reason ? { reason: fact.reason } : {}) };
  const current = String(card.props["status"] ?? "") || roles.statuses[card.role][0]!;
  return { op: "set_status", ref_id: card.id, value: current };
}

export function addDepRequest(fromId: string, toId: string): OpsInput {
  return { op: "add_dep", ref_id: fromId, target: toId };
}

export function removeDepRequest(fromId: string, toId: string): OpsInput {
  return { op: "remove_dep", ref_id: fromId, target: toId };
}

export function moveFeatureRequest(featureId: string, milestoneId: string): OpsInput {
  return { op: "move_feature", ref_id: featureId, target: milestoneId };
}

/** Assign or clear the Person owner of an Initiative (empty personId clears). */
export function setOwnerRequest(initiativeId: string, personId: string): OpsInput {
  return { op: "set_owner", ref_id: initiativeId, target: personId };
}
