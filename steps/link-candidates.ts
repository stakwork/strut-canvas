import { z, defineStep } from "strut";
import { FEATURE, INITIATIVE, MILESTONE, clip, isTrue, jobsOf, live } from "./_canvas.js";
import { SIMILAR } from "./_similar.js";
import { findAll } from "./_upkeep.js";

const WHO = "stadeum/canvas/link-candidates";
const GOAL_TYPES = [FEATURE, MILESTONE, INITIATIVE] as const;
const LIVE = new Set(["running", "queued", "pending", "paused", "cancelling"]);
const FAILED = new Set(["error", "failed", "failure", "cancelled", "canceled"]);

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "onto", "about",
  "your", "our", "their", "have", "has", "had", "was", "were", "are", "been",
  "will", "can", "could", "should", "would", "not", "but", "all", "any", "one",
  "new", "add", "use", "using", "make", "get", "set", "let", "lets", "please",
  "want", "need", "when", "what", "where", "which", "how", "why", "who", "also",
  "just", "more", "some", "each", "than", "then", "them", "they", "there", "here",
  "only", "very", "like", "work", "working", "task", "job", "chat", "card", "item",
  "update", "change", "fix", "show", "see", "out", "off", "via", "per",
]);

const SPECIFICITY: Record<string, number> = {
  [FEATURE]: 0.08,
  [MILESTONE]: 0.04,
  [INITIATIVE]: 0,
};

function tokenize(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ")) {
    if (w.length >= 2 && !STOP.has(w)) out.add(w);
  }
  return out;
}

function similarity(workTokens: Set<string>, cardTokens: Set<string>): number {
  if (!workTokens.size || !cardTokens.size) return 0;
  let hits = 0;
  for (const t of cardTokens) if (workTokens.has(t)) hits++;
  if (!hits) return 0;
  if (cardTokens.size === 1) {
    const only = [...cardTokens][0]!;
    if (only.length < 5) return 0;
  }
  const denom = Math.min(cardTokens.size, workTokens.size);
  return Math.round((((hits / denom) * 0.6 + (hits / cardTokens.size) * 0.4) * 100)) / 100;
}

function chatIdsOf(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return out;
    for (const item of parsed) {
      if (typeof item === "string" && item.trim()) out.add(item.trim());
      else if (item && typeof item === "object" && (item as any).session) {
        const s = String((item as any).session).trim();
        if (s) out.add(s);
      }
    }
  } catch { /* ignore */ }
  return out;
}

function unlinkedOf(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return out;
    for (const item of parsed) {
      const s = String(item ?? "").trim();
      if (s) out.add(s);
    }
  } catch { /* ignore */ }
  return out;
}

const isCanvasArtifact = (a: Record<string, unknown>): boolean => {
  const kind = String(a["kind"] ?? "");
  if (kind === "graph" || kind === "prd") return true;
  const app = a["app"];
  const appName = typeof app === "string" ? app : (app && typeof app === "object" ? String((app as Record<string, unknown>)["name"] ?? "") : "");
  return appName === "stadeum/canvas/canvas";
};

const artifact = z.object({ title: z.string().default(""), kind: z.string().optional(), url: z.string().optional(), summary: z.string().optional() }).passthrough();

