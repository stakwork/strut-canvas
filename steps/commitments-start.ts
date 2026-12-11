import { z, defineStep } from "strut";

const WHO = "stadeum/canvas/commitments-start";
const WORKFLOW = "stadeum/canvas/extract-call-commitments";
const CALL_JOB = /^call-[A-Za-z0-9_-]{1,64}$/;

/**
 * Starts commitment extraction for a recorded call once its summary is kept (summarize's end),
 * without waiting for it: the summary never depends on extraction. Never fails.
 */
export default defineStep({
  type: "stadeum/canvas/commitments-start",
  effect: "write",
  description:
    "Start a recorded call's commitment extraction pass (stadeum/canvas/extract-call-commitments { job }) without waiting for it: " +
    "summarize runs it once the summary is kept, so the summary never depends on it. Never fails. Output { runId } or { error }.",
  input: z.object({ call: z.string().describe("The call's scribe job, call-…") }),
  output: z.any(),
  async run(cfg, ctx) {
    const job = String(cfg.call ?? "").trim().replace(/^app\/.+\/(call-[A-Za-z0-9_-]{1,64})$/, "$1");
    try {
      if (!CALL_JOB.test(job)) throw new Error(`"${cfg.call}" is not a recorded call's job (call-…)`);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const def = (ctx as any)?.registry?.["run/launch"];
      if (!def) throw new Error("run/launch is not on this strut server");
      const out = await def.run(def.input.parse({ workflow: WORKFLOW, input: { job }, key: `call-commitments:${job}` }), ctx);
      if (typeof out?.runId !== "string") throw new Error(typeof out === "string" ? out : "no run started");
      return { runId: out.runId };
    } catch (e) {
      const error = String((e as Error)?.message ?? e);
      console.warn(`${WHO}: commitment extraction for ${job || cfg.call} did not start: ${error}`);
      return { error };
    }
  },
});
