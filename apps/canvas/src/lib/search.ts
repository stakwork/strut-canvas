// ⌘K: find any card, product, subsystem, or claim by its words — products, subsystems,
// initiatives, milestones, features, claims, stories, requirements and brainstorm questions — grouped by kind. Pure.
import type { Brainstorms } from "./brainstorm";
import type { ClaimsData } from "./claims";
import type { Plan, Role } from "./plan";
import type { SchematicData } from "./schematic";
import type { Why } from "./why";

export type HitKind = "product" | "subsystem" | Role | "claim" | "story" | "requirement" | "question";
export interface Hit {
  id: string;
  kind: HitKind;
  text: string;
  /** The card to open for it: the card itself, or the goal a story or requirement belongs to. */
  card: string | null;
  /** Optional subtitle shown on the right of the search hit (e.g. parent subsystem / ref). */
  meta?: string;
}

export const KIND_WORD: Record<HitKind, string> = {
  product: "Products",
  subsystem: "Subsystems",
  goal: "Initiatives",
  group: "Milestones",
  work: "Features",
  claim: "Claims",
  story: "Stories",
  requirement: "Requirements",
  question: "Questions",
};
const ORDER: HitKind[] = ["product", "subsystem", "goal", "group", "work", "claim", "question", "story", "requirement"];

/** Each word of the query must appear in the text, any case. Empty finds the goals (and products). */
export function search(
  q: string,
  plan: Plan,
  why?: Why | null,
  b?: Brainstorms | null,
  per = 6,
  schematic?: SchematicData | null,
  claims?: ClaimsData | null,
): Array<{ kind: HitKind; hits: Hit[] }> {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (t: string) => words.every((w) => t.toLowerCase().includes(w));
  const all: Array<Hit & { haystack: string }> = [];
  if (schematic) {
    if (schematic.products.length > 0) {
      all.push({
        id: "__company__",
        kind: "product",
        text: "Company schematic",
        card: null,
        meta: `${schematic.products.length} ${schematic.products.length === 1 ? "product" : "products"}`,
        haystack: "company schematic architecture map products overview",
      });
    }
    for (const p of schematic.products) {
      all.push({
        id: p.id,
        kind: "product",
        text: p.name,
        card: null,
        meta: `${p.subsystemIds.length} subsystems`,
        haystack: `${p.name} ${p.tagline} ${p.mission}`,
      });
    }
    for (const s of schematic.subsystems) {
      const parentName =
        s.parentKind === "subsystem" && s.parentId
          ? schematic.subsystemsById[s.parentId]?.name ?? ""
          : s.parentKind === "product" && s.parentId
            ? schematic.productsById[s.parentId]?.name ?? ""
            : "";
      const meta = [s.ref, parentName].filter(Boolean).join(" · ");
      all.push({
        id: s.id,
        kind: "subsystem",
        text: s.name,
        card: null,
        meta,
        haystack: `${s.ref} ${s.name} ${s.summary} ${parentName}`,
      });
    }
  }
  for (const c of Object.values(plan.cards)) if (!c.pencil) all.push({ id: c.id, kind: c.role, text: c.title, card: c.id, haystack: c.title });
  if (why) {
    const goalOfStory = new Map<string, string>();
    for (const [g, ss] of Object.entries(why.byGoal)) for (const s of ss) goalOfStory.set(s, g);
    for (const s of Object.values(why.stories)) all.push({ id: s.id, kind: "story", text: s.text, card: goalOfStory.get(s.id) ?? null, haystack: s.text });
    for (const r of Object.values(why.requirements)) all.push({ id: r.id, kind: "requirement", text: r.text, card: r.story ? (goalOfStory.get(r.story) ?? null) : null, haystack: r.text });
  }
  if (b) for (const a of Object.values(b.asks)) if (a.about) all.push({ id: a.id, kind: "question", text: a.text, card: a.about, haystack: a.text });
  if (claims) {
    for (const cl of claims.list) {
      const linkCount = cl.links.length + cl.leadsTo.length + cl.fromClaims.length;
      all.push({
        id: cl.id,
        kind: "claim",
        text: cl.text,
        card: null,
        meta: linkCount > 0 ? `${linkCount} link${linkCount === 1 ? "" : "s"}` : "Claim",
        haystack: `${cl.text} ${cl.name} ${cl.speaker ?? ""}`,
      });
    }
  }
  return ORDER.map((kind) => ({
    kind,
    hits: all
      .filter((h) => h.kind === kind && (words.length ? hit(h.haystack) : kind === "product" || kind === "goal"))
      .slice(0, words.length ? per : 8)
      .map(({ haystack: _h, ...rest }) => rest),
  })).filter((g) => g.hits.length);
}