export default defineStep({
  type: "stadeum/canvas/link-candidates",
  description:
    "Link's first step for ONE job or Jamie chat, code only (upkeep-scope does it for every job and chat of a pass): matches a job (active/in-progress or finished) or Jamie chat against live Initiatives, Milestones, and Features " +
    "(preferring the most specific match: Feature > Milestone > Initiative), skipping any card where the id is already linked or in `unlinked_work`. " +
    "Output { stop, reason, kind, id, job?, session?, state, candidates: [{ ref_id, node_type, name, description, status, score }], cards }.",
  effect: "read",
  input: z.object({
    kind: z.enum(["job", "chat"]).default("job"),
    id: z.string().optional(),
    job: z.string().optional(),
    session: z.string().optional(),
    status: z.string().default(""),
    title: z.string().optional(),
    summary: z.string().optional(),
    text: z.string().optional(),
    originating_session: z.string().optional(),
    artifacts: z.array(artifact).default([]),
    threshold: z.number().min(0).max(1).default(SIMILAR),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const kind = cfg.kind;
    const id = String(cfg.id ?? (kind === "chat" ? cfg.session : cfg.job) ?? "").trim();
    if (!id) throw new Error(`${WHO}: pass id (or ${kind === "chat" ? "session" : "job"})`);
    const rawSt = String(cfg.status ?? "").toLowerCase();
    const state: "running" | "done" | "failed" = LIVE.has(rawSt) ? "running" : FAILED.has(rawSt) ? "failed" : "done";

    const hay = kind === "chat"
      ? `${cfg.title ?? ""} ${cfg.summary ?? ""}`.trim()
      : [cfg.title ?? "", ...cfg.artifacts.filter((a) => !isCanvasArtifact(a)).map((a) => `${a.title} ${a.summary ?? ""}`)].join(" ").trim();
    const tokens = tokenize(hay);
    if (!tokens.size) {
      return {
        stop: true,
        reason: "no meaningful title or deliverables to match",
        kind,
        id,
        ...(kind === "job" ? { job: id } : { session: id }),
        state,
        candidates: [],
        cards: "",
      };
    }

    const scored: Array<{ cand: { ref_id: string; node_type: string; name: string; description: string; status: string; score: number }; rank: number }> = [];
    for (const t of GOAL_TYPES) {
      const nodes = await findAll(ctx, t, { removed_at: null }, WHO, "created_at");
      for (const n of nodes) {
        const p = n.properties ?? {};
        if (!live(p)) continue;
        const name = String(p["name"] ?? n.name ?? "").trim();
        if (!name) continue;
        if (unlinkedOf(p["unlinked_work"]).has(id)) continue;
        if (kind === "job" && jobsOf(p["jobs"]).includes(id)) continue;
        if (kind === "chat" && chatIdsOf(p["chats"]).has(id)) continue;
        const description = String(p["description"] ?? "").trim();
        const score = similarity(tokens, tokenize(`${name} ${description}`));
        if (score < cfg.threshold) continue;
        const status = String(p["status"] ?? "planned").toLowerCase();
        scored.push({
          cand: { ref_id: n.ref_id, node_type: t, name, description, status, score },
          rank: score + (SPECIFICITY[t] ?? 0),
        });
      }
    }
    scored.sort((a, b) => b.rank - a.rank || b.cand.score - a.cand.score || a.cand.name.localeCompare(b.cand.name));
    const candidates = scored.slice(0, 6).map((x) => x.cand);

    if (!candidates.length) {
      return {
        stop: true,
        reason: "no live Initiative, Milestone, or Feature over threshold",
        kind,
        id,
        ...(kind === "job" ? { job: id } : { session: id }),
        state,
        candidates: [],
        cards: "",
      };
    }

    const lines: string[] = [];
    if (kind === "job") {
      lines.push(`## Job ${id} [state: ${state}]: "${cfg.title ?? id}"`);
      if (cfg.originating_session) lines.push(`Originating chat: ${cfg.originating_session}`);
      if (cfg.artifacts.length) {
        lines.push(`Delivered: ${cfg.artifacts.map((a) => `${a.kind ? `[${a.kind}] ` : ""}${a.title}${a.summary ? ` — ${clip(a.summary, 140)}` : ""}`).join("; ")}`);
      }
      if (cfg.text) lines.push(`Its reply: "${clip(cfg.text, 500)}"`);
    } else {
      lines.push(`## Chat ${id} [state: ${state}]: "${cfg.title ?? id}"`);
      if (cfg.summary) lines.push(`Summary: "${clip(cfg.summary, 500)}"`);
    }
    lines.push("Candidate canvas cards (prefer the most specific match: Feature > Milestone > Initiative):");
    for (const c of candidates) {
      lines.push(`- [${c.node_type}] ${c.ref_id}: "${c.name}" (status: ${c.status}, score: ${c.score})${c.description ? ` — ${clip(c.description, 160)}` : ""}`);
    }

    return {
      stop: false,
      reason: "",
      kind,
      id,
      ...(kind === "job" ? { job: id } : { session: id }),
      state,
      ...(cfg.originating_session ? { originating_session: cfg.originating_session } : {}),
      delivered: cfg.artifacts,
      candidates,
      cards: lines.join("\n"),
    };
  },
});
