import { z, defineStep, jobRoot, shellCapability } from "strut";

const WHO = "stadeum/canvas/transcript-chunks-apply";
const CALL_JOB = /^call-[A-Za-z0-9_-]{1,64}$/;
const CURSOR_FILE = "transcript-chunks.json";
const MAX_TOPICS_PER_CHUNK = 5;

interface Participant {
  name: string;
  identity?: string;
}

interface ChunkIn {
  seq: number;
  chunk_key: string;
  name: string;
  started_at: string;
  ended_at: string;
  first_line: number;
  last_line: number;
  line_count: number;
  is_final: boolean;
  participants: Participant[];
  text: string;
}

interface EdgePlan {
  from_type: string;
  from_key: string;
  edge_type: string;
  to_type: string;
  to_key: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(ctx: any, type: string, cfg: Record<string, unknown>): Promise<any> {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`${WHO}: step ${type} not in registry`);
  const out = await def.run(def.input.parse(cfg), ctx);
  if (typeof out === "string") throw new Error(`${WHO}: ${type}: ${out}`);
  return out;
}

const normTopic = (s: string): string => s.replace(/\s+/g, " ").trim();

const ParticipantSchema = z.object({
  name: z.string().min(1),
  identity: z.string().optional(),
});

const ChunkSchema = z.object({
  seq: z.number().int().positive(),
  chunk_key: z.string().min(1),
  name: z.string().min(1),
  started_at: z.string(),
  ended_at: z.string(),
  first_line: z.number().int().nonnegative(),
  last_line: z.number().int().nonnegative(),
  line_count: z.number().int().positive(),
  is_final: z.boolean(),
  participants: z.array(ParticipantSchema).default([]),
  text: z.string(),
});

const ChunkTopicsSchema = z.object({
  seq: z.number().int().positive(),
  topics: z.array(z.string()).default([]),
});

