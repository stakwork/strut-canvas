/**
 * The Requirements card of an initiative (strut's artifact kind `prd`, plans/requirements-card.md): read off the
 * canvas with no model, and the answers its Go sends applied as the person's own acts.
 *
 *   title ← the initiative's name · why ← its brief · requirements ← its stories' requirements, story by story, oldest
 *   first, each with its status and who wrote it · decisions ← the brainstorm questions about the initiative with two
 *   or more options (the recommended one `suggested`, a chosen one `chosen`, effects as pros and cons, strongest first,
 *   one-way reversibility as "hard to change later") · questions ← one with a single option (or a single one of
 *   Jamie's beside the person's answers): a box holding that option, the chosen one its answer · canvas ← the ref of
 *   every id, and the link that opens the initiative on the canvas.
 *
 * A `[prd] Go on "…" (prd vN):` block in the prompt answers the card this job last wrote (`prd.json` in its
 * directory): each line is applied as the person's own act on the canvas, quoting that line word for word — keep and
 * drop set a requirement's status; add writes the person's requirement under the story the agent picked (`add_under`);
 * dN chooses that option; qN chooses the default, or the person's own answer as a new option. Every line is checked
 * before anything is written; one that does not hold refuses the whole Go.
 *
 * The card's contract is #1190's `kit/src/folds/prd.ts` in stakwork/strut, copied here (parsePrd) until the kit
 * ships it to packages.
 */
import { z, defineStep, jobRoot, shellCapability } from "strut";
import { ABOUT, HAS_BRIEF, HAS_REQUIREMENT, HAS_STORY, INITIATIVE, QUESTION, REQUIREMENT, actorOf, call, clip, getNode, linkedLive, live, norm, type Node } from "./_canvas.js";
import { addByPerson, choose, unchoose } from "./_brainstorm.js";

const WHO = "stadeum/canvas/prd";
const FILE = "prd.json";
const APP = "stadeum/canvas/canvas";

// ── the contract (#1190: kit/src/folds/prd.ts, copied as it is) ──────────────────────────────────────────────────
const STATUSES = ["proposed", "accepted", "dropped"] as const;
export type PrdStatus = (typeof STATUSES)[number];

/** Options a decision offers, at least and at most. */
export const PRD_OPTIONS = { min: 2, max: 4 } as const;
/** Pros, and cons, an option lists at most. */
export const PRD_POINTS_MAX = 2;
/** Decisions not yet settled (no `chosen`) a card puts to the person at most. */
export const PRD_OPEN_DECISIONS_MAX = 5;

export interface PrdRequirement {
  id: string;
  text: string;
  status: PrdStatus;
  /** Who wrote it: `person` or `agent`. */
  by?: string;
  /** The story it belongs to (the canvas's; not drawn). */
  story?: string;
}

export interface PrdOption {
  id: string;
  text: string;
  /** A word or two for the closed card's line; `text` when absent. */
  short?: string;
  pros: string[];
  cons: string[];
  /** The requirements it meets (the canvas's; not drawn). */
  meets?: string[];
}

export interface PrdDecision {
  id: string;
  question: string;
  /** False: hard to change later. */
  reversible: boolean;
  options: PrdOption[];
  /** The option already picked. */
  suggested: string;
  /** What Go sent, once it has. */
  chosen: string | null;
}

export interface PrdQuestion {
  id: string;
  text: string;
  type: "number" | "text";
  /** What the box already holds. */
  default: string;
  unit?: string;
  /** What Go sent, once it has. */
  answer: string | null;
}

export interface Prd {
  v: 1;
  title: string;
  why: string;
  /** Most important first: the order is the priority. */
  requirements: PrdRequirement[];
  decisions: PrdDecision[];
  questions: PrdQuestion[];
  /** Left out for now. */
  out: string[];
  /** Only on a card that lives on the canvas: the ref of each part. */
  canvas?: { initiative: string; refs: Record<string, string> };
}

export type PrdParse = { ok: true; prd: Prd } | { ok: false; problems: string[] };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const said = (v: unknown) => JSON.stringify(v) ?? String(v);

/**
 * A `prd.json` — its text, or the value read from it — checked against the
 * contract: `v` 1, a title and a why; each requirement's `status` proposed,
 * accepted or dropped; each decision with 2–4 options, each option at most
 * two pros and two cons, a `suggested` (and a `chosen`, once there is one)
 * naming one of them; each question with a `default`, `type` number or text
 * (text when absent); at most 5 decisions still open; every id unique;
 * `canvas`, when there, naming its initiative. Every problem is named, with
 * where it is.
 */
