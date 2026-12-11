import { z, defineStep } from "strut";

const WHO = "stadeum/canvas/commitments-feed";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(ctx: any, type: string, cfg: Record<string, unknown>): Promise<any> {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`${WHO}: step ${type} not in registry`);
  const out = await def.run(def.input.parse(cfg), ctx);
  if (typeof out === "string") throw new Error(`${WHO}: ${type}: ${out}`);
  return out;
}

const ms = (v: unknown): number => {
  const t = typeof v === "number" ? v : /^\d{10,}$/.test(String(v ?? "")) ? Number(v) : Date.parse(String(v ?? ""));
  return Number.isFinite(t) ? t : NaN;
};

const norm = (s: unknown): string =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function matchesPerson(target: string, person: string): boolean {
  const t = norm(target);
  const p = norm(person);
  if (!t || !p) return false;
  return t === p || t.split(" ")[0] === p.split(" ")[0] || t.includes(p) || p.includes(t);
}

const pool = async <T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, xs.length) }, async () => {
      while (i < xs.length) {
        const k = i++;
        out[k] = await f(xs[k]!);
      }
    }),
  );
  return out;
};

export default defineStep({
  type: "stadeum/canvas/commitments-feed",
  effect: "read",
  description:
    "Read-only feed of shared call Commitment nodes and recent recorded calls on Stadeum, for Peel to sync and merge with private chats. " +
    "Input: { since?, person?, status?: 'open'|'done'|'all', includeTranscripts?, limit? }. Output: { commitments, calls, cursor }.",
  input: z.object({
    since: z.string().optional().describe("ISO-8601 timestamp: only commitments created/completed and calls ended at or after this time"),
    person: z.string().optional().describe("Filter commitments (owner or requester) and calls (speaker/action owner) by person name"),
    status: z.enum(["open", "done", "all"]).default("all").describe("Filter commitments by status: open, done, or all (default all)"),
    includeTranscripts: z.boolean().default(false).describe("Include formatted call transcripts in returned calls"),
    limit: z.number().int().min(1).max(200).default(50).describe("Maximum commitments and calls to return (default 50)"),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const sinceMs = cfg.since && cfg.since.trim() ? ms(cfg.since.trim()) : NaN;
    if (cfg.since && cfg.since.trim() && !Number.isFinite(sinceMs)) {
      throw new Error(`${WHO}: "${cfg.since}" is not a valid ISO-8601 timestamp`);
    }
    const person = cfg.person && cfg.person.trim() ? cfg.person.trim() : undefined;

    // 1. Read Commitment nodes from Stadeum's graph (gracefully empty if schema not yet registered)
    const rawNodes: Array<{ ref_id: string; name?: string; properties?: Record<string, unknown> }> = [];
    const where: Record<string, unknown> = {};
    if (cfg.status === "open") where["status"] = "open";
    else if (cfg.status === "done") where["status"] = "done";

    let pageCursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      let res: { nodes?: Array<{ ref_id: string; name?: string; properties?: Record<string, unknown> }>; cursor?: string };
      try {
        res = await call(ctx, "graph/find", {
          node_type: "Commitment",
          ...(Object.keys(where).length ? { where } : {}),
          limit: 200,
          ...(pageCursor ? { cursor: pageCursor } : {}),
        });
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (/unknown.*type|not found|no schema|does not exist/i.test(msg)) break;
        throw e;
      }
      for (const n of res?.nodes ?? []) rawNodes.push(n);
      if (!res?.cursor) break;
      pageCursor = res.cursor;
    }

    const commitments = rawNodes
      .map((n) => {
        const p = n.properties ?? {};
        const createdAt = typeof p["created_at"] === "string" ? p["created_at"] : "";
        const completedAt = typeof p["completed_at"] === "string" && p["completed_at"].trim() ? p["completed_at"].trim() : undefined;
        const requester = typeof p["requester"] === "string" && p["requester"].trim() ? p["requester"].trim() : undefined;
        const sourceQuote = typeof p["source_quote"] === "string" && p["source_quote"].trim() ? p["source_quote"].trim() : undefined;
        const completedEvidence =
          typeof p["completed_evidence"] === "string" && p["completed_evidence"].trim() ? p["completed_evidence"].trim() : undefined;
        return {
          ref_id: n.ref_id,
          name: String(p["name"] ?? n.name ?? "").trim(),
          summary: String(p["summary"] ?? "").trim(),
          owner: String(p["owner"] ?? "").trim(),
          ...(requester ? { requester } : {}),
          status: String(p["status"] ?? "open"),
          source_kind: String(p["source_kind"] ?? "call"),
          source_ref: String(p["source_ref"] ?? "").trim(),
          ...(sourceQuote ? { source_quote: sourceQuote } : {}),
          created_at: createdAt,
          estimated_hours: typeof p["estimated_hours"] === "number" ? p["estimated_hours"] : 24,
          remind_after: String(p["remind_after"] ?? "").trim(),
          ...(completedAt ? { completed_at: completedAt } : {}),
          ...(completedEvidence ? { completed_evidence: completedEvidence } : {}),
        };
      })
      .filter((c) => {
        if (!c.name || !c.owner) return false;
        if (person && !matchesPerson(c.owner, person) && !(c.requester && matchesPerson(c.requester, person))) {
          return false;
        }
        if (Number.isFinite(sinceMs)) {
          const ct = ms(c.created_at);
          const dt = c.completed_at ? ms(c.completed_at) : NaN;
          const okCreated = Number.isFinite(ct) && ct >= sinceMs;
          const okCompleted = Number.isFinite(dt) && dt >= sinceMs;
          if (!okCreated && !okCompleted) return false;
        }
        return true;
      })
      .sort((a, b) => (ms(b.created_at) || 0) - (ms(a.created_at) || 0))
      .slice(0, cfg.limit);

    // 2. Read recent recorded calls via stadeum/canvas/calls
    const listed = await call(ctx, "stadeum/canvas/calls", { limit: Math.min(200, Math.max(50, cfg.limit * 2)) });
    const rawCalls: Array<{
      job: string;
      title: string;
      createdAt?: string;
      usedAt?: string;
      endedAt?: string;
      people?: Array<{ name: string; identity?: string }>;
      summary?: {
        title: string;
        decided: string[];
        actions: Array<{ who: string; items: string[] }>;
      };
    }> = Array.isArray(listed?.calls) ? listed.calls : [];

    const filteredCalls = rawCalls
      .filter((c) => {
        if (Number.isFinite(sinceMs)) {
          const t = ms(c.endedAt ?? c.usedAt ?? c.createdAt);
          if (!Number.isFinite(t) || t < sinceMs) return false;
        }
        if (person) {
          const inPeople = (c.people ?? []).some((p) => matchesPerson(p.name, person));
          const inActions = (c.summary?.actions ?? []).some((a) => matchesPerson(a.who, person));
          if (!inPeople && !inActions) return false;
        }
        return true;
      })
      .slice(0, cfg.limit);

    const calls = await pool(filteredCalls, 6, async (c) => {
      let transcript: string | undefined;
      if (cfg.includeTranscripts) {
        const facts = await call(ctx, "stadeum/canvas/call-facts", { job: c.job }).catch(() => null);
        if (typeof facts?.text === "string") transcript = facts.text;
      }
      const endedAt = c.endedAt ?? c.usedAt ?? c.createdAt ?? "";
      return {
        job: c.job,
        title: c.title,
        endedAt,
        people: (c.people ?? []).map((p) => ({ name: p.name, ...(p.identity ? { identity: p.identity } : {}) })),
        ...(c.summary
          ? {
              summary: {
                title: c.summary.title,
                decided: c.summary.decided ?? [],
                actions: (c.summary.actions ?? []).map((a) => ({ who: a.who, items: a.items })),
              },
            }
          : {}),
        ...(cfg.includeTranscripts ? { transcript: transcript ?? "" } : {}),
      };
    });

    return {
      commitments,
      calls,
      cursor: new Date().toISOString(),
    };
  },
});
