import { z, defineStep } from "strut";
import { FEATURE, HAS_FEATURE, HAS_MILESTONE, HAS_REQUIREMENT, HAS_STORY, INITIATIVE, MILESTONE, REQUIREMENT, STORY, call, clip, getNodes, linkedLive, live, type Node } from "./_canvas.js";
import { initiativeOf } from "./_remove.js";
import { SIMILAR, scoreOf, similarity } from "./_similar.js";

const WHO = "stadeum/canvas/tidy-candidates";
/** The cards tidy looks at. Brainstorm questions and options are meant to differ, and briefs are one an initiative. */
export const TIDIED = [INITIATIVE, STORY, REQUIREMENT, MILESTONE, FEATURE];
const MAX = 5;

const textOf = (n: Node) => String(n.node_type === STORY || n.node_type === REQUIREMENT ? (n.properties["text"] ?? n.properties["name"] ?? n.name ?? "") : (n.properties["name"] ?? n.name ?? ""));
const byOf = (n: Node): string | null => (n.properties["created_by_kind"] as string | undefined) ?? (n.properties["made_by"] === "user" ? "human" : null);
/**
 * The cards in the order they were written: graph/find ordered by strut's own
 * stamp (`created_at`), the same on Neo4j and LadybugDB, which a node's read
 * does not carry. One query, so of any two cards exactly one is the newer.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function writeOrder(ctx: any, type: string, refs: string[]): Promise<Map<string, number>> {
  const order = new Map<string, number>();
  let cursor: string | undefined;
  for (let i = 0; i < 40; i++) {
    const page = await call(ctx, "graph/find", { node_type: type, where: { ref_id: { in: refs } }, orderBy: "created_at", limit: 500, ...(cursor ? { cursor } : {}) }, WHO);
    for (const n of page?.nodes ?? []) if (!order.has(n.ref_id)) order.set(n.ref_id, order.size);
    cursor = page?.cursor;
    if (!cursor) break;
  }
  return order;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function cardsOf(ctx: any, type: string, init: string | null): Promise<Node[]> {
  if (type === INITIATIVE) {
    const out: Node[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const page = await call(ctx, "graph/find", { node_type: INITIATIVE, where: { removed_at: null }, limit: 500, ...(cursor ? { cursor } : {}) }, WHO);
      const got = await getNodes(ctx, (page?.nodes ?? []).map((n: { ref_id: string }) => n.ref_id), WHO);
      out.push(...got.values());
      cursor = page?.cursor;
      if (!cursor) break;
    }
    return out.filter((n) => live(n.properties));
  }
  if (!init) return [];
  const down = (ref: string, edge: string, types: string[]) => linkedLive(ctx, ref, edge, "forward", { types, who: WHO });
  if (type === STORY) return down(init, HAS_STORY, [STORY]);
  if (type === MILESTONE) return down(init, HAS_MILESTONE, [MILESTONE]);
  if (type === REQUIREMENT) return (await Promise.all((await down(init, HAS_STORY, [STORY])).map((s) => down(s.ref_id, HAS_REQUIREMENT, [REQUIREMENT])))).flat();
  if (type === FEATURE) {
    const ms = await down(init, HAS_MILESTONE, [MILESTONE]);
    return [...(await down(init, HAS_FEATURE, [FEATURE])), ...(await Promise.all(ms.map((m) => down(m.ref_id, HAS_FEATURE, [FEATURE])))).flat()];
  }
  return [];
}

export default defineStep({
  type: "stadeum/canvas/tidy-candidates",
  description:
    "Tidy's first step, code only: a new card (initiative, story, requirement, milestone or feature) against the OLDER live cards of its type in its initiative " +
    "(an initiative against the other initiatives), by the words they share. Output { stop, reason, card, candidates: [{ ref_id, text, by, score }] (the top 5 over the threshold), cards (the candidates as data for the judge) }. " +
    "stop: nothing for a model to judge — not a tidied type, gone or removed, a person's card, or nothing close.",
  effect: "read",
  input: z.object({ ref_id: z.string(), threshold: z.number().min(0).max(1).default(SIMILAR) }),
  output: z.any(),
  async run(cfg, ctx) {
    const stop = (reason: string, card: unknown = null) => ({ stop: true, reason, card, candidates: [], cards: "" });
    const n = (await getNodes(ctx, [cfg.ref_id], WHO)).get(cfg.ref_id);
    if (!n) return stop(`${cfg.ref_id} is not in the graph`);
    if (!TIDIED.includes(n.node_type)) return stop(`a ${n.node_type} is not tidied`);
    const card = { ref_id: n.ref_id, type: n.node_type, text: textOf(n), by: byOf(n) };
    if (!live(n.properties)) return stop(`${n.node_type} "${clip(card.text, 60)}" is already removed`, card);
    if (card.by !== "strut" && card.by !== "jamie") return stop(`${n.node_type} "${clip(card.text, 60)}" was ${card.by === "human" ? "written by a person" : "not written by a model"}: a person's card is never changed or removed`, card);
    const init = n.node_type === INITIATIVE ? null : await initiativeOf(ctx, n.ref_id, WHO);
    if (n.node_type !== INITIATIVE && !init) return stop(`${n.node_type} "${clip(card.text, 60)}" is under no initiative`, card);
    const pool = (await cardsOf(ctx, n.node_type, init)).filter((x) => x.ref_id !== n.ref_id);
    const order = pool.length ? await writeOrder(ctx, n.node_type, [n.ref_id, ...pool.map((x) => x.ref_id)]) : new Map<string, number>();
    const at = order.get(n.ref_id) ?? -1;
    const candidates = pool
      .filter((x) => (order.get(x.ref_id) ?? Infinity) < at)
      .map((x) => ({ ref_id: x.ref_id, text: textOf(x), by: byOf(x), score: similarity(card.text, textOf(x)) }))
      .filter((x) => x.score >= cfg.threshold)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX)
      .map((x) => ({ ...x, score: scoreOf(x.score) }));
    if (!candidates.length) return { ...stop(`no older ${n.node_type} shares enough words with "${clip(card.text, 60)}"`, card), initiative_ref: init };
    const cards = [
      `The new ${n.node_type} (${n.ref_id}): ${JSON.stringify(card.text)}`,
      `The older ${n.node_type} cards it may repeat:`,
      ...candidates.map((x) => `- ${x.ref_id}: ${JSON.stringify(x.text)}`),
    ].join("\n");
    return { stop: false, reason: `${candidates.length} older ${n.node_type} card(s) close to "${clip(card.text, 60)}"`, card, candidates, cards, initiative_ref: init };
  },
});
