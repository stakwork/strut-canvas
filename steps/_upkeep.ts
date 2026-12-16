/**
 * The canvas's upkeep (plans/synthesis.md §4 in stakwork/strut), shared by its code steps: which cards may repeat
 * an older one (tidy), and what is done once a model judged them. Code finds candidates by the words two texts
 * share (./_similar.ts); a model decides, reading the Canvas Upkeep page; code applies. Every read is a strut
 * step, so it is the same on Neo4j and LadybugDB.
 */
import {
  DOWN,
  FEATURE,
  HAS_FEATURE,
  HAS_MILESTONE,
  HAS_REQUIREMENT,
  HAS_STORY,
  INITIATIVE,
  MILESTONE,
  REQUIREMENT,
  STORY,
  call,
  clip,
  getNodes,
  linkedLive,
  live,
  type Node,
} from "./_canvas.js";
import { initiativeOf, removeCard } from "./_remove.js";
import { SIMILAR, scoreOf, similarity } from "./_similar.js";

/** The cards tidy looks at. Brainstorm questions and options are meant to differ, and a brief is one an initiative. */
export const TIDIED = [INITIATIVE, STORY, REQUIREMENT, MILESTONE, FEATURE];
/** The most candidates one card, or one job, is judged against. */
export const TOP = 5;
const MODEL = new Set(["strut", "jamie"]);

export const textOf = (n: Node): string =>
  String(n.node_type === STORY || n.node_type === REQUIREMENT ? (n.properties["text"] ?? n.properties["name"] ?? n.name ?? "") : (n.properties["name"] ?? n.name ?? ""));
export const byOf = (n: Node): string | null => (n.properties["made_by"] === "user" ? "human" : ((n.properties["created_by_kind"] as string | undefined) ?? null));
/** A model wrote it: the only cards upkeep ever removes. */
export const byModel = (n: Node): boolean => MODEL.has(String(byOf(n)));

/** Every node of a type graph/find gives for `where`, page by page. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function findAll(ctx: any, type: string, where: Record<string, unknown>, who: string, orderBy?: string): Promise<Array<{ ref_id: string; name?: string; properties?: Record<string, unknown> }>> {
  const out: Array<{ ref_id: string; name?: string; properties?: Record<string, unknown> }> = [];
  let cursor: string | undefined;
  for (let i = 0; i < 40; i++) {
    const page = await call(ctx, "graph/find", { node_type: type, where, limit: 500, ...(orderBy ? { orderBy } : {}), ...(cursor ? { cursor } : {}) }, who);
    out.push(...(page?.nodes ?? []));
    cursor = page?.cursor;
    if (!cursor) break;
  }
  return out;
}

/**
 * The cards in the order they were written: graph/find ordered by strut's own stamp (`created_at`), the same on
 * Neo4j and LadybugDB, which a node's read does not carry. One query, so of any two cards exactly one is the newer.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function writeOrder(ctx: any, type: string, refs: string[], who: string): Promise<Map<string, number>> {
  const order = new Map<string, number>();
  for (const n of await findAll(ctx, type, { ref_id: { in: [...new Set(refs)] } }, who, "created_at")) if (!order.has(n.ref_id)) order.set(n.ref_id, order.size);
  return order;
}

/** What one pass has read already: an initiative's cards of a type, a type's write order, a card's initiative. */
export interface Reads {
  pools: Map<string, Node[]>;
  orders: Map<string, Map<string, number>>;
  inits: Map<string, string | null>;
}
export const newReads = (): Reads => ({ pools: new Map(), orders: new Map(), inits: new Map() });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function cardsOf(ctx: any, type: string, init: string | null, who: string): Promise<Node[]> {
  if (type === INITIATIVE) {
    const found = await findAll(ctx, INITIATIVE, { removed_at: null }, who);
    return [...(await getNodes(ctx, found.map((n) => n.ref_id), who)).values()].filter((n) => live(n.properties));
  }
  if (!init) return [];
  const down = (ref: string, edge: string, types: string[]) => linkedLive(ctx, ref, edge, "forward", { types, who });
  if (type === STORY) return down(init, HAS_STORY, [STORY]);
  if (type === MILESTONE) return down(init, HAS_MILESTONE, [MILESTONE]);
  if (type === REQUIREMENT) return (await Promise.all((await down(init, HAS_STORY, [STORY])).map((s) => down(s.ref_id, HAS_REQUIREMENT, [REQUIREMENT])))).flat();
  if (type === FEATURE) {
    const ms = await down(init, HAS_MILESTONE, [MILESTONE]);
    return [...(await down(init, HAS_FEATURE, [FEATURE])), ...(await Promise.all(ms.map((m) => down(m.ref_id, HAS_FEATURE, [FEATURE])))).flat()];
  }
  return [];
}

