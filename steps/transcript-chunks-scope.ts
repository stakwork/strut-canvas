import { z, defineStep } from "strut";

const WHO = "stadeum/canvas/transcript-chunks-scope";
const CALL_JOB = /^call-[A-Za-z0-9_-]{1,64}$/;
const CURSOR_FILE = "transcript-chunks.json";
const MAX_CONCEPTS = 200;

interface Line {
  n: number;
  at: string;
  speaker: string;
  identity?: string;
  source: "voice" | "chat" | "jamie";
  text: string;
}

interface Participant {
  name: string;
  identity?: string;
}

interface Cursor {
  lastLine: number;
  lastChunkSeq: number;
  lastChunkKey?: string;
  lastChunkRefId?: string;
  callRefId?: string;
  startedAt?: string;
  endedAt?: string;
  lineCount?: number;
  flushed?: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(ctx: any, type: string, cfg: Record<string, unknown>): Promise<any> {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`${WHO}: step ${type} not in registry`);
  const out = await def.run(def.input.parse(cfg), ctx);
  if (typeof out === "string") throw new Error(`${WHO}: ${type}: ${out}`);
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readJson(ctx: any, job: string, path: string): Promise<Record<string, unknown> | null> {
  try {
    const f = await call(ctx, "job/read", { job, path, maxChars: 1024 * 1024 });
    const v: unknown = typeof f?.text === "string" ? JSON.parse(f.text) : null;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function correctLingo(ctx: any, lines: Line[]): Promise<Line[]> {
  const correct = ctx.registry?.["lingo/correct"];
  if (!correct || !lines.length) return lines;
  try {
    const out = await correct.run(correct.input.parse({ lines }), ctx);
    if (Array.isArray(out?.lines) && out.lines.length === lines.length) {
      return out.lines as Line[];
    }
  } catch (e) {
    console.warn(`${WHO}: lingo/correct skipped: ${String((e as Error)?.message ?? e)}`);
  }
  return lines;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchExistingConcepts(ctx: any): Promise<string[]> {
  try {
    const res = await call(ctx, "graph/query", {
      cypher:
        "MATCH (c:Concept) WHERE c.name IS NOT NULL RETURN DISTINCT c.name AS name ORDER BY c.name LIMIT $limit",
      params: { limit: MAX_CONCEPTS },
      maxRows: MAX_CONCEPTS,
    });
    const rows = Array.isArray(res?.rows) ? res.rows : [];
    return rows
      .map((r: { name?: unknown }) => (typeof r?.name === "string" ? r.name.trim() : ""))
      .filter((s: string) => s.length > 0);
  } catch {
    return [];
  }
}

function normLine(raw: {
  n: number;
  at: string | number;
  speaker: string;
  identity?: string | null;
  source?: string;
  text: string;
}): Line {
  const atMs =
    typeof raw.at === "number" || /^\d+$/.test(String(raw.at))
      ? Number(raw.at)
      : Date.parse(String(raw.at));
  if (!Number.isFinite(atMs)) {
    throw new Error(`${WHO}: line ${raw.n}: "${raw.at}" is not a valid timestamp`);
  }
  const src = raw.source === "chat" || raw.source === "jamie" ? raw.source : "voice";
  return {
    n: raw.n,
    at: new Date(atMs).toISOString(),
    speaker: String(raw.speaker).replace(/[[\]\n]/g, " ").trim(),
    ...(raw.identity ? { identity: String(raw.identity).trim() } : {}),
    source: src,
    text: String(raw.text).replace(/\s+/g, " ").trim(),
  };
}

function participantsOf(lines: Line[]): Participant[] {
  const seen = new Map<string, Participant>();
  for (const l of lines) {
    if (l.source === "jamie" || l.speaker.toLowerCase() === "jamie") continue;
    const key = l.identity ?? l.speaker.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, { name: l.speaker, ...(l.identity ? { identity: l.identity } : {}) });
    }
  }
  return [...seen.values()];
}

const LineIn = z.object({
  n: z.number().int().nonnegative(),
  at: z.union([z.string(), z.number()]),
  speaker: z.string().min(1),
  identity: z.string().optional().nullable(),
  source: z.enum(["voice", "chat", "jamie"]).optional(),
  text: z.string(),
});

const CursorIn = z.object({
  lastLine: z.number().int().optional(),
  lastChunkSeq: z.number().int().nonnegative().optional(),
  lastChunkKey: z.string().optional(),
  lastChunkRefId: z.string().optional(),
  callRefId: z.string().optional(),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  lineCount: z.number().int().nonnegative().optional(),
  flushed: z.boolean().optional(),
});

export default defineStep({
  type: "stadeum/canvas/transcript-chunks-scope",
  effect: "read",
  description:
    "Prepare ready ~3-minute transcript chunks (plus final remainder when flush/done is true) from a recorded call job or inline fixture lines, " +
    "using the durable cursor in <job dir>/transcript-chunks.json. Also fetches existing Concept names for topic matching.",
  input: z.object({
    job: z.string().optional().describe("Recorded call job id, call-…"),
    lines: z.array(LineIn).optional().describe("Optional inline fixture lines for testing"),
    call_id: z.string().optional().describe("Call ID override for inline fixture lines"),
    flush: z.boolean().default(false).describe("Flush remaining unchunked lines even if < chunk_minutes"),
    chunk_minutes: z.number().min(0.1).max(60).default(3).describe("Chunk window duration in minutes (default 3)"),
    cursor: CursorIn.optional().describe("Optional cursor override for incremental fixture testing"),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    let callId = "";
    let allLines: Line[] = [];
    let done = false;
    let cursor: Cursor = { lastLine: -1, lastChunkSeq: 0 };

    if (Array.isArray(cfg.lines) && cfg.lines.length > 0) {
      callId = (cfg.call_id ?? cfg.job ?? "call-fixture").trim();
      const byN = new Map<number, Line>();
      for (const raw of cfg.lines) {
        const l = normLine(raw);
        if (l.text && !byN.has(l.n)) byN.set(l.n, l);
      }
      allLines = [...byN.values()].sort((a, b) => a.n - b.n);
      done = cfg.flush;
    } else if (cfg.job && cfg.job.trim()) {
      const cleanJob = cfg.job.trim().replace(/^app\/.+\/(call-[A-Za-z0-9_-]{1,64})$/, "$1");
      if (!CALL_JOB.test(cleanJob)) {
        throw new Error(`${WHO}: "${cfg.job}" is not a recorded call's job (call-…)`);
      }
      callId = cleanJob;
      const tr = await call(ctx, "stadeum/canvas/transcript", { job: cleanJob });
      done = tr?.done === true;
      const rawLines = Array.isArray(tr?.lines) ? tr.lines : [];
      const byN = new Map<number, Line>();
      for (const raw of rawLines) {
        if (!raw || !Number.isInteger(raw.n) || typeof raw.text !== "string" || !raw.text.trim()) continue;
        const l = normLine(raw);
        if (l.text && !byN.has(l.n)) byN.set(l.n, l);
      }
      allLines = [...byN.values()].sort((a, b) => a.n - b.n);
      const saved = await readJson(ctx, cleanJob, CURSOR_FILE);
      if (saved) {
        cursor = {
          lastLine: typeof saved["lastLine"] === "number" ? saved["lastLine"] : -1,
          lastChunkSeq: typeof saved["lastChunkSeq"] === "number" ? saved["lastChunkSeq"] : 0,
          ...(typeof saved["lastChunkKey"] === "string" ? { lastChunkKey: saved["lastChunkKey"] } : {}),
          ...(typeof saved["lastChunkRefId"] === "string" ? { lastChunkRefId: saved["lastChunkRefId"] } : {}),
          ...(typeof saved["callRefId"] === "string" ? { callRefId: saved["callRefId"] } : {}),
          ...(typeof saved["startedAt"] === "string" ? { startedAt: saved["startedAt"] } : {}),
          ...(typeof saved["endedAt"] === "string" ? { endedAt: saved["endedAt"] } : {}),
          ...(typeof saved["lineCount"] === "number" ? { lineCount: saved["lineCount"] } : {}),
          ...(typeof saved["flushed"] === "boolean" ? { flushed: saved["flushed"] } : {}),
        };
      }
    } else {
      return {
        any: false,
        call_id: (cfg.call_id ?? "").trim(),
        done: false,
        flush: cfg.flush,
        chunk_minutes: cfg.chunk_minutes,
        chunks: [],
        pending_count: 0,
        total_lines: 0,
        cursor,
        existing_concepts: [],
        chunks_prompt: "",
      };
    }

    if (cfg.cursor) {
      cursor = {
        ...cursor,
        ...(cfg.cursor.lastLine !== undefined ? { lastLine: cfg.cursor.lastLine } : {}),
        ...(cfg.cursor.lastChunkSeq !== undefined ? { lastChunkSeq: cfg.cursor.lastChunkSeq } : {}),
        ...(cfg.cursor.lastChunkKey !== undefined ? { lastChunkKey: cfg.cursor.lastChunkKey } : {}),
        ...(cfg.cursor.lastChunkRefId !== undefined ? { lastChunkRefId: cfg.cursor.lastChunkRefId } : {}),
        ...(cfg.cursor.callRefId !== undefined ? { callRefId: cfg.cursor.callRefId } : {}),
        ...(cfg.cursor.startedAt !== undefined ? { startedAt: cfg.cursor.startedAt } : {}),
        ...(cfg.cursor.endedAt !== undefined ? { endedAt: cfg.cursor.endedAt } : {}),
        ...(cfg.cursor.lineCount !== undefined ? { lineCount: cfg.cursor.lineCount } : {}),
        ...(cfg.cursor.flushed !== undefined ? { flushed: cfg.cursor.flushed } : {}),
      };
    }

    const effectiveFlush = cfg.flush || done;
    const pending = allLines.filter((l) => l.n > cursor.lastLine);
    const chunkMs = Math.round(cfg.chunk_minutes * 60_000);

    const rawChunks: Array<{ lines: Line[]; is_final: boolean }> = [];
    if (pending.length > 0) {
      let buf: Line[] = [];
      let winStart = Date.parse(pending[0]!.at);
      for (const l of pending) {
        const t = Date.parse(l.at);
        if (buf.length > 0 && t - winStart >= chunkMs) {
          rawChunks.push({ lines: buf, is_final: false });
          buf = [l];
          winStart = t;
        } else {
          buf.push(l);
        }
      }
      if (buf.length > 0 && effectiveFlush) {
        rawChunks.push({ lines: buf, is_final: true });
      }
    }

    const storedLineCount = rawChunks.reduce((acc, c) => acc + c.lines.length, 0);
    const pendingRemaining = pending.length - storedLineCount;

    if (rawChunks.length === 0) {
      return {
        any: false,
        call_id: callId,
        done,
        flush: effectiveFlush,
        chunk_minutes: cfg.chunk_minutes,
        chunks: [],
        pending_count: pendingRemaining,
        total_lines: allLines.length,
        call_started_at: cursor.startedAt ?? allLines[0]?.at,
        call_ended_at: allLines[allLines.length - 1]?.at ?? cursor.endedAt,
        cursor,
        existing_concepts: [],
        chunks_prompt: "",
      };
    }

    const correctedAll = await correctLingo(
      ctx,
      rawChunks.flatMap((c) => c.lines),
    );
    let offset = 0;
    let seq = cursor.lastChunkSeq;
    const chunks = rawChunks.map((rc) => {
      const slice = correctedAll.slice(offset, offset + rc.lines.length);
      offset += rc.lines.length;
      seq += 1;
      const chunkKey = `${callId}#${seq}`;
      return {
        seq,
        chunk_key: chunkKey,
        name: `${callId} chunk ${seq}`,
        started_at: slice[0]!.at,
        ended_at: slice[slice.length - 1]!.at,
        first_line: slice[0]!.n,
        last_line: slice[slice.length - 1]!.n,
        line_count: slice.length,
        is_final: rc.is_final,
        participants: participantsOf(slice),
        text: slice.map((l) => `${l.n} [${l.speaker}] ${l.text}`).join("\n"),
      };
    });

    const existingConcepts = await fetchExistingConcepts(ctx);
    const chunksPrompt = chunks
      .map(
        (c) =>
          `=== CHUNK ${c.seq} (${c.started_at} to ${c.ended_at}, lines ${c.first_line}-${c.last_line}${c.is_final ? ", final" : ""}) ===\n${c.text}`,
      )
      .join("\n\n");

    return {
      any: true,
      call_id: callId,
      done,
      flush: effectiveFlush,
      chunk_minutes: cfg.chunk_minutes,
      chunks,
      pending_count: pendingRemaining,
      total_lines: allLines.length,
      call_started_at: cursor.startedAt ?? allLines[0]?.at ?? chunks[0]!.started_at,
      call_ended_at: allLines[allLines.length - 1]?.at ?? chunks[chunks.length - 1]!.ended_at,
      cursor,
      existing_concepts: existingConcepts,
      chunks_prompt: chunksPrompt,
    };
  },
});
