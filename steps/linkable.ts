import { z, defineStep } from "strut";

async function call(ctx: any, type: string, cfg: any) {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`stadeum/canvas/linkable: step ${type} not in registry`);
  return def.run(def.input.parse(cfg), ctx);
}

const chatUrl = (session: string) => `?app=strut/jamie&input=session%3D${encodeURIComponent(session)}`;
const jobUrl = (jobId: string) => `/jobs/${encodeURIComponent(jobId)}`;

function matchesQuery(q: string, ...fields: Array<unknown>): boolean {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fields.map((f) => String(f ?? "").toLowerCase()).join(" ");
  return words.every((w) => hay.includes(w));
}

function convState(conv: any): "running" | "failed" | "done" {
  const st = String(conv?.status ?? "").toLowerCase();
  const hasRunningJob = Array.isArray(conv?.jobs) && conv.jobs.some((j: any) => Boolean(j?.running));
  if (conv?.running || hasRunningJob || ["running", "paused", "queued", "pending"].includes(st)) return "running";
  if (["error", "failed", "failure", "cancelled", "canceled"].includes(st)) return "failed";
  return "done";
}

export default defineStep({
  type: "stadeum/canvas/linkable",
  effect: "read",
  description:
    "Single-call searchable list of the viewer's recent Jamie chats and jobs for the Infinite Canvas manual link picker. " +
    "Input { q?, kind?: 'all'|'chat'|'job', limit? }. Output { chats, jobs, q }.",
  input: z.object({
    q: z.string().optional().describe("Optional search query; every word must match title or id"),
    kind: z.enum(["all", "chat", "job"]).default("all"),
    limit: z.number().int().positive().max(100).default(40),
  }),
  output: z.any(),
  async run(cfg, ctx: any) {
    const q = String(cfg.q ?? "").trim();
    const wantChats = cfg.kind === "all" || cfg.kind === "chat";
    const wantJobs = cfg.kind === "all" || cfg.kind === "job";
    const fetchLimit = q ? Math.min(200, Math.max(cfg.limit * 3, 100)) : cfg.limit;

    const [convRes, jobRes] = await Promise.all([
      wantChats
        ? call(ctx, "conversation/list", { limit: fetchLimit, ...(q ? { q } : {}) }).catch(() => null)
        : Promise.resolve({ conversations: [] }),
      wantJobs
        ? call(ctx, "job/list", { limit: fetchLimit, ...(q ? { q } : {}) }).catch(() => ({ jobs: [] }))
        : Promise.resolve({ jobs: [] }),
    ]);

    let rawConvs: any[] = Array.isArray((convRes as any)?.conversations) ? (convRes as any).conversations : [];
    // When called from an app page (e.g. Infinite Canvas), conversation/list may be restricted to strut's own apps;
    // fall back to StrutChat nodes in the graph (plus canvas-local threads).
    if (wantChats && !rawConvs.length) {
      const [chatNodes, canvasThreads] = await Promise.all([
        call(ctx, "graph/find", { node_type: "StrutChat", limit: Math.min(200, fetchLimit) }).catch(() => ({ nodes: [] })),
        call(ctx, "stadeum/canvas/threads", { limit: 100, hide: ["infinite-canvas"] }).catch(() => ({ threads: [] })),
      ]);
      const seen = new Set<string>();
      const fallback: any[] = [];
      for (const n of (chatNodes as any)?.nodes ?? []) {
        const p = n?.properties ?? {};
        const id = String(p.chat_id ?? p.log_ref ?? "").trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const lastSec = Number(p.last_active_at ?? 0);
        const updatedAt = lastSec > 0 ? new Date(lastSec > 1e12 ? lastSec : lastSec * 1000).toISOString() : null;
        fallback.push({
          id,
          title: String(p.title ?? n.name ?? id),
          status: String(p.status ?? "done"),
          running: ["running", "paused", "queued", "pending"].includes(String(p.status ?? "").toLowerCase()),
          turns: Number(p.turn_count ?? 0),
          updatedAt,
          jobs: [],
        });
      }
      for (const t of (canvasThreads as any)?.threads ?? []) {
        const id = String(t?.session ?? "").trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        fallback.push({
          id,
          title: String(t.title ?? id),
          status: t.running ? "running" : "done",
          running: Boolean(t.running),
          turns: Number(t.turns ?? 0),
          updatedAt: t.lastAt ? String(t.lastAt) : null,
          jobs: [],
        });
      }
      fallback.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
      rawConvs = fallback;
    }
    const chats = rawConvs
      .filter((c) => c?.id && matchesQuery(q, c.title, c.id))
      .slice(0, cfg.limit)
      .map((c) => ({
        kind: "chat" as const,
        id: String(c.id),
        session: String(c.id),
        title: String(c.title ?? c.id),
        url: chatUrl(String(c.id)),
        state: convState(c),
        turns: Number(c.turns ?? 0),
        updatedAt: c.updatedAt ? String(c.updatedAt) : null,
        jobs: Array.isArray(c.jobs)
          ? c.jobs.map((j: any) => ({
              job: String(j.job),
              title: String(j.title ?? j.job),
              running: Boolean(j.running),
            }))
          : [],
      }));

    const rawJobs: any[] = Array.isArray((jobRes as any)?.jobs) ? (jobRes as any).jobs : [];
    const jobs = rawJobs
      .filter((j) => j?.job && matchesQuery(q, j.title, j.job, j.whose))
      .slice(0, cfg.limit)
      .map((j) => ({
        kind: "job" as const,
        id: String(j.job),
        job: String(j.job),
        title: String(j.title ?? j.job),
        url: jobUrl(String(j.job)),
        state: (j.busy ? "running" : "done") as "running" | "done",
        whose: j.whose ? String(j.whose) : null,
        usedAt: j.usedAt ? String(j.usedAt) : null,
        runs: Number(j.runs ?? 0),
      }));

    return { chats, jobs, q };
  },
});
