// Every read and write the page makes, on the app's grants (app.yaml).
// Reads: every node of the plan's types with `graph/find`, a page at a time,
// then the edges among them with `graph/graph-edges`, re-read (throttled)
// when the page's one graph change feed (./feed.ts) says one of those types
// was written. Writes: one `ops` run per change, as the viewer — the
// workflow checks the status values, stamps who wrote it and soft-deletes
// with undo — drawn the moment it is made (./optimistic.ts); a chat or a job
// linked to a card is strut's link, made with the `link` step as the viewer.
import { useEffect, useRef, useState } from "react";
import { useQueries, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useGraphChanges, useStrutClient, type StrutClient } from "@strut/kit";
import { toast } from "sonner";
import { buildPlan, PLAN, withPencils, type OpsInput, type Plan, type RawEdge, type RawNode, type Role, type Roles } from "./plan";
import { buildBrainstorms, BRAINSTORM, EFFECT, undismissQuestionRequest, type BrainstormRoles, type Brainstorms } from "./brainstorm";
import { buildWhy, WHY, type Why, type WhyRoles } from "./why";
import { buildSchematic, type FlowMetaRow, type OwnerEdge, type PersonProfile, type SchematicData, type ViewerIdentity } from "./schematic";
import { buildClaims, emptyClaims, patchClaims, type ClaimsData, type RawClaimsResponse } from "./claims";
import { PLAN_STEPS, planProposals, type ProposalRecord } from "./proposals";
import { bump, FEED_TYPES, readsTouched, type Revs } from "./feed";
import { patchBrainstorms, patchPlan, patchWhy } from "./optimistic";
import { callRefsOf } from "./transcript";
import type { CardArtifact } from "./artifacts";
import {
  PLAN_REVISIT_MIN_INTERVAL_MS,
  REVISIT_MIN_INTERVAL_MS,
  hasRunningWork,
  isLiveWorkQueryKey,
  isPlanQueryKey,
  isWorkDetailQueryKey,
  liveJobSignature,
  shouldRefreshOnRevisit,
} from "./liveRefresh";

export type { CardArtifact } from "./artifacts";

const FIND = "graph/find";
/** graph/find's largest page. */
const PAGE = 500;
/** The most nodes of one type the canvas reads; past it the page says it was cut. */
export const MAX_PER_TYPE = 3000;
/** graph-edges' `ref_ids` per call. */
const EDGES_IDS = 1000;
/** graph-edges' `among` at most. */
const AMONG = 5000;

interface FindPage {
  nodes?: RawNode[];
  cursor?: string;
}

async function findAll(client: StrutClient, type: string, softDelete = true): Promise<{ nodes: RawNode[]; truncated: boolean }> {
  const nodes: RawNode[] = [];
  let cursor: string | undefined;
  do {
    const r = await client.run(FIND, {
      node_type: type,
      ...(softDelete ? { where: { removed_at: null } } : {}),
      limit: PAGE,
      ...(cursor ? { cursor } : {}),
    });
    // A graph step answers a problem as a string. A type this graph does not hold is an empty canvas.
    if (typeof r === "string") {
      if (/unknown|no such|not (found|registered|declared)/i.test(r)) return { nodes, truncated: false };
      throw new Error(`${FIND}: ${r}`);
    }
    const page = r as FindPage;
    nodes.push(...(page.nodes ?? []));
    cursor = page.cursor;
    if (cursor && nodes.length >= MAX_PER_TYPE) return { nodes, truncated: true };
  } while (cursor);
  return { nodes, truncated: false };
}

/** The edges among `ids`, and from them to `among`. Read a thousand ids at a time: an edge between two ids read in
 *  different batches is found because the rest of `ids` go along as `among`. */
async function edgesOf(client: StrutClient, ids: string[], among: string[]): Promise<{ edges: RawEdge[]; truncated: boolean }> {
  const edges: RawEdge[] = [];
  const seen = new Set<string>();
  let truncated = false;
  for (let i = 0; i < ids.length; i += EDGES_IDS) {
    const batch = ids.slice(i, i + EDGES_IDS);
    const rest = ids.length > EDGES_IDS ? [...ids.slice(0, i), ...ids.slice(i + EDGES_IDS)] : [];
    const all = [...among, ...rest];
    if (all.length > AMONG) truncated = true;
    const r = await client.run<{ edges?: RawEdge[]; truncated?: boolean }>("graph/graph-edges", { ref_ids: batch, among: all.slice(0, AMONG) });
    for (const e of r.edges ?? []) {
      const k = `${e.source}|${e.edge_type}|${e.target}`;
      if (!seen.has(k)) (seen.add(k), edges.push(e));
    }
    if (r.truncated) truncated = true;
  }
  return { edges, truncated };
}

