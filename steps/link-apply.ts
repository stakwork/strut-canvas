import { z, defineStep } from "strut";
import { applyLink } from "./_upkeep.js";

const WHO = "stadeum/canvas/link-apply";

const verdict = z.object({ ref_id: z.string(), built: z.boolean(), why: z.string().default("") });
const candidate = z.object({ ref_id: z.string(), name: z.string().optional() }).passthrough();

export default defineStep({
  type: "stadeum/canvas/link-apply",
  description:
    "Link's last step, code only: runs job-started for each feature a model judged the job built part of, so the feature's card shows the job (its `jobs`). " +
    "A verdict about a feature that was not a candidate is ignored; running it twice changes nothing. " +
    "One job: { job, candidates, verdicts } → { linked: [{ feature, name, why }], text }. A pass: { groups: [{ job, candidates }] (upkeep-scope's), pairs: [{ job, ref_id, built, why }] (the judge's) } → { linked: [{ job, feature, name, why }], jobs, text }.",
  effect: "write",
  input: z.object({
    job: z.string().optional(),
    candidates: z.array(candidate).default([]),
    verdicts: z.array(verdict).default([]),
    groups: z.array(z.object({ job: z.string(), candidates: z.array(candidate).default([]) }).passthrough()).optional(),
    pairs: z.array(verdict.extend({ job: z.string() })).default([]),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    if (!cfg.groups) {
      if (!cfg.job) throw new Error(`${WHO}: give a job (with its candidates and verdicts), or a pass's groups and pairs`);
      const done = await applyLink(ctx, cfg.job, cfg.candidates, cfg.verdicts, WHO);
      return { linked: done.linked.map(({ feature, name, why }) => ({ feature, name, why })), text: done.text };
    }
    const linked: Array<{ job: string; feature: string; name: string; why: string }> = [];
    for (const g of cfg.groups) {
      const done = await applyLink(ctx, g.job, g.candidates, cfg.pairs.filter((p) => p.job === g.job), WHO);
      linked.push(...done.linked);
    }
    const jobs = new Set(linked.map((l) => l.job)).size;
    return { linked, jobs, text: [`link: ${jobs} job(s) linked to ${linked.length} feature(s).`, ...linked.map((l) => `- ${l.job} is on "${l.name}"`)].join("\n") };
  },
});
