import { z, defineStep } from "strut";

async function call(ctx: any, type: string, cfg: any) {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`stadeum/canvas/threads: step ${type} not in registry`);
  const out = await def.run(def.input.parse(cfg), ctx);
  if (typeof out === "string") throw new Error(`stadeum/canvas/threads: ${type}: ${out}`);
  return out;
}
const pool = async <T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const k = i++; out[k] = await f(xs[k]); } }));
  return out;
};
const IN_FLIGHT = new Set(["running", "queued", "pending", "paused", "cancelling"]);
/** A settled turn never changes: its session, first words, and whether it asked the user for a reply, read once per viewer. */
const seen = new Map<string, { session: string | null; prompt: string; at: string; waiting: boolean }>();

const hasAsk = (g: any): boolean => {
  const ask = g?.output?.ask;
  if (typeof ask === "string") return ask.trim().length > 0;
  if (ask && typeof ask === "object") {
    return typeof ask.message === "string" && ask.message.trim().length > 0;
  }
  return false;
};

const isoOf = (v: unknown): string => {
  if (typeof v === "string" && v.trim()) return v.trim();
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return "";
  return new Date(n > 1e12 ? n : n * 1000).toISOString();
};

/**
 * The viewer's conversations with Jamie (the `orchestrator`):
 * 1. Canvas-local turns (`run/list` as the viewer and the app, grouped by session, with `runIds`, `source: "canvas"`).
 * 2. The viewer's other Jamie conversations from the graph (`StrutChat` nodes whose `chat_id` starts with `<actor>/`,
 *    `source: "jamie"`, `runIds: []`), so older chats from the Jamie app and Peel also appear in the Infinite Canvas
 *    chat list and can be opened in Jamie.
 */
export default defineStep({
  type: "stadeum/canvas/threads",
  effect: "read",
  description: "The viewer's Jamie conversations: canvas-local orchestrator threads (source: 'canvas', with runIds) plus the viewer's other Jamie chats from StrutChat (source: 'jamie'), newest first. Input { limit?, hide?: [session name; also hides name-…] }. Output { threads: [{ session, title, startedAt, lastAt, turns, runIds, running, source }], scanned, cut }. Read-only; copies nothing.",
  input: z.object({ limit: z.number().int().positive().max(500).default(300), hide: z.array(z.string()).default([]) }),
  output: z.any(),
  async run(cfg, ctx: any) {
    const actor = typeof ctx.actor === "string" && ctx.actor.trim() ? ctx.actor.trim() : "";
    const prefix = actor ? `${actor}/` : "";
    const [listed, graphChats] = await Promise.all([
      call(ctx, "run/list", { workflow: "orchestrator", limit: cfg.limit }).catch(() => ({ runs: [] })),
      actor
        ? call(ctx, "graph/find", {
            node_type: "StrutChat",
            where: { chat_id: { contains: prefix } },
            limit: 200,
          }).catch(() => ({ nodes: [] }))
        : Promise.resolve({ nodes: [] }),
    ]);

    const recent: any[] = Array.isArray(listed) ? listed : listed?.runs ?? [];
    const runs: any[] = recent;
    const who = actor || "anon";
    const read = await pool(runs, 8, async (r: any) => {
      const key = `${who}:${r.runId}`;
      const live = IN_FLIGHT.has(String(r.status));
      if (!live && seen.has(key)) return { r, ...seen.get(key)! };
      let g: any = null;
      try { g = await call(ctx, "run/get", { workflow: "orchestrator", runId: r.runId }); } catch { if (!live) seen.set(key, { session: null, prompt: "", at: "", waiting: false }); return { r, session: null, prompt: "", at: r.startedAt, waiting: false }; }
      // The session as the page named it: a thread the server keeps per app and viewer may come back as app/<app>/<viewer>/<name>.
      const raw = typeof g?.input?.session === "string" ? g.input.session : null;
      const s = raw && raw.startsWith("app/") ? raw.split("/").slice(3).join("/") || raw : raw;
      const v = { session: s, prompt: typeof g?.input?.prompt === "string" ? g.input.prompt : "", at: String(g?.startedAt ?? r.startedAt ?? ""), waiting: !live && String(g?.status ?? r.status) === "success" && hasAsk(g) };
      if (!live) seen.set(key, v);
      return { r, ...v };
    });
    // A hidden name hides that session and every session named after it ("name-…").
    const hidden = (s: string) => cfg.hide.some((h) => s === h || s.startsWith(`${h}-`));
    const by = new Map<string, any[]>();
    for (const x of read) {
      if (!x.session || hidden(x.session)) continue;
      (by.get(x.session) ?? by.set(x.session, []).get(x.session)!).push(x);
    }
    const threads: Array<{
      session: string;
      title: string;
      startedAt: string;
      lastAt: string;
      turns: number;
      runIds: string[];
      running: boolean;
      waiting: boolean;
      source: "canvas" | "jamie";
    }> = [...by.entries()].map(([session, xs]) => {
      xs.sort((a, b) => a.at.localeCompare(b.at));
      const first = xs.find((x) => x.prompt)?.prompt.replace(/\s+/g, " ").trim() ?? "";
      const running = xs.some((x) => IN_FLIGHT.has(String(x.r.status)));
      const last = xs[xs.length - 1];
      return {
        session,
        title: first ? (first.length > 80 ? `${first.slice(0, 78)}…` : first) : "Chat",
        startedAt: xs[0].at,
        lastAt: last.at,
        turns: xs.length,
        runIds: xs.map((x) => x.r.runId),
        running,
        waiting: !running && !!last?.waiting,
        source: "canvas" as const,
      };
    });

    const knownSessions = new Set(threads.map((t) => t.session));
    for (const n of (graphChats as any)?.nodes ?? []) {
      const p = n?.properties ?? {};
      const id = String(p.chat_id ?? p.log_ref ?? "").trim();
      if (!id || hidden(id) || knownSessions.has(id)) continue;
      if (prefix && !id.startsWith(prefix)) continue;
      knownSessions.add(id);
      const lastAt = isoOf(p.last_active_at ?? p.updated_at ?? p.created_at);
      const startedAt = isoOf(p.started_at ?? p.created_at ?? p.last_active_at) || lastAt;
      const rawTitle = String(p.title ?? n?.name ?? "").replace(/\s+/g, " ").trim();
      const title = rawTitle ? (rawTitle.length > 80 ? `${rawTitle.slice(0, 78)}…` : rawTitle) : "Chat";
      const st = String(p.status ?? "").toLowerCase();
      const running = IN_FLIGHT.has(st);
      const waiting = !running && (st === "waiting" || st === "needs_reply" || st === "ask" || Boolean(p.waiting) || Boolean(p.has_ask));
      threads.push({
        session: id,
        title,
        startedAt,
        lastAt,
        turns: Math.max(0, Number(p.turn_count ?? 0) || 0),
        runIds: [],
        running,
        waiting,
        source: "jamie",
      });
    }

    threads.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
    return { threads, scanned: runs.length, cut: recent.length >= cfg.limit };
  },
});
