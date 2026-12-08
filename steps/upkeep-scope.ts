import { z, defineStep } from "strut";
import { REQUIREMENT, STORY, call, getNodes } from "./_canvas.js";
import { SIMILAR } from "./_similar.js";
import { TIDIED, byModel, findAll, linkCandidates, linkCards, liveFeatures, newReads, tidyCandidates, tidyCards, type Artifact, type Candidate, type Card, type FeatureCandidate } from "./_upkeep.js";

const WHO = "stadeum/canvas/upkeep-scope";
const CALL_JOB = /^call-[A-Za-z0-9_-]{1,64}$/;
/** The cards a call's lines are cited on (`call_job`): the ones a call's pass looks at. */
const CALL_TYPES = [STORY, REQUIREMENT];
/** The most a pass sends one judge; the rest are left, and the output says how many. */
const MOST_CARDS = 150;
const MOST_JOBS = 50;
/** A turn's jobs are made while it runs: one used this long before the call began is no candidate. */
const SLACK_MS = 60_000;
/** A job whose last use is older than this is not read for a turn that ended since: a turn longer than a day is missed. */
const LOOKBACK_MS = 24 * 3_600_000;
const ASSISTANT = "orchestrator";
const LIVE = new Set(["running", "queued", "pending", "paused", "cancelling"]);

