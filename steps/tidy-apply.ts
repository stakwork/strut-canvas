import { z, defineStep } from "strut";
import { DOWN, FEATURE, call, clip, getNodes, jobsOf, live } from "./_canvas.js";
import { removeCard } from "./_remove.js";

const WHO = "stadeum/canvas/tidy-apply";

const verdict = z.object({ ref_id: z.string(), same: z.boolean(), why: z.string().default("") });

export default defineStep({
  type: "stadeum/canvas/tidy-apply",
  description:
    "Tidy's last step, code only: of a new card and the older cards a model judged the same, removes the NEWER card — the new one — with the canvas's own removal " +
    "(Restore puts it back; removed_reason names the card kept), and only when a model wrote it and nothing links to it but its parent. " +
    "A verdict about a card that was not a candidate is ignored. Anything else is left as it is, and the output says why: { removed, kept, left: [{ ref_id, reason }], text }.",
  effect: "write",
  input: z.object({
    card: z.object({ ref_id: z.string(), type: z.string().optional(), text: z.string().optional() }).passthrough(),
    candidates: z.array(z.object({ ref_id: z.string(), text: z.string().optional(), score: z.number().optional() }).passthrough()).default([]),
    verdicts: z.array(verdict).default([]),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const ref = cfg.card.ref_id;
    const score = new Map(cfg.candidates.map((c) => [c.ref_id, c.score ?? 0]));
    const same = cfg.verdicts.filter((v) => v.same && score.has(v.ref_id)).sort((a, b) => (score.get(b.ref_id) ?? 0) - (score.get(a.ref_id) ?? 0));
    const leave = (reason: string, kept: string | null = null) => ({ removed: null, kept, left: [{ ref_id: ref, reason }], verdicts: cfg.verdicts, text: `tidy: left as it is — ${reason}` });
    if (!same.length) return { removed: null, kept: null, left: [], verdicts: cfg.verdicts, text: `tidy: no older card is the same as "${clip(String(cfg.card.text ?? ref), 60)}"; nothing changed` };

    const got = await getNodes(ctx, [ref, ...same.map((v) => v.ref_id)], WHO);
    const n = got.get(ref);
    if (!n || !live(n.properties)) return leave("it is already removed");
    const name = clip(String(n.properties["text"] ?? n.properties["name"] ?? n.name ?? ref), 60);
    const by = n.properties["created_by_kind"];
    if (n.properties["made_by"] === "user" || (by !== "strut" && by !== "jamie")) return leave(`${n.node_type} "${name}" was ${by === "human" || n.properties["made_by"] === "user" ? "written by a person" : "not written by a model"}; a person's card is never changed or removed`);
    const keep = same.map((v) => ({ v, k: got.get(v.ref_id) })).find((x) => x.k && live(x.k.properties));
    if (!keep?.k) return leave("the card it repeats is no longer on the canvas");
    const keptName = clip(String(keep.k.properties["text"] ?? keep.k.properties["name"] ?? keep.k.name ?? keep.v.ref_id), 80);

    // Nothing may link to it but its parent: no requirement under a story, no feature satisfying a requirement, no brainstorm about it.
    const around = (await call(ctx, "graph/graph-neighbors", { ref_id: ref }, WHO)) as Array<{ ref_id: string; node_type: string; edge_type: string; direction: string }>;
    const others = around.filter((x) => !(x.direction === "reverse" && DOWN.includes(x.edge_type)));
    const parents = around.filter((x) => x.direction === "reverse" && DOWN.includes(x.edge_type));
    const linked = [...(await getNodes(ctx, others.map((x) => x.ref_id), WHO)).values()].filter((x) => live(x.properties));
    if (parents.length > 1) return leave(`${n.node_type} "${name}" hangs under ${parents.length} cards`, keep.v.ref_id);
    if (linked.length) {
      const first = linked[0]!;
      const edge = others.find((x) => x.ref_id === first.ref_id)?.edge_type ?? "a link";
      return leave(`${n.node_type} "${name}" has ${linked.length} card(s) linked to it besides its parent (${edge} ${first.node_type} "${clip(String(first.properties["text"] ?? first.properties["name"] ?? first.name ?? first.ref_id), 40)}")`, keep.v.ref_id);
    }
    if (n.node_type === FEATURE && jobsOf(n.properties["jobs"]).length) return leave(`work has started on the feature "${name}" (a job is on it)`, keep.v.ref_id);

    const reason = `the same as the ${n.node_type} "${keptName}" (${keep.v.ref_id}), which was kept: ${clip(keep.v.why || "judged the same", 300)}`;
    try {
      const r = await removeCard(ctx, ref, { reason, who: WHO });
      return { removed: { ref_id: ref, node_type: n.node_type, name, count: r.removed.length }, kept: keep.v.ref_id, left: [], verdicts: cfg.verdicts, text: `tidy: removed ${n.node_type} "${name}" (${ref}), ${reason}. Restore puts it back.` };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/work_started:/.test(msg)) return leave(msg.replace(/^.*work_started:\s*/, ""), keep.v.ref_id);
      throw e;
    }
  },
});
