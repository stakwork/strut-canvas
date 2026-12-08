// The Calls page, the pure part: a recorded call as `stadeum/canvas/calls`
// lists it (who spoke, from when to when, its summary once one is written)
// and what its row and its sheet say of it.

export interface Person {
  name: string;
  identity?: string;
}

/** An action item handed to Jamie (steps/call-started.ts): when, by whom, and the conversation when it was the viewer. */
export interface Started {
  at: string;
  name?: string;
  session?: string;
}

/** One person's action items: the viewer's own (`mine`), and the ones handed to Jamie by item. */
export interface Actions {
  who: string;
  items: string[];
  mine?: true;
  started?: Record<string, Started>;
}

/** A call's summary, as the summarize workflow kept it (steps/call-summary.ts). */
export interface Summary {
  title: string;
  discussed: string[];
  decided: string[];
  actions: Actions[];
  open: string[];
}

export interface Recording {
  job: string;
  title: string;
  /** When it started (its first line, else when its job was made), epoch ms; 0 when unknown. */
  at: number;
  /** Its last line, epoch ms; 0 when unknown. */
  endedAt: number;
  /** A scribe turn is running now. */
  busy: boolean;
  /** The recording stopped. */
  done: boolean;
  lines: number | null;
  people: Person[];
  summary: Summary | null;
  /** What the call's upkeep pass did (upkeep.json): cards merged into the card they repeat, jobs put on features. */
  upkeep: { merged: number; linked: number } | null;
}

const time = (v: unknown): number => {
  const t = typeof v === "string" && v ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : 0;
};
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter(Boolean) : []);

function toSummary(v: unknown): Summary | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Record<string, unknown>;
  const title = text(s["title"]);
  if (!title) return null;
  const actions = (Array.isArray(s["actions"]) ? s["actions"] : []).flatMap((a): Actions[] => {
    const g = (a ?? {}) as { who?: unknown; items?: unknown; mine?: unknown; started?: unknown };
    const who = text(g.who);
    const items = texts(g.items);
    if (!who || !items.length) return [];
    const started = Object.fromEntries(
      Object.entries(g.started && typeof g.started === "object" ? (g.started as Record<string, unknown>) : {}).flatMap(([item, v]) => {
        const r = (v ?? {}) as Record<string, unknown>;
        const at = text(r["at"]);
        if (!items.includes(item) || !at) return [];
        const name = text(r["name"]);
        const session = text(r["session"]);
        return [[item, { at, ...(name ? { name } : {}), ...(session ? { session } : {}) }]];
      }),
    );
    return [{ who, items, ...(g.mine === true ? { mine: true as const } : {}), ...(Object.keys(started).length ? { started } : {}) }];
  });
  return { title, discussed: texts(s["discussed"]), decided: texts(s["decided"]), actions, open: texts(s["open"]) };
}

/** One call of the step's answer, or null when it is not a recorded call. A call with no word on whether it stopped
 *  (recorded before the facts were kept) is over unless a scribe turn is running. */
export function toRecording(raw: unknown): Recording | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const job = text(r["job"]);
  if (!job.startsWith("call-")) return null;
  const busy = !!r["busy"];
  const summary = toSummary(r["summary"]);
  const people = (Array.isArray(r["people"]) ? r["people"] : []).flatMap((p) => {
    const name = text((p as Person | null)?.name);
    const identity = text((p as Person | null)?.identity);
    return name ? [{ name, ...(identity ? { identity } : {}) }] : [];
  });
  return {
    job,
    // Its summary's title once it has one. Until then "The call", never the job's date stamp: the list says when it was.
    title: summary?.title || "The call",
    at: time(r["startedAt"]) || time(r["createdAt"]) || time(r["usedAt"]),
    endedAt: time(r["endedAt"]),
    busy,
    done: typeof r["done"] === "boolean" ? r["done"] : !busy,
    lines: typeof r["lines"] === "number" ? r["lines"] : null,
    people,
    summary,
    upkeep: upkeepOf(r["upkeep"]),
  };
}

function upkeepOf(v: unknown): { merged: number; linked: number } | null {
  if (!v || typeof v !== "object") return null;
  const u = v as Record<string, unknown>;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.floor(x) : 0);
  return { merged: n(u["merged"]), linked: n(u["linked"]) };
}

/** A call's upkeep pass in one line: "2 cards merged · 1 job linked"; "" when it did nothing or has not run. */
export function upkeepLine(u: { merged: number; linked: number } | null): string {
  if (!u || (!u.merged && !u.linked)) return "";
  const parts = [u.merged ? `${u.merged} card${u.merged === 1 ? "" : "s"} merged` : "", u.linked ? `${u.linked} job${u.linked === 1 ? "" : "s"} linked` : ""].filter(Boolean);
  return parts.join(" · ");
}

