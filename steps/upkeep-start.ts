import { z, defineStep } from "strut";

const WHO = "stadeum/canvas/upkeep-start";
const UPKEEP = "stadeum/canvas/upkeep";
const CALL_JOB = /^call-[A-Za-z0-9_-]{1,64}$/;

/**
 * Starts a call's upkeep pass once its summary is kept (summarize's last step), and does not wait for it: the
 * summary never depends on the pass. Never fails: a pass that does not start is what the hourly pass is for.
 */
export default defineStep({
  type: "stadeum/canvas/upkeep-start",
  effect: "write",
  description:
    "Start a recorded call's upkeep pass (stadeum/canvas/upkeep { call }) without waiting for it: summarize runs it once the summary is kept, so the summary never depends on the pass. " +
    "Never fails. Output { runId } once it started, or { error } when it did not.",
  input: z.object({ call: z.string().describe("The call's scribe job, call-…") }),
  output: z.any(),
  async run(cfg, ctx) {
    const job = String(cfg.call ?? "").trim().replace(/^app\/.+\/(call-[A-Za-z0-9_-]{1,64})$/, "$1");
    try {
      if (!CALL_JOB.test(job)) throw new Error(`"${cfg.call}" is not a recorded call's job (call-…)`);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const def = (ctx as any)?.registry?.["run/launch"];
      if (!def) throw new Error("run/launch is not on this strut server");
      const out = await def.run(def.input.parse({ workflow: UPKEEP, input: { call: job }, key: `call-upkeep:${job}` }), ctx);
      if (typeof out?.runId !== "string") throw new Error(typeof out === "string" ? out : "no run started");
      return { runId: out.runId };
    } catch (e) {
      const error = String((e as Error)?.message ?? e);
      console.warn(`${WHO}: the upkeep pass of ${job || cfg.call} did not start: ${error}`);
      return { error };
    }
  },
});