export function parsePrd(value: unknown): PrdParse {
  let v = value;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch (err) {
      return { ok: false, problems: [`not JSON: ${err instanceof Error ? err.message : String(err)}`] };
    }
  }
  if (!isRecord(v)) return { ok: false, problems: ["not an object"] };
  const problems: string[] = [];
  const ids = new Set<string>();
  const text = (x: unknown, at: string): string => {
    if (typeof x === "string" && x.trim()) return x;
    problems.push(`${at}: ${x === undefined ? "missing" : `${said(x)} is not text`}`);
    return "";
  };
  const optionalText = (x: unknown, at: string): string | undefined => (x === undefined || x === null ? undefined : text(x, at));
  const id = (x: unknown, at: string, seen = ids): string => {
    const s = text(x, at);
    if (s && seen.has(s)) problems.push(`${at}: "${s}" is used twice`);
    if (s) seen.add(s);
    return s;
  };
  const list = (x: unknown, at: string, required: boolean): unknown[] => {
    if (Array.isArray(x)) return x;
    if (x !== undefined || required) problems.push(`${at}: ${x === undefined ? "missing" : "not a list"}`);
    return [];
  };
  const texts = (x: unknown, at: string): string[] => list(x, at, false).map((t, i) => text(t, `${at}[${i}]`));
  const objects = (x: unknown, at: string, required: boolean) =>
    list(x, at, required).flatMap((o, i) => {
      if (isRecord(o)) return [{ o, at: `${at}[${i}]` }];
      problems.push(`${at}[${i}]: not an object`);
      return [];
    });

  if (v["v"] !== 1) problems.push(`v: ${v["v"] === undefined ? "missing" : `${said(v["v"])}`}, expected 1`);
  const title = text(v["title"], "title");
  const why = text(v["why"], "why");

  const requirements = objects(v["requirements"], "requirements", true).map(({ o, at }): PrdRequirement => {
    const status = o["status"];
    if (!STATUSES.includes(status as PrdStatus)) problems.push(`${at}.status: ${said(status)} is not ${STATUSES.slice(0, -1).join(", ")} or ${STATUSES.at(-1)}`);
    const by = optionalText(o["by"], `${at}.by`);
    const story = optionalText(o["story"], `${at}.story`);
    return { id: id(o["id"], `${at}.id`), text: text(o["text"], `${at}.text`), status: status as PrdStatus, ...(by ? { by } : {}), ...(story ? { story } : {}) };
  });

  const decisions = objects(v["decisions"], "decisions", false).map(({ o, at }): PrdDecision => {
    const own = new Set<string>();
    const options = objects(o["options"], `${at}.options`, true).map(({ o: p, at: pat }): PrdOption => {
      const pros = texts(p["pros"], `${pat}.pros`);
      const cons = texts(p["cons"], `${pat}.cons`);
      if (pros.length > PRD_POINTS_MAX) problems.push(`${pat}.pros: ${pros.length}, at most ${PRD_POINTS_MAX}`);
      if (cons.length > PRD_POINTS_MAX) problems.push(`${pat}.cons: ${cons.length}, at most ${PRD_POINTS_MAX}`);
      const short = optionalText(p["short"], `${pat}.short`);
      const meets = p["meets"] === undefined ? undefined : texts(p["meets"], `${pat}.meets`);
      return { id: id(p["id"], `${pat}.id`, own), text: text(p["text"], `${pat}.text`), ...(short ? { short } : {}), pros, cons, ...(meets ? { meets } : {}) };
    });
    if (Array.isArray(o["options"]) && (options.length < PRD_OPTIONS.min || options.length > PRD_OPTIONS.max)) {
      problems.push(`${at}.options: ${options.length}, expected ${PRD_OPTIONS.min} to ${PRD_OPTIONS.max}`);
    }
    const names = (x: unknown, field: string) => {
      if (typeof x !== "string" || !own.has(x)) problems.push(`${at}.${field}: ${x === undefined ? "missing" : `${said(x)} names none of its options`}`);
    };
    names(o["suggested"], "suggested");
    const chosen = o["chosen"] === undefined || o["chosen"] === null ? null : o["chosen"];
    if (chosen !== null) names(chosen, "chosen");
    const reversible = o["reversible"];
    if (reversible !== undefined && typeof reversible !== "boolean") problems.push(`${at}.reversible: ${said(reversible)} is not true or false`);
    return {
      id: id(o["id"], `${at}.id`),
      question: text(o["question"], `${at}.question`),
      reversible: reversible !== false,
      options,
      suggested: String(o["suggested"] ?? ""),
      chosen: chosen === null ? null : String(chosen),
    };
  });
  const open = decisions.filter((d) => d.chosen === null).length;
  if (open > PRD_OPEN_DECISIONS_MAX) problems.push(`decisions: ${open} open, at most ${PRD_OPEN_DECISIONS_MAX}`);

  const questions = objects(v["questions"], "questions", false).map(({ o, at }): PrdQuestion => {
    const type = o["type"] ?? "text";
    if (type !== "number" && type !== "text") problems.push(`${at}.type: ${said(type)} is not number or text`);
    const value = (x: unknown, field: string, required: boolean): string | null => {
      if (x === undefined || x === null) {
        if (required) problems.push(`${at}.${field}: missing`);
        return null;
      }
      if (typeof x !== "string" && typeof x !== "number") {
        problems.push(`${at}.${field}: ${said(x)} is not a value`);
        return null;
      }
      const s = String(x);
      if (type === "number" && (!s.trim() || !Number.isFinite(Number(s)))) problems.push(`${at}.${field}: ${said(x)} is not a number`);
      return s;
    };
    const unit = optionalText(o["unit"], `${at}.unit`);
    return {
      id: id(o["id"], `${at}.id`),
      text: text(o["text"], `${at}.text`),
      type: type === "number" ? "number" : "text",
      default: value(o["default"], "default", true) ?? "",
      ...(unit ? { unit } : {}),
      answer: value(o["answer"], "answer", false),
    };
  });

  const out = texts(v["out"], "out");

  let canvas: Prd["canvas"];
  if (v["canvas"] !== undefined && v["canvas"] !== null) {
    const c = v["canvas"];
    if (!isRecord(c)) problems.push("canvas: not an object");
    else {
      const refs: Record<string, string> = {};
      if (c["refs"] !== undefined && !isRecord(c["refs"])) problems.push("canvas.refs: not an object");
      for (const [k, r] of Object.entries(isRecord(c["refs"]) ? c["refs"] : {})) refs[k] = text(r, `canvas.refs.${k}`);
      canvas = { initiative: text(c["initiative"], "canvas.initiative"), refs };
    }
  }

  if (problems.length) return { ok: false, problems };
  return { ok: true, prd: { v: 1, title, why, requirements, decisions, questions, out, ...(canvas ? { canvas } : {}) } };
}