/** The step's answer as the page lists it: recorded calls only, newest first. */
export function toRecordings(calls: readonly unknown[] | undefined): Recording[] {
  return (calls ?? []).flatMap((c) => toRecording(c) ?? []).sort((a, b) => b.at - a.at);
}

/** How long a call ran: "under a minute", "12 min", "1 h 5 min"; "" when either end is unknown. */
export function lengthOf(c: Pick<Recording, "at" | "endedAt">): string {
  if (!c.at || !c.endedAt || c.endedAt < c.at) return "";
  const minutes = Math.round((c.endedAt - c.at) / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""}`;
}

/** "Ada Lovelace" → "Ada". */
export const firstName = (name: string): string => name.trim().split(/[\s._]+/)[0] || name.trim();

/** Who spoke, in a row's one line: "Ada, Ben and 2 more". */
export function namesOf(people: readonly Person[], most = 3): string {
  const names = [...new Set(people.map((p) => firstName(p.name)).filter(Boolean))];
  if (names.length <= most) return names.join(", ");
  return `${names.slice(0, most).join(", ")} and ${names.length - most} more`;
}

/** The lists of a summary that have something to say, in the order the sheet shows them. Action items are apart:
 *  they are by person. */
export function sectionsOf(s: Summary): { key: "discussed" | "decided" | "open"; title: string; points: string[] }[] {
  const all = [
    { key: "discussed" as const, title: "Discussed", points: s.discussed },
    { key: "decided" as const, title: "Decided", points: s.decided },
    { key: "open" as const, title: "Open questions", points: s.open },
  ];
  return all.filter((x) => x.points.length);
}

/** A call still worth asking the server about again: it is recording, or it stopped in the last few minutes and its
 *  summary is on its way. */
export function unsettled(c: Recording, now: number, graceMs = 5 * 60_000): boolean {
  if (!c.done) return true;
  return !c.summary && !!c.endedAt && now - c.endedAt < graceMs;
}

/** One of the viewer's own action items that nobody has handed to Jamie yet. */
export interface Next {
  call: Recording;
  who: string;
  item: string;
}

/** For you: the viewer's own action items from the calls of the last `days`, not yet handed to Jamie, newest call first. */
export function forYou(calls: readonly Recording[], now: number, days = 14): Next[] {
  const since = now - days * 24 * 60 * 60_000;
  return [...calls]
    .filter((c) => c.summary && (!c.at || c.at >= since))
    .sort((a, b) => b.at - a.at)
    .flatMap((call) => call.summary!.actions.filter((a) => a.mine).flatMap((a) => a.items.filter((item) => !a.started?.[item]).map((item) => ({ call, who: a.who, item }))));
}

/** A card written from a call (lib/transcript.ts `CallRef`), as much as the message needs. */
export interface CallCard {
  id: string;
  job: string;
  title: string;
}

const SMALL = new Set(["about", "after", "again", "before", "from", "have", "into", "make", "more", "that", "them", "then", "they", "this", "what", "when", "with", "will", "your"]);
const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !SMALL.has(w)));

/** The cards the call wrote that an item names: ones sharing a word with it, at most `most`. */
export function cardsFor(item: string, job: string, cards: readonly CallCard[], most = 5): CallCard[] {
  const said = words(item);
  const seen = new Set<string>();
  return cards
    .filter((c) => c.job === job && c.title && !seen.has(c.id) && seen.add(c.id) && [...words(c.title)].some((w) => said.has(w)))
    .slice(0, most);
}

/** What Ask Jamie sends, as the viewer: the item, and what Jamie needs of the call to decide whether it is a job. */
export function askText(call: Pick<Recording, "job" | "title" | "at" | "summary">, item: string, cards: readonly CallCard[] = []): string {
  const day = call.at ? ` (${new Date(call.at).toISOString().slice(0, 10)})` : "";
  const decided = call.summary?.decided ?? [];
  return [
    `From our call "${call.title}"${day}, I took this on: ${item}`,
    decided.length ? `What the call decided:\n${decided.map((d) => `- ${d}`).join("\n")}` : "",
    cards.length ? `Cards from the call it may be about: ${cards.map((c) => `${c.title} (\`${c.id}\`)`).join(", ")}` : "",
    `The call is the job ${call.job}: its transcript and summary are among its files.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
