// Topics in the transcript: the canvas's own cards (initiatives, milestones, features) found in what people say, so a
// line's words can link to the card they are about. Pure: no model runs; a card is a topic when the line says its
// title (or a run of its distinctive words). Matching is on the line as the transcript SHOWS it (lingo applied). Phrase only: no single-word links.
import type { Role } from "./plan";

export interface Topic {
  id: string;
  title: string;
  role: Role;
}

/** A found mention: [start, end) in the line's shown text, and the topic it points at. */
export interface Mention {
  start: number;
  end: number;
  topic: Topic;
}

const STOP = new Set(
  "a an the and or of for to in on at by with from as is are be this that these those it its into over under about via per new add use using make made get set show our your their app page view data all any more not".split(" "),
);

/** "Calls" and "call", "planning" and "plans" meet: a light stem. */
export function stem(w: string): string {
  let s = w.toLowerCase();
  if (s.length > 5 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ed")) s = s.slice(0, -2);
  else if (s.length > 4 && s.endsWith("ies")) s = s.slice(0, -3) + "y";
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  return s;
}

/** Everyday verbs, status words and filler that name no particular thing: never a link on their own, and a run made
 *  only of them ("to build", "waiting", "in progress") links nothing. A title word like this only counts beside a distinctive one. */
const GENERIC = new Set(
  ("progress build built building waiting wait ready done doing todo blocked pending open closed active working work works need needs needed want wants have has had will would should could can may might must do does did go going went come take took give keep let put run running start started stop stopped finish finished ship shipped plan planned review reviewed test tested testing fix fixed check checked update updated change changed create created implement implemented improve support handle manage flow thing things stuff way ways part parts item items task tasks step steps idea ideas issue issues problem question questions decision decisions status state next last first second later soon now then here there still just also very really good great better best well like look looks see seen say said talk think know make makes feature features milestone milestones initiative initiatives card cards canvas project projects call calls people team user users system general main basic simple full real proper right left new old more less some many much most other another every each both few")
    .split(" "),
);
const wordsOf = (t: string) => [...t.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)].map((m) => ({ w: m[0], start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }));
const sig = (w: string) => w.length >= 3 && !STOP.has(w.toLowerCase());

/** A word that names something: significant, not generic. */
const distinctive = (w: string) => sig(w) && !GENERIC.has(w.toLowerCase()) && !GENERIC.has(stem(w));

interface Index {
  topic: Topic;
  /** The stems of its significant words, in order. */
  stems: string[];
  /** Every stem it has, for the quick test. */
  set: Set<string>;
  /** The stems of its distinctive (non-generic) words. */
  dist: Set<string>;
}

/** The topics as an index, once per plan: a stem used by several titles is common and links nothing on its own. */
export function indexTopics(topics: readonly Topic[]) {
  const idx: Index[] = [];
  const freq = new Map<string, number>();
  for (const t of topics) {
    const stems = wordsOf(t.title).filter((x) => sig(x.w)).map((x) => stem(x.w));
    if (!stems.length) continue;
    const set = new Set(stems);
    const dist = new Set(wordsOf(t.title).filter((x) => distinctive(x.w)).map((x) => stem(x.w)));
    if (!dist.size) continue; // a title of only generic words ("To build", "Waiting") is never a link
    idx.push({ topic: t, stems, set, dist });
    for (const s of set) freq.set(s, (freq.get(s) ?? 0) + 1);
  }
  return { idx, freq };
}
export type TopicIndex = ReturnType<typeof indexTopics>;

/** Only these are ignored inside a phrase ("the", "of"…): everything else must match, in order, with nothing between. */
const TINY = new Set("a an the of to in on for and or at by".split(" "));

/** What a speaker calls a card's type, by its role: "the milestone ask from anywhere". */
const CUES: Record<Role, Set<string>> = {
  goal: new Set(["initiative", "goal", "epic"]),
  group: new Set(["milestone", "phase"]),
  work: new Set(["feature", "story", "task"]),
};

/** The topics a line mentions. Never a single word: a mention is a run of two or more consecutive words (ignoring
 *  only tiny stopwords) that is also a contiguous run of a card's title, holding a distinctive word. Naming the card's
 *  type next to the run ("milestone ask from anywhere") makes it a surer match, and is the only way a card whose
 *  title is one distinctive word ("Payments") links. The longest run wins an overlap. */
export function findMentions(text: string, ix: TopicIndex): Mention[] {
  if (!ix.idx.length) return [];
  const ws = wordsOf(text)
    .filter((x) => !TINY.has(x.w.toLowerCase()))
    .map((x) => ({ ...x, st: stem(x.w), lw: x.w.toLowerCase() }));
  const found: Array<Mention & { score: number }> = [];
  const cueNear = (role: Role, from: number, to: number) => {
    for (let k = Math.max(0, from - 3); k < Math.min(ws.length, to + 4); k++) {
      if (k >= from && k <= to) continue;
      if (CUES[role].has(ws[k]!.lw) || CUES[role].has(ws[k]!.lw.replace(/s$/, ""))) return true;
    }
    return false;
  };
  for (const e of ix.idx) {
    const tw = wordsOf(e.topic.title).filter((x) => !TINY.has(x.w.toLowerCase())).map((x) => ({ w: x.w, st: stem(x.w) }));
    if (!tw.length) continue;
    for (let i = 0; i < ws.length; i++) {
      for (let j = 0; j < tw.length; j++) {
        if (ws[i]!.st !== tw[j]!.st) continue;
        if (i > 0 && j > 0 && ws[i - 1]!.st === tw[j - 1]!.st) continue; // not the start of the run
        let n = 0;
        while (i + n < ws.length && j + n < tw.length && ws[i + n]!.st === tw[j + n]!.st) n++;
        let hasDist = false;
        for (let k = 0; k < n; k++) if (distinctive(ws[i + k]!.w)) hasDist = true;
        if (!hasDist) continue;
        const cue = cueNear(e.topic.role, i, i + n - 1);
        const whole = n === tw.length;
        if (n < 2 && !(cue && whole && tw.length === 1 && ws[i]!.w.length >= 4)) continue;
        found.push({ start: ws[i]!.start, end: ws[i + n - 1]!.end, topic: e.topic, score: n * 100 + (whole ? 50 : 0) + (cue ? 40 : 0) });
      }
    }
  }
  found.sort((a, b) => b.score - a.score || a.start - b.start);
  const taken: Array<[number, number]> = [];
  const out: Mention[] = [];
  for (const f of found) {
    if (taken.some(([s, e]) => f.start < e && f.end > s)) continue;
    taken.push([f.start, f.end]);
    out.push({ start: f.start, end: f.end, topic: f.topic });
  }
  return out.sort((a, b) => a.start - b.start);
}
