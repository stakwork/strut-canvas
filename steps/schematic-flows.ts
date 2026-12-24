import { z, defineStep } from "strut";

async function call(ctx: any, type: string, cfg: any) {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`stadeum/canvas/schematic-flows: step ${type} not in registry`);
  return def.run(def.input.parse(cfg), ctx);
}

export default defineStep({
  type: "stadeum/canvas/schematic-flows",
  description:
    "Read FLOWS_TO edge metadata (signal, kind) between live Subsystem nodes for the Infinite Canvas schematic view.",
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
  }),
  async run(_cfg, ctx: any) {
    try {
      const res = (await call(ctx, "graph/query", {
        cypher:
          "MATCH (a:Subsystem)-[r:FLOWS_TO]->(b:Subsystem) " +
          "WHERE a.removed_at IS NULL AND b.removed_at IS NULL " +
          "RETURN a.ref_id AS source, b.ref_id AS target, r.signal AS signal, r.kind AS kind",
        maxRows: 500,
      })) as { rows?: Array<Record<string, unknown>> } | null;
      const rows = Array.isArray(res?.rows) ? res!.rows : [];
      const flows = rows
        .filter((r) => typeof r["source"] === "string" && typeof r["target"] === "string")
        .map((r) => ({
          source: String(r["source"]),
          target: String(r["target"]),
          signal: typeof r["signal"] === "string" ? r["signal"] : "",
          kind: typeof r["kind"] === "string" ? r["kind"] : "live",
        }));
      return { flows };
    } catch {
      return { flows: [] };
    }
  },
});
