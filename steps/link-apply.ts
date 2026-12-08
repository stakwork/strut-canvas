import { z, defineStep } from "strut";
import { call, step } from "./_canvas.js";

const WHO = "stadeum/canvas/link-apply";

export default defineStep({
  type: "stadeum/canvas/link-apply",
  description:
    "Link's last step, code only: runs job-started for each feature a model judged the job built part of, so the feature's card shows the job (its `jobs`). " +
    "A verdict about a feature that was not a candidate is ignored; running it twice changes nothing. Output { linked: [{ feature, why }], text }.",
  effect: "write",
  input: z.object({
    job: z.string(),
    candidates: z.array(z.object({ ref_id: z.string(), name: z.string().optional() }).passthrough()).default([]),
    verdicts: z.array(z.object({ ref_id: z.string(), built: z.boolean(), why: z.string().default("") })).default([]),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const names = new Map(cfg.candidates.map((c) => [c.ref_id, c.name ?? c.ref_id]));
    const chosen = [...new Map(cfg.verdicts.filter((v) => v.built && names.has(v.ref_id)).map((v) => [v.ref_id, v])).values()];
    const linked: Array<{ feature: string; name: string; why: string }> = [];
    for (const v of chosen) {
      await call(ctx, step("job-started"), { feature: v.ref_id, job: cfg.job }, WHO);
      linked.push({ feature: v.ref_id, name: names.get(v.ref_id)!, why: v.why });
    }
    return { linked, text: linked.length ? `link: the job is on ${linked.map((l) => `"${l.name}"`).join(", ")}` : "link: the job built part of no feature; nothing linked" };
  },
});
