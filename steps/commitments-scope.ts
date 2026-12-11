import { z, defineStep } from "strut";

const WHO = "stadeum/canvas/commitments-scope";
const CALL_JOB = /^call-[A-Za-z0-9_-]{1,64}$/;
const MAX_CALLS = 20;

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

interface OpenCommitment {
  ref_id: string;
  name: string;
  summary: string;
  owner: string;
  requester?: string;
  source_ref: string;
  created_at: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadOpenCommitments(ctx: any): Promise<OpenCommitment[]> {
  const out: OpenCommitment[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    let res: { nodes?: Array<{ ref_id: string; name?: string; properties?: Record<string, unknown> }>; cursor?: string };
    try {
      res = await call(ctx, "graph/find", {
        node_type: "Commitment",
        where: { status: "open" },
        limit: 200,
        ...(cursor ? { cursor } : {}),
      });
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (/unknown.*type|not found|no schema|does not exist/i.test(msg)) return [];
      throw e;
    }
    for (const n of res?.nodes ?? []) {
      const p = n.properties ?? {};
      const name = String(p["name"] ?? n.name ?? "").trim();
      const owner = String(p["owner"] ?? "").trim();
      if (!name || !owner) continue;
      out.push({
        ref_id: n.ref_id,
        name,
        summary: String(p["summary"] ?? "").trim(),
        owner,
        ...(typeof p["requester"] === "string" && p["requester"].trim() ? { requester: p["requester"].trim() } : {}),
        source_ref: String(p["source_ref"] ?? "").trim(),
        created_at: String(p["created_at"] ?? "").trim(),
      });
    }
    if (!res?.cursor) break;
    cursor = res.cursor;
  }
  return out;
}

const OpenCommitmentIn = z.object({
  ref_id: z.string(),
  name: z.string(),
  summary: z.string().default(""),
  owner: z.string(),
  requester: z.string().optional(),
  source_ref: z.string().default(""),
  created_at: z.string().default(""),
});

export default defineStep({
  type: "stadeum/canvas/commitments-scope",
  effect: "read",
  description:
    "Prepare calls and open Commitment nodes for commitment extraction. Accepts { job: 'call-…' }, { since: ISO }, " +
    "or an inline fixture { transcript, call_job?, call_at?, open_commitments? }. Output: { any, calls: [{ job, endedAt, people, lines }], " +
    "transcriptsText, openCommitments, openText, defaultJob, defaultCallAt }.",
  input: z.object({
    job: z.string().optional().describe("Single recorded call job, call-…"),
    since: z.string().optional().describe("ISO-8601 timestamp: process completed calls since this time"),
    transcript: z.string().optional().describe("Optional inline transcript fixture for testing"),
    call_job: z.string().optional().describe("Call job id for inline transcript fixture"),
    call_at: z.string().optional().describe("ISO-8601 timestamp for inline transcript fixture"),
    open_commitments: z.array(OpenCommitmentIn).optional().describe("Optional override list of open commitments for fixture testing"),
    exclude_calls: z
      .boolean()
      .default(false)
      .describe("Leave out the open commitments made on the calls read here: a call does not mark done what it only promised"),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const cleanJob = cfg.job ? String(cfg.job).trim().replace(/^app\/.+\/(call-[A-Za-z0-9_-]{1,64})$/, "$1") : "";
    const hasTranscript = typeof cfg.transcript === "string" && cfg.transcript.trim().length > 0;

    if (!hasTranscript && !cleanJob && !cfg.since) {
      throw new Error(`${WHO}: pass { job: "call-…" }, { since: "<ISO-8601>" }, or { transcript: "…" }`);
    }
    if (cleanJob && !CALL_JOB.test(cleanJob)) {
      throw new Error(`${WHO}: "${cfg.job}" is not a recorded call's job (call-…)`);
    }

    const callsData: Array<{ job: string; endedAt: string; people: string; lines: number; text: string }> = [];

    if (hasTranscript) {
      const fixtureJob = (cfg.call_job ?? cleanJob ?? "call-fixture").trim();
      const callAt = cfg.call_at && Number.isFinite(ms(cfg.call_at)) ? new Date(ms(cfg.call_at)).toISOString() : new Date().toISOString();
      const text = cfg.transcript!.trim();
      callsData.push({
        job: fixtureJob,
        endedAt: callAt,
        people: "",
        lines: text.split("\n").filter((l) => l.trim()).length,
        text,
      });
    } else if (cleanJob) {
      const facts = await call(ctx, "stadeum/canvas/call-facts", { job: cleanJob });
      if (facts.lines > 0 && typeof facts.text === "string" && facts.text.trim()) {
        const endedAt = facts.facts?.endedAt ?? facts.facts?.startedAt ?? new Date().toISOString();
        callsData.push({
          job: facts.job,
          endedAt: String(endedAt),
          people: String(facts.names ?? ""),
          lines: Number(facts.lines),
          text: String(facts.text),
        });
      }
    } else if (cfg.since) {
      const sinceMs = ms(cfg.since);
      if (!Number.isFinite(sinceMs)) throw new Error(`${WHO}: "${cfg.since}" is not a valid ISO-8601 time`);
      const listed = await call(ctx, "stadeum/canvas/calls", { limit: 200 });
      const candidates = (listed?.calls ?? [])
        .filter((c: { busy?: boolean; endedAt?: string; usedAt?: string; createdAt?: string; lines?: number }) => {
          if (c.busy) return false;
          const t = ms(c.endedAt ?? c.usedAt ?? c.createdAt);
          return Number.isFinite(t) && t >= sinceMs;
        })
        .slice(0, MAX_CALLS);
      for (const c of candidates) {
        const facts = await call(ctx, "stadeum/canvas/call-facts", { job: c.job });
        if (facts.lines > 0 && typeof facts.text === "string" && facts.text.trim()) {
          const endedAt = facts.facts?.endedAt ?? c.endedAt ?? c.usedAt ?? c.createdAt ?? new Date().toISOString();
          callsData.push({
            job: facts.job,
            endedAt: String(endedAt),
            people: String(facts.names ?? ""),
            lines: Number(facts.lines),
            text: String(facts.text),
          });
        }
      }
    }

    const loaded: OpenCommitment[] = cfg.open_commitments
      ? cfg.open_commitments
      : callsData.length > 0
        ? await loadOpenCommitments(ctx)
        : [];
    const read = new Set(callsData.map((c) => c.job));
    const openCommitments = cfg.exclude_calls ? loaded.filter((o) => !read.has(o.source_ref)) : loaded;

    const transcriptsText = callsData
      .map((c) => `=== CALL ${c.job} (ended: ${c.endedAt}${c.people ? `, speakers: ${c.people}` : ""}) ===\n${c.text}`)
      .join("\n\n");

    const openText = openCommitments.length
      ? openCommitments
          .map(
            (o) =>
              `- ref_id: ${o.ref_id} | owner: ${o.owner}${o.requester ? ` | requester: ${o.requester}` : ""} | name: ${o.name} | summary: ${o.summary} | source_ref: ${o.source_ref} | created_at: ${o.created_at}`,
          )
          .join("\n")
      : "(none)";

    return {
      any: callsData.length > 0,
      calls: callsData.map(({ job, endedAt, people, lines }) => ({ job, endedAt, people, lines })),
      transcriptsText,
      openCommitments,
      openText,
      defaultJob: callsData[0]?.job ?? (cleanJob || "call-unknown"),
      defaultCallAt: callsData[0]?.endedAt ?? new Date().toISOString(),
    };
  },
});