// ── reading the card off the canvas ─────────────────────────────────────────────────────────────────────────────
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const textOf = (n: Node) => str(n.properties["text"]) || str(n.properties["name"]) || str(n.name);
const PEOPLE = new Set(["human", "person", "user"]);
/** Who wrote a plan card, as the canvas draws it: a person, or an agent. */
const byOf = (n: Node) => {
  const k = str(n.properties["created_by_kind"]).toLowerCase();
  return PEOPLE.has(k) ? "person" : k ? "agent" : undefined;
};
/**
 * Cards of one type oldest first, as the canvas lists stories and requirements: graph/find orders them by when they
 * were written (a single read's properties do not carry it).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function oldestFirst(ctx: any, type: string, nodes: Node[]): Promise<Node[]> {
  if (nodes.length < 2) return nodes;
  const rank = new Map<string, number>();
  const refs = nodes.map((n) => n.ref_id);
  for (let i = 0; i < refs.length; i += 500) {
    const page = await call(ctx, "graph/find", { node_type: type, where: { ref_id: { in: refs.slice(i, i + 500) } }, orderBy: "created_at", limit: 500 }, WHO);
    for (const n of (page?.nodes ?? []) as Array<{ ref_id: string; properties?: Record<string, unknown> }>) rank.set(n.ref_id, Number(n.properties?.["created_at"] ?? n.properties?.["date_added_to_graph"]) || rank.size);
  }
  return [...nodes].sort((a, b) => (rank.get(a.ref_id) ?? Infinity) - (rank.get(b.ref_id) ?? Infinity) || a.ref_id.localeCompare(b.ref_id));
}
const isNum = (s: string | null) => s !== null && s.trim() !== "" && Number.isFinite(Number(s));
const LETTERS = "abcd";

interface TreeOption {
  ref_id: string;
  kind: string;
  parent: string | null;
  text: string | null;
  made_by: string | null;
  state: string | null;
  recommended: boolean;
  minimized?: boolean;
  effects: Array<{ name: string | null; description: string | null; score: number | null; requirement: string | null }>;
}
/** A ref on the card, and what it is on the canvas now. */
type Kind = { kind: "requirement"; story: string; node: Node } | { kind: "root"; options: string[] } | { kind: "option"; question: string; text: string; state: string | null };

