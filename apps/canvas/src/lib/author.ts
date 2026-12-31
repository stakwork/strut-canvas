// Who wrote a card, by name. Pure.
//
// The graph stamps a writer two ways:
//  - plan cards: created_by_kind (human | jamie | strut) and author (a person's actor id, or the agent).
//  - brainstorm cards: made_by (user | model), and for a person's words `by` (their actor id) and, when the
//    words were said by someone the text names (a call's speaker), `speaker`: whose words they are.

export interface Author {
  kind: "person" | "agent" | "unknown";
  /** A person's name as the stamp gives it. */
  login?: string;
  /** An agent's name: Jamie, Strut. */
  name?: string;
  /** Where Jamie added it from (`source`, `source_job`): none on a card written before sources were kept. */
  source?: Source;
}

/** Where a card Jamie added came from, and the job that wrote it (its page is the link back). */
export interface Source {
  kind: string;
  job: string;
  /** Who asked for it (`asked_by`): the person whose chat message led to it, or on a call the speaker. */
  asked?: string;
}

/** "from a call", "from the canvas chat", …: what the stamp `source` says, in words. */
export function sourceWords(kind: string): string {
  if (kind === "call") return "from a call";
  if (kind === "canvas") return "from the canvas chat";
  if (kind === "peel") return "from a chat in Peel";
  if (kind === "chat") return "from a chat with Jamie";
  if (kind.startsWith("app:")) {
    const parts = kind.slice(4).split("/").filter(Boolean);
    const name = parts.length > 1 && parts[parts.length - 1] === "app" ? parts[parts.length - 2] : parts[parts.length - 1];
    return `from the ${name ?? "other"} app`;
  }
  return "from a job";
}

/** A card's source, from its properties: nothing when it has none. */
export function sourceOf(p: Record<string, unknown> | undefined): Source | undefined {
  const kind = str(p?.["source"]);
  const job = str(p?.["source_job"]);
  const asked = str(p?.["asked_by"]);
  return kind && job ? { kind, job, ...(asked ? { asked } : {}) } : undefined;
}

const PEOPLE = new Set(["human", "person", "user"]);
const AGENTS: Record<string, string> = { jamie: "Jamie", model: "Jamie", agent: "Jamie", strut: "Strut" };
const ACTOR_HASH_RE = /-(?:[0-9a-f]{12,}|c[a-z0-9]{20,})$/i;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Strip trailing opaque actor hash suffixes (e.g. `tomsmith-fa66b19bc00d9a6ebb8b` → `tomsmith`). */
export function stripActorHash(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const stripped = trimmed.replace(ACTOR_HASH_RE, "").trim();
  return stripped || trimmed;
}

/** Resolve a raw actor id or name against `people/names`, falling back to a clean hash-free label. */
export function displayActor(raw: string | undefined, dir: Record<string, string> = {}): string | null {
  const s = str(raw);
  if (!s) return null;
  const resolved = str(dir[s]);
  if (resolved) return resolved;
  return stripActorHash(s) || null;
}

/** A person from a stamp: nothing when it only says "a person". */
export function parseActor(raw: unknown): { login?: string } {
  const s = str(raw);
  return !s || PEOPLE.has(s.toLowerCase()) ? {} : { login: s };
}

/** Who wrote a card, from its properties. */
export function authorOf(p: Record<string, unknown> | undefined): Author {
  const source = sourceOf(p);
  const a = writerOf(p);
  return source ? { ...a, source } : a;
}

function writerOf(p: Record<string, unknown> | undefined): Author {
  const props = p ?? {};
  const made = str(props["made_by"]).toLowerCase();
  const kind = str(props["created_by_kind"]).toLowerCase();
  // A brainstorm card: made_by says whose words they are, whoever wrote the card.
  if (made === "model") return { kind: "agent", name: "Jamie" };
  if (made && PEOPLE.has(made)) return { kind: "person", ...parseActor(str(props["speaker"]) || props["by"]) };
  if (PEOPLE.has(kind)) return { kind: "person", ...parseActor(props["author"]) };
  if (AGENTS[kind]) return { kind: "agent", name: AGENTS[kind] };
  const by = str(props["author"]).toLowerCase();
  if (AGENTS[by]) return { kind: "agent", name: AGENTS[by] };
  return { kind: "unknown" };
}

/** Unique actor ids across authors (person logins and `asked_by` stamps), sorted and capped for `people/names`. */
export function actorIdsOf(authors: Iterable<Author>, limit = 200): string[] {
  const hashed: string[] = [];
  const plain: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string | undefined) => {
    const s = str(raw);
    if (!s || s === "You" || PEOPLE.has(s.toLowerCase()) || seen.has(s)) return;
    seen.add(s);
    if (ACTOR_HASH_RE.test(s)) hashed.push(s);
    else plain.push(s);
  };
  for (const a of authors) {
    if (a.kind === "person") push(a.login);
    push(a.source?.asked);
  }
  hashed.sort();
  plain.sort();
  return [...hashed, ...plain].slice(0, Math.max(0, limit));
}

/** Map of actor id → resolved human display name (from `useNames` / `people/names`). */
export function directoryOf(_authors: Iterable<Author>, resolved?: Record<string, string>): Record<string, string> {
  if (!resolved) return {};
  const out: Record<string, string> = {};
  for (const [actor, name] of Object.entries(resolved)) {
    const clean = str(name);
    if (actor && clean) out[actor] = clean;
  }
  return out;
}

/** The name to show: resolved display name, clean fallback without raw actor hashes, or agent name. */
export function authorName(a: Author, dir: Record<string, string> = {}): string | null {
  if (a.kind === "agent") return a.name ?? "Jamie";
  if (a.kind === "person") {
    return displayActor(a.login, dir) ?? displayActor(a.name, dir) ?? "a person";
  }
  return null;
}

/** A person's picture: none (the initial is drawn). */
export function avatarOf(_a: Author, _dir: Record<string, string> = {}): string | null {
  return null;
}