export interface Card { ref_id: string; type: string; text: string; by: string | null }
export interface Candidate { ref_id: string; text: string; by: string | null; score: number }
export interface TidyFound { stop: boolean; reason: string; card: Card | null; candidates: Candidate[]; initiative_ref?: string | null }

/**
 * One card against the OLDER live cards of its type in its initiative (an initiative against the other
 * initiatives): the top 5 that share enough words. `stop`: nothing for a model to judge, and why.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function tidyCandidates(ctx: any, n: Node | undefined, ref: string, opts: { threshold?: number; who: string; reads?: Reads }): Promise<TidyFound> {
  const { who } = opts;
  const reads = opts.reads ?? newReads();
  const threshold = opts.threshold ?? SIMILAR;
  const stop = (reason: string, card: Card | null = null, extra: Record<string, unknown> = {}): TidyFound => ({ stop: true, reason, card, candidates: [], ...extra });
  if (!n) return stop(`${ref} is not in the graph`);
  if (!TIDIED.includes(n.node_type)) return stop(`a ${n.node_type} is not tidied`);
  const card: Card = { ref_id: n.ref_id, type: n.node_type, text: textOf(n), by: byOf(n) };
  if (!live(n.properties)) return stop(`${n.node_type} "${clip(card.text, 60)}" is already removed`, card);
  if (!byModel(n)) return stop(`${n.node_type} "${clip(card.text, 60)}" was ${card.by === "human" ? "written by a person" : "not written by a model"}: a person's card is never changed or removed`, card);
  let init: string | null = null;
  if (n.node_type !== INITIATIVE) {
    if (!reads.inits.has(n.ref_id)) reads.inits.set(n.ref_id, await initiativeOf(ctx, n.ref_id, who));
    init = reads.inits.get(n.ref_id) ?? null;
    if (!init) return stop(`${n.node_type} "${clip(card.text, 60)}" is under no initiative`, card);
  }
  const key = `${n.node_type}:${init ?? "*"}`;
  if (!reads.pools.has(key)) reads.pools.set(key, await cardsOf(ctx, n.node_type, init, who));
  const pool = reads.pools.get(key)!.filter((x) => x.ref_id !== n.ref_id && live(x.properties));
  if (!pool.length) return stop(`no older ${n.node_type} shares enough words with "${clip(card.text, 60)}"`, card, { initiative_ref: init });
  // The order of this card and its pool, read once per pool (the card is in it, or is the one new to it).
  let order = reads.orders.get(key);
  if (!order || !order.has(n.ref_id)) {
    order = await writeOrder(ctx, n.node_type, [n.ref_id, ...reads.pools.get(key)!.map((x) => x.ref_id)], who);
    reads.orders.set(key, order);
  }
  const at = order.get(n.ref_id) ?? -1;
  const candidates = pool
    .filter((x) => (order!.get(x.ref_id) ?? Infinity) < at)
    .map((x) => ({ ref_id: x.ref_id, text: textOf(x), by: byOf(x), score: similarity(card.text, textOf(x)) }))
    .filter((x) => x.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP)
    .map((x) => ({ ...x, score: scoreOf(x.score) }));
  if (!candidates.length) return stop(`no older ${n.node_type} shares enough words with "${clip(card.text, 60)}"`, card, { initiative_ref: init });
  return { stop: false, reason: `${candidates.length} older ${n.node_type} card(s) close to "${clip(card.text, 60)}"`, card, candidates, initiative_ref: init };
}

/** The cards a judge is shown: each new card and the older cards it may repeat, as data. */
export const tidyCards = (groups: Array<{ card: Card; candidates: Candidate[] }>): string =>
  groups
    .map((g) => [`## Card ${g.card.ref_id} (a new ${g.card.type}): ${JSON.stringify(g.card.text)}`, `The older ${g.card.type} cards it may repeat:`, ...g.candidates.map((x) => `- ${x.ref_id}: ${JSON.stringify(x.text)}`)].join("\n"))
    .join("\n\n");

