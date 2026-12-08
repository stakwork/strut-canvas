// What the call steps share about a call's action items: the ones handed to Jamie (started.json, written by
// call-started, read by calls), and who an item is for.

/** The file beside a call's summary that holds the action items handed to Jamie. */
export const STARTED_FILE = "started.json";

const one = (v: unknown): string => String(v ?? "").replace(/\s+/g, " ").trim();
/** Two names or items are the same thing said with other case or spacing. */
export const same = (a: string, b: string): boolean => one(a).toLowerCase() === one(b).toLowerCase();
/** "Ada Lovelace" → "ada": how a summary names a person (`who` is a first name). */
export const firstOf = (name: string): string => (one(name).split(/[\s._]+/)[0] ?? "").toLowerCase();

/** One action item handed over: whose it was on the call, what it says, and the conversation it went to. */
export interface StartedItem {
  who: string;
  item: string;
  session: string;
  /** The person who handed it over (an actor). */
  by: string;
  /** Their name then, when one was kept. */
  name?: string;
  at: string;
}

/** The items handed over so far, as started.json keeps them. */
export const startedItems = (v: Record<string, unknown> | null): StartedItem[] =>
  (Array.isArray(v?.["items"]) ? (v["items"] as unknown[]) : []).flatMap((x) => {
    const s = (x ?? {}) as Record<string, unknown>;
    const who = one(s["who"]);
    const item = one(s["item"]);
    const session = one(s["session"]);
    const by = one(s["by"]);
    const at = one(s["at"]);
    if (!who || !item || !session || !by || !at) return [];
    const name = one(s["name"]);
    return [{ who, item, session, by, ...(name ? { name } : {}), at }];
  });
