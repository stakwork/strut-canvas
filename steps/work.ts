import { z, defineStep } from "strut";
import { getNodes } from "./_canvas.js";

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

const chatUrl = (session: string) => `?app=strut/jamie&input=session%3D${encodeURIComponent(session)}`;
const jobUrl = (jobId: string) => `/jobs/${encodeURIComponent(jobId)}`;

function convState(conv: any): "running" | "failed" | "done" | "idle" {
  if (!conv) return "idle";
  const st = String(conv.status ?? "").toLowerCase();
  if (conv.running || ["running", "paused", "queued", "pending"].includes(st)) return "running";
  if (["error", "failed", "failure", "cancelled", "canceled"].includes(st)) return "failed";
  return "done";
}

/**
 * Where a canvas card's work is, from its strut jobs, pull requests, linked Jamie chats, and suggested status.
 * The jobs and chats linked to each card are strut's (`job/list { about }`, and the viewer's own chats from
 * `conversation/list { about }`), across Features, Milestones, and Initiatives (`refs = features + also`); it
 * populates `links: Record<string, CardLink[]>` and `suggested_by_ref`.
 */
export default defineStep({
  type: "stadeum/canvas/work",
  effect: "read",
  description:
    "Work state of canvas cards (Initiatives, Milestones, Features) from the jobs linked to them, the viewer's Jamie chats linked to them, pull requests, and suggested status. " +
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
    const byId = new Map<string, any>(jobs.map((j) => [j.job, j]));
    const matches = new Map<string, Set<string>>(); // job -> card refs
    const add = (job: string, ref: string) => { if (job) (matches.get(job) ?? matches.set(job, new Set()).get(job)!).add(ref); };

    // 1. The jobs and chats linked to each card: every job, and the viewer's own chats (a chat is as private as its person's).
    const linkedJobs = new Map<string, Set<string>>();
    const linkedChats = new Map<string, any[]>();
    const about = await pool(refs, 8, async (ref) => {
      const [js, cs]: [any, any] = await Promise.all([
        call(ctx, "job/list", { about: ref }),
        call(ctx, "conversation/list", { about: ref, limit: 50 }).catch(() => null),
      ]);
      return { ref, jobs: (js?.jobs ?? []) as any[], chats: (cs?.conversations ?? []) as any[] };
    });
    for (const a of about) {
      for (const j of a.jobs) {
        if (!j?.job) continue;
        if (!byId.has(j.job)) byId.set(j.job, j);
        (linkedJobs.get(a.ref) ?? linkedJobs.set(a.ref, new Set()).get(a.ref)!).add(j.job);
        add(j.job, a.ref);
      }
      const chats = a.chats.filter((c) => c?.id);
      if (chats.length) linkedChats.set(a.ref, chats);
    }

    // 2. Jobs whose title carries the card's ref
    for (const j of jobs) {
      const raw = String(j.title ?? "");
      for (const ref of refs) if (raw.includes(ref)) add(j.job, ref);
    }

    const ids = [...matches.keys()].filter((id) => !ignore.has(id)).slice(0, 80);
    /** How a linked job is on a card: who linked it (a person, or a workflow's run) and why, from job/get's links. */
    const linkOf = (d: any, ref: string) => {
      const l = Array.isArray(d?.about) ? d.about.find((x: any) => x?.node === ref) : null;
      return l ? { linked: l.auto ? "auto" : "person", ...(l.why ? { why: String(l.why) } : {}) } : {};
    };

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
      const livePrStatus = new Map<string, { state: string; failing: string[] }>();
      const openPrUrls = new Set<string>();
      for (const { d } of got) {
        if (!d) continue;
        for (const a of d?.artifacts ?? []) {
          if (a.kind !== "pull_request") continue;
          let c: any = {};
          try { c = typeof a.content === "string" ? JSON.parse(a.content) : a.content ?? {}; } catch { /* keep url */ }
          const st = String(c.state ?? "open").toLowerCase();
          const url = String(c.url ?? a.url ?? "").trim();
          if (url && ["open", "draft"].includes(st)) openPrUrls.add(url);
        }
      }
      if (openPrUrls.size && ctx.registry?.["git/pull-request-status"]) {
        const toCheck = [...openPrUrls].slice(0, 12);
        await pool(toCheck, 6, async (url) => {
          try {
            const st: any = await call(ctx, "git/pull-request-status", { url });
            if (st && typeof st === "object" && st.state) {
              const state = String(st.state).toLowerCase();
              const failing = ["open", "draft"].includes(state)
                ? (Array.isArray(st.checks) ? st.checks : [])
                    .filter((x: any) => x?.status === "failed" || x?.status === "failure")
                    .map((x: any) => String(x.name))
                : [];
              livePrStatus.set(url, { state, failing });
            }
          } catch {
            /* fall back to artifact snapshot when GitHub is unreachable or rate-limited */
          }
        });
      }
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
            const prUrl = String(c.url ?? a.url ?? "").trim();
            const livePr = prUrl ? livePrStatus.get(prUrl) : undefined;
            const prState = livePr?.state ?? String(c.state ?? "open").toLowerCase();
            const failing = livePr
              ? livePr.failing
              : ["open", "draft"].includes(prState)
                ? (Array.isArray(c.checks) ? c.checks : []).filter((x: any) => x?.status === "failure" || x?.status === "failed").map((x: any) => String(x.name))
                : [];
            const prInfo = {
              url: prUrl || (c.url ?? a.url),
              repo: livePr?.repo ?? c.repo ?? null,
              number: livePr?.number ?? c.number ?? null,
              state: prState,
              failing,
              title: a.title,
              head: livePr?.head ?? (typeof c.head === "string" && c.head.trim() ? c.head.trim() : null),
              base: livePr?.base ?? (typeof c.base === "string" && c.base.trim() ? c.base.trim() : null),
            };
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
          const mine = { ...job, ...(linkedJobs.get(ref)?.has(id) ? { via: "card", ...linkOf(d, ref) } : { via: "title" }) };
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
        else if (live.length) {
          w.line = `${merged} of ${plural(live.length, "pull request")} merged`;
          w.state = merged === live.length && !running ? "done" : "in_progress";
        } else if (running) {
          w.line = `${plural(running, "job")} running`;
          w.state = "in_progress";
        } else if (w.jobs.length) {
          w.line = w.jobs.length === 1 ? `Job finished: ${w.jobs[0].title}` : `${plural(w.jobs.length, "job")} finished`;
          w.state = "done";
        } else {
          w.line = "No pull requests yet";
          w.state = "in_progress";
        }
      }
    }

    // 4. Populate `links` and `suggested_by_ref` across all refs (Initiatives, Milestones, Features)
    for (const ref of refs) {
      const cardLinks: any[] = [];
      for (const c of linkedChats.get(ref) ?? []) {
        const session = String(c.id);
        const spawnedJobs = Array.isArray(c.jobs)
          ? c.jobs.map((j: any) => ({
              job: String(j.job),
              title: String(j.title ?? j.job),
              state: j.running ? "running" : "done",
            }))
          : [];
        cardLinks.push({
          kind: "chat",
          id: session,
          session,
          title: c.title ? String(c.title) : session,
          url: chatUrl(session),
          job: spawnedJobs[0]?.job ?? null,
          ...(spawnedJobs.length ? { jobs: spawnedJobs } : {}),
          run: null,
          workflow: null,
          state: convState(c),
          by: null,
          why: null,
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
          by: j.via === "title" ? "auto" : (j.linked ?? null),
          why: j.why ?? null,
        });
      }
      if (cardLinks.length) links[ref] = cardLinks;

      const props = cards.get(ref)?.properties ?? {};
      const storedStatus = String(props["suggested_status"] ?? "").trim();
      const curStatus = String(props["status"] ?? "planned").toLowerCase();
      const curBlocked = Boolean(props["blocked"]);
      let liveSuggestion: { status: string; reason: string | null; at: string | null; source: "live" } | null = null;
      if (curStatus !== "dropped") {
        const w = work[ref];
        const refJobs = jobsByRef[ref] ?? [];
        const runningJob = refJobs.find((j: any) => j.state === "running");
        const failedJob = refJobs.find((j: any) => j.state === "failed");
        const runningChat = cardLinks.find((l: any) => l.kind === "chat" && l.state === "running");
        if (w?.state === "blocked" && !curBlocked) {
          liveSuggestion = { status: "blocked", reason: w.reason || w.line, at: null, source: "live" };
        } else if (!w && failedJob && !curBlocked) {
          liveSuggestion = { status: "blocked", reason: `${failedJob.title} failed${failedJob.error ? `: ${failedJob.error}` : ""}`, at: null, source: "live" };
        } else if (w?.state === "done" && curStatus !== "done") {
          liveSuggestion = { status: "done", reason: w.line, at: null, source: "live" };
        } else if ((w?.state === "in_progress" || runningJob || runningChat) && curStatus === "planned") {
          const reason = runningJob
            ? `"${runningJob.title}" is running`
            : runningChat
              ? `Chat "${runningChat.title ?? runningChat.id}" is running`
              : w?.line ?? "Work is in progress";
          liveSuggestion = { status: "active", reason, at: null, source: "live" };
        }
      }
      if (liveSuggestion && (liveSuggestion.status === "done" || liveSuggestion.status === "blocked")) {
        suggestedByRef[ref] = liveSuggestion;
      } else if (storedStatus) {
        suggestedByRef[ref] = {
          status: storedStatus,
          reason: String(props["suggested_status_reason"] ?? "").trim() || null,
          at: String(props["suggested_status_at"] ?? "").trim() || null,
          source: "stored",
        };
      } else if (liveSuggestion) {
        suggestedByRef[ref] = liveSuggestion;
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