const CursorSchema = z.object({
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
  type: "stadeum/canvas/transcript-chunks-apply",
  effect: "write",
  description:
    "Write Call, TranscriptChunk, Person, and Concept nodes and HAS_CHUNK, NEXT_CHUNK, HAS_PARTICIPANT, DISCUSSES edges to the graph " +
    "(and update <job dir>/transcript-chunks.json cursor). With dry_run: true, returns the exact planned nodes and edges without writing.",
  input: z.object({
    job: z.string().optional().describe("Recorded call job id (for updating cursor file)"),
    call_id: z.string().min(1),
    done: z.boolean().default(false),
    call_started_at: z.string().optional(),
    call_ended_at: z.string().optional(),
    total_lines: z.number().int().nonnegative().default(0),
    chunks: z.array(ChunkSchema).default([]),
    chunk_topics: z.array(ChunkTopicsSchema).default([]),
    cursor: CursorSchema.optional(),
    dry_run: z.boolean().default(false),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const chunks = [...cfg.chunks].sort((a, b) => a.seq - b.seq);
    if (!chunks.length) {
      return {
        dry_run: cfg.dry_run,
        written: false,
        call_id: cfg.call_id,
        stored_chunks: 0,
        total_chunks: cfg.cursor?.lastChunkSeq ?? 0,
        participants: [],
        topics: [],
        edges_count: 0,
        chunks: [],
        edges: [],
        next_cursor: cfg.cursor ?? { lastLine: -1, lastChunkSeq: 0 },
      };
    }

    const topicsBySeq = new Map<number, string[]>();
    for (const entry of cfg.chunk_topics) {
      const seen = new Set<string>();
      const clean: string[] = [];
      for (const raw of entry.topics) {
        const t = normTopic(raw);
        if (!t) continue;
        const low = t.toLowerCase();
        if (seen.has(low)) continue;
        seen.add(low);
        clean.push(t);
        if (clean.length >= MAX_TOPICS_PER_CHUNK) break;
      }
      topicsBySeq.set(entry.seq, clean);
    }

    const callParticipantsMap = new Map<string, Participant>();
    const callTopicsMap = new Map<string, string>();
    const edges: EdgePlan[] = [];

    let prevChunkKey = cfg.cursor?.lastChunkKey;
    const chunksWithTopics = chunks.map((c: ChunkIn) => {
      const topics = topicsBySeq.get(c.seq) ?? [];
      edges.push({
        from_type: "Call",
        from_key: cfg.call_id,
        edge_type: "HAS_CHUNK",
        to_type: "TranscriptChunk",
        to_key: c.chunk_key,
      });
      if (prevChunkKey) {
        edges.push({
          from_type: "TranscriptChunk",
          from_key: prevChunkKey,
          edge_type: "NEXT_CHUNK",
          to_type: "TranscriptChunk",
          to_key: c.chunk_key,
        });
      }
      prevChunkKey = c.chunk_key;

      for (const p of c.participants) {
        const pKey = p.name.toLowerCase();
        if (!callParticipantsMap.has(pKey)) callParticipantsMap.set(pKey, p);
        edges.push({
          from_type: "TranscriptChunk",
          from_key: c.chunk_key,
          edge_type: "HAS_PARTICIPANT",
          to_type: "Person",
          to_key: p.name,
        });
      }
      for (const t of topics) {
        const tKey = t.toLowerCase();
        if (!callTopicsMap.has(tKey)) callTopicsMap.set(tKey, t);
        edges.push({
          from_type: "TranscriptChunk",
          from_key: c.chunk_key,
          edge_type: "DISCUSSES",
          to_type: "Concept",
          to_key: t,
        });
      }
      return { ...c, topics };
    });

    const callParticipants = [...callParticipantsMap.values()];
    const callTopics = [...callTopicsMap.values()];

    for (const p of callParticipants) {
      edges.push({
        from_type: "Call",
        from_key: cfg.call_id,
        edge_type: "HAS_PARTICIPANT",
        to_type: "Person",
        to_key: p.name,
      });
    }
    for (const t of callTopics) {
      edges.push({
        from_type: "Call",
        from_key: cfg.call_id,
        edge_type: "DISCUSSES",
        to_type: "Concept",
        to_key: t,
      });
    }

    const lastChunk = chunks[chunks.length - 1]!;
    const callStartedAt = cfg.call_started_at ?? cfg.cursor?.startedAt ?? chunks[0]!.started_at;
    const callEndedAt = cfg.call_ended_at ?? lastChunk.ended_at;
    const totalChunks = lastChunk.seq;
    const totalLines = Math.max(cfg.total_lines, lastChunk.last_line);

    let callRefId = cfg.cursor?.callRefId;
    let lastChunkRefId = cfg.cursor?.lastChunkRefId;

    if (!cfg.dry_run) {
      // 1. Upsert Call node
      const callNodeData = {
        name: cfg.call_id,
        call_id: cfg.call_id,
        started_at: callStartedAt,
        ended_at: callEndedAt,
        done: cfg.done,
        chunk_count: totalChunks,
        line_count: totalLines,
      };
      const callRes = await call(ctx, "graph/create-node", {
        node_type: "Call",
        node_data: callNodeData,
      });
      callRefId = String(callRes?.ref_id ?? callRes?.node?.ref_id ?? callRefId ?? "");
      if (callRefId) {
        await call(ctx, "graph/edit-node", {
          ref_id: callRefId,
          node_data: {
            ended_at: callEndedAt,
            done: cfg.done,
            chunk_count: totalChunks,
            line_count: totalLines,
          },
        }).catch(() => {});
      }

      // 2. Upsert Person nodes
      const personRefByName = new Map<string, string>();
      for (const p of callParticipants) {
        const pRes = await call(ctx, "graph/create-node", {
          node_type: "Person",
          node_data: {
            name: p.name,
            ...(p.identity ? { identity: p.identity } : {}),
          },
        });
        const refId = String(pRes?.ref_id ?? pRes?.node?.ref_id ?? "");
        if (refId) personRefByName.set(p.name, refId);
      }

      // 3. Upsert Concept (topic) nodes
      const conceptRefByName = new Map<string, string>();
      for (const t of callTopics) {
        const cRes = await call(ctx, "graph/create-node", {
          node_type: "Concept",
          node_data: {
            name: t,
            description: "Topic discussed in recorded calls",
          },
        });
        const refId = String(cRes?.ref_id ?? cRes?.node?.ref_id ?? "");
        if (refId) conceptRefByName.set(t, refId);
      }

      // 4. Upsert TranscriptChunk nodes and wire edges
      let prevRefId = cfg.cursor?.lastChunkRefId;
      for (const c of chunksWithTopics) {
        const chunkRes = await call(ctx, "graph/create-node", {
          node_type: "TranscriptChunk",
          node_data: {
            name: c.name,
            chunk_key: c.chunk_key,
            call_id: cfg.call_id,
            seq: c.seq,
            text: c.text,
            started_at: c.started_at,
            ended_at: c.ended_at,
            first_line: c.first_line,
            last_line: c.last_line,
            line_count: c.line_count,
            is_final: c.is_final,
          },
        });
        const chunkRefId = String(chunkRes?.ref_id ?? chunkRes?.node?.ref_id ?? "");
        if (!chunkRefId) continue;

        if (callRefId) {
          await call(ctx, "graph/create-triplet", {
            source_ref_id: callRefId,
            edge_type: "HAS_CHUNK",
            target_ref_id: chunkRefId,
            create_schema_if_missing: true,
          });
        }
        if (prevRefId) {
          await call(ctx, "graph/create-triplet", {
            source_ref_id: prevRefId,
            edge_type: "NEXT_CHUNK",
            target_ref_id: chunkRefId,
            create_schema_if_missing: true,
          });
        }
        for (const p of c.participants) {
          const pRef = personRefByName.get(p.name);
          if (pRef) {
            await call(ctx, "graph/create-triplet", {
              source_ref_id: chunkRefId,
              edge_type: "HAS_PARTICIPANT",
              target_ref_id: pRef,
              create_schema_if_missing: true,
            });
          }
        }
        for (const t of c.topics) {
          const cRef = conceptRefByName.get(t);
          if (cRef) {
            await call(ctx, "graph/create-triplet", {
              source_ref_id: chunkRefId,
              edge_type: "DISCUSSES",
              target_ref_id: cRef,
              create_schema_if_missing: true,
            });
          }
        }
        prevRefId = chunkRefId;
        lastChunkRefId = chunkRefId;
      }

      // 5. Wire Call-level participant & topic edges
      if (callRefId) {
        for (const p of callParticipants) {
          const pRef = personRefByName.get(p.name);
          if (pRef) {
            await call(ctx, "graph/create-triplet", {
              source_ref_id: callRefId,
              edge_type: "HAS_PARTICIPANT",
              target_ref_id: pRef,
              create_schema_if_missing: true,
            });
          }
        }
        for (const t of callTopics) {
          const cRef = conceptRefByName.get(t);
          if (cRef) {
            await call(ctx, "graph/create-triplet", {
              source_ref_id: callRefId,
              edge_type: "DISCUSSES",
              target_ref_id: cRef,
              create_schema_if_missing: true,
            });
          }
        }
      }
    }

    const nextCursor = {
      lastLine: lastChunk.last_line,
      lastChunkSeq: lastChunk.seq,
      lastChunkKey: lastChunk.chunk_key,
      ...(lastChunkRefId ? { lastChunkRefId } : {}),
      ...(callRefId ? { callRefId } : {}),
      startedAt: callStartedAt,
      endedAt: callEndedAt,
      lineCount: totalLines,
      flushed: cfg.done,
    };

    // 6. Persist cursor atomically in the call's job directory when writing live
    const cleanJob = (cfg.job ?? "").trim().replace(/^app\/.+\/(call-[A-Za-z0-9_-]{1,64})$/, "$1");
    if (!cfg.dry_run && CALL_JOB.test(cleanJob)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const services = (ctx as any).services as
        | { dataDir?: string; shell?: (r: any) => Promise<{ code: number | null; stdout: string; stderr?: string }> }
        | undefined;
      if (services?.dataDir) {
        const shell = services.shell ?? shellCapability();
        const dir = jobRoot(services.dataDir, cleanJob);
        await shell({
          cmd: "sh",
          args: [
            "-c",
            `mkdir -p "$1" && cat > "$1/${CURSOR_FILE}.tmp" && mv "$1/${CURSOR_FILE}.tmp" "$1/${CURSOR_FILE}"`,
            "sh",
            dir,
          ],
          cwd: services.dataDir,
          stdin: JSON.stringify(nextCursor, null, 2) + "\n",
          timeoutMs: 30_000,
          maxOutputChars: 64 * 1024,
        });
      }
    }

    return {
      dry_run: cfg.dry_run,
      written: !cfg.dry_run,
      call_id: cfg.call_id,
      stored_chunks: chunksWithTopics.length,
      total_chunks: totalChunks,
      participants: callParticipants.map((p) => p.name),
      topics: callTopics,
      edges_count: edges.length,
      chunks: chunksWithTopics,
      edges,
      next_cursor: nextCursor,
    };
  },
});
