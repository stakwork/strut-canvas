import { z, defineStep } from "strut";

const WHO = "stadeum/canvas/call-work";
const CALL_JOB = /^call-[A-Za-z0-9_-]{1,64}$/;
const ASSISTANT = "orchestrator";
const LIVE = new Set(["running", "queued", "pending", "paused", "cancelling"]);
/** A turn's jobs are made while it runs: one used this long before the earliest turn began is no candidate. */
const SLACK_MS = 60_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(ctx: any, type: string, cfg: Record<string, unknown>): Promise<any> {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`${WHO}: step ${type} not in registry`);
  const out = await def.run(def.input.parse(cfg), ctx);
  if (typeof out === "string") throw new Error(`${WHO}: ${type}: ${out}`);
  return out;
}
const pool = async <T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const k = i++; out[k] = await f(xs[k]!); } }));
  return out;
};
function callJob(job: string): string {
  // Called from the canvas's page, strut scopes `job` to the app (`app/<app>/<job>`): a call's job is the server's.
  const j = String(job ?? "").trim().replace(/^app\/.+\/(call-[A-Za-z0-9_-]{1,64})$/, "$1");
  if (!CALL_JOB.test(j)) throw new Error(`${WHO}: "${job}" is not a recorded call's job (call-…)`);
  return j;
}
const ms = (v: unknown): number => {
  const t = typeof v === "number" ? v : Date.parse(String(v ?? ""));
  return Number.isFinite(t) ? t : NaN;
};

interface RunLine { workflow: string; runId: string; status?: string; at?: string; durationMs?: number; parentRunId?: string; startedBy?: { workflow?: string; runId?: string; session?: string } }
/** Which turn started each of a job's runs, by `<job>:<runs>`: a run's starter never changes, so a job is read again only when it has a new run. */
const starters = new Map<string, Array<{ runId: string; turn: string; session?: string }>>();

/**
 * The work Jamie started from a recorded call, for the canvas's transcript: Jamie's reply lines name the
 * orchestrator turn they answer (`turn`, a runId), and a job a turn started records it (`startedBy.runId`). So the
 * call's work is exactly the jobs with a run some turn of the call started: no time windows, no guessing. Each comes
 * with its state and its CURRENT deliverables (job/get's artifacts, never every file it wrote), those delivered since
 * the call started it, each timed by when the run that delivered it ended. Read-only.
 */