interface Built {
  prd: Prd & { canvas: { initiative: string; refs: Record<string, string>; link: string } };
  initiative: Node;
  stories: Node[];
  /** Every ref the card or a Go may name: requirements, root questions, every live option under them. */
  kinds: Map<string, Kind>;
  notes: string[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function buildCard(ctx: any, initRef: string): Promise<Built> {
  const init = await getNode(ctx, initRef, WHO);
  if (!init) throw new Error(`${WHO}: ${initRef} is not in the graph. Pass an initiative, or any card in one.`);
  if (init.node_type !== INITIATIVE) throw new Error(`${WHO}: ${initRef} is a ${init.node_type}, not an initiative`);
  if (!live(init.properties)) throw new Error(`${WHO}: the initiative "${init.name}" (${initRef}) was removed from the canvas`);
  const title = str(init.properties["name"]) || str(init.name);
  const [briefs, stories, roots] = await Promise.all([
    linkedLive(ctx, initRef, HAS_BRIEF, "forward", { who: WHO }),
    linkedLive(ctx, initRef, HAS_STORY, "forward", { who: WHO }),
    linkedLive(ctx, initRef, ABOUT, "reverse", { types: [QUESTION], who: WHO }),
  ]);
  const why = (await oldestFirst(ctx, "Brief", briefs)).map(textOf).find(Boolean);
  if (!why) throw new Error(`${WHO}: "${title}" has no brief yet, so it has no card: a card starts with the why. Write its brief first, in the person's words. Nothing was written.`);
  stories.splice(0, stories.length, ...(await oldestFirst(ctx, "UserStory", stories)));
  const linkedReqs = await Promise.all(stories.map((s) => linkedLive(ctx, s.ref_id, HAS_REQUIREMENT, "forward", { types: [REQUIREMENT], who: WHO })));
  const reqOrder = new Map((await oldestFirst(ctx, REQUIREMENT, linkedReqs.flat())).map((r, i) => [r.ref_id, i]));
  const reqsOf = linkedReqs.map((list) => [...list].sort((a, b) => reqOrder.get(a.ref_id)! - reqOrder.get(b.ref_id)!));

  const refs: Record<string, string> = {};
  const kinds = new Map<string, Kind>();
  const notes: string[] = [];
  const idOfReq = new Map<string, string>();
  const requirements: PrdRequirement[] = [];
  stories.forEach((s, i) => {
    for (const r of reqsOf[i]!) {
      const id = `r${requirements.length + 1}`;
      const st = str(r.properties["status"]).toLowerCase();
      const by = byOf(r);
      requirements.push({ id, text: textOf(r), status: st === "accepted" || st === "dropped" ? st : "proposed", ...(by ? { by } : {}), story: textOf(s) });
      refs[id] = r.ref_id;
      idOfReq.set(r.ref_id, id);
      kinds.set(r.ref_id, { kind: "requirement", story: s.ref_id, node: r });
    }
  });

  type Draft = { q: Node; opts: TreeOption[]; chosen: TreeOption | null };
  const drafts: Draft[] = [];
  for (const q of await oldestFirst(ctx, QUESTION, roots)) {
    const tree = await call(ctx, "stadeum/canvas/tree", { root: q.ref_id }, WHO);
    const all = ((tree?.nodes ?? []) as TreeOption[]).filter((n) => n.kind === "option" && n.parent === q.ref_id);
    kinds.set(q.ref_id, { kind: "root", options: all.map((o) => o.ref_id) });
    for (const o of all) kinds.set(o.ref_id, { kind: "option", question: q.ref_id, text: String(o.text ?? "").trim(), state: o.state });
    const opts = all.filter((o) => o.state !== "rejected" && !o.minimized && String(o.text ?? "").trim());
    if (!opts.length) {
      notes.push(`Left out "${clip(textOf(q), 60)}": it has no options yet.`);
      continue;
    }
    drafts.push({ q, opts, chosen: opts.find((o) => o.state === "chosen") ?? null });
  }

  const decisions: PrdDecision[] = [];
  const questions: PrdQuestion[] = [];
  let open = 0;
  for (const { q, opts, chosen } of drafts) {
    const asked = textOf(q);
    const jamie = opts.filter((o) => o.made_by !== "user");
    // A value to fill in: one option (the default), or one of Jamie's beside the answers the person wrote.
    if (opts.length === 1 || jamie.length === 1) {
      const def = jamie.length === 1 ? jamie[0]! : opts[0]!;
      const answer = chosen ? String(chosen.text).trim() : null;
      const dflt = String(def.text).trim();
      const id = `q${questions.length + 1}`;
      questions.push({ id, text: asked, type: isNum(dflt) && (answer === null || isNum(answer)) ? "number" : "text", default: dflt, answer });
      refs[id] = q.ref_id;
      refs[`${id}.default`] = def.ref_id;
      if (chosen && chosen.ref_id !== def.ref_id) refs[`${id}.answer`] = chosen.ref_id;
      continue;
    }
    if (!chosen && open >= PRD_OPEN_DECISIONS_MAX) {
      notes.push(`Left out "${clip(asked, 60)}": a card puts at most ${PRD_OPEN_DECISIONS_MAX} open decisions to the person; it is on the canvas.`);
      continue;
    }
    if (!chosen) open++;
    const rec = opts.find((o) => o.recommended) ?? null;
    let shown = opts;
    if (opts.length > PRD_OPTIONS.max) {
      const first = [chosen, rec].filter((o): o is TreeOption => !!o);
      const keep = new Set([...first, ...opts.filter((o) => !first.includes(o))].slice(0, PRD_OPTIONS.max).map((o) => o.ref_id));
      shown = opts.filter((o) => keep.has(o.ref_id));
      notes.push(`"${clip(asked, 60)}" has ${opts.length} options; the card shows ${PRD_OPTIONS.max} (the chosen and recommended ones first), and the rest are on the canvas.`);
    }
    const id = `d${decisions.length + 1}`;
    const idOf = (o: TreeOption) => LETTERS[shown.indexOf(o)]!;
    const points = (o: TreeOption, sign: 1 | -1) =>
      o.effects
        .filter((e) => typeof e.score === "number" && e.score * sign > 0 && (str(e.name) || str(e.description)))
        .sort((a, b) => (b.score! - a.score!) * sign)
        .slice(0, PRD_POINTS_MAX)
        .map((e) => str(e.name) || str(e.description));
    const options: PrdOption[] = shown.map((o) => {
      const meets = [...new Set(o.effects.filter((e) => (e.score ?? 0) > 0 && e.requirement && idOfReq.has(e.requirement)).map((e) => idOfReq.get(e.requirement!)!))];
      return { id: idOf(o), text: String(o.text).trim(), pros: points(o, 1), cons: points(o, -1), ...(meets.length ? { meets } : {}) };
    });
    decisions.push({
      id,
      question: asked,
      reversible: str(q.properties["reversibility"]) !== "one_way",
      options,
      suggested: idOf(rec && shown.includes(rec) ? rec : chosen ?? shown[0]!),
      chosen: chosen ? idOf(chosen) : null,
    });
    refs[id] = q.ref_id;
    shown.forEach((o) => (refs[`${id}.${idOf(o)}`] = o.ref_id));
  }

  const link = `?app=${APP}&input=${encodeURIComponent(`focus=${initRef}`)}`;
  const prd = { v: 1 as const, title, why, requirements, decisions, questions, out: [] as string[], canvas: { initiative: initRef, refs, link } };
  const held = parsePrd(prd);
  if (!held.ok) throw new Error(`${WHO}: the card read off "${title}" breaks the Requirements card's rules (${held.problems.join("; ")}). Nothing was written.`);
  return { prd, initiative: init, stories, kinds, notes };
}

// ── a Go: the answers the card sent, as the job's next prompt ───────────────────────────────────────────────────
const JSTR = String.raw`"(?:[^"\\]|\\.)*"`;
const HEAD = new RegExp(String.raw`^\[prd\] Go on (${JSTR}) \(prd v(\d+)\):$`);
const KEEP = /^- (keep|drop): (.+)$/;
const ADD = new RegExp(String.raw`^- add: (${JSTR})$`);
const DECIDE = new RegExp(String.raw`^- ([A-Za-z0-9_-]+) (${JSTR}): ([A-Za-z0-9_-]+) (${JSTR})$`);
const VALUE = new RegExp(String.raw`^- ([A-Za-z0-9_-]+) (${JSTR}): (${JSTR})(?: (.+))?$`);
const unq = (s: string) => JSON.parse(s) as string;

interface Go {
  header: string;
  title: string;
  version: number;
  lines: string[];
}
/** The Go block in a prompt: its header line and the `- ` lines right under it, each as written. */
function findGo(prompt: string): Go | null {
  const ls = String(prompt ?? "").split(/\r?\n/).map((l) => l.trim());
  const at = ls.flatMap((l, i) => (HEAD.test(l) ? [i] : []));
  if (!at.length) return null;
  if (at.length > 1) throw new Error(`${WHO}: the prompt holds ${at.length} Go messages; a turn answers one card. Nothing was written.`);
  const m = HEAD.exec(ls[at[0]!]!)!;
  const lines: string[] = [];
  for (let i = at[0]! + 1; i < ls.length && ls[i]!.startsWith("- "); i++) lines.push(ls[i]!);
  return { header: ls[at[0]!]!, title: unq(m[1]!), version: Number(m[2]), lines };
}

type Act =
  | { act: "status"; line: string; ref: string; to: "accepted" | "dropped"; id: string }
  | { act: "add"; line: string; text: string; story: Node; same: Node | null }
  | { act: "choose"; line: string; question: string; option: string | null; text: string; id: string };

export default defineStep({
  type: "stadeum/canvas/prd",
  effect: "write",
  description:
    "An initiative's Requirements card (artifact kind `prd`), read off the canvas with no model: title, why (the brief), requirements " +
    "story by story with status and author, decisions (brainstorm questions about the initiative with 2–4 options: recommended → " +
    "suggested, chosen, effects → pros/cons, one-way → hard to change later), questions (a question with one option: a box holding " +
    "it), and `canvas` (the initiative, a ref for every id, the link that opens it). A `[prd] Go on \"…\" (prd vN):` block in `prompt` " +
    "answers the card the job last wrote (prd.json in its directory) and is applied first, each line as the person's own act quoting " +
    "it word for word: keep/drop a requirement's status, add the person's requirement under the story `add_under` names, dN choose that " +
    "option, qN choose the default or the person's own answer (a new option). One line that does not hold refuses the whole Go and " +
    "nothing is written. Writes prd.json into the job's directory. Output { action: prd, text, prd, initiative_ref, applied, notes, artifacts }.",
  input: z.object({
    initiative: z.string().nullable().optional().describe("The initiative's ref_id (the canvas's read resolves any card in one to it)"),
    about: z.string().nullable().optional().describe("Instead of `initiative`: any card in the initiative"),
    job: z.string().nullable().optional().describe("The job whose prd.json is written, and whose card a Go answers"),
    prompt: z.string().nullable().optional().describe("The turn's prompt, unchanged: a Go block in it is applied"),
    add_under: z
      .array(z.object({ text: z.string(), story: z.string() }))
      .nullable()
      .optional()
      .describe("For each `- add:` line of the Go: its words (as written) and the story it goes under (a story's ref_id or its exact text)"),
    auto: z.boolean().nullable().optional().describe("After a write or a brainstorm: write the card and hand it back with `also`, so the job need not remember to. Never applies a Go, and never fails the write: no job, a recorded call's scribe, no initiative or no brief yet is `skipped`"),
    also: z.array(z.any()).nullable().optional().describe("With `auto`: the write's own artifacts, listed after the card"),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const job = str(cfg.job) || null;
    if (cfg.auto) return handBack(ctx, job, str(cfg.initiative) || null, Array.isArray(cfg.also) ? cfg.also : []);
    const go = findGo(cfg.prompt ?? "");
    let initRef = str(cfg.initiative) || null;
    if (!initRef && str(cfg.about)) {
      const r = await call(ctx, "stadeum/canvas/read", { about: str(cfg.about) }, WHO);
      initRef = r?.initiative_ref ?? null;
    }

    // The card the Go answers: the one this job wrote last, on the canvas.
    let sent: (Prd & { canvas?: { initiative: string; refs: Record<string, string> } }) | null = null;
    if (go) {
      if (!job) throw new Error(`${WHO}: a Go answers the card a job wrote, and this run names no job. Nothing was written.`);
      let raw: string;
      try {
        const f = await call(ctx, "job/read", { job, path: FILE, maxChars: 4 * 1024 * 1024 }, WHO);
        raw = String(f?.text ?? "");
        if (f?.truncated) throw new Error("it is too long to read whole");
      } catch (e) {
        throw new Error(`${WHO}: the Go on "${go.title}" answers a card, and this job's ${FILE} could not be read (${e instanceof Error ? e.message : String(e)}). Nothing was written.`);
      }
      const held = parsePrd(raw);
      if (!held.ok) throw new Error(`${WHO}: this job's ${FILE} is not a Requirements card (${held.problems.join("; ")}). Nothing was written.`);
      sent = held.prd;
      if (!sent.canvas) throw new Error(`${WHO}: the card "${sent.title}" lives in the chat, not on the canvas (it has no canvas refs): its Go is the job's to apply. Nothing was written.`);
      if (sent.title !== go.title) throw new Error(`${WHO}: the Go is on "${go.title}", and the card this job wrote last is "${sent.title}". Nothing was written.`);
      if (initRef && initRef !== sent.canvas.initiative) throw new Error(`${WHO}: the Go answers the card of initiative ${sent.canvas.initiative}, not ${initRef}. Nothing was written.`);
      initRef = sent.canvas.initiative;
    }
    if (!initRef) throw new Error(`${WHO}: which initiative? Pass about (an initiative, or any card in one), or a Go message for a card on the canvas. Nothing was written.`);

    const before = await buildCard(ctx, initRef);
    const applied: Array<Record<string, unknown>> = [];
    let header: string | null = null;
    let by: string | null = null;
    if (go && sent) {
      header = go.header;
      const acts = planGo(go, sent, before, cfg.add_under ?? []);
      by = actorOf(ctx);
      if (!by) throw new Error(`${WHO}: a Go is applied as the person who sent it, and this run has no person. Nothing was written.`);
      applied.push(...(await applyGo(ctx, acts, before, by)));
    }

    const card = applied.length ? await buildCard(ctx, initRef) : before;
    const { prd } = card;
    let artifacts: Array<Record<string, unknown>> = [];
    if (job) {
      await writeCard(ctx, job, prd);
      artifacts = [{ id: "prd", kind: "prd", title: prd.title, path: FILE, label: "Requirements" }];
    }
    const did = applied.filter((a) => !a["already"]).length;
    const text =
      (header ? `Applied ${header.replace(/:$/, "")}: ${did} change${did === 1 ? "" : "s"} as the person's (${applied.length - did} already so). ` : "") +
      `The card of "${prd.title}": ${prd.requirements.length} requirement${prd.requirements.length === 1 ? "" : "s"}, ${prd.decisions.length} decision${prd.decisions.length === 1 ? "" : "s"}, ${prd.questions.length} question${prd.questions.length === 1 ? "" : "s"}` +
      (job ? `, in ${FILE}.` : ".");
    return { action: "prd", text, prd, initiative_ref: initRef, applied, ...(by ? { by } : {}), notes: card.notes, artifacts };
  },
});

/** A recorded call's scribe job (`call-…`, or the canvas app's `app/<app>/call-…`): it writes a chunk at a time, and gets no card. */
const CALL_JOB = /(^|\/)call-[A-Za-z0-9_-]{1,64}$/;

/**
 * After a write or a brainstorm: the initiative's card, written into the job's directory and handed back FIRST among the
 * write's artifacts, so a job hands it back without having to remember to. It never fails the write that came before
 * it: what keeps a card from being made is `skipped`, with why.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handBack(ctx: any, job: string | null, initRef: string | null, also: unknown[]) {
  const skip = (why: string) => ({ action: "prd", skipped: why, text: "", artifacts: also });
  if (!job) return skip("no job: the card is a job's file");
  if (CALL_JOB.test(job)) return skip("a recorded call's scribe gets no card");
  if (!initRef) return skip("no initiative");
  try {
    const { prd, notes } = await buildCard(ctx, initRef);
    await writeCard(ctx, job, prd);
    const card = { id: "prd", kind: "prd", title: prd.title, path: FILE, label: "Requirements" };
    return {
      action: "prd",
      text: `The initiative's Requirements card is written (${FILE}) and is the first of these artifacts: hand it back with this turn's artifacts as it is (id prd).`,
      prd,
      initiative_ref: initRef,
      notes,
      artifacts: [card, ...also],
    };
  } catch (e) {
    return skip(e instanceof Error ? e.message : String(e));
  }
}

/** Each line of the Go checked against the card it answers and the canvas as it is now; any that does not hold refuses it all. */
function planGo(go: Go, sent: Prd & { canvas?: { refs: Record<string, string> } }, now: Built, addUnder: Array<{ text: string; story: string }>): Act[] {
  const refs = sent.canvas?.refs ?? {};
  const problems: string[] = [];
  const acts: Act[] = [];
  const seenReq = new Set<string>();
  const adds: string[] = [];
  if (!go.lines.length) problems.push("the Go has no answer lines under its first line");
  const optionOf = (qRef: string, optRef: string | undefined) => {
    const k = optRef ? now.kinds.get(optRef) : undefined;
    return k && k.kind === "option" && k.question === qRef ? k : null;
  };
  for (const line of go.lines) {
    const bad = (why: string) => problems.push(`"${clip(line, 80)}": ${why}`);
    let m: RegExpExecArray | null;
    if ((m = KEEP.exec(line))) {
      const to = m[1] === "keep" ? "accepted" : "dropped";
      const ids = m[2]!.trim() === "none" && m[1] === "keep" ? [] : m[2]!.split(",").map((s) => s.trim());
      for (const id of ids) {
        if (!sent.requirements.some((r) => r.id === id)) { bad(`${id} is not a requirement on the card`); continue; }
        if (seenReq.has(id)) { bad(`${id} is answered twice`); continue; }
        seenReq.add(id);
        const ref = refs[id];
        const k = ref ? now.kinds.get(ref) : undefined;
        if (!ref || !k || k.kind !== "requirement") { bad(`${id} is no longer on the canvas (removed, or moved out of the initiative)`); continue; }
        acts.push({ act: "status", line, ref, to, id });
      }
    } else if ((m = ADD.exec(line))) {
      const text = unq(m[1]!).trim();
      if (!text) { bad("the requirement to add has no words"); continue; }
      adds.push(text);
      const picked = addUnder.filter((a) => a.text.trim() === text);
      let story: Node | undefined;
      if (picked.length) {
        const s = picked[0]!.story.trim();
        story = now.stories.find((x) => x.ref_id === s) ?? (() => { const named = now.stories.filter((x) => norm(textOf(x)) === norm(s)); return named.length === 1 ? named[0] : undefined; })();
        if (!story) { bad(`add_under names "${clip(s, 60)}", which is not one of the initiative's stories (${now.stories.map((x) => `"${clip(textOf(x), 40)}" ${x.ref_id}`).join(", ") || "it has none"})`); continue; }
      } else if (now.stories.length === 1) story = now.stories[0];
      else { bad(`it needs the story it goes under: add_under [{ text, story }] with these words, and one of the initiative's stories (${now.stories.map((x) => `"${clip(textOf(x), 40)}" ${x.ref_id}`).join(", ") || "it has none: write a story first"})`); continue; }
      const same = [...now.kinds.values()].find((k): k is Extract<Kind, { kind: "requirement" }> => k.kind === "requirement" && norm(textOf(k.node)) === norm(text))?.node ?? null;
      acts.push({ act: "add", line, text, story: story!, same });
    } else if ((m = DECIDE.exec(line))) {
      const id = m[1]!, asked = unq(m[2]!), opt = m[3]!, said = unq(m[4]!);
      const d = sent.decisions.find((x) => x.id === id);
      if (!d) { bad(`${id} is not a decision on the card`); continue; }
      if (d.question !== asked) { bad(`the card asks ${id} as "${clip(d.question, 60)}"`); continue; }
      const o = d.options.find((x) => x.id === opt);
      if (!o || o.text !== said) { bad(o ? `option ${opt} of ${id} reads "${clip(o.text, 60)}" on the card` : `${id} has no option ${opt}`); continue; }
      const qRef = refs[id], oRef = refs[`${id}.${opt}`];
      const k = qRef ? now.kinds.get(qRef) : undefined;
      if (!qRef || !k || k.kind !== "root" || !optionOf(qRef, oRef)) { bad(`${id}'s question or its option ${opt} is no longer on the canvas`); continue; }
      acts.push({ act: "choose", line, question: qRef, option: oRef!, text: said, id });
    } else if ((m = VALUE.exec(line))) {
      const id = m[1]!, asked = unq(m[2]!), value = unq(m[3]!).trim(), unit = (m[4] ?? "").trim();
      const q = sent.questions.find((x) => x.id === id);
      if (!q) { bad(`${id} is not a question on the card`); continue; }
      if (q.text !== asked) { bad(`the card asks ${id} as "${clip(q.text, 60)}"`); continue; }
      if (unit !== (q.unit ?? "")) { bad(`${id}'s unit on the card is ${q.unit ? `"${q.unit}"` : "none"}`); continue; }
      if (!value) { bad(`${id} has no answer`); continue; }
      const qRef = refs[id], dRef = refs[`${id}.default`];
      const k = qRef ? now.kinds.get(qRef) : undefined;
      if (!qRef || !k || k.kind !== "root" || !optionOf(qRef, dRef)) { bad(`${id}'s question or its default is no longer on the canvas`); continue; }
      const text = q.unit ? `${value} ${q.unit}` : value;
      if (value === q.default) acts.push({ act: "choose", line, question: qRef, option: dRef!, text, id });
      else {
        const same = k.options.find((r) => { const o = now.kinds.get(r); return o?.kind === "option" && o.text === text && o.state !== "rejected"; }) ?? null;
        acts.push({ act: "choose", line, question: qRef, option: same, text, id });
      }
    } else bad("not a line a Go message has (keep, drop, add, a decision or a question)");
  }
  for (const a of addUnder) if (!adds.includes(a.text.trim())) problems.push(`add_under: "${clip(a.text, 60)}" is not the words of an add line of the Go, word for word`);
  if (problems.length) throw new Error(`${WHO}: the Go on "${go.title}" was refused and nothing was written: ${problems.join(" | ")}`);
  return acts;
}

const REQ_STAMPS = ["status_by", "status_at", "status_run", "status_quote"];
const CHOICE = ["state_reason", "state_by", "state_at", "state_run", "state_speaker", "state_quote", "state_call_job", "state_call_lines"];

/** Apply the checked lines in order, as the person; on a failure, take back what this Go wrote. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function applyGo(ctx: any, acts: Act[], now: Built, by: string): Promise<Array<Record<string, unknown>>> {
  const undo: Array<() => Promise<unknown>> = [];
  const done: Array<Record<string, unknown>> = [];
  const stamps = (line: string) => ({ status_by: by, status_at: Date.now(), status_run: String(ctx.runId ?? ""), status_quote: line });
  const reason = (line: string) => `${by} on the Requirements card: "${clip(line, 200)}"`;
  const edit = (ref: string, data: Record<string, unknown>, del: string[] = []) =>
    call(ctx, "graph/edit-node", { ref_id: ref, ...(Object.keys(data).length ? { node_data: data } : {}), ...(del.length ? { properties_to_be_deleted: del } : {}) }, WHO);
  const setStatus = async (ref: string, to: string, line: string) => {
    const n = await getNode(ctx, ref, WHO);
    if (!n || !live(n.properties)) throw new Error(`${ref} is no longer on the canvas`);
    if (str(n.properties["status"]) === to) return { already: true, node: n };
    const old = Object.fromEntries(["status", ...REQ_STAMPS].filter((k) => n.properties[k] !== undefined && n.properties[k] !== null).map((k) => [k, n.properties[k]]));
    await edit(ref, { status: to, ...stamps(line) });
    undo.push(() => edit(ref, old, REQ_STAMPS.filter((k) => !(k in old))));
    return { already: false, node: n };
  };
  const chosenUnder = async (question: string) => {
    const k = now.kinds.get(question);
    if (!k || k.kind !== "root") return [];
    const out: Node[] = [];
    for (const r of k.options) {
      const o = await getNode(ctx, r, WHO);
      if (o && live(o.properties) && o.properties["state"] === "chosen") out.push(o);
    }
    return out;
  };
  try {
    for (const a of acts) {
      if (a.act === "status") {
        const r = await setStatus(a.ref, a.to, a.line);
        done.push({ line: a.line, id: a.id, ref_id: a.ref, did: a.to, ...(r.already ? { already: true } : {}), text: textOf(r.node) });
      } else if (a.act === "add") {
        if (a.same) {
          const r = await setStatus(a.same.ref_id, "accepted", a.line);
          done.push({ line: a.line, ref_id: a.same.ref_id, did: "accepted", ...(r.already ? { already: true } : {}), note: "the requirement was already on the canvas", text: a.text });
          continue;
        }
        const data = { name: clip(a.text), text: a.text, status: "accepted", author: by, created_by_kind: "human", quote: a.text, ...stamps(a.line) };
        const r = await call(ctx, "graph/create-triplet", { source_ref_id: a.story.ref_id, edge_type: HAS_REQUIREMENT, target_type: REQUIREMENT, target_data: data }, WHO);
        const ref = r?.target_ref_id ?? r?.ref_id;
        if (!ref) throw new Error(`writing the requirement "${clip(a.text, 60)}" failed: ${JSON.stringify(r)}`);
        undo.push(() => call(ctx, "graph/delete-node", { ref_id: ref, reason: "the Go that wrote it failed" }, WHO));
        done.push({ line: a.line, ref_id: ref, did: "added", text: a.text, story: { ref_id: a.story.ref_id, text: textOf(a.story) } });
      } else {
        let target = a.option;
        const was = await chosenUnder(a.question);
        if (target && was.length === 1 && was[0]!.ref_id === target) {
          done.push({ line: a.line, id: a.id, ref_id: target, did: "chose", already: true, text: a.text });
          continue;
        }
        for (const o of was) {
          const old = Object.fromEntries(CHOICE.filter((k) => o.properties[k] !== undefined && o.properties[k] !== null).map((k) => [k, o.properties[k]]));
          await unchoose(ctx, o.ref_id, reason(a.line), WHO);
          const aloud = ["state_call_job", "state_call_lines"].filter((k) => k in old);
          if (aloud.length) await edit(o.ref_id, {}, aloud);
          undo.push(async () => { await choose(ctx, o.ref_id, String(old["state_reason"] ?? "chosen"), WHO); await edit(o.ref_id, old); });
        }
        let made = false;
        if (!target) {
          const r = await addByPerson(ctx, { kind: "option", text: a.text, parent: a.question }, WHO);
          target = r.ref_id;
          made = true;
          const ref = target;
          undo.push(() => call(ctx, "graph/delete-node", { ref_id: ref, reason: "the Go that wrote it failed" }, WHO));
        }
        await choose(ctx, target, reason(a.line), WHO, { speaker: by, quote: a.line });
        const t = target;
        undo.push(() => unchoose(ctx, t, "the Go that chose it failed", WHO));
        done.push({ line: a.line, id: a.id, ref_id: target, did: "chose", text: a.text, ...(made ? { made: "the person's own option" } : {}), ...(was.length ? { took_back: was.map((o) => o.ref_id) } : {}) });
      }
    }
  } catch (e) {
    let back = 0;
    for (const u of undo.reverse()) {
      try {
        await u();
        back++;
      } catch {
        /* best effort */
      }
    }
    throw new Error(`${WHO}: applying the Go failed (${e instanceof Error ? e.message : String(e)}); took back ${back} of ${undo.length} change(s) it made.`);
  }
  return done;
}

/** The card, written whole and moved into place in the job's directory: a reader never sees half a file. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function writeCard(ctx: any, job: string, prd: unknown) {
  const services = ctx.services as { dataDir?: string; shell?: (r: unknown) => Promise<{ code: number | null; stdout: string; stderr?: string }> } | undefined;
  const dataDir = services?.dataDir;
  if (!dataDir) throw new Error(`${WHO}: this server keeps no job directories (no dataDir), so the card has nowhere to go`);
  const shell = services?.shell ?? shellCapability();
  const r = await shell({
    cmd: "sh",
    args: ["-c", `mkdir -p "$1" && cat > "$1/${FILE}.tmp" && mv "$1/${FILE}.tmp" "$1/${FILE}"`, "sh", jobRoot(dataDir, job)],
    cwd: dataDir,
    stdin: JSON.stringify(prd, null, 2) + "\n",
    timeoutMs: 30_000,
    maxOutputChars: 64 * 1024,
  });
  if (r.code !== 0) throw new Error(`${WHO}: writing ${FILE}: ${String(r.stderr ?? r.stdout).trim() || `exit ${r.code}`}`);
}