/** A change counter that moves at most once per `ms`: the first change at once, the rest together
 *  when the interval ends. While jobs are writing, the graph changes many times a second, and each
 *  read here is the whole plan. */
export function useSettled(rev: number, ms: number): number {
  const [settled, setSettled] = useState(rev);
  const last = useRef(0);
  useEffect(() => {
    if (rev === settled) return;
    const wait = Math.max(0, last.current + ms - Date.now());
    const t = setTimeout(() => {
      last.current = Date.now();
      setSettled(rev);
    }, wait);
    return () => clearTimeout(t);
  }, [rev, settled, ms]);
  return settled;
}

/** How often each read may be read again while writes keep landing: the first write shows at once, the rest
 *  together when the interval ends. A job writing a plan lands a card every few hundred ms. */
const SETTLE_MS = 2_000;

/** The page's one graph change feed (./feed.ts): a counter per read, moved when a write of its types lands. */
export function useCanvasFeed(): Revs {
  const g: unknown = useGraphChanges(FEED_TYPES);
  const rev = typeof g === "number" ? g : Number((g as { rev?: number } | null)?.rev ?? 0);
  const changes = typeof g === "object" && g ? ((g as { changes?: Array<{ node_type?: string; types?: string[] }> }).changes ?? []) : [];
  const [revs, setRevs] = useState<Revs>({ plan: 0, brainstorm: 0, why: 0, schematic: 0, claims: 0 });
  useEffect(() => {
    if (rev) setRevs((r) => bump(r, readsTouched(changes)));
  }, [rev]);
  return revs;
}

export async function readPlan(client: StrutClient, roles: Roles = PLAN): Promise<{ plan: Plan; truncated: boolean }> {
  const [goal, group, work] = await Promise.all([findAll(client, roles.goal), findAll(client, roles.group), findAll(client, roles.work)]);
  const nodes: Record<Role, RawNode[]> = { goal: goal.nodes, group: group.nodes, work: work.nodes };
  const ids = [...goal.nodes, ...group.nodes, ...work.nodes].map((n) => n.ref_id);
  const e = await edgesOf(client, ids, []);
  return { plan: buildPlan(nodes, e.edges, roles), truncated: goal.truncated || group.truncated || work.truncated || e.truncated };
}

