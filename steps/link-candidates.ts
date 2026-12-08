import { z, defineStep } from "strut";
import { SIMILAR } from "./_similar.js";
import { linkCandidates, linkCards, liveFeatures } from "./_upkeep.js";

const WHO = "stadeum/canvas/link-candidates";

const artifact = z.object({ title: z.string().default(""), kind: z.string().optional(), url: z.string().optional(), summary: z.string().optional() }).passthrough();

export default defineStep({
  type: "stadeum/canvas/link-candidates",
  description:
    "Link's first step for ONE job turn's end, code only (upkeep-scope does it for every job of a pass): { job, status, title?, artifacts } against the live features whose name or description share most of the words " +
    "of the job's title and its deliverables' titles, the top 5 over the threshold. Output { stop, reason, job, candidates: [{ ref_id, name, description, score }], cards (the job and the candidates as data for the judge) }. " +
    "stop: nothing for a model to judge — the turn failed, it delivered nothing but canvas cards, the job is already on a feature, or nothing is close.",
  effect: "read",
  input: z.object({
    job: z.string(),
    status: z.string().default(""),
    title: z.string().optional(),
    text: z.string().optional(),
    artifacts: z.array(artifact).default([]),
    threshold: z.number().min(0).max(1).default(SIMILAR),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const found = linkCandidates({ job: cfg.job, status: cfg.status, title: cfg.title, text: cfg.text, artifacts: cfg.artifacts }, await liveFeatures(ctx, WHO), cfg.threshold);
    return { ...found, cards: found.stop ? "" : linkCards([{ job: cfg.job, title: cfg.title, text: cfg.text, delivered: found.delivered, candidates: found.candidates }]) };
  },
});
