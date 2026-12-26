// Contributor aggregation for Initiative and Milestone boxes on the Infinite Canvas.
// Resolves raw actor IDs, display names, and call-speaker aliases into canonical people
// (with optional Person.image_url profile pictures), counts item involvement, and orders
// contributors by prevalence (most contributions first). Pure: no React, no client.
import { stripActorHash, type Author } from "./author";
import { asksIn, type Ask, type Brainstorms } from "./brainstorm";
import type { Card, Plan } from "./plan";
import type { PersonProfile } from "./schematic";
import type { Why } from "./why";

export interface Contributor {
  /** Stable canonical key (actor id, personId, or normalized name). */
  key: string;
  /** Human-readable display name. */
  name: string;
  /** Profile picture URL when available on the Person node, else null (render initials). */
  avatarUrl: string | null;
  /** Number of items within the box this person contributed to. */
  count: number;
}

export interface ContributorContext {
  people?: readonly PersonProfile[];
  authorDir?: Record<string, string>;
  brainstorms?: Brainstorms | null;
  why?: Why | null;
  jobsByRef?: Record<string, ReadonlyArray<{ by?: string }>> | null;
}

const NON_HUMAN = new Set([
  "jamie",
  "strut",
  "model",
  "agent",
  "human",
  "person",
  "user",
  "system",
  "ai",
  "bot",
  "unknown",
  "you",
]);

const OPAQUE_ID_RE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|c[a-z0-9]{20,}|[0-9a-f]{24,})$/i;

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function titleCaseIfLower(name: string): string {
  const clean = name.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (clean === clean.toLowerCase()) {
    return clean.replace(/\b([a-z])/g, (_, ch: string) => ch.toUpperCase());
  }
  return clean;
}

