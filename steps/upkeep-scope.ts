import { z, defineStep } from "strut";
import { FEATURE, INITIATIVE, MILESTONE, REQUIREMENT, STORY, call, clip, getNodes, isTrue, jobsOf, live } from "./_canvas.js";
import { SIMILAR } from "./_similar.js";
import { TIDIED, byModel, findAll, newReads, tidyCandidates, tidyCards, type Artifact, type Candidate, type Card } from "./_upkeep.js";

const WHO = "stadeum/canvas/upkeep-scope";
const CALL_JOB = /^call-[A-Za-z0-9_-]{1,64}$/;
/** The cards a call's lines are cited on (`call_job`): the ones a call's pass looks at. */
const CALL_TYPES = [STORY, REQUIREMENT];
const GOAL_TYPES = [FEATURE, MILESTONE, INITIATIVE] as const;
/** The most a pass sends one judge; the rest are left, and the output says how many. */
const MOST_CARDS = 150;
const MOST_WORK = 60;
/** A turn's jobs are made while it runs: one used this long before the call began is no candidate. */
const SLACK_MS = 60_000;
/** A job whose last use is older than this is not read for a turn that ended since: a turn longer than a day is missed. */
const LOOKBACK_MS = 24 * 3_600_000;
const ASSISTANT = "orchestrator";
const LIVE = new Set(["running", "queued", "pending", "paused", "cancelling"]);
const FAILED = new Set(["error", "failed", "failure", "cancelled", "canceled"]);

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "onto", "about",
  "your", "our", "their", "have", "has", "had", "was", "were", "are", "been",
  "will", "can", "could", "should", "would", "not", "but", "all", "any", "one",
  "new", "add", "use", "using", "make", "get", "set", "let", "lets", "please",
  "want", "need", "when", "what", "where", "which", "how", "why", "who", "also",
  "just", "more", "some", "each", "than", "then", "them", "they", "there", "here",
  "only", "very", "like", "work", "working", "task", "job", "chat", "card", "item",
  "update", "change", "fix", "show", "see", "out", "off", "via", "per",
]);

const SPECIFICITY: Record<string, number> = {
  [FEATURE]: 0.08,
  [MILESTONE]: 0.04,
  [INITIATIVE]: 0,
};

const pool = async <T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const k = i++; out[k] = await f(xs[k]!); } }));
  return out;
};
const ms = (v: unknown): number => {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return NaN;
    return v < 1e12 ? v * 1000 : v;
  }
  const s = String(v ?? "").trim();
  if (!s) return NaN;
  if (/^\d{10,}$/.test(s)) {
    const n = Number(s);
    return n < 1e12 ? n * 1000 : n;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : NaN;
};

