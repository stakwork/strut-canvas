import { z, defineStep } from "strut";
import { getNodes, jobsOf } from "./_canvas.js";

async function call(ctx: any, type: string, cfg: any) {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`stadeum/canvas/work: step ${type} not in registry`);
  return def.run(def.input.parse(cfg), ctx);
}
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : one + "s"}`;
const pool = async <T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const k = i++; out[k] = await f(xs[k]); } }));
  return out;
};
const jobState = (busy: boolean, newest: string | null): "running" | "failed" | "done" =>
  busy || ["running", "paused", "queued", "pending"].includes(String(newest))
    ? "running"
    : ["error", "failed", "failure", "cancelled", "canceled"].includes(String(newest))
      ? "failed"
      : "done";

interface ChatLink {
  session: string;
  title?: string | null;
  linked_by?: "person" | "auto";
  linked_at?: string;
  why?: string | null;
}

function chatsOf(raw: unknown): ChatLink[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    const out: ChatLink[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (typeof item === "string") {
        const s = item.trim();
        if (s && !seen.has(s)) { seen.add(s); out.push({ session: s }); }
      } else if (item && typeof item === "object") {
        const s = String((item as any).session ?? "").trim();
        if (s && !seen.has(s)) {
          seen.add(s);
          const entry: ChatLink = { session: s };
          if ((item as any).title != null && String((item as any).title).trim()) entry.title = String((item as any).title).trim();
          if ((item as any).linked_by === "person" || (item as any).linked_by === "auto") entry.linked_by = (item as any).linked_by;
          if ((item as any).linked_at != null && String((item as any).linked_at).trim()) entry.linked_at = String((item as any).linked_at).trim();
          if ((item as any).why != null && String((item as any).why).trim()) entry.why = String((item as any).why).trim();
          out.push(entry);
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

const chatUrl = (session: string) => `?app=strut/jamie&input=session%3D${encodeURIComponent(session)}`;
const jobUrl = (jobId: string) => `/jobs/${encodeURIComponent(jobId)}`;

function convState(conv: any): "running" | "failed" | "done" | "idle" {
  if (!conv) return "idle";
  const st = String(conv.status ?? "").toLowerCase();
  const hasRunningJob = Array.isArray(conv.jobs) && conv.jobs.some((j: any) => Boolean(j?.running));
  if (conv.running || hasRunningJob || ["running", "paused", "queued", "pending"].includes(st)) return "running";
  if (["error", "failed", "failure", "cancelled", "canceled"].includes(st)) return "failed";
  return "done";
}

/**
 * Where a canvas card's work is, from its strut jobs, pull requests, linked Jamie chats, and suggested status.
 * Reads `jobs`, `chats`, and `suggested_status*` across Features, Milestones, and Initiatives (`refs = features + also`),
 * populates `links: Record<string, CardLink[]>` and `suggested_by_ref`.
 */
export default defineStep({
  type: "stadeum/canvas/work",
  effect: "read",
  description:
    "Work state of canvas cards (Initiatives, Milestones, Features) from their linked jobs, linked Jamie chats, pull requests, and suggested status. " +
    "Input { features: [{ref_id,name}], also: [refs of milestones or initiatives], ignore_jobs?, detail? }. " +
    "Output { work: { <feature ref>: { state, line, started, jobs, prs, repos, artifacts, suggested_status? } }, jobs_by_ref, links, suggested_by_ref, jobs_matched }.",
  input: z.object({
    features: z.array(z.object({ ref_id: z.string(), name: z.string().optional() })),
    also: z.array(z.string()).default([]),
    ignore_jobs: z.array(z.string()).default([]),
    detail: z.boolean().default(true).describe("false: no job/get — each job's state from job/list only, no PRs or artifacts (fast, for a whole map)"),
  }),
  output: z.any(),
  async run(cfg, ctx: any) {
    const empty = (): any => ({ state: "not_started", line: "Not built yet", started: false, jobs: [], prs: [], repos: [], artifacts: [] });
    const work: Record<string, any> = Object.fromEntries(cfg.features.map((f) => [f.ref_id, empty()]));
    const jobsByRef: Record<string, any[]> = {};
    const artifactsByRef: Record<string, any[]> = {};
    const links: Record<string, any[]> = {};
    const suggestedByRef: Record<string, { status: string; reason: string | null; at: string | null; source: "stored" | "live" }> = {};
    const refs = [...new Set([...cfg.features.map((f) => f.ref_id), ...cfg.also])];
    if (!refs.length) return { work, jobs_by_ref: jobsByRef, artifacts_by_ref: artifactsByRef, links, suggested_by_ref: suggestedByRef, jobs_matched: 0 };

    const [listed, cards]: [any, Map<string, any>] = await Promise.all([
      call(ctx, "job/list", { limit: 500 }),
      getNodes(ctx, refs, "stadeum/canvas/work"),
    ]);
    const ignore = new Set(cfg.ignore_jobs);
    const jobs: any[] = listed?.jobs ?? [];
    const matches = new Map<string, Set<string>>(); // job -> card refs
    const add = (job: string, ref: string) => { if (job) (matches.get(job) ?? matches.set(job, new Set()).get(job)!).add(ref); };

    // 1. Jobs and chats recorded on each card (Initiative, Milestone, Feature)
    const linkedJobs = new Map<string, Set<string>>();
    const linkedChats = new Map<string, ChatLink[]>();
    let anyChats = false;
    for (const ref of refs) {
      const props = cards.get(ref)?.properties ?? {};
      const jIds = jobsOf(props["jobs"]);
      if (jIds.length) linkedJobs.set(ref, new Set(jIds));
      for (const id of jIds) add(id, ref);
      const cs = chatsOf(props["chats"]);
      if (cs.length) {
        linkedChats.set(ref, cs);
        anyChats = true;
      }
    }

    // 2. Jobs whose title carries the card's ref
    for (const j of jobs) {
      const raw = String(j.title ?? "");
      for (const ref of refs) if (raw.includes(ref)) add(j.job, ref);
    }

    // 3. Resolve linked Jamie chats in one call (conversation/list, falling back to StrutChat nodes when called from an app)
    const convById = new Map<string, any>();
    if (anyChats) {
      let gotConvs = false;
      try {
        const res: any = await call(ctx, "conversation/list", { limit: 200 });
        for (const c of res?.conversations ?? []) {
          if (c?.id) {
            convById.set(String(c.id), c);
            gotConvs = true;
          }
        }
      } catch {
        // Fall through to StrutChat graph fallback when conversation/list is restricted to strut's own apps
      }
      if (!gotConvs) {
        try {
          const chatNodes: any = await call(ctx, "graph/find", { node_type: "StrutChat", limit: 200 });
          for (const n of chatNodes?.nodes ?? []) {
            const p = n?.properties ?? {};
            const id = String(p.chat_id ?? p.log_ref ?? "").trim();
            if (!id) continue;
            const st = String(p.status ?? "done").toLowerCase();
            convById.set(id, {
              id,
              title: String(p.title ?? n.name ?? id),
              status: st,
              running: ["running", "paused", "queued", "pending"].includes(st),
              jobs: [],
            });
          }
        } catch {
          // Fallback: keep stored chat metadata
        }
      }
    }

    const byId = new Map(jobs.map((j) => [j.job, j]));
    const linkedAny = new Set([...linkedJobs.values()].flatMap((s) => [...s]));
    const ids = [...matches.keys()].filter((id) => (byId.has(id) || linkedAny.has(id)) && !ignore.has(id)).slice(0, 80);

    if (!cfg.detail) {
      for (const id of ids) {
        const li = byId.get(id) ?? {};
        const base = { job: id, title: li.title ?? id, state: li.busy ? "running" : "done" };
        for (const ref of matches.get(id) ?? []) {
          const mine = { ...base, via: linkedJobs.get(ref)?.has(id) ? "card" : "title" };
          (jobsByRef[ref] ??= []).push(mine);
          if (work[ref]) { work[ref].jobs.push(mine); work[ref].started = true; }
        }
      }
    } else {
      const got = await pool(ids, 8, async (id) => { try { return { id, d: (await call(ctx, "job/get", { job: id })) as any }; } catch { return { id, d: null }; } });
      for (const { id, d } of got) {
        if (!d) continue;
        const li = byId.get(id) ?? {};
        const runs: any[] = (d?.runs ?? []).filter((r: any) => !r.parentRunId);
        const newest = runs[0];
        const state = jobState(!!li.busy, newest?.status ?? null);
        const by = String(li.createdBy ?? "") || undefined;
        const job = { job: id, title: li.title ?? id, state, ...(state === "failed" && newest?.error ? { error: String(newest.error?.message ?? newest.error) } : {}), ...(by ? { by } : {}) };
        const prs: any[] = [], arts: any[] = [], allArts: any[] = [];
        const allRuns: any[] = d?.runs ?? [];
        for (const a of d?.artifacts ?? []) {
          const artRun = a.runId ? allRuns.find((r: any) => r.runId === a.runId) : newest;
          const runId = a.runId ?? newest?.runId ?? null;
          const workflow = artRun?.workflow ?? newest?.workflow ?? "job";
          const at = artRun?.at ?? newest?.at ?? li.usedAt ?? null;
          if (a.kind === "pull_request") {
            let c: any = {};
            try { c = typeof a.content === "string" ? JSON.parse(a.content) : a.content ?? {}; } catch { /* keep the url */ }
            const failing = ["open", "draft"].includes(String(c.state ?? "open").toLowerCase()) ? (Array.isArray(c.checks) ? c.checks : []).filter((x: any) => x?.status === "failure").map((x: any) => String(x.name)) : [];
            const prInfo = { url: c.url ?? a.url, repo: c.repo ?? null, number: c.number ?? null, state: String(c.state ?? "open").toLowerCase(), failing, title: a.title };
            prs.push(prInfo);
            allArts.push({
              id: a.id,
              kind: "pull_request",
              title: a.title,
              url: prInfo.url ?? null,
              path: null,
              summary: a.summary ?? null,
              label: a.label ?? null,
              job: id,
              jobTitle: li.title ?? id,
              runId,
              workflow,
              at,
              pr: prInfo,
            });
          } else {
            const item = {
              id: a.id,
              kind: a.kind,
              title: a.title,
              url: a.url ?? null,
              path: a.path ?? null,
              summary: a.summary ?? null,
              label: a.label ?? null,
              ...(a.app ? { app: a.app } : {}),
              job: id,
              jobTitle: li.title ?? id,
              runId,
              workflow,
              at,
            };
            arts.push(item);
            allArts.push(item);
          }
        }
        for (const ref of matches.get(id) ?? []) {
          const mine = { ...job, via: linkedJobs.get(ref)?.has(id) ? "card" : "title" };
          (jobsByRef[ref] ??= []).push(mine);
          if (allArts.length) (artifactsByRef[ref] ??= []).push(...allArts);
          const w = work[ref];
          if (!w) continue;
          w.jobs.push(mine);
          w.prs.push(...prs);
          w.artifacts.push(...arts);
          for (const r of d?.repos ?? []) if (!w.repos.includes(r)) w.repos.push(r);
        }
      }
      for (const w of Object.values(work)) {
        w.started = w.jobs.length > 0;
        for (const p of w.prs) if (p.repo && !w.repos.includes(p.repo)) w.repos.push(p.repo);
        w.repos = w.repos.filter((r: string) => r.includes("/") || !w.repos.some((o: string) => o.endsWith("/" + r)));
        if (!w.started && !w.prs.length) continue;
        const failed = w.jobs[0]?.state === "failed" ? w.jobs[0] : null;
        const red = w.prs.find((p: any) => p.failing.length);
        const live = w.prs.filter((p: any) => p.state !== "closed");
        const merged = live.filter((p: any) => p.state === "merged").length;
        const running = w.jobs.filter((j: any) => j.state === "running").length;
        if (failed) { w.state = "blocked"; w.reason = `${failed.title} failed${failed.error ? `: ${failed.error}` : ""}`; w.line = w.reason; }
        else if (red) { w.state = "blocked"; w.reason = `CI failing on ${red.title ?? red.repo}: ${red.failing.join(", ")}`; w.line = w.reason; }
        else {
          w.line = live.length ? `${merged} of ${plural(live.length, "pull request")} merged` : running ? `${plural(running, "job")} running` : "No pull requests yet";
          w.state = live.length && merged === live.length && !running ? "done" : "in_progress";
        }
      }
    }

    // 4. Populate `links` and `suggested_by_ref` across all refs (Initiatives, Milestones, Features)
    for (const ref of refs) {
      const cardLinks: any[] = [];
      for (const c of linkedChats.get(ref) ?? []) {
        const liveConv = convById.get(c.session);
        const spawnedJobs = Array.isArray(liveConv?.jobs)
          ? liveConv.jobs.map((j: any) => ({
              job: String(j.job),
              title: String(j.title ?? j.job),
              state: j.running ? "running" : "done",
            }))
          : [];
        cardLinks.push({
          kind: "chat",
          id: c.session,
          session: c.session,
          title: (liveConv?.title ? String(liveConv.title) : null) ?? c.title ?? c.session,
          url: chatUrl(c.session),
          job: spawnedJobs[0]?.job ?? null,
          ...(spawnedJobs.length ? { jobs: spawnedJobs } : {}),
          run: null,
          workflow: null,
          state: convState(liveConv),
          by: c.linked_by ?? null,
          why: c.why ?? null,
        });
      }
      for (const j of jobsByRef[ref] ?? []) {
        cardLinks.push({
          kind: "job",
          id: j.job,
          session: null,
          title: j.title ?? j.job,
          url: jobUrl(j.job),
          job: j.job,
          run: null,
          workflow: null,
          state: j.state,
          by: j.via === "card" ? "person" : "auto",
          why: null,
        });
      }
      if (cardLinks.length) links[ref] = cardLinks;

      const props = cards.get(ref)?.properties ?? {};
      const storedStatus = String(props["suggested_status"] ?? "").trim();
      if (storedStatus) {
        suggestedByRef[ref] = {
          status: storedStatus,
          reason: String(props["suggested_status_reason"] ?? "").trim() || null,
          at: String(props["suggested_status_at"] ?? "").trim() || null,
          source: "stored",
        };
      } else {
        const curStatus = String(props["status"] ?? "planned").toLowerCase();
        const curBlocked = Boolean(props["blocked"]);
        if (curStatus !== "dropped") {
          const w = work[ref];
          const refJobs = jobsByRef[ref] ?? [];
          const runningJob = refJobs.find((j: any) => j.state === "running");
          const failedJob = refJobs.find((j: any) => j.state === "failed");
          const runningChat = cardLinks.find((l: any) => l.kind === "chat" && l.state === "running");
          if (w?.state === "blocked" && !curBlocked) {
            suggestedByRef[ref] = { status: "blocked", reason: w.reason || w.line, at: null, source: "live" };
          } else if (!w && failedJob && !curBlocked) {
            suggestedByRef[ref] = { status: "blocked", reason: `${failedJob.title} failed${failedJob.error ? `: ${failedJob.error}` : ""}`, at: null, source: "live" };
          } else if (w?.state === "done" && curStatus !== "done") {
            suggestedByRef[ref] = { status: "done", reason: w.line, at: null, source: "live" };
          } else if ((w?.state === "in_progress" || runningJob || runningChat) && curStatus === "planned") {
            const reason = runningJob
              ? `"${runningJob.title}" is running`
              : runningChat
                ? `Chat "${runningChat.title ?? runningChat.id}" is running`
                : w?.line ?? "Work is in progress";
            suggestedByRef[ref] = { status: "active", reason, at: null, source: "live" };
          }
        }
      }
      if (suggestedByRef[ref] && work[ref]) {
        work[ref].suggested_status = suggestedByRef[ref];
      }
    }

    return {
      work,
      jobs_by_ref: jobsByRef,
      artifacts_by_ref: artifactsByRef,
      links,
      suggested_by_ref: suggestedByRef,
      jobs_matched: ids.length,
      ...(cfg.detail ? {} : { detail: false }),
    };
  },
});