function normCompact(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function normWords(s: string): string {
  return s.toLowerCase().replace(/[._-]+/g, " ").replace(/\s+/g, " ").trim();
}

interface CanonicalPerson {
  key: string;
  name: string;
  avatarUrl: string | null;
}

export interface PersonIndex {
  resolve: (raw: unknown) => CanonicalPerson | null;
}

/** Build a lookup index from graph Person nodes + `people/names` directory so aliases
 *  (e.g. "Tom Smith", "Tom_Smith", "Tom", "tomsmith-fa66...", "tomsmith8") merge into one person. */
export function buildPersonIndex(
  people: readonly PersonProfile[] = [],
  authorDir: Record<string, string> = {},
): PersonIndex {
  const byExact = new Map<string, CanonicalPerson>();
  const byCompact = new Map<string, CanonicalPerson>();
  const firstWordCandidates = new Map<string, CanonicalPerson[]>();
  const firstPrefix5Candidates = new Map<string, CanonicalPerson[]>();
  const initLastCandidates = new Map<string, CanonicalPerson[]>();

  const canonicals: CanonicalPerson[] = [];

  for (const p of people) {
    const rawName = str(p.name) || stripActorHash(str(p.actor));
    if (!rawName) continue;
    const lowName = rawName.toLowerCase();
    if (NON_HUMAN.has(lowName)) continue;
    // Skip duplicate Person nodes whose name is still an unstripped actor hash if we already have a named one
    const strippedActor = stripActorHash(str(p.actor));
    const displayName = titleCaseIfLower(stripActorHash(rawName) || rawName);
    const canon: CanonicalPerson = {
      key: str(p.actor) || str(p.personId) || normWords(displayName),
      name: displayName,
      avatarUrl: str(p.imageUrl) || null,
    };

    // If an earlier canonical has the same stripped handle (e.g. evanfeenstra-3b00... and evanfeenstra-cd06...),
    // merge the secondary actor onto the first named canonical.
    const handleKey = strippedActor ? normCompact(strippedActor) : "";
    const existingByHandle = handleKey ? byCompact.get(handleKey) : undefined;
    if (existingByHandle) {
      if (str(p.actor)) byExact.set(str(p.actor).toLowerCase(), existingByHandle);
      if (str(p.name)) byExact.set(str(p.name).toLowerCase(), existingByHandle);
      if (!existingByHandle.avatarUrl && canon.avatarUrl) existingByHandle.avatarUrl = canon.avatarUrl;
      continue;
    }

    canonicals.push(canon);

    const registerKey = (k: string) => {
      const low = k.trim().toLowerCase();
      if (!low || NON_HUMAN.has(low)) return;
      if (!byExact.has(low)) byExact.set(low, canon);
      const compact = normCompact(low);
      if (compact && !byCompact.has(compact)) byCompact.set(compact, canon);
      const noDigits = compact.replace(/\d+$/, "");
      if (noDigits.length >= 4 && !byCompact.has(noDigits)) byCompact.set(noDigits, canon);
    };

    registerKey(str(p.actor));
    if (strippedActor) registerKey(strippedActor);
    registerKey(rawName);
    registerKey(displayName);
    for (const alt of p.altNames ?? []) registerKey(alt);

    const words = normWords(displayName).split(" ").filter(Boolean);
    if (words.length >= 1) {
      const first = words[0]!;
      const list = firstWordCandidates.get(first) ?? [];
      if (!list.includes(canon)) list.push(canon);
      firstWordCandidates.set(first, list);
      if (first.length >= 5) {
        const pref = first.slice(0, 5);
        const plist = firstPrefix5Candidates.get(pref) ?? [];
        if (!plist.includes(canon)) plist.push(canon);
        firstPrefix5Candidates.set(pref, plist);
      }
    }
    if (words.length >= 2) {
      const initLast = `${words[0]![0]!}${words[words.length - 1]!}`;
      const ilist = initLastCandidates.get(initLast) ?? [];
      if (!ilist.includes(canon)) ilist.push(canon);
      initLastCandidates.set(initLast, ilist);
    }
  }

  // Register unambiguous first names, 5-char first-name prefixes (e.g. "gonza" -> "Gonzalo Aune"),
  // and first-initial + last-name handles (e.g. "pitoi" -> "Paul Itoi").
  for (const [k, list] of firstWordCandidates) {
    if (list.length === 1 && !byExact.has(k)) byExact.set(k, list[0]!);
  }
  for (const [k, list] of firstPrefix5Candidates) {
    if (list.length === 1 && !byExact.has(k)) byExact.set(k, list[0]!);
  }
  for (const [k, list] of initLastCandidates) {
    if (list.length === 1 && !byExact.has(k)) byExact.set(k, list[0]!);
  }

  const lookupKnown = (candidate: string): CanonicalPerson | null => {
    const low = candidate.trim().toLowerCase();
    if (!low || NON_HUMAN.has(low)) return null;
    const direct = byExact.get(low);
    if (direct) return direct;
    const words = normWords(low);
    const byWord = byExact.get(words);
    if (byWord) return byWord;
    const compact = normCompact(low);
    if (compact) {
      const cHit = byCompact.get(compact);
      if (cHit) return cHit;
      const noDigits = compact.replace(/\d+$/, "");
      if (noDigits.length >= 4) {
        const dHit = byCompact.get(noDigits);
        if (dHit) return dHit;
      }
    }
    return null;
  };

  const resolve = (raw: unknown): CanonicalPerson | null => {
    const s = str(raw);
    if (!s) return null;
    const low = s.toLowerCase();
    if (NON_HUMAN.has(low)) return null;

    // 1. Direct match against Person nodes
    const hit1 = lookupKnown(s);
    if (hit1) return hit1;

    // 2. Strip actor hash suffix (e.g. tomsmith8-cmdww7... -> tomsmith8)
    const stripped = stripActorHash(s);
    if (stripped && stripped !== s) {
      const hit2 = lookupKnown(stripped);
      if (hit2) return hit2;
    }

    // 3. Resolve via `people/names` directory
    const dirName = str(authorDir[s]);
    if (dirName) {
      const hit3 = lookupKnown(dirName);
      if (hit3) return hit3;
      const cleanDir = titleCaseIfLower(dirName);
      if (cleanDir && !NON_HUMAN.has(cleanDir.toLowerCase()) && !OPAQUE_ID_RE.test(cleanDir)) {
        return { key: normWords(cleanDir), name: cleanDir, avatarUrl: null };
      }
    }

    // 4. Skip unresolvable opaque IDs (CUIDs / UUIDs)
    const fallback = stripped || s;
    if (OPAQUE_ID_RE.test(fallback)) return null;
    if (NON_HUMAN.has(fallback.toLowerCase())) return null;

    const clean = titleCaseIfLower(fallback);
    if (!clean) return null;
    return { key: normWords(clean), name: clean, avatarUrl: null };
  };

  return { resolve };
}

function rawPeopleFromProps(props: Record<string, unknown> | undefined): string[] {
  if (!props) return [];
  const out: string[] = [];
  for (const field of ["author", "asked_by", "by", "speaker", "state_by", "state_speaker"]) {
    const v = str(props[field]);
    if (v) out.push(v);
  }
  return out;
}

function rawPeopleFromAuthor(author: Author | undefined): string[] {
  if (!author) return [];
  const out: string[] = [];
  if (author.kind === "person") {
    if (author.login) out.push(author.login);
    else if (author.name) out.push(author.name);
  }
  if (author.source?.asked) out.push(author.source.asked);
  return out;
}

class Tally {
  private map = new Map<string, Contributor>();

  /** Record one item's contributors (deduplicated per item so one card counts once per person). */
  addItem(raws: readonly unknown[], index: PersonIndex) {
    const seen = new Set<string>();
    for (const raw of raws) {
      const person = index.resolve(raw);
      if (!person || seen.has(person.key)) continue;
      seen.add(person.key);
      const cur = this.map.get(person.key);
      if (cur) {
        cur.count += 1;
        if (!cur.avatarUrl && person.avatarUrl) cur.avatarUrl = person.avatarUrl;
      } else {
        this.map.set(person.key, {
          key: person.key,
          name: person.name,
          avatarUrl: person.avatarUrl,
          count: 1,
        });
      }
    }
  }

  result(): Contributor[] {
    return [...this.map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }
}

function addBrainstormTree(tally: Tally, b: Brainstorms, rootId: string, index: PersonIndex, visited: Set<string>) {
  if (visited.has(rootId)) return;
  visited.add(rootId);
  const ask: Ask | undefined = b.asks[rootId];
  if (!ask) return;
  tally.addItem([...rawPeopleFromAuthor(ask.author), ask.dismissedBy], index);
  for (const oid of ask.options) {
    const opt = b.choices[oid];
    if (!opt) continue;
    tally.addItem([...rawPeopleFromAuthor(opt.author), opt.minimizedBy, opt.said?.speaker], index);
    for (const subAskId of opt.asks) addBrainstormTree(tally, b, subAskId, index, visited);
  }
  for (const subId of ask.subs) addBrainstormTree(tally, b, subId, index, visited);
}

function addCardJobs(tally: Tally, cardId: string, ctx: ContributorContext, index: PersonIndex) {
  const jobs = ctx.jobsByRef?.[cardId];
  if (!jobs) return;
  for (const j of jobs) {
    if (j.by) tally.addItem([j.by], index);
  }
}

function addCard(tally: Tally, card: Card | undefined, index: PersonIndex) {
  if (!card || card.pencil) return;
  tally.addItem(rawPeopleFromProps(card.props), index);
}

/** Contributors for a Milestone box: people involved in the features under that milestone
 *  (plus the milestone itself, its brainstorms, and linked jobs). Ordered by prevalence. */
export function milestoneContributors(
  plan: Plan,
  milestoneId: string,
  ctx: ContributorContext = {},
  personIndex?: PersonIndex,
): Contributor[] {
  const index = personIndex ?? buildPersonIndex(ctx.people, ctx.authorDir);
  const tally = new Tally();
  const visitedAsks = new Set<string>();

  const ms = plan.cards[milestoneId];
  if (!ms || ms.pencil) return [];
  addCard(tally, ms, index);
  addCardJobs(tally, milestoneId, ctx, index);

  const featureIds = (plan.kids[milestoneId] ?? []).filter((id) => {
    const c = plan.cards[id];
    return !!c && !c.pencil;
  });

  for (const fid of featureIds) {
    addCard(tally, plan.cards[fid], index);
    addCardJobs(tally, fid, ctx, index);
  }

  if (ctx.brainstorms) {
    for (const cid of [milestoneId, ...featureIds]) {
      for (const qid of ctx.brainstorms.byCard[cid] ?? []) {
        addBrainstormTree(tally, ctx.brainstorms, qid, index, visitedAsks);
      }
    }
  }

  return tally.result();
}

/** Contributors for an Initiative box: people involved across the entire initiative
 *  (the initiative, all its milestones & features, stories, requirements, brainstorms, and linked jobs).
 *  Ordered by prevalence (most contributions first). */
export function initiativeContributors(
  plan: Plan,
  goalId: string,
  ctx: ContributorContext = {},
  personIndex?: PersonIndex,
): Contributor[] {
  const index = personIndex ?? buildPersonIndex(ctx.people, ctx.authorDir);
  const tally = new Tally();
  const visitedAsks = new Set<string>();

  const goalCard = plan.cards[goalId];
  if (!goalCard || goalCard.pencil) return [];

  // Collect all live cards in the initiative subtree (goal + milestones + features)
  const cardIds: string[] = [];
  const walk = (id: string, depth: number) => {
    const c = plan.cards[id];
    if (!c || c.pencil || depth > 6) return;
    cardIds.push(id);
    for (const kid of plan.kids[id] ?? []) walk(kid, depth + 1);
  };
  walk(goalId, 0);

  for (const cid of cardIds) {
    addCard(tally, plan.cards[cid], index);
    addCardJobs(tally, cid, ctx, index);
  }

  // Stories & Requirements under this initiative
  if (ctx.why) {
    const storyIds = ctx.why.byGoal[goalId] ?? [];
    for (const sid of storyIds) {
      const story = ctx.why.stories[sid];
      if (!story) continue;
      tally.addItem(rawPeopleFromAuthor(story.author), index);
      for (const rid of story.requirements) {
        const req = ctx.why.requirements[rid];
        if (!req) continue;
        tally.addItem(rawPeopleFromAuthor(req.author), index);
      }
    }
  }

  // Brainstorms across the entire initiative
  if (ctx.brainstorms) {
    for (const qid of asksIn(plan, ctx.brainstorms, goalId)) {
      addBrainstormTree(tally, ctx.brainstorms, qid, index, visitedAsks);
    }
  }

  return tally.result();
}