/** The plan, re-read when a write to one of its types lands, at most every few seconds. */
export function usePlan(feed: number, roles: Roles = PLAN) {
  const client = useStrutClient();
  const rev = useSettled(feed, SETTLE_MS);
  return useQuery({
    queryKey: ["ic", "plan", roles.goal, roles.group, roles.work, rev],
    queryFn: () => readPlan(client, roles),
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
}

const liveIds = (plan: Plan) => Object.keys(plan.cards).filter((id) => !plan.cards[id]!.pencil);

export async function readBrainstorms(client: StrutClient, plan: Plan, roles: BrainstormRoles = BRAINSTORM): Promise<Brainstorms> {
  // Every question and option, and every option's effects: the whole of every tree in one read.
  const [questions, options, effects] = await Promise.all([findAll(client, roles.question), findAll(client, roles.option), findAll(client, EFFECT.type)]);
  const own = [...questions.nodes, ...options.nodes, ...effects.nodes].map((n) => n.ref_id);
  // A question's edge to the card it is about leads out of the brainstorm, into the plan.
  const { edges } = await edgesOf(client, own, liveIds(plan));
  const out = buildBrainstorms(questions.nodes, options.nodes, edges, plan, roles, effects.nodes);
  // The questions and options the scribe wrote from a call, with the lines they came from (the transcript's tags).
  out.calls = [...callRefsOf(questions.nodes, "question"), ...callRefsOf(options.nodes, "option")];
  return out;
}

/** The brainstorms about the plan's cards, read once the plan is, and again when one is written. */
export function useBrainstorms(plan: Plan | undefined, feed: number, roles: BrainstormRoles = BRAINSTORM) {
  const client = useStrutClient();
  const rev = useSettled(feed, SETTLE_MS);
  return useQuery({
    queryKey: ["ic", "brainstorms", roles.question, roles.option, rev, plan ? Object.keys(plan.cards).length : 0],
    enabled: !!plan,
    queryFn: () => readBrainstorms(client, plan!, roles),
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
}

export async function readWhy(client: StrutClient, plan: Plan, roles: WhyRoles = WHY): Promise<Why> {
  const [briefs, stories, requirements, architectures] = await Promise.all([findAll(client, roles.brief), findAll(client, roles.story), findAll(client, roles.requirement), findAll(client, roles.architecture)]);
  const own = [...briefs.nodes, ...stories.nodes, ...requirements.nodes, ...architectures.nodes].map((n) => n.ref_id);
  // A goal's edge to its brief and stories, work's to a requirement or its architecture, come in from the plan.
  const { edges } = await edgesOf(client, own, liveIds(plan));
  const out = buildWhy({ briefs: briefs.nodes, stories: stories.nodes, requirements: requirements.nodes, architectures: architectures.nodes }, edges, plan, roles);
  out.calls = [...callRefsOf(stories.nodes, "story"), ...callRefsOf(requirements.nodes, "requirement")];
  return out;
}

/** Each goal's brief, stories and requirements, the work that answers them, and each feature's architecture. */
export function useWhy(plan: Plan | undefined, feed: number, roles: WhyRoles = WHY) {
  const client = useStrutClient();
  const rev = useSettled(feed, SETTLE_MS);
  return useQuery({
    queryKey: ["ic", "why", rev, plan ? Object.keys(plan.cards).length : 0],
    enabled: !!plan,
    queryFn: () => readWhy(client, plan!, roles),
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
}

export async function readSchematic(client: StrutClient, plan: Plan): Promise<SchematicData> {
  const [products, subsystems, goals, organizations] = await Promise.all([
    findAll(client, "Product"),
    findAll(client, "Subsystem"),
    findAll(client, "Goal").catch(() => ({ nodes: [] as RawNode[], truncated: false })),
    findAll(client, "Organization", false).catch(() => ({ nodes: [] as RawNode[], truncated: false })),
  ]);
  const liveInitIds = new Set(plan.goals.filter((g) => !plan.cards[g]?.pencil));
  const own = [...products.nodes, ...subsystems.nodes].map((n) => n.ref_id);
  const goalIds = goals.nodes.map((n) => n.ref_id);
  const orgIds = organizations.nodes.map((n) => n.ref_id);
  const productIds = products.nodes.map((n) => n.ref_id);
  const metaPromise = client
    .run<{ flows?: FlowMetaRow[]; owners?: OwnerEdge[]; viewer?: ViewerIdentity | null; people?: PersonProfile[] }>("stadeum/canvas/schematic-flows", {})
    .then((r) => (r && typeof r === "object" ? r : {}))
    .catch(() => ({} as { flows?: FlowMetaRow[]; owners?: OwnerEdge[]; viewer?: ViewerIdentity | null; people?: PersonProfile[] }));
  if (!own.length && !goalIds.length) {
    const metaRes = await metaPromise;
    return buildSchematic(
      [],
      [],
      [],
      [],
      liveInitIds,
      Array.isArray(metaRes.owners) ? metaRes.owners : [],
      metaRes.viewer ?? null,
      Array.isArray(metaRes.people) ? metaRes.people : [],
      [],
      organizations.nodes,
    );
  }
  const [edgeRes, metaRes] = await Promise.all([
    own.length ? edgesOf(client, own, [...liveInitIds]) : Promise.resolve({ edges: [] as RawEdge[], truncated: false }),
    metaPromise,
  ]);
  const flowMeta = Array.isArray(metaRes.flows) ? metaRes.flows : [];
  const owners = Array.isArray(metaRes.owners) ? metaRes.owners : [];
  const viewer = metaRes.viewer ?? null;
  const people = Array.isArray(metaRes.people) ? metaRes.people : [];
  const personIds = people.map((p) => p.personId).filter(Boolean);

  // Fetch Goal edges (PARENT_OF, OWNS, ABOUT -> Organization/Product, Initiative -[:ABOUT]-> Goal)
  const goalEdgesPromise = goalIds.length
    ? edgesOf(client, goalIds, [...productIds, ...orgIds, ...liveInitIds, ...personIds]).then((r) => r.edges)
    : Promise.resolve([] as RawEdge[]);

  // Also include DEPENDS_ON edges among initiatives if any are present in the plan
  const initDepsPromise =
    liveInitIds.size > 1
      ? edgesOf(client, [...liveInitIds], []).then((r) => r.edges.filter((e) => e.edge_type === "DEPENDS_ON"))
      : Promise.resolve([] as RawEdge[]);

  const [goalEdges, initDepsEdges] = await Promise.all([goalEdgesPromise, initDepsPromise]);

  return buildSchematic(
    products.nodes,
    subsystems.nodes,
    [...edgeRes.edges, ...goalEdges, ...initDepsEdges],
    flowMeta,
    liveInitIds,
    owners,
    viewer,
    people,
    goals.nodes,
    organizations.nodes,
  );
}

/** Products and recursive Subsystems wired via CONTAINS, FLOWS_TO, BUILDS, HAS_INITIATIVE, and DEPENDS_ON. */
export function useSchematic(plan: Plan | undefined, feed: number) {
  const client = useStrutClient();
  const rev = useSettled(feed, SETTLE_MS);
  return useQuery({
    queryKey: ["ic", "schematic", rev, plan ? plan.goals.length : 0],
    enabled: !!plan,
    queryFn: () => readSchematic(client, plan!),
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
}

export async function readClaims(client: StrutClient): Promise<ClaimsData> {
  try {
    const r = await client.run<RawClaimsResponse>("stadeum/canvas/claims", {});
    return buildClaims(r && typeof r === "object" ? r : null);
  } catch {
    return emptyClaims();
  }
}

/** Live Claim nodes placed on Infinite Canvas (plus their PARENT_OF chains and ABOUT links). */
export function useClaims(feed: number) {
  const client = useStrutClient();
  const rev = useSettled(feed, SETTLE_MS);
  return useQuery({
    queryKey: ["ic", "claims", rev],
    queryFn: () => readClaims(client),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
}

/** A job working on a card, as `work` says: the jobs linked to the card, and any whose title carries its ref. */
export interface CardJob {
  job: string;
  title: string;
  state: "running" | "done" | "failed";
  via?: "card" | "title";
  /** Who linked it (a person, or a workflow's run such as Implement or the upkeep pass), and why: when read. */
  linked?: "person" | "auto";
  why?: string;
  error?: string;
  by?: string;
}
export interface CardLink {
  kind: "job" | "run" | "artifact" | "workflow" | "chat" | "other";
  id?: string;
  title: string | null;
  url: string | null;
  job: string | null;
  jobs?: Array<{ job: string; title: string; state: "running" | "done" }>;
  session?: string | null;
  run: string | null;
  workflow: string | null;
  state?: "running" | "done" | "failed" | "idle";
  by: string | null;
  why: string | null;
}
export interface SuggestedStatus {
  status: "planned" | "active" | "done" | "blocked";
  reason: string | null;
  at: string | null;
  source: "stored" | "live";
}
export interface CardWork {
  state: "not_started" | "in_progress" | "done" | "blocked";
  line: string;
  /** A job was started on it. */
  started: boolean;
  reason?: string;
  jobs: CardJob[];
  prs: Array<{ url?: string; repo?: string | null; number?: number | null; state: string; failing: string[]; title?: string }>;
  repos: string[];
  artifacts: CardArtifact[];
  suggested_status?: SuggestedStatus;
}
export interface Work {
  work: Record<string, CardWork>;
  jobs_by_ref: Record<string, CardJob[]>;
  artifacts_by_ref?: Record<string, CardArtifact[]>;
  links: Record<string, CardLink[]>;
  suggested_by_ref?: Record<string, SuggestedStatus>;
}

export interface LinkableChat {
  kind: "chat";
  id: string;
  session: string;
  title: string;
  url: string;
  state: "running" | "failed" | "done";
  turns: number;
  updatedAt: string | null;
  jobs: Array<{ job: string; title: string; running: boolean }>;
}

export interface LinkableJob {
  kind: "job";
  id: string;
  job: string;
  title: string;
  url: string;
  state: "running" | "done";
  whose: string | null;
  usedAt: string | null;
  runs: number;
}

export interface LinkableResult {
  chats: LinkableChat[];
  jobs: LinkableJob[];
  q: string;
}

/** Single-call searchable list of recent Jamie chats and jobs for the manual link picker. */
export function useLinkable(q: string, kind: "all" | "chat" | "job", enabled: boolean) {
  const client = useStrutClient();
  const trimmed = q.trim();
  return useQuery({
    queryKey: ["ic", "linkable", kind, trimmed],
    enabled,
    queryFn: () => client.run<LinkableResult>("stadeum/canvas/linkable", { ...(trimmed ? { q: trimmed } : {}), kind, limit: 30 }),
    staleTime: 15_000,
    placeholderData: (prev) => prev,
  });
}

/** Stored suggested status on a card's graph properties, when present. */
export function storedSuggestionOf(props: Record<string, unknown> | undefined): SuggestedStatus | null {
  const s = typeof props?.["suggested_status"] === "string" ? props["suggested_status"].trim().toLowerCase() : "";
  if (s !== "planned" && s !== "active" && s !== "done" && s !== "blocked") return null;
  const reason = typeof props?.["suggested_status_reason"] === "string" ? props["suggested_status_reason"].trim() || null : null;
  const at = typeof props?.["suggested_status_at"] === "string" ? props["suggested_status_at"].trim() || null : null;
  return { status: s, reason, at, source: "stored" };
}

/** True when a suggested status differs from the card's current status (and the card is not dropped). */
export function suggestionDiffers(status: string, blocked: boolean, suggested: SuggestedStatus | null | undefined): boolean {
  if (!suggested) return false;
  const cur = status.trim().toLowerCase();
  if (cur === "dropped") return false;
  if (suggested.status === "blocked") return !blocked;
  return blocked || cur !== suggested.status;
}

/** The build of one goal's cards: jobs, pull requests, artifacts and linked work, read for the goal on screen only. */
export function useWork(plan: Plan | undefined, goal: string | null, feed: number) {
  const client = useStrutClient();
  const rev = useSettled(feed, 30_000);
  const features = plan && goal ? collect(plan, goal).filter((id) => plan.cards[id]!.role === "work") : [];
  const also = plan && goal ? collect(plan, goal).filter((id) => plan.cards[id]!.role !== "work") : [];
  const q = useQuery({
    queryKey: ["ic", "work", goal, features.length, rev],
    enabled: !!plan && !!goal,
    // One call for the open goal's map: links, job states, PRs, and curated deliverables across Initiatives, Milestones, and Features.
    queryFn: () => client.run<Work>("stadeum/canvas/work", { features: features.map((id) => ({ ref_id: id, name: plan!.cards[id]!.title })), also, detail: true }),
    staleTime: 10_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    placeholderData: (prev) => (prev && goal ? prev : undefined),
    // While a job or chat on these cards runs, look again now and then; otherwise refresh on revisit or live-job changes.
    refetchInterval: (query) => (hasRunningWork(query.state.data) ? 20_000 : false),
  });
  return q;
}

/** One card's whole build — each job's state, its pull requests and what it made — read when the card is picked.
 *  A card nobody linked work to gets its jobs guessed from their words. */
export function useCardWork(plan: Plan | undefined, id: string | null) {
  const client = useStrutClient();
  const card = plan && id ? plan.cards[id] : undefined;
  return useQuery({
    queryKey: ["ic", "card-work", id],
    enabled: !!card && !card.pencil,
    queryFn: () => client.run<Work>("stadeum/canvas/work", card!.role === "work" ? { features: [{ ref_id: card!.id, name: card!.title }], also: [] } : { features: [], also: [card!.id] }),
    staleTime: 10_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: (query) => (hasRunningWork(query.state.data) ? 20_000 : false),
  });
}

/** A goal and everything under it, live cards only. */
function collect(plan: Plan, goal: string): string[] {
  const out: string[] = [];
  const walk = (id: string) => {
    if (!plan.cards[id] || plan.cards[id]!.pencil) return;
    out.push(id);
    for (const k of plan.kids[id] ?? []) walk(k);
  };
  walk(goal);
  return out;
}

export interface LiveJob {
  job: string;
  title: string;
  about?: string[];
}

/** The viewer's jobs that are working right now (`job/list`'s `busy`). */
export function useLiveJobs() {
  const client = useStrutClient();
  return useQuery({
    queryKey: ["ic", "live"],
    staleTime: 3_000,
    refetchInterval: 20_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    queryFn: async (): Promise<LiveJob[]> => {
      const r = await client.run("job/list", { limit: 50 }).catch(() => null);
      const jobs = (r && typeof r === "object" ? (r as { jobs?: Array<{ job: string; title?: string; busy?: unknown; about?: unknown }> }).jobs : null) ?? [];
      return jobs
        .filter((j) => j.busy)
        .map((j) => {
          const about = Array.isArray(j.about) ? j.about.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
          return { job: j.job, title: j.title?.trim() || "Untitled job", ...(about.length ? { about } : {}) };
        });
    },
  });
}

/** Keeps live-job, card-work, and plan status indicators fresh when the user revisits the Canvas
 *  (tab switch, window/iframe focus, bfcache pageshow) and whenever the set of running jobs changes. */
export function useLiveWorkRefresh(live: readonly LiveJob[] | undefined) {
  const qc = useQueryClient();
  const lastRefreshRef = useRef(0);
  const lastPlanRefreshRef = useRef(0);
  const prevSigRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onRevisit = () => {
      const now = Date.now();
      const hidden = typeof document !== "undefined" && document.hidden;
      if (shouldRefreshOnRevisit(now, lastRefreshRef.current, REVISIT_MIN_INTERVAL_MS, hidden)) {
        lastRefreshRef.current = now;
        void qc.invalidateQueries({ predicate: (q) => isLiveWorkQueryKey(q.queryKey), refetchType: "active" });
      }
      if (shouldRefreshOnRevisit(now, lastPlanRefreshRef.current, PLAN_REVISIT_MIN_INTERVAL_MS, hidden)) {
        lastPlanRefreshRef.current = now;
        void qc.invalidateQueries({ predicate: (q) => isPlanQueryKey(q.queryKey), refetchType: "active" });
      }
    };
    const onVisibility = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") onRevisit();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onRevisit);
    window.addEventListener("pageshow", onRevisit);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onRevisit);
      window.removeEventListener("pageshow", onRevisit);
    };
  }, [qc]);

  useEffect(() => {
    if (live === undefined) return;
    const sig = liveJobSignature(live);
    if (prevSigRef.current !== null && prevSigRef.current !== sig) {
      void qc.invalidateQueries({
        predicate: (q) => isWorkDetailQueryKey(q.queryKey) || isPlanQueryKey(q.queryKey),
        refetchType: "active",
      });
    }
    prevSigRef.current = sig;
  }, [live, qc]);
}

/** What waits on the viewer's yes or no (`proposal/list`, each person their own); the ones that could touch the plan read in full. */
export function useProposals() {
  const client = useStrutClient();
  return useQuery({
    queryKey: ["ic", "proposals"],
    refetchInterval: 30_000,
    queryFn: async (): Promise<{ records: ProposalRecord[]; others: number }> => {
      const r = await client.run<{ proposals?: Array<{ id: string; step: string; title?: string; rationale?: string }> }>("proposal/list", { status: "pending", limit: 50 }).catch(() => null);
      const list = r?.proposals ?? [];
      const plan = list.filter((p) => PLAN_STEPS.has(p.step)).slice(0, 25);
      const records = await Promise.all(plan.map((p) => client.run<ProposalRecord>("proposal/get", { id: p.id }).catch(() => ({ ...p, input: undefined }) as ProposalRecord)));
      return { records, others: list.length - plan.length };
    },
  });
}

/** The plan with its pending proposals drawn in pencil, and which proposals are about it. */
export function usePlanWithPencils(plan: Plan | undefined, records: ProposalRecord[] | undefined) {
  if (!plan) return { plan: undefined, about: new Map<string, string>() };
  if (!records?.length) return { plan, about: new Map<string, string>() };
  const p = planProposals(records, plan);
  return { plan: withPencils(plan, p.made, p.edits), about: p.about };
}

const IN_FLIGHT = new Set(["running", "queued", "pending", "paused", "cancelling"]);

/** Launch a workflow as the viewer and wait for its end: its output, or an Error saying why it failed. */
export async function runToEnd(client: StrutClient, workflow: string, input: Record<string, unknown>, key?: string): Promise<Record<string, unknown>> {
  const l = await client.run<{ runId: string }>("run/launch", { workflow, input, ...(key ? { key } : {}) });
  for (let i = 0; i < 60; i++) {
    const r = await client.run<{ status: string; output?: Record<string, unknown>; error?: { message?: string } }>("run/get", { workflow, runId: l.runId, wait: 15_000 });
    if (IN_FLIGHT.has(r.status)) continue;
    if (r.status === "success") return r.output ?? {};
    throw new Error(r.error?.message ?? `${workflow} ${r.status}`);
  }
  throw new Error(`${workflow} is still running; it will show when it ends`);
}

/** A failed write's reason, without the step's own prefix. */
const reason = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^stadeum\/canvas\/op:\s*/, "");

/** The reads of the graph: what a write may change. The viewer's jobs, proposals and Jamie's turns are not. */
const GRAPH_READS: ReadonlySet<string> = new Set(["plan", "brainstorms", "why", "tree", "work", "card-work", "claims", "schematic"]);
const PLAN_READS: ReadonlySet<string> = new Set(["plan", "work", "card-work"]);
const WHY_READS: ReadonlySet<string> = new Set(["why", "card-work"]);
const TREE_READS: ReadonlySet<string> = new Set(["brainstorms", "tree"]);
const CLAIMS_READS: ReadonlySet<string> = new Set(["claims"]);
const SCHEMATIC_READS: ReadonlySet<string> = new Set(["schematic"]);
export const readAgain = (qc: QueryClient, reads: ReadonlySet<string> = GRAPH_READS) =>
  qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "ic" && reads.has(String(q.queryKey[1])) });

/** The reads that show some node types (a job's update says which it wrote); every read when it names none. */
export function readsOfTypes(types: readonly string[]): ReadonlySet<string> {
  if (!types.length) return GRAPH_READS;
  const touched = readsTouched(types.map((t) => ({ node_type: t })));
  return new Set([
    ...(touched.has("plan") ? PLAN_READS : []),
    ...(touched.has("why") ? WHY_READS : []),
    ...(touched.has("brainstorm") ? TREE_READS : []),
    ...(touched.has("claims") ? CLAIMS_READS : []),
    ...(touched.has("schematic") ? SCHEMATIC_READS : []),
  ]);
}

/** The reads a person's act can change. Each read of a big canvas is a second or so on a LadybugDB file, where the
 *  reads queue one behind another: a milestone added reads the plan again, not the brainstorms and the why too. */
function readsFor(qc: QueryClient, input: OpsInput): ReadonlySet<string> {
  switch (input.op) {
    case "set_owner":
      return SCHEMATIC_READS;
    case "add_claim":
    case "move_claim":
    case "link_claim":
    case "unlink_claim":
      return CLAIMS_READS;
    case "add":
      return ["initiative", "milestone", "feature"].includes(input.kind ?? "") ? PLAN_READS : WHY_READS;
    case "add_question":
    case "add_option":
    case "choose":
    case "unchoose":
    case "minimize":
    case "revive":
    case "dismiss":
    case "undismiss":
    case "set_outcome":
      return TREE_READS;
    case "merge_brainstorm":
      return new Set([...PLAN_READS, ...TREE_READS]);
    case "accept":
    case "drop":
    case "reset":
      return WHY_READS;
    case "set_status":
    case "confirm_status":
    case "dismiss_status":
    case "add_dep":
    case "remove_dep":
    case "move_feature":
      return PLAN_READS;
  }
  const id = input.ref_id;
  const holds = <T>(key: string, has: (d: T) => boolean) => !!id && qc.getQueriesData<T>({ queryKey: ["ic", key] }).some(([, d]) => !!d && has(d));
  if (holds<ClaimsData>("claims", (d) => !!d.byId[id!])) return CLAIMS_READS;
  if (holds<{ plan: Plan }>("plan", (d) => !!d.plan.cards[id!])) return PLAN_READS;
  if (holds<Why>("why", (d) => !!(d.stories[id!] || d.requirements[id!] || Object.values(d.briefId).includes(id!)))) return WHY_READS;
  if (holds<Brainstorms>("brainstorms", (d) => !!(d.asks[id!] || d.choices[id!]))) return TREE_READS;
  // A restore: the card is in no read yet.
  return GRAPH_READS;
}

/** Draw a person's act on what the page last read, before the run that writes it ends (./optimistic.ts). */
async function drawAtOnce(qc: QueryClient, input: OpsInput): Promise<boolean> {
  let drawn = false;
  const patch = async <T>(key: string, fn: (old: T) => T | null) => {
    // Only a read this act changes is stopped (so it cannot land over the drawing); an add draws nothing and stops none.
    if (!qc.getQueriesData<T>({ queryKey: ["ic", key] }).some(([, old]) => old && fn(old))) return;
    await qc.cancelQueries({ queryKey: ["ic", key] });
    qc.setQueriesData<T>({ queryKey: ["ic", key] }, (old) => {
      const next = old ? fn(old) : null;
      if (next) drawn = true;
      return next ?? old;
    });
  };
  await patch<{ plan: Plan; truncated: boolean }>("plan", (old) => {
    const plan = patchPlan(old.plan, input);
    return plan ? { ...old, plan } : null;
  });
  await patch<Why>("why", (old) => patchWhy(old, input));
  await patch<Brainstorms>("brainstorms", (old) => patchBrainstorms(old, input));
  await patch<ClaimsData>("claims", (old) => patchClaims(old, input));
  return drawn;
}

/** A person's change, one `ops` run each: drawn at once where it can be, a toast while it runs, the reason when it
 *  is refused, Undo after a delete. Resolves to the run's output, or null when it did not happen. */
export function useOps() {
  const client = useStrutClient();
  const qc = useQueryClient();
  const act = async (input: OpsInput, label: string): Promise<Record<string, unknown> | null> => {
    const id = `ops:${Date.now()}:${Math.random()}`;
    const reads = readsFor(qc, input);
    // An act already drawn needs no toast while it runs: the card says it.
    const drawn = await drawAtOnce(qc, input).catch(() => false);
    if (!drawn) toast.loading(label, { id });
    try {
      const out = await runToEnd(client, "stadeum/canvas/ops", input);
      toast.dismiss(id);
      void readAgain(qc, reads);
      if (input.op === "remove") {
        const ref = String(out["ref_id"] ?? input.ref_id);
        toast(String(out["text"] ?? "Removed."), { duration: 12_000, action: { label: "Undo", onClick: () => void act({ op: "restore", ref_id: ref }, "Restoring") } });
      } else if (input.op === "dismiss") {
        const ref = String(out["ref_id"] ?? input.ref_id);
        toast(String(out["text"] ?? "Dismissed decision."), {
          duration: 12_000,
          action: { label: "Undo", onClick: () => void act(undismissQuestionRequest(ref), "Restoring decision") },
        });
      }
      return out;
    } catch (err) {
      toast.error(reason(err), { id, duration: 10_000 });
      if (drawn) void readAgain(qc, reads);
      return null;
    }
  };
  return act;
}

/** A person links a chat or a job to a card, or unlinks it: strut keeps the link on the chat or the job (the
 *  package's `link` step, over `about/link` and `about/unlink`), as the viewer, so an unlink stays and no automatic
 *  pass links it again. Resolves to whether it happened; a refusal is a toast. */
export function useLinkWork() {
  const client = useStrutClient();
  const qc = useQueryClient();
  return async (op: "link" | "unlink", card: string, kind: "chat" | "job", id: string, label: string): Promise<boolean> => {
    const t = `${op}:${card}:${kind}:${id}`;
    toast.loading(label, { id: t });
    try {
      await client.run("stadeum/canvas/link", { card, kind, id, ...(op === "unlink" ? { unlink: true } : {}) });
      toast.dismiss(t);
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "ic" && (q.queryKey[1] === "work" || q.queryKey[1] === "card-work") });
      return true;
    } catch (err) {
      toast.error(reason(err), { id: t, duration: 10_000 });
      return false;
    }
  };
}

/** A pending proposal decided from the canvas (`proposal/decide`). */
export function useDecide() {
  const client = useStrutClient();
  const qc = useQueryClient();
  return async (id: string, action: "accept" | "reject"): Promise<string | null> => {
    try {
      const r = await client.run<{ status?: string; error?: string }>("proposal/decide", { id, action });
      void readAgain(qc);
      void qc.invalidateQueries({ queryKey: ["ic", "proposals"] });
      return r?.status === "failed" ? (r.error ?? "It failed when it ran.") : null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  };
}