export default defineStep({
  type: "stadeum/canvas/call-work",
  effect: "read",
  description:
    "The jobs Jamie started from a recorded call: those with a run started by one of `turns` (the orchestrator turns its Jamie lines answer, a line's `turn`). " +
    "Input { job: call-…, turns: [runId], attached?: [job] }. Output { runs: { <job>: { workflow, runId } } (for `attached` and each job of `work`: the run to read its files through), work: [{ job, title, turn, session?, state: running|done|failed, startedAt, finishedAt?, runId, workflow, " +
    "artifacts: [job/get's artifact + { at }] }], scanned } — artifacts: the job's current deliverables delivered since the call started it, `at` when each landed.",
  input: z.object({
    job: z.string().describe("The call's scribe job, call-…"),
    turns: z.array(z.string().regex(/^\d{6,20}$/)).max(200).default([]).describe("The orchestrator turns the call's Jamie lines answer (their runIds)"),
    attached: z.array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/)).max(50).default([]).describe("Jobs whose files Jamie's reply lines ATTACHED (a `/jobs/<job>/files/…` link): each one's run, to read the file through"),
  }),
  output: z.object({ work: z.array(z.any()), runs: z.record(z.string(), z.object({ workflow: z.string(), runId: z.string() })), scanned: z.number().int() }),
  async run(cfg, ctx) {
    callJob(cfg.job);
    // A file Jamie attached is read through a run of its job (run/files reads the job's directory): its newest top-level run.
    const runs: Record<string, { workflow: string; runId: string }> = {};
    await pool([...new Set(cfg.attached)], 4, async (id) => {
      const v = await call(ctx, "job/get", { job: id }).catch(() => null);
      const root = ((v?.runs ?? []) as RunLine[]).find((r) => !r.parentRunId) ?? (v?.runs ?? [])[0];
      if (root?.runId) runs[id] = { workflow: root.workflow ?? "job", runId: root.runId };
    });
    const turns = new Set(cfg.turns);
    if (!turns.size) return { work: [], runs, scanned: 0 };
    const earliest = Math.min(...[...turns].map(Number)) - SLACK_MS;
    const listed = await call(ctx, "job/list", { limit: 500 });
    const jobs: Array<{ job: string; title?: string; usedAt?: string; createdAt?: string; busy?: unknown; runs?: number }> = Array.isArray(listed) ? listed : listed?.jobs ?? [];
    const candidates = jobs.filter((j) => !CALL_JOB.test(String(j.job)) && ms(j.usedAt ?? j.createdAt) >= earliest);
    const got = new Map<string, { runs?: RunLine[]; artifacts?: Array<Record<string, unknown>>; text?: string; title?: string }>();
    const read = async (id: string) => {
      const v = got.get(id) ?? (await call(ctx, "job/get", { job: id }).catch(() => null));
      if (v) got.set(id, v);
      return v;
    };
    const matched = await pool(candidates, 8, async (j) => {
      const key = `${j.job}:${j.runs ?? "?"}`;
      let started = starters.get(key);
      if (!started) {
        const v = await read(j.job);
        if (!v) return null;
        started = (v.runs ?? [])
          .filter((r) => r.startedBy?.workflow === ASSISTANT && r.startedBy.runId)
          .map((r) => ({ runId: r.runId, turn: String(r.startedBy!.runId), ...(r.startedBy!.session ? { session: r.startedBy!.session } : {}) }));
        if (!j.busy) starters.set(key, started);
      }
      const mine = started.filter((s) => turns.has(s.turn));
      return mine.length ? { j, mine } : null;
    });
    const work = [];
    for (const m of matched) {
      if (!m) continue;
      const v = await read(m.j.job);
      if (!v) continue;
      const runs = v.runs ?? [];
      const byRun = new Map(runs.map((r) => [r.runId, r]));
      const first = m.mine.map((s) => byRun.get(s.runId)).filter((r): r is RunLine => !!r).sort((a, b) => ms(a.at) - ms(b.at))[0];
      const since = first ? ms(first.at) : earliest;
      const roots = runs.filter((r) => !r.parentRunId);
      const newest = roots[0];
      const busy = !!m.j.busy || LIVE.has(String(newest?.status));
      const failed = !busy && ["error", "failed", "cancelled"].includes(String(newest?.status));
      const endOf = (r: RunLine | undefined) => (r && !LIVE.has(String(r.status)) && Number.isFinite(ms(r.at)) ? ms(r.at) + (r.durationMs ?? 0) : NaN);
      const artifacts = (v.artifacts ?? []).flatMap((a) => {
        const r = typeof a["runId"] === "string" ? byRun.get(a["runId"]) : undefined;
        if (r && ms(r.at) < since - 1_000) return []; // delivered before the call started this work
        const at = endOf(r);
        return [{ ...a, ...(Number.isFinite(at) ? { at: new Date(at).toISOString() } : {}) }];
      });
      const finished = busy ? NaN : endOf(newest);
      work.push({
        job: m.j.job,
        title: String(m.j.title ?? v.title ?? m.j.job),
        turn: m.mine[0]!.turn,
        ...(m.mine[0]!.session ? { session: m.mine[0]!.session } : {}),
        state: busy ? "running" : failed ? "failed" : "done",
        startedAt: first?.at ?? m.j.createdAt ?? null,
        ...(Number.isFinite(finished) ? { finishedAt: new Date(finished).toISOString() } : {}),
        runId: newest?.runId ?? first?.runId ?? null,
        workflow: newest?.workflow ?? "job",
        artifacts,
      });
    }
    work.sort((a, b) => ms(a.startedAt) - ms(b.startedAt));
    for (const w of work) if (w.runId && !runs[w.job]) runs[w.job] = { workflow: w.workflow, runId: w.runId };
    return { work, runs, scanned: candidates.length };
  },
});