export interface Verdict { ref_id: string; same: boolean; why?: string }
export interface TidyDone { card: string; removed: { ref_id: string; node_type: string; name: string; count: number } | null; kept: string | null; left: Array<{ ref_id: string; reason: string }>; text: string }

/**
 * Of a new card and the older cards a model judged the same, removes the NEWER card — the new one — with the
 * canvas's own removal (Restore puts it back; removed_reason names the card kept), only when a model wrote it and
 * nothing links to it but its parent. A verdict about a card that was not a candidate is ignored.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function applyTidy(ctx: any, card: { ref_id: string; text?: string }, candidates: Array<{ ref_id: string; score?: number }>, verdicts: Verdict[], who: string): Promise<TidyDone> {
  const ref = card.ref_id;
  const score = new Map(candidates.map((c) => [c.ref_id, c.score ?? 0]));
  const same = verdicts.filter((v) => v.same && score.has(v.ref_id)).sort((a, b) => (score.get(b.ref_id) ?? 0) - (score.get(a.ref_id) ?? 0));
  const leave = (reason: string, kept: string | null = null): TidyDone => ({ card: ref, removed: null, kept, left: [{ ref_id: ref, reason }], text: `tidy: left as it is — ${reason}` });
  if (!same.length) return { card: ref, removed: null, kept: null, left: [], text: `tidy: no older card is the same as "${clip(String(card.text ?? ref), 60)}"; nothing changed` };

  const got = await getNodes(ctx, [ref, ...same.map((v) => v.ref_id)], who);
  const n = got.get(ref);
  if (!n || !live(n.properties)) return leave("it is already removed");
  const name = clip(textOf(n) || ref, 60);
  if (!byModel(n)) return leave(`${n.node_type} "${name}" was ${byOf(n) === "human" ? "written by a person" : "not written by a model"}; a person's card is never changed or removed`);
  const keep = same.map((v) => ({ v, k: got.get(v.ref_id) })).find((x) => x.k && live(x.k.properties));
  if (!keep?.k) return leave("the card it repeats is no longer on the canvas");
  const keptName = clip(textOf(keep.k) || keep.v.ref_id, 80);

  // Nothing may link to it but its parent: no requirement under a story, no feature satisfying a requirement, no brainstorm about it.
  const around = (await call(ctx, "graph/graph-neighbors", { ref_id: ref }, who)) as Array<{ ref_id: string; node_type: string; edge_type: string; direction: string }>;
  const parents = around.filter((x) => x.direction === "reverse" && DOWN.includes(x.edge_type));
  const others = around.filter((x) => !(x.direction === "reverse" && DOWN.includes(x.edge_type)));
  const linked = [...(await getNodes(ctx, others.map((x) => x.ref_id), who)).values()].filter((x) => live(x.properties));
  if (parents.length > 1) return leave(`${n.node_type} "${name}" hangs under ${parents.length} cards`, keep.v.ref_id);
  if (linked.length) {
    const first = linked[0]!;
    const edge = others.find((x) => x.ref_id === first.ref_id)?.edge_type ?? "a link";
    return leave(`${n.node_type} "${name}" has ${linked.length} card(s) linked to it besides its parent (${edge} ${first.node_type} "${clip(textOf(first) || first.ref_id, 40)}")`, keep.v.ref_id);
  }

  const reason = `the same as the ${n.node_type} "${keptName}" (${keep.v.ref_id}), which was kept: ${clip(keep.v.why || "judged the same", 300)}`;
  try {
    const r = await removeCard(ctx, ref, { reason, who });
    return { card: ref, removed: { ref_id: ref, node_type: n.node_type, name, count: r.removed.length }, kept: keep.v.ref_id, left: [], text: `tidy: removed ${n.node_type} "${name}" (${ref}), ${reason}. Restore puts it back.` };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/work_started:/.test(msg)) return leave(msg.replace(/^.*work_started:\s*/, ""), keep.v.ref_id);
    throw e;
  }
}

/** What a job delivered, as a judge is shown it. */
export interface Artifact { title: string; kind?: string; url?: string; summary?: string }