const pool = async <T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const k = i++; out[k] = await f(xs[k]!); } }));
  return out;
};
const ms = (v: unknown): number => {
  const t = typeof v === "number" ? v : /^\d{10,}$/.test(String(v ?? "")) ? Number(v) : Date.parse(String(v ?? ""));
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
/** When a run ended: its start plus its duration; NaN while it runs or when the log does not say. */
const endOf = (r: RunLine | undefined): number => (r && !LIVE.has(String(r.status)) && Number.isFinite(ms(r.at)) ? ms(r.at) + (r.durationMs ?? 0) : NaN);
/** A job's newest turn: its newest run that no other run started. */
const newestTurn = (v: JobView): RunLine | undefined => (v.runs ?? []).find((r) => !r.parentRunId) ?? (v.runs ?? [])[0];
interface Listed { job: string; title?: string; usedAt?: string; createdAt?: string; busy?: unknown }

export default defineStep({
  type: "stadeum/canvas/upkeep-scope",
  description:
    "The upkeep pass's first step, code only: what a pass looks at and what a model must judge. Scope { call: call-… } — that call's cards (by call_job) and the jobs started from it " +
    "(by a turn of its Jamie lines, or from a conversation one of its action items was handed to), with every tidied card made while it ran — or { since: a time } — the cards a model wrote, and the jobs whose newest turn ended, since then. " +
    "Each model-written card in scope is set against the OLDER live cards of its type in its initiative, and each job that ended well against the live features, by the words they share. " +
    "Output { scope, tidy: { groups: [{ card, candidates }], cards, scanned, more }, link: { groups: [{ job, title, candidates }], cards, scanned, more }, any, text }: `cards` is what the judge is shown; " +
    "nothing in a group's list means no model call.",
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

    // ── the cards in scope: written by a model, still on the canvas ──
    // A call's: those citing its lines (call_job), and every tidied card made while it ran, give or take a minute
    // (an initiative, a milestone or a feature cites no line).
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

    // ── the jobs in scope ──
    const listed = await call(ctx, "job/list", { limit: 500 }, WHO);
    const all: Listed[] = (Array.isArray(listed) ? listed : listed?.jobs ?? []).filter((j: Listed) => !CALL_JOB.test(String(j.job)));
    let jobs: Array<{ j: Listed; v: JobView }> = [];
    if (callJob) {
      // The call's Jamie lines name the turns they answer; its handed-over items, the conversations they went to.
      const turns = new Set<string>();
      for (const raw of (await readText(ctx, callJob, "transcript.jsonl")).split("\n")) {
        try {
          const t = (JSON.parse(raw) as { turn?: unknown }).turn;
          if (typeof t === "string" && t) turns.add(t);
        } catch { /* a torn line */ }
      }
      let sessions = new Set<string>();
      try {
        const s = JSON.parse((await readText(ctx, callJob, "started.json")) || "{}") as { items?: Array<{ session?: unknown }> };
        sessions = new Set((s.items ?? []).map((x) => String(x?.session ?? "")).filter(Boolean));
      } catch { /* none */ }
      const earliest = Math.min(...[...turns].map(ms).filter(Number.isFinite), Number.isFinite(began) ? began : Infinity) - SLACK_MS;
      if (turns.size || sessions.size) {
        const near = all.filter((j) => !Number.isFinite(earliest) || ms(j.usedAt ?? j.createdAt) >= earliest);
        const read = await pool(near, 6, async (j) => ({ j, v: (await call(ctx, "job/get", { job: j.job }, WHO).catch(() => null)) as JobView | null }));
        jobs = read.filter((x): x is { j: Listed; v: JobView } => !!x.v && (x.v.runs ?? []).some((r) => r.startedBy?.workflow === ASSISTANT && ((!!r.startedBy.runId && turns.has(String(r.startedBy.runId))) || (!!r.startedBy.session && sessions.has(r.startedBy.session)))));
      }
    } else {
      // A job is the pass's when its newest turn ENDED since then: strut stamps usedAt when a run starts, so a job
      // running at one pass is the first pass's after it ends.
      const recent = all.filter((j) => !j.busy && ms(j.usedAt ?? j.createdAt) >= since - LOOKBACK_MS);
      const read = await pool(recent, 6, async (j) => ({ j, v: (await call(ctx, "job/get", { job: j.job }, WHO).catch(() => null)) as JobView | null }));
      jobs = read.filter((x): x is { j: Listed; v: JobView } => !!x.v && endOf(newestTurn(x.v)) >= since);
    }
    const features = jobs.length ? await liveFeatures(ctx, WHO) : [];
    const linkGroups: Array<{ job: string; title?: string; text?: string; delivered: Artifact[]; candidates: FeatureCandidate[] }> = [];
    for (const { j, v } of jobs) {
      const newest = newestTurn(v);
      if (j.busy || LIVE.has(String(newest?.status))) continue; // still working: the first pass after its turn ends has it
      const title = String(v.title ?? j.title ?? "").trim() || undefined;
      const artifacts: Artifact[] = (v.artifacts ?? []).map((a) => ({
        title: String(a["title"] ?? ""),
        ...(typeof a["kind"] === "string" ? { kind: a["kind"] } : {}),
        ...(typeof a["url"] === "string" ? { url: a["url"] } : {}),
        ...(typeof a["summary"] === "string" ? { summary: a["summary"] } : {}),
      }));
      const found = linkCandidates({ job: j.job, status: String(newest?.status ?? ""), title, text: v.text, artifacts }, features, cfg.threshold);
      if (!found.stop) linkGroups.push({ job: j.job, ...(title ? { title } : {}), ...(v.text ? { text: v.text } : {}), delivered: found.delivered, candidates: found.candidates });
    }

    const tidy = tidyGroups.slice(0, MOST_CARDS);
    const link = linkGroups.slice(0, MOST_JOBS);
    const where = callJob ? `the call ${callJob}` : `since ${scope.since}`;
    const text = [
      `upkeep ${where}: ${mine.length} model card(s), ${tidy.length} close to an older one; ${jobs.length} job(s), ${link.length} close to a feature.`,
      tidyGroups.length > tidy.length ? `${tidyGroups.length - tidy.length} more card(s) close to an older one were past the ${MOST_CARDS} a pass judges, and were not judged.` : "",
      linkGroups.length > link.length ? `${linkGroups.length - link.length} more job(s) close to a feature were past the ${MOST_JOBS} a pass judges, and were not judged.` : "",
    ].filter(Boolean).join(" ");
    return {
      scope,
      tidy: { groups: tidy, cards: tidyCards(tidy), scanned: mine.length, more: tidyGroups.length - tidy.length },
      link: { groups: link.map(({ job, title, candidates }) => ({ job, ...(title ? { title } : {}), candidates })), cards: linkCards(link), scanned: jobs.length, more: linkGroups.length - link.length },
      any: tidy.length + link.length > 0,
      text,
    };
  },
});
