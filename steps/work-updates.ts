import { z, defineStep } from "strut";

const WHO = "stadeum/canvas/work-updates";
const ASSISTANT = "orchestrator";
const FEED_MAX_WAIT_MS = 55_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(ctx: any, type: string, cfg: Record<string, unknown>): Promise<any> {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`${WHO}: step ${type} not in registry`);
  const out = await def.run(def.input.parse(cfg), ctx);
  if (typeof out === "string") throw new Error(`${WHO}: ${type}: ${out}`);
  return out;
}
/** Jobs Jamie started (a run of theirs began on an orchestrator turn), by id: never changes once true. */
const jamies = new Set<string>();

/**
 * One job's live updates (`job/updates`: the walkthrough frames, shots, status lines it reports), for the canvas's
 * transcript to show a recording's frames the moment they land on a job Jamie started from a call. A page's own
 * `job/updates` is kept to the app's jobs (`app/<app>/…`); this reads the server's job, and only one an orchestrator
 * turn started — what `call-work` lists. Long-polls like `job/updates` (`wait`): no timer polls it.
 */
export default defineStep({
  type: "stadeum/canvas/work-updates",
  effect: "read",
  description:
    "A job Jamie started's live updates, as job/updates gives them: { job, cursor, reset?, more?, updates: [{ kind, at, url?, state?, title?, detail? }] }. " +
    "Only a job one of whose runs an orchestrator turn started. Input { job, since?, wait? (ms, long-poll) }.",
  input: z.object({
    job: z.string().describe("The job (as stadeum/canvas/call-work lists it)"),
    since: z.string().optional().describe("The cursor the last read returned, or \"now\""),
    wait: z.number().int().min(0).max(FEED_MAX_WAIT_MS).optional(),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const job = String(cfg.job).replace(/^app\/.+?\/([0-9a-f]{8}-[0-9a-f-]{27,})$/i, "$1");
    if (!jamies.has(job)) {
      const v = await call(ctx, "job/get", { job });
      const ok = (v?.runs ?? []).some((r: { startedBy?: { workflow?: string } }) => r?.startedBy?.workflow === ASSISTANT);
      if (!ok) throw new Error(`${WHO}: job ${job} was not started by Jamie`);
      jamies.add(job);
    }
    return call(ctx, "job/updates", { job, ...(cfg.since ? { since: cfg.since } : {}), ...(cfg.wait !== undefined ? { wait: cfg.wait } : {}) });
  },
});
