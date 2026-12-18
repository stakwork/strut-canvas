import { z, defineStep } from "strut";
import { PLAN_TYPES, call, linkWork, unlinkWork } from "./_canvas.js";
import { findAll } from "./_upkeep.js";

const WHO = "stadeum/canvas/links-copy";
/** Where a card kept its links before strut kept them: JSON lists of job ids, of chats ({ session, why? } or a
 *  session id), and of the ids a person unlinked. */
const OLD = ["jobs", "chats", "unlinked_work"] as const;

const listOf = (raw: unknown): unknown[] => {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
const idOf = (x: unknown): string => String(typeof x === "string" ? x : ((x as { session?: unknown } | null)?.session ?? "")).trim();
const whyOf = (x: unknown): string | undefined => {
  const w = typeof x === "object" && x ? (x as { why?: unknown }).why : undefined;
  return typeof w === "string" && w.trim() ? w.trim() : undefined;
};

/**
 * The links the canvas kept on its own cards, copied into strut's once (plans/work-about-a-node.md §6 in
 * stakwork/strut), then the fields dropped. The upkeep pass runs it first, so each box copies its cards on its
 * next pass; after that no card holds the fields, and a pass finds nothing. Only a graph from before has them
 * declared: on any other the finds answer nothing.
 */
export default defineStep({
  type: "stadeum/canvas/links-copy",
  description:
    "Copies the links an Initiative, Milestone or Feature kept itself (`jobs`, `chats`, `unlinked_work`) into strut's links, then drops those fields: " +
    "each job and chat becomes about/link (a chat with its why), each unlinked id about/unlink, as this run. A chat or job this server has no record of is left out. " +
    "A card whose copy fails keeps its fields, for the next pass. Output { cards, linked, unlinked, missing, failed: [{ ref_id, error }], text }.",
  effect: "write",
  input: z.object({}),
  output: z.any(),
  async run(_cfg, ctx) {
    const cards = new Map<string, Record<string, unknown>>();
    for (const type of PLAN_TYPES) {
      for (const field of OLD) {
        const found = await findAll(ctx, type, { [field]: { contains: "[" } }, WHO).catch(() => []);
        for (const n of found) cards.set(n.ref_id, n.properties ?? {});
      }
    }
    let linked = 0;
    let unlinked = 0;
    let missing = 0;
    const failed: Array<{ ref_id: string; error: string }> = [];
    for (const [ref, p] of cards) {
      try {
        const on = new Set<string>();
        for (const x of listOf(p["jobs"])) {
          const id = idOf(x);
          if (!id || on.has(id)) continue;
          on.add(id);
          const r = await linkWork(ctx, ref, "job", id, undefined, WHO);
          if (r === "missing") missing++;
          else linked++;
        }
        for (const x of listOf(p["chats"])) {
          const id = idOf(x);
          if (!id || on.has(id)) continue;
          on.add(id);
          const r = await linkWork(ctx, ref, "chat", id, whyOf(x), WHO);
          if (r === "missing") missing++;
          else linked++;
        }
        // An unlinked id says no kind: a job's, else a chat's.
        for (const x of listOf(p["unlinked_work"])) {
          const id = idOf(x);
          if (!id || on.has(id)) continue;
          on.add(id);
          const r = (await unlinkWork(ctx, ref, "job", id, WHO)) === "unlinked" ? "unlinked" : await unlinkWork(ctx, ref, "chat", id, WHO);
          if (r === "missing") missing++;
          else unlinked++;
        }
        const has = OLD.filter((k) => p[k] !== undefined && p[k] !== null);
        if (has.length) await call(ctx, "graph/edit-node", { ref_id: ref, properties_to_be_deleted: has }, WHO);
      } catch (e) {
        failed.push({ ref_id: ref, error: e instanceof Error ? e.message : String(e) });
      }
    }
    const text = cards.size
      ? `links copied from ${cards.size} card(s): ${linked} linked, ${unlinked} unlinked, ${missing} no longer here${failed.length ? `; ${failed.length} card(s) kept their fields: ${failed.map((f) => `${f.ref_id} (${f.error})`).join("; ")}` : ""}.`
      : "";
    return { cards: cards.size, linked, unlinked, missing, failed, text };
  },
});