/** A text file of a job's directory, or "" when it has none. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readText(ctx: any, job: string, path: string): Promise<string> {
  try {
    const f = await call(ctx, "job/read", { job, path, maxChars: 4 * 1024 * 1024 }, WHO);
    return typeof f?.text === "string" ? f.text : "";
  } catch {
    return "";
  }
}

interface RunLine { runId: string; status?: string; at?: string; durationMs?: number; parentRunId?: string; startedBy?: { workflow?: string; runId?: string; session?: string } }
interface JobView { title?: string; text?: string; runs?: RunLine[]; artifacts?: Array<Record<string, unknown>> }
const endOf = (r: RunLine | undefined): number => (r && !LIVE.has(String(r.status)) && Number.isFinite(ms(r.at)) ? ms(r.at) + (r.durationMs ?? 0) : NaN);
const newestTurn = (v: JobView): RunLine | undefined => (v.runs ?? []).find((r) => !r.parentRunId) ?? (v.runs ?? [])[0];
interface Listed { job: string; title?: string; usedAt?: string; createdAt?: string; busy?: unknown }

interface PrInfo {
  url: string;
  repo: string | null;
  number: number | null;
  state: string;
  failing: string[];
  title: string;
}

interface GoalCard {
  ref_id: string;
  node_type: string;
  name: string;
  description: string;
  status: string;
  blocked: boolean;
  jobs: Set<string>;
  chats: Set<string>;
  unlinked: Set<string>;
  tokens: Set<string>;
}

interface GoalCandidate {
  ref_id: string;
  node_type: string;
  name: string;
  description: string;
  status: string;
  score: number;
}

interface WorkGroup {
  kind: "job" | "chat";
  id: string;
  job?: string;
  session?: string;
  title?: string;
  summary?: string;
  text?: string;
  state: "running" | "done" | "failed";
  originating_session?: string;
  delivered?: Artifact[];
  prs?: PrInfo[];
  candidates: GoalCandidate[];
}

interface AlreadyLinked {
  kind: "job" | "chat";
  id: string;
  title?: string;
  state: "running" | "done" | "failed";
  originating_session?: string;
  prs?: PrInfo[];
  card_ref: string;
}

function tokenize(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ")) {
    if (w.length >= 2 && !STOP.has(w)) out.add(w);
  }
  return out;
}

function similarity(workTokens: Set<string>, cardTokens: Set<string>): number {
  if (!workTokens.size || !cardTokens.size) return 0;
  let hits = 0;
  for (const t of cardTokens) if (workTokens.has(t)) hits++;
  if (!hits) return 0;
  if (cardTokens.size === 1) {
    const only = [...cardTokens][0]!;
    if (only.length < 5) return 0;
  }
  const denom = Math.min(cardTokens.size, workTokens.size);
  const containment = hits / denom;
  const cardCoverage = hits / cardTokens.size;
  return Math.round(((containment * 0.6 + cardCoverage * 0.4) * 100)) / 100;
}

function chatIdsOf(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return out;
    for (const item of parsed) {
      if (typeof item === "string" && item.trim()) out.add(item.trim());
      else if (item && typeof item === "object" && (item as any).session) {
        const s = String((item as any).session).trim();
        if (s) out.add(s);
      }
    }
  } catch { /* ignore */ }
  return out;
}

function unlinkedOf(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return out;
    for (const item of parsed) {
      const s = String(item ?? "").trim();
      if (s) out.add(s);
    }
  } catch { /* ignore */ }
  return out;
}

const isCanvasArtifact = (a: Record<string, unknown>): boolean => {
  const kind = String(a["kind"] ?? "");
  if (kind === "graph" || kind === "prd") return true;
  const app = a["app"];
  const appName = typeof app === "string" ? app : (app && typeof app === "object" ? String((app as Record<string, unknown>)["name"] ?? "") : "");
  return appName === "stadeum/canvas/canvas";
};

function parsePrs(artifacts: Array<Record<string, unknown>>): PrInfo[] {
  const prs: PrInfo[] = [];
  for (const a of artifacts) {
    if (a["kind"] !== "pull_request") continue;
    let c: Record<string, unknown> = {};
    try { c = typeof a["content"] === "string" ? JSON.parse(a["content"]) : (a["content"] as Record<string, unknown>) ?? {}; } catch { /* keep url */ }
    const state = String(c["state"] ?? "open").toLowerCase();
    const checks = Array.isArray(c["checks"]) ? c["checks"] : [];
    const failing = ["open", "draft"].includes(state)
      ? checks.filter((x: any) => x?.status === "failure" || x?.status === "failed").map((x: any) => String(x.name))
      : [];
    prs.push({
      url: String(c["url"] ?? a["url"] ?? ""),
      repo: c["repo"] ? String(c["repo"]) : null,
      number: typeof c["number"] === "number" ? c["number"] : null,
      state,
      failing,
      title: String(a["title"] ?? ""),
    });
  }
  return prs;
}

function matchGoals(
  kind: "job" | "chat",
  id: string,
  text: string,
  goals: GoalCard[],
  threshold: number,
): GoalCandidate[] {
  const tokens = tokenize(text);
  if (!tokens.size) return [];
  const scored: Array<{ cand: GoalCandidate; rank: number }> = [];
  for (const g of goals) {
    if (g.unlinked.has(id)) continue;
    if (kind === "job" && g.jobs.has(id)) continue;
    if (kind === "chat" && g.chats.has(id)) continue;
    const score = similarity(tokens, g.tokens);
    if (score < threshold) continue;
    const bonus = SPECIFICITY[g.node_type] ?? 0;
    scored.push({
      cand: {
        ref_id: g.ref_id,
        node_type: g.node_type,
        name: g.name,
        description: g.description,
        status: g.status,
        score,
      },
      rank: score + bonus,
    });
  }
  scored.sort((a, b) => b.rank - a.rank || b.cand.score - a.cand.score || a.cand.name.localeCompare(b.cand.name));
  return scored.slice(0, 6).map((x) => x.cand);
}

