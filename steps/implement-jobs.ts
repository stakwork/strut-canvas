import { z, defineStep } from "strut";

const WHO = "stadeum/canvas/implement-jobs";
const IMPLEMENT = "stadeum/canvas/implement";
const LIVE = new Set(["running", "queued", "pending", "paused", "cancelling"]);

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
  await Promise.all(
    Array.from({ length: Math.min(n, xs.length) }, async () => {
      while (i < xs.length) {
        const k = i++;
        out[k] = await f(xs[k]!);
      }
    }),
  );
  return out;
};

interface RunLine {
  workflow: string;
  runId: string;
  status?: string;
  parentRunId?: string;
  error?: unknown;
}

/**
 * Read implementation jobs spawned by a parent job's `stadeum/canvas/implement` child runs.
 * A non-first-party app's direct `job/get` scopes bare job ids under `app/<app>/…`, while
 * `stadeum/canvas/implement` invoked from a `job` creates bare UUID jobs on the server;
 * this read-only step resolves those spawned jobs server-side in one call and returns their
 * status, summary text, deliverables, live updates, and proposals for the Infinite Canvas chat.
 */
export default defineStep({
  type: WHO,
  effect: "read",
  description:
    "Read implementation jobs spawned by a parent job's stadeum/canvas/implement child runs: " +
    "Input { job, runId? }. Output { jobs: [{ job, title, workflow, runId, status, running, text, ask?, error?, artifacts, updates, proposals }] }. Read-only.",
  input: z.object({
    job: z.string().min(1).describe("Parent job id (e.g. app/stadeum/canvas/canvas/…)"),
    runId: z.string().optional().describe("Optional parent turn runId to scope child implement runs"),
  }),
  output: z.object({
    jobs: z.array(z.any()),
  }),
  async run(cfg, ctx) {
    const parent = await call(ctx, "job/get", { job: cfg.job }).catch(() => null);
    if (!parent) return { jobs: [] };

    const runs: RunLine[] = Array.isArray(parent.runs) ? parent.runs : [];
    const childRuns: RunLine[] = [];
    const seenRunIds = new Set<string>();
    for (let i = runs.length - 1; i >= 0; i--) {
      const r = runs[i]!;
      if (r.workflow !== IMPLEMENT || r.status !== "success") continue;
      if (cfg.runId && r.parentRunId && r.parentRunId !== cfg.runId) continue;
      if (seenRunIds.has(r.runId)) continue;
      seenRunIds.add(r.runId);
      childRuns.push(r);
    }
    if (!childRuns.length) return { jobs: [] };

    const implRuns = await pool(childRuns, 4, async (r) =>
      call(ctx, "run/get", { workflow: IMPLEMENT, runId: r.runId }).catch(() => null),
    );

    const targets: Array<{ job: string; title?: string }> = [];
    const seenJobs = new Set<string>([cfg.job]);
    for (const ir of implRuns) {
      const out = ir?.output;
      if (!out || typeof out !== "object" || out.dry_run === true) continue;
      const jobId = typeof out.job === "string" ? out.job.trim() : "";
      if (!jobId || seenJobs.has(jobId)) continue;
      seenJobs.add(jobId);
      const title = typeof out.title === "string" && out.title.trim() ? out.title.trim() : undefined;
      targets.push({ job: jobId, ...(title ? { title } : {}) });
    }
    if (!targets.length) return { jobs: [] };

    const resolved = await pool(targets, 4, async (t) => {
      const view = await call(ctx, "job/get", { job: t.job }).catch(() => null);
      if (!view) {
        return {
          job: t.job,
          title: t.title ?? t.job,
          workflow: "job",
          runId: null,
          status: "running",
          running: true,
          text: "",
          artifacts: [],
          updates: [],
          proposals: [],
        };
      }
      const jRuns: RunLine[] = Array.isArray(view.runs) ? view.runs : [];
      const turn = jRuns.find((r) => !r.parentRunId) ?? jRuns[0];
      const workflow = turn?.workflow ?? view.workflow ?? "job";
      const runId = turn?.runId ?? null;
      const [run, updatesRes, proposalsRes] = await Promise.all([
        runId ? call(ctx, "run/get", { workflow, runId }).catch(() => null) : Promise.resolve(null),
        call(ctx, "job/updates", { job: t.job }).catch(() => ({ updates: [] })),
        call(ctx, "proposal/list", { job: t.job, limit: 50 }).catch(() => ({ proposals: [] })),
      ]);
      const status = String(run?.status ?? turn?.status ?? "running");
      const running = LIVE.has(status);
      const out = run?.output && typeof run.output === "object" ? run.output : undefined;
      const text =
        (typeof out?.text === "string" ? out.text : undefined) ??
        (typeof view.text === "string" ? view.text : "");
      const ask = out?.ask ?? null;
      const error =
        typeof run?.error?.message === "string"
          ? run.error.message
          : typeof turn?.error === "string"
            ? turn.error
            : null;
      const artifacts =
        Array.isArray(run?.artifacts) && run.artifacts.length > 0
          ? run.artifacts
          : Array.isArray(view.artifacts)
            ? view.artifacts
            : [];
      const allUpdates = Array.isArray(updatesRes?.updates) ? updatesRes.updates : [];
      const updates = runId
        ? allUpdates.filter((u: Record<string, unknown>) => !u["runId"] || u["runId"] === runId)
        : allUpdates;
      const proposals = Array.isArray(proposalsRes?.proposals) ? proposalsRes.proposals : [];

      return {
        job: t.job,
        title: String(view.title ?? t.title ?? t.job),
        workflow,
        runId,
        status,
        running,
        text,
        ...(ask ? { ask } : {}),
        ...(error ? { error } : {}),
        artifacts,
        updates,
        proposals,
      };
    });

    return { jobs: resolved };
  },
});
