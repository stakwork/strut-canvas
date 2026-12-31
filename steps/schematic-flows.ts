import { z, defineStep } from "strut";

async function call(ctx: any, type: string, cfg: any) {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`stadeum/canvas/schematic-flows: step ${type} not in registry`);
  return def.run(def.input.parse(cfg), ctx);
}

export default defineStep({
  type: "stadeum/canvas/schematic-flows",
  description:
    "Read FLOWS_TO edge metadata (signal, kind) between live Subsystem nodes, Person -[:OWNS]-> Product/Subsystem/Initiative ownership edges, and the current signed-in viewer's Person identity for the Infinite Canvas.",
  effect: "read",
  input: z.object({}),
  output: z.object({
    flows: z.array(
      z.object({
        source: z.string(),
        target: z.string(),
        signal: z.string(),
        kind: z.string(),
      }),
    ),
    owners: z.array(
      z.object({
        personId: z.string(),
        personName: z.string(),
        actor: z.string(),
        targetId: z.string(),
        targetType: z.enum(["Product", "Subsystem", "Initiative"]),
      }),
    ),
    viewer: z
      .object({
        actor: z.string(),
        personId: z.string().nullable(),
        personName: z.string().nullable(),
      })
      .nullable(),
    people: z.array(
      z.object({
        personId: z.string(),
        name: z.string(),
        actor: z.string(),
        altNames: z.array(z.string()),
        imageUrl: z.string().nullable(),
      }),
    ),
  }),
  async run(_cfg, ctx: any) {
    const actor = typeof ctx?.actor === "string" ? ctx.actor.trim() : "";

    let flows: Array<{ source: string; target: string; signal: string; kind: string }> = [];
    try {
      const res = (await call(ctx, "graph/query", {
        cypher:
          "MATCH (a:Subsystem)-[r:FLOWS_TO]->(b:Subsystem) " +
          "WHERE a.removed_at IS NULL AND b.removed_at IS NULL " +
          "RETURN a.ref_id AS source, b.ref_id AS target, r.signal AS signal, r.kind AS kind",
        maxRows: 500,
      })) as { rows?: Array<Record<string, unknown>> } | null;
      const rows = Array.isArray(res?.rows) ? res!.rows : [];
      flows = rows
        .filter((r) => typeof r["source"] === "string" && typeof r["target"] === "string")
        .map((r) => ({
          source: String(r["source"]),
          target: String(r["target"]),
          signal: typeof r["signal"] === "string" ? r["signal"] : "",
          kind: typeof r["kind"] === "string" ? r["kind"] : "live",
        }));
    } catch {
      flows = [];
    }

    let owners: Array<{
      personId: string;
      personName: string;
      actor: string;
      targetId: string;
      targetType: "Product" | "Subsystem" | "Initiative";
    }> = [];
    try {
      const res = (await call(ctx, "graph/query", {
        cypher:
          "MATCH (p:Person)-[:OWNS]->(t) " +
          "WHERE (t:Product OR t:Subsystem OR t:Initiative) AND t.removed_at IS NULL " +
          "RETURN p.ref_id AS personId, p.name AS personName, p.actor AS actor, t.ref_id AS targetId, " +
          "CASE WHEN t:Product THEN 'Product' WHEN t:Subsystem THEN 'Subsystem' ELSE 'Initiative' END AS targetType",
        maxRows: 500,
      })) as { rows?: Array<Record<string, unknown>> } | null;
      const rows = Array.isArray(res?.rows) ? res!.rows : [];
      owners = rows
        .filter((r) => typeof r["personId"] === "string" && typeof r["targetId"] === "string")
        .map((r) => ({
          personId: String(r["personId"]),
          personName: typeof r["personName"] === "string" ? r["personName"] : "",
          actor: typeof r["actor"] === "string" ? r["actor"] : "",
          targetId: String(r["targetId"]),
          targetType:
            r["targetType"] === "Subsystem"
              ? "Subsystem"
              : r["targetType"] === "Initiative"
                ? "Initiative"
                : "Product",
        }));
    } catch {
      owners = [];
    }

    let viewer: { actor: string; personId: string | null; personName: string | null } | null = null;
    if (actor) {
      let personId: string | null = null;
      let personName: string | null = null;
      try {
        const res = (await call(ctx, "graph/query", {
          cypher:
            "MATCH (p:Person) WHERE p.actor = $actor RETURN p.ref_id AS personId, p.name AS personName LIMIT 1",
          params: { actor },
          maxRows: 1,
        })) as { rows?: Array<Record<string, unknown>> } | null;
        const row = Array.isArray(res?.rows) ? res!.rows[0] : null;
        if (row && typeof row["personId"] === "string") {
          personId = String(row["personId"]);
          personName = typeof row["personName"] === "string" ? row["personName"] : null;
        }
      } catch {
        // ignore
      }
      if (!personName) {
        try {
          const n = (await call(ctx, "people/names", { actors: [actor] })) as {
            people?: Record<string, { name?: string }>;
          } | null;
          const nm = n?.people?.[actor]?.name;
          if (typeof nm === "string" && nm.trim()) personName = nm.trim();
        } catch {
          // ignore
        }
      }
      viewer = { actor, personId, personName };
    }

    let people: Array<{
      personId: string;
      name: string;
      actor: string;
      altNames: string[];
      imageUrl: string | null;
    }> = [];
    try {
      const res = (await call(ctx, "graph/query", {
        cypher:
          "MATCH (p:Person) " +
          "WHERE p.removed_at IS NULL " +
          "RETURN p.ref_id AS personId, p.name AS name, p.actor AS actor, p.alt_names AS altNames, p.image_url AS imageUrl",
        maxRows: 500,
      })) as { rows?: Array<Record<string, unknown>> } | null;
      const rows = Array.isArray(res?.rows) ? res!.rows : [];
      people = rows
        .filter((r) => typeof r["personId"] === "string")
        .map((r) => ({
          personId: String(r["personId"]),
          name: typeof r["name"] === "string" ? r["name"].trim() : "",
          actor: typeof r["actor"] === "string" ? r["actor"].trim() : "",
          altNames: Array.isArray(r["altNames"])
            ? r["altNames"].filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
            : [],
          imageUrl: typeof r["imageUrl"] === "string" && r["imageUrl"].trim() ? r["imageUrl"].trim() : null,
        }));
    } catch {
      people = [];
    }

    return { flows, owners, viewer, people };
  },
});
