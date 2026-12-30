import { z, defineStep } from "strut";

const WHO = "stadeum/canvas/claims";

async function call(ctx: any, type: string, cfg: any) {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`${WHO}: step ${type} not in registry`);
  return def.run(def.input.parse(cfg), ctx);
}

const CANVAS_TARGET_TYPES = new Set([
  "Initiative",
  "Milestone",
  "Feature",
  "Question",
  "Option",
  "Product",
  "Subsystem",
  "Claim",
]);

function numOrNull(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function strOrNull(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s ? s : null;
}

function timeNum(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v > 0 && v < 1e12 ? v * 1000 : v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n)) return timeNum(n);
    const t = Date.parse(v);
    return Number.isNaN(t) ? 0 : t;
  }
  return 0;
}

function primaryLabel(labels: unknown): string {
  if (!Array.isArray(labels)) return "";
  for (const l of labels) {
    if (typeof l !== "string") continue;
    if (l === "Node" || l === "Data_Bank" || l.startsWith("Domain_")) continue;
    return l;
  }
  return "";
}

export default defineStep({
  type: "stadeum/canvas/claims",
  description:
    "Single-call read of live Claim nodes placed on Infinite Canvas (or linked ABOUT a canvas object), " +
    "their Claim-to-Claim PARENT_OF reasoning chains, and their ABOUT links to canvas objects. " +
    "Output: { claims, chains, links }.",
  effect: "read",
  input: z.object({}),
  output: z.object({
    claims: z.array(
      z.object({
        ref_id: z.string(),
        id: z.string(),
        name: z.string(),
        claim_text: z.string(),
        speaker_name: z.string().nullable(),
        canvas_board: z.string().nullable(),
        canvas_x: z.number().nullable(),
        canvas_y: z.number().nullable(),
        created_at: z.number(),
        updated_at: z.number(),
      }),
    ),
    chains: z.array(
      z.object({
        from: z.string(),
        to: z.string(),
      }),
    ),
    links: z.array(
      z.object({
        claim_id: z.string(),
        target_id: z.string(),
        target_type: z.string(),
        target_name: z.string(),
      }),
    ),
  }),
  async run(_cfg, ctx: any) {
    type ClaimRow = {
      ref_id: string;
      id: string;
      name: string;
      claim_text: string;
      speaker_name: string | null;
      canvas_board: string | null;
      canvas_x: number | null;
      canvas_y: number | null;
      created_at: number;
      updated_at: number;
    };
    type ChainRow = { from: string; to: string };
    type LinkRow = { claim_id: string; target_id: string; target_type: string; target_name: string };

    // Fast Neo4j path: one Cypher query filtering out non-canvas system/security Claim nodes server-side.
    try {
      const nodeRes = (await call(ctx, "graph/query", {
        cypher:
          "MATCH (c:Claim) " +
          "WHERE c.removed_at IS NULL AND c.belief_valid_to IS NULL " +
          "AND (" +
          "  c.canvas_board IS NOT NULL " +
          "  OR c.id STARTS WITH 'canvas-' " +
          "  OR EXISTS { " +
          "    MATCH (c)-[:ABOUT]->(t) " +
          "    WHERE (t:Initiative OR t:Milestone OR t:Feature OR t:Question OR t:Option OR t:Product OR t:Subsystem) " +
          "      AND t.removed_at IS NULL " +
          "  }" +
          ") " +
          "RETURN c.ref_id AS ref_id, c.id AS id, c.name AS name, c.claim_text AS claim_text, " +
          "c.speaker_name AS speaker_name, c.canvas_board AS canvas_board, " +
          "c.canvas_x AS canvas_x, c.canvas_y AS canvas_y, " +
          "c.date_added_to_graph AS created_at, c.updated_at AS updated_at",
        maxRows: 1000,
      })) as { rows?: Array<Record<string, unknown>> } | null;

      if (nodeRes && Array.isArray(nodeRes.rows)) {
        const claims: ClaimRow[] = [];
        const claimIds: string[] = [];
        for (const r of nodeRes.rows) {
          const ref_id = strOrNull(r["ref_id"]);
          if (!ref_id) continue;
          const claim_text = strOrNull(r["claim_text"]) ?? strOrNull(r["name"]) ?? "";
          const name = strOrNull(r["name"]) ?? claim_text.slice(0, 120);
          claims.push({
            ref_id,
            id: strOrNull(r["id"]) ?? ref_id,
            name,
            claim_text,
            speaker_name: strOrNull(r["speaker_name"]),
            canvas_board: strOrNull(r["canvas_board"]),
            canvas_x: numOrNull(r["canvas_x"]),
            canvas_y: numOrNull(r["canvas_y"]),
            created_at: timeNum(r["created_at"]),
            updated_at: timeNum(r["updated_at"]),
          });
          claimIds.push(ref_id);
        }

        const chains: ChainRow[] = [];
        const links: LinkRow[] = [];
        if (claimIds.length > 0) {
          const claimSet = new Set(claimIds);
          const edgeRes = (await call(ctx, "graph/query", {
            cypher:
              "MATCH (c:Claim)-[r:PARENT_OF|ABOUT]->(t) " +
              "WHERE c.ref_id IN $ids AND t.removed_at IS NULL AND t.belief_valid_to IS NULL " +
              "RETURN c.ref_id AS source, type(r) AS edge_type, t.ref_id AS target, " +
              "labels(t) AS target_labels, coalesce(t.name, t.claim_text, t.text, '') AS target_name",
            params: { ids: claimIds },
            maxRows: 1000,
          })) as { rows?: Array<Record<string, unknown>> } | null;

          const seenChains = new Set<string>();
          const seenLinks = new Set<string>();
          for (const e of edgeRes?.rows ?? []) {
            const src = strOrNull(e["source"]);
            const tgt = strOrNull(e["target"]);
            const et = strOrNull(e["edge_type"]);
            if (!src || !tgt || !et || src === tgt) continue;
            const tType = primaryLabel(e["target_labels"]);
            const tName = typeof e["target_name"] === "string" ? e["target_name"].trim() : "";
            if (et === "PARENT_OF" && claimSet.has(tgt)) {
              const k = `${src}|${tgt}`;
              if (!seenChains.has(k)) {
                seenChains.add(k);
                chains.push({ from: src, to: tgt });
              }
            } else if (et === "ABOUT" && (!tType || CANVAS_TARGET_TYPES.has(tType))) {
              const k = `${src}|${tgt}`;
              if (!seenLinks.has(k)) {
                seenLinks.add(k);
                links.push({ claim_id: src, target_id: tgt, target_type: tType || "Node", target_name: tName });
              }
            }
          }
        }

        claims.sort((a, b) => a.created_at - b.created_at || a.name.localeCompare(b.name));
        return { claims, chains, links };
      }
    } catch {
      // Fall through to generic graph/find + graph/graph-neighbors fallback (e.g. LadybugDB copies).
    }

    // Generic fallback compatible with LadybugDB and Neo4j alike.
    const found: any = await call(ctx, "graph/find", { node_type: "Claim", limit: 500 });
    const rawNodes: any[] = Array.isArray(found?.nodes) ? found.nodes : [];
    const claims: ClaimRow[] = [];
    const claimSet = new Set<string>();
    for (const n of rawNodes) {
      const p = n?.properties ?? {};
      if (p["removed_at"] || p["belief_valid_to"]) continue;
      const id = strOrNull(p["id"]) ?? n.ref_id;
      const board = strOrNull(p["canvas_board"]);
      if (!board && !String(id).startsWith("canvas-")) continue;
      const claim_text = strOrNull(p["claim_text"]) ?? strOrNull(n.name) ?? strOrNull(p["name"]) ?? "";
      const name = strOrNull(n.name) ?? strOrNull(p["name"]) ?? claim_text.slice(0, 120);
      claims.push({
        ref_id: n.ref_id,
        id,
        name,
        claim_text,
        speaker_name: strOrNull(p["speaker_name"]),
        canvas_board: board,
        canvas_x: numOrNull(p["canvas_x"]),
        canvas_y: numOrNull(p["canvas_y"]),
        created_at: timeNum(p["date_added_to_graph"] ?? p["created_at"]),
        updated_at: timeNum(p["updated_at"]),
      });
      claimSet.add(n.ref_id);
    }

    const chains: ChainRow[] = [];
    const links: LinkRow[] = [];
    const seenChains = new Set<string>();
    const seenLinks = new Set<string>();
    await Promise.all(
      claims.map(async (c) => {
        try {
          const nbs: any = await call(ctx, "graph/graph-neighbors", {
            ref_id: c.ref_id,
            edge_type: ["PARENT_OF", "ABOUT"],
            direction: "forward",
          });
          if (!Array.isArray(nbs)) return;
          for (const nb of nbs) {
            if (!nb?.ref_id || nb.ref_id === c.ref_id) continue;
            if (nb.edge_type === "PARENT_OF" && claimSet.has(nb.ref_id)) {
              const k = `${c.ref_id}|${nb.ref_id}`;
              if (!seenChains.has(k)) {
                seenChains.add(k);
                chains.push({ from: c.ref_id, to: nb.ref_id });
              }
            } else if (nb.edge_type === "ABOUT") {
              const k = `${c.ref_id}|${nb.ref_id}`;
              if (!seenLinks.has(k)) {
                seenLinks.add(k);
                links.push({
                  claim_id: c.ref_id,
                  target_id: nb.ref_id,
                  target_type: strOrNull(nb.node_type) ?? "Node",
                  target_name: strOrNull(nb.name) ?? "",
                });
              }
            }
          }
        } catch {
          // ignore
        }
      }),
    );

    claims.sort((a, b) => a.created_at - b.created_at || a.name.localeCompare(b.name));
    return { claims, chains, links };
  },
});