function formatWorkCards(groups: WorkGroup[]): string {
  const blocks: string[] = [];
  for (const g of groups) {
    const lines: string[] = [];
    if (g.kind === "job") {
      lines.push(`## Job ${g.id} [state: ${g.state}]: "${g.title ?? g.id}"`);
      if (g.originating_session) lines.push(`Originating chat: ${g.originating_session}`);
      if (g.delivered?.length) {
        lines.push(`Delivered: ${g.delivered.map((a) => `${a.kind ? `[${a.kind}] ` : ""}${a.title}${a.summary ? ` — ${clip(a.summary, 140)}` : ""}`).join("; ")}`);
      }
      if (g.text) lines.push(`Its reply: "${clip(g.text, 500)}"`);
    } else {
      lines.push(`## Chat ${g.id} [state: ${g.state}]: "${g.title ?? g.id}"`);
      if (g.summary) lines.push(`Summary: "${clip(g.summary, 500)}"`);
    }
    lines.push("Candidate canvas cards (prefer the most specific match: Feature > Milestone > Initiative):");
    for (const c of g.candidates) {
      lines.push(`- [${c.node_type}] ${c.ref_id}: "${c.name}" (status: ${c.status}, score: ${c.score})${c.description ? ` — ${clip(c.description, 160)}` : ""}`);
    }
    blocks.push(lines.join("\n"));
  }
  return blocks.join("\n\n");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function liveGoalCards(ctx: any): Promise<GoalCard[]> {
  const out: GoalCard[] = [];
  for (const t of GOAL_TYPES) {
    const nodes = await findAll(ctx, t, { removed_at: null }, WHO, "created_at");
    for (const n of nodes) {
      const p = n.properties ?? {};
      if (!live(p)) continue;
      const name = String(p["name"] ?? n.name ?? "").trim();
      const description = String(p["description"] ?? "").trim();
      if (!name) continue;
      const status = String(p["status"] ?? "planned").toLowerCase();
      out.push({
        ref_id: n.ref_id,
        node_type: t,
        name,
        description,
        status,
        blocked: isTrue(p["blocked"]),
        jobs: new Set(jobsOf(p["jobs"])),
        chats: chatIdsOf(p["chats"]),
        unlinked: unlinkedOf(p["unlinked_work"]),
        tokens: tokenize(`${name} ${description}`),
      });
    }
  }
  return out;
}

interface RecentChat {
  session: string;
  title: string;
  summary: string;
  state: "running" | "done" | "failed";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function recentChatsSince(ctx: any, sinceMs: number): Promise<RecentChat[]> {
  const byId = new Map<string, RecentChat>();
  const sinceSec = Math.floor(sinceMs / 1000);

  // 1. All StrutChat nodes active since `since` (covers all users on this server)
  try {
    let cursor: string | undefined;
    for (let page = 0; page < 4; page++) {
      const res: any = await call(ctx, "graph/find", {
        node_type: "StrutChat",
        where: { last_active_at: { gte: sinceSec } },
        orderBy: "last_active_at",
        desc: true,
        limit: 100,
        ...(cursor ? { cursor } : {}),
      }, WHO);
      const nodes: any[] = Array.isArray(res?.nodes) ? res.nodes : [];
      for (const n of nodes) {
        const p = n.properties ?? {};
        const id = String(p["chat_id"] ?? "").trim();
        if (!id) continue;
        const title = String(p["title"] ?? n.name ?? "").trim();
        const summary = String(p["summary"] ?? "").trim();
        const rawSt = String(p["status"] ?? "").toLowerCase();
        const state: "running" | "done" | "failed" = LIVE.has(rawSt) ? "running" : FAILED.has(rawSt) ? "failed" : "done";
        if (!title && !summary) continue;
        byId.set(id, { session: id, title, summary, state });
      }
      cursor = typeof res?.cursor === "string" && res.cursor ? res.cursor : undefined;
      if (!cursor || nodes.length < 100) break;
    }
  } catch {
    // Fall back to conversation/list only if StrutChat is unavailable
  }

  // 2. Supplement with conversation/list (catches live running state & viewer's newest chats)
  try {
    const res: any = await call(ctx, "conversation/list", { limit: 200 }, WHO);
    for (const c of res?.conversations ?? []) {
      const id = String(c?.id ?? "").trim();
      if (!id) continue;
      const updated = ms(c.updatedAt ?? c.createdAt);
      const hasRunningJob = Array.isArray(c.jobs) && c.jobs.some((j: any) => Boolean(j?.running));
      const isRunning = Boolean(c.running || hasRunningJob || LIVE.has(String(c.status ?? "").toLowerCase()));
      if (!isRunning && (!Number.isFinite(updated) || updated < sinceMs)) continue;
      const title = String(c.title ?? "").trim();
      const prev = byId.get(id);
      const rawSt = String(c.status ?? "").toLowerCase();
      const state: "running" | "done" | "failed" = isRunning ? "running" : FAILED.has(rawSt) ? "failed" : prev?.state ?? "done";
      byId.set(id, {
        session: id,
        title: title || prev?.title || "",
        summary: prev?.summary || "",
        state,
      });
    }
  } catch {
    // Ignore if conversation/list is unavailable
  }

  return [...byId.values()].filter((c) => c.title || c.summary);
}

export default defineStep({
  type: "stadeum/canvas/upkeep-scope",
  description:
    "The upkeep pass's first step, code only: what a pass looks at and what a model must judge. Scope { call: call-… } or { since: a time }. " +
    "Tidy: each model-written card in scope against older live cards of its type in its initiative. " +
    "Link: active/in-progress and finished jobs in scope (with their originating Jamie chats), plus all recent Jamie chats updated since `since`, " +
    "matched against live Initiatives, Milestones, and Features (preferring the most specific match) while skipping any (card, id) in `unlinked_work`. " +
    "Output { scope, tidy: { groups, cards, scanned, more }, link: { groups, already_linked, cards, scanned, scanned_jobs, scanned_chats, more }, any, text }.",
  effect: "read",
  input: z.object({
    call: z.string().optional().describe("A recorded call's job, call-…: that call's pass"),
    since: z.union([z.string(), z.number()]).optional().describe("A time (ISO, a day YYYY-MM-DD, or epoch ms): what changed since"),
    threshold: z.number().min(0).max(1).default(SIMILAR),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const callJob = cfg.call ? String(cfg.call).trim().replace(/^app\/.+\/(call-[A-Za-z0-9_-]{1,64})$/, "$1") : "";
    if (callJob && !CALL_JOB.test(callJob)) throw new Error(`${WHO}: "${cfg.call}" is not a recorded call's job (call-…)`);
    const since = cfg.since === undefined || cfg.since === "" ? NaN : ms(cfg.since);
    if (!callJob && !Number.isFinite(since)) throw new Error(`${WHO}: a pass is over { call: call-… } or { since: a time }${cfg.since !== undefined ? ` ("${cfg.since}" is not a time)` : ""}`);
    if (callJob && cfg.since !== undefined && cfg.since !== "") throw new Error(`${WHO}: a pass is over a call or a time, not both`);
    const scope = callJob ? { call: callJob } : { since: new Date(since).toISOString() };

    // ── 1. Tidy: model-written cards in scope ──
    let facts: { startedAt?: unknown; endedAt?: unknown } = {};
    if (callJob) try { facts = JSON.parse((await readText(ctx, callJob, "call.json")) || "{}"); } catch { facts = {}; }
    const began = ms(facts.startedAt);
    const stopped = ms(facts.endedAt);
    const refs: string[] = [];
    if (callJob) {
      for (const t of CALL_TYPES) for (const n of await findAll(ctx, t, { call_job: callJob, removed_at: null }, WHO, "created_at")) refs.push(n.ref_id);
      if (Number.isFinite(began)) {
        const window = { gte: began - SLACK_MS, lte: (Number.isFinite(stopped) ? stopped : began) + SLACK_MS };
        for (const t of TIDIED) for (const n of await findAll(ctx, t, { created_at: window, removed_at: null }, WHO, "created_at")) refs.push(n.ref_id);
      }
    } else {
      for (const t of TIDIED) for (const n of await findAll(ctx, t, { created_at: { gte: since }, removed_at: null }, WHO, "created_at")) refs.push(n.ref_id);
    }
    const nodes = await getNodes(ctx, refs, WHO);
    const mine = [...new Set(refs)].map((r) => nodes.get(r)).filter((n): n is NonNullable<typeof n> => !!n && byModel(n));
    const reads = newReads();
    const tidyGroups: Array<{ card: Card; candidates: Candidate[] }> = [];
    for (const n of mine) {
      const found = await tidyCandidates(ctx, n, n.ref_id, { threshold: cfg.threshold, who: WHO, reads });
      if (!found.stop && found.card) tidyGroups.push({ card: found.card, candidates: found.candidates });
    }

    // ── 2. Jobs in scope (active/in-progress AND finished) ──
    const listed = await call(ctx, "job/list", { limit: 500 }, WHO);
    const all: Listed[] = (Array.isArray(listed) ? listed : listed?.jobs ?? []).filter((j: Listed) => !CALL_JOB.test(String(j.job)));
    let jobs: Array<{ j: Listed; v: JobView }> = [];
    const callSessions = new Set<string>();
    if (callJob) {
      const turns = new Set<string>();
      for (const raw of (await readText(ctx, callJob, "transcript.jsonl")).split("\n")) {
        try {
          const t = (JSON.parse(raw) as { turn?: unknown }).turn;
          if (typeof t === "string" && t) turns.add(t);
        } catch { /* torn line */ }
      }
      try {
        const s = JSON.parse((await readText(ctx, callJob, "started.json")) || "{}") as { items?: Array<{ session?: unknown }> };
        for (const x of s.items ?? []) {
          const id = String(x?.session ?? "").trim();
          if (id) callSessions.add(id);
        }
      } catch { /* none */ }
      const earliest = Math.min(...[...turns].map(ms).filter(Number.isFinite), Number.isFinite(began) ? began : Infinity) - SLACK_MS;
      if (turns.size || callSessions.size) {
        const near = all.filter((j) => Boolean(j.busy) || !Number.isFinite(earliest) || ms(j.usedAt ?? j.createdAt) >= earliest);
        const read = await pool(near, 6, async (j) => ({ j, v: (await call(ctx, "job/get", { job: j.job }, WHO).catch(() => null)) as JobView | null }));
        jobs = read.filter((x): x is { j: Listed; v: JobView } => !!x.v && (x.v.runs ?? []).some((r) => r.startedBy?.workflow === ASSISTANT && ((!!r.startedBy.runId && turns.has(String(r.startedBy.runId))) || (!!r.startedBy.session && callSessions.has(r.startedBy.session)))));
      }
    } else {
      // Include currently active/busy jobs AND jobs whose newest turn started or ended since `since`
      const recent = all.filter((j) => Boolean(j.busy) || ms(j.usedAt ?? j.createdAt) >= since - LOOKBACK_MS);
      const read = await pool(recent, 6, async (j) => ({ j, v: (await call(ctx, "job/get", { job: j.job }, WHO).catch(() => null)) as JobView | null }));
      jobs = read.filter((x): x is { j: Listed; v: JobView } => {
        if (!x.v) return false;
        const newest = newestTurn(x.v);
        if (x.j.busy || LIVE.has(String(newest?.status ?? ""))) return true;
        return endOf(newest) >= since || ms(newest?.at) >= since;
      });
    }

    // ── 3. Chats in scope (all recent Jamie chats updated since `since` + call sessions) ──
    const chats: RecentChat[] = callJob
      ? (await recentChatsSince(ctx, Number.isFinite(began) ? began - SLACK_MS : Date.now() - 24 * 3_600_000)).filter((c) => callSessions.has(c.session))
      : await recentChatsSince(ctx, since);

    const goals = jobs.length || chats.length ? await liveGoalCards(ctx) : [];
    const linkGroups: WorkGroup[] = [];
    const alreadyLinked: AlreadyLinked[] = [];

    // Match jobs against live Initiatives, Milestones, Features
    for (const { j, v } of jobs) {
      const newest = newestTurn(v);
      const rawStatus = String(newest?.status ?? "").toLowerCase();
      const state: "running" | "done" | "failed" = j.busy || LIVE.has(rawStatus) ? "running" : FAILED.has(rawStatus) ? "failed" : "done";
      const title = String(v.title ?? j.title ?? "").trim() || undefined;
      const rawArts = Array.isArray(v.artifacts) ? v.artifacts : [];
      const delivered: Artifact[] = rawArts.map((a) => ({
        title: String(a["title"] ?? ""),
        ...(typeof a["kind"] === "string" ? { kind: a["kind"] } : {}),
        ...(typeof a["url"] === "string" ? { url: a["url"] } : {}),
        ...(typeof a["summary"] === "string" ? { summary: a["summary"] } : {}),
      }));
      const prs = parsePrs(rawArts);
      const originatingSession = (v.runs ?? []).find((r) => r.startedBy?.session)?.startedBy?.session;

      // Record any cards this job is ALREADY linked to so link-apply can refresh suggested_status & originating chat
      for (const g of goals) {
        if (g.jobs.has(j.job)) {
          alreadyLinked.push({
            kind: "job",
            id: j.job,
            ...(title ? { title } : {}),
            state,
            ...(originatingSession ? { originating_session: originatingSession } : {}),
            ...(prs.length ? { prs } : {}),
            card_ref: g.ref_id,
          });
        }
      }

      const hay = [title ?? "", ...rawArts.filter((a) => !isCanvasArtifact(a)).map((a) => `${String(a["title"] ?? "")} ${typeof a["summary"] === "string" ? a["summary"] : ""}`)].join(" ").trim();
      if (!hay) continue;
      const candidates = matchGoals("job", j.job, hay, goals, cfg.threshold);
      if (candidates.length) {
        linkGroups.push({
          kind: "job",
          id: j.job,
          job: j.job,
          ...(title ? { title } : {}),
          ...(v.text ? { text: v.text } : {}),
          state,
          ...(originatingSession ? { originating_session: originatingSession } : {}),
          ...(delivered.length ? { delivered } : {}),
          ...(prs.length ? { prs } : {}),
          candidates,
        });
      }
    }

    // Match recent Jamie chats against live Initiatives, Milestones, Features
    for (const c of chats) {
      for (const g of goals) {
        if (g.chats.has(c.session)) {
          alreadyLinked.push({
            kind: "chat",
            id: c.session,
            ...(c.title ? { title: c.title } : {}),
            state: c.state,
            card_ref: g.ref_id,
          });
        }
      }
      const hay = `${c.title} ${c.summary}`.trim();
      if (!hay) continue;
      const candidates = matchGoals("chat", c.session, hay, goals, cfg.threshold);
      if (candidates.length) {
        linkGroups.push({
          kind: "chat",
          id: c.session,
          session: c.session,
          ...(c.title ? { title: c.title } : {}),
          ...(c.summary ? { summary: c.summary } : {}),
          state: c.state,
          candidates,
        });
      }
    }

    const tidy = tidyGroups.slice(0, MOST_CARDS);
    const link = linkGroups.slice(0, MOST_WORK);
    const where = callJob ? `the call ${callJob}` : `since ${scope.since}`;
    const text = [
      `upkeep ${where}: ${mine.length} model card(s), ${tidy.length} close to an older one; ${jobs.length} job(s) and ${chats.length} chat(s), ${link.length} close to a canvas goal.`,
      tidyGroups.length > tidy.length ? `${tidyGroups.length - tidy.length} more card(s) close to an older one were past the ${MOST_CARDS} a pass judges, and were not judged.` : "",
      linkGroups.length > link.length ? `${linkGroups.length - link.length} more work item(s) close to a canvas goal were past the ${MOST_WORK} a pass judges, and were not judged.` : "",
    ].filter(Boolean).join(" ");

    return {
      scope,
      tidy: { groups: tidy, cards: tidyCards(tidy), scanned: mine.length, more: tidyGroups.length - tidy.length },
      link: {
        groups: link.map(({ kind, id, job, session, title, state, originating_session, prs, candidates }) => ({
          kind,
          id,
          ...(job ? { job } : {}),
          ...(session ? { session } : {}),
          ...(title ? { title } : {}),
          state,
          ...(originating_session ? { originating_session } : {}),
          ...(prs?.length ? { prs } : {}),
          candidates,
        })),
        already_linked: alreadyLinked,
        cards: formatWorkCards(link),
        scanned: jobs.length + chats.length,
        scanned_jobs: jobs.length,
        scanned_chats: chats.length,
        more: linkGroups.length - link.length,
      },
      any: tidy.length + link.length > 0,
      text,
    };
  },
});
