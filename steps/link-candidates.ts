import { z, defineStep } from "strut";
import { FEATURE, call, clip, jobsOf } from "./_canvas.js";
import { SIMILAR, scoreOf, similarity } from "./_similar.js";

const WHO = "stadeum/canvas/link-candidates";
const MAX = 5;

const artifact = z.object({ title: z.string().default(""), kind: z.string().optional(), url: z.string().optional(), summary: z.string().optional() }).passthrough();

export default defineStep({
  type: "stadeum/canvas/link-candidates",
  description:
    "Link's first step, code only, on a job turn's end ({ job, status, title?, artifacts }, strut's job.ended): the live features whose name or description share most of the words " +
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
    const stop = (reason: string) => ({ stop: true, reason, job: cfg.job, candidates: [], cards: "" });
    if (cfg.status !== "success") return stop(`the turn ended ${cfg.status || "without a status"}, not in success`);
    const delivered = cfg.artifacts.filter((a) => a.kind !== "graph");
    if (!delivered.length) return stop(cfg.artifacts.length ? "it delivered nothing but canvas cards" : "it delivered nothing");
    const texts = [cfg.title ?? "", ...delivered.map((a) => a.title)].map((t) => t.trim()).filter(Boolean);

    const features: Array<{ ref_id: string; name: string; description: string; jobs: string[] }> = [];
    let cursor: string | undefined;
    for (let i = 0; i < 40; i++) {
      const page = await call(ctx, "graph/find", { node_type: FEATURE, where: { removed_at: null }, limit: 500, ...(cursor ? { cursor } : {}) }, WHO);
      for (const n of page?.nodes ?? []) {
        const p = n.properties ?? n;
        features.push({ ref_id: n.ref_id, name: String(p.name ?? n.name ?? ""), description: String(p.description ?? ""), jobs: jobsOf(p.jobs) });
      }
      cursor = page?.cursor;
      if (!cursor) break;
    }
    const on = features.find((f) => f.jobs.includes(cfg.job));
    if (on) return stop(`the job is already on the feature "${clip(on.name, 60)}" (${on.ref_id})`);

    const candidates = features
      .map((f) => ({ ref_id: f.ref_id, name: f.name, description: f.description, score: Math.max(0, ...texts.flatMap((t) => [similarity(t, f.name), f.description ? similarity(t, f.description) : 0])) }))
      .filter((f) => f.score >= cfg.threshold)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX)
      .map((f) => ({ ...f, score: scoreOf(f.score) }));
    if (!candidates.length) return stop("no feature shares enough words with the job or what it delivered");
    const cards = [
      `The job (${cfg.job}): ${JSON.stringify(cfg.title ?? "")}`,
      ...(cfg.text ? [`Its reply: ${JSON.stringify(clip(cfg.text, 1500))}`] : []),
      "What it delivered:",
      ...delivered.map((a) => `- ${JSON.stringify(a.title)}${a.kind ? ` (${a.kind})` : ""}${a.url ? ` ${a.url}` : ""}${a.summary ? `: ${JSON.stringify(clip(a.summary, 300))}` : ""}`),
      "The features it may have built part of:",
      ...candidates.map((f) => `- ${f.ref_id}: ${JSON.stringify(f.name)}${f.description ? ` — ${JSON.stringify(clip(f.description, 300))}` : ""}`),
    ].join("\n");
    return { stop: false, reason: `${candidates.length} feature(s) close to the job`, job: cfg.job, candidates, cards };
  },
});
