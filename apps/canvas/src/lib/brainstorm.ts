// Brainstorms on the canvas: a question asked about a card, the options under
// it, the sub-questions under it (separate decisions in the same topic), the
// questions an option leads to, each option's ratings, effects and `makes`,
// lineage links (`PRODUCED`) to features/milestones on the map, and outcome
// reviews on root questions. Built from typed nodes and edges in one read. Pure.
import { authorOf, type Author } from "./author";
import { fontOf } from "./font";
import { byOf, goalOf, isLive, type OpsInput, type Plan, type RawEdge, type RawNode, type Role } from "./plan";

export interface BrainstormRoles {
  question: string;
  option: string;
  /** question → the card it is about. */
  about: string;
  /** question → its options, and option → the questions it leads to. */
  leads: string;
  /** question/option → feature/milestone produced from the decision. */
  produced?: string;
}

/** The brainstorm trees the canvas writes. */
export const BRAINSTORM: BrainstormRoles = {
  question: "Question",
  option: "Option",
  about: "ABOUT",
  leads: "PARENT_OF",
  produced: "PRODUCED",
};
/** What choosing an option causes, weighed against a requirement: its type, and the option's link to it. */
export const EFFECT = { type: "Effect", has: "HAS_EFFECT" } as const;

export type OutcomeVerdict = "worked_well" | "mixed" | "revisit";

export interface AnchorHint {
  target?: string;
  placement?: "before" | "after" | "on";
  label?: string;
}

type By = "person" | "agent" | null;

export interface Ask {
  id: string;
  text: string;
  /** Still waiting on a choice. */
  open: boolean;
  by: By;
  /** Who wrote it, by name (./author). */
  author: Author;
  /** Written by hand on the canvas (drawn in handwriting). */
  hand: boolean;
  /** The job that wrote it, when the graph says. */
  job: string | null;
  at: number;
  /** The plan card it is about; null when that card is not on the canvas. */
  about: string | null;
  options: string[];
  /** Separate decisions under it, in the same topic. */
  subs: string[];
  /** Asked about a card, not under an option or another question. */
  root: boolean;
  /** Led to by an option: it only arises if that option is chosen. */
  follows: boolean;
  /** Its place in its tree: 1, 2, 1.1 (a root has none). */
  label: string;
  /** Outcome review verdict recorded on a decided brainstorm. */
  outcome: OutcomeVerdict | null;
  /** Short freeform note recorded alongside the outcome review. */
  outcomeNote: string;
  /** ISO timestamp when the outcome review was last updated. */
  outcomeAt: string | null;
  /** Optional anchor placement metadata (e.g. before a milestone when started on bare canvas). */
  anchorHint: AnchorHint | null;
  /** Live Feature / Milestone ref_ids produced by this question (or any descendant under it). */
  produced: string[];
  /** Dismissed (minimized and greyed out on the canvas without deleting; restorable via Undo). */
  dismissed: boolean;
  /** Actor id of who dismissed this decision, when dismissed. */
  dismissedBy: string | null;
  /** ISO timestamp when this decision was dismissed, when dismissed. */
  dismissedAt: string | null;
}

export interface Effect {
  name: string;
  description: string;
  score: number | null;
  direction: "pro" | "con";
}

export interface Choice {
  id: string;
  text: string;
  state: "open" | "chosen" | "rejected";
  by: By;
  author: Author;
  hand: boolean;
  /** The questions choosing this leads to. */
  asks: string[];
  /** Its letter in its tree: A, 1B. */
  label: string;
  /** fast, good and cheap, -1..1; null when it was not rated. */
  ratings: { fast: number | null; good: number | null; cheap: number | null } | null;
  effects: Effect[];
  recommended: boolean;
  /** De-prioritized out of active consideration without deleting, revivable later. */
  minimized: boolean;
  /** Actor id of who minimized this option, when minimized. */
  minimizedBy: string | null;
  /** Epoch ms when this option was minimized, when minimized. */
  minimizedAt: number | null;
  /** Feature/milestone names choosing this option would create one level down. */
  makes: string[];
  /** Live Feature / Milestone ref_ids directly produced by this option via PRODUCED. */
  produced: string[];
  /** Chosen aloud on a call: who said it, and their words. */
  said?: { speaker: string; quote: string } | null;
}

export interface Brainstorms {
  asks: Record<string, Ask>;
  choices: Record<string, Choice>;
  /** A plan card's root questions, the open ones first, then the newest. */
  byCard: Record<string, string[]>;
  /** Live Feature / Milestone id -> root Question id(s) that produced it. */
  producedBy: Record<string, string[]>;
  /** The questions and options written from a call (./transcript.ts), when the read collected them. */
  calls?: import("./transcript").CallRef[];
}

const textOf = (n: RawNode): string => {
  const t = n.properties?.["text"];
  return ((typeof t === "string" && t) || n.name || n.ref_id.slice(0, 8)).trim();
};
const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && v ? Date.parse(v) || 0 : 0);
/** Write order: the card's `seq`, else when it was written, else the legacy id. Labels follow it. */
const stampOf = (n: RawNode): string => {
  const p = n.properties ?? {};
  if (p["seq"] !== undefined && p["seq"] !== null && p["seq"] !== "") return String(p["seq"]).padStart(20, "0");
  const at = p["created_at"] ?? p["date_added_to_graph"];
  return at !== undefined && at !== null ? String(at).padStart(20, "0") : `~${String(p["option_id"] ?? p["question_id"] ?? "")}`;
};
const score = (v: unknown): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
/** "A", "B" … "Z", "AA". */
const letter = (i: number) => {
  let out = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
};
/** Who said it: a brainstorm node's `made_by` (the person's own words, quoted, or the model's) wins over who wrote the node. */
const saidBy = (p: Record<string, unknown>): By => {
  const m = String(p["made_by"] ?? "").toLowerCase();
  return m === "user" || m === "person" || m === "human" ? "person" : m === "model" ? "agent" : byOf(p);
};
/** Drawn in handwriting: a sticky a person wrote (see ./font). */
const isHand = (p: Record<string, unknown>): boolean => fontOf("sticky", saidBy(p)) === "hand";

function parseMakes(raw: unknown): string[] {
  if (raw === undefined || raw === null || raw === "") return [];
  let list: unknown = raw;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = list.split("\n");
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((x) => {
      if (typeof x === "string") return x.trim();
      if (x && typeof x === "object" && "name" in x) return String((x as { name?: unknown }).name ?? "").trim();
      if (x && typeof x === "object" && "title" in x) return String((x as { title?: unknown }).title ?? "").trim();
      return String(x ?? "").trim();
    })
    .filter(Boolean);
}

function parseOutcome(raw: unknown): OutcomeVerdict | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  return s === "worked_well" || s === "mixed" || s === "revisit" ? s : null;
}

function parseAnchorHint(raw: unknown): AnchorHint | null {
  if (!raw) return null;
  let obj: unknown = raw;
  if (typeof obj === "string") {
    try {
      obj = JSON.parse(obj);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const r = obj as Record<string, unknown>;
  const target = typeof r["target"] === "string" && r["target"].trim() ? r["target"].trim() : undefined;
  const placement = r["placement"] === "before" || r["placement"] === "after" || r["placement"] === "on" ? r["placement"] : undefined;
  const label = typeof r["label"] === "string" && r["label"].trim() ? r["label"].trim() : undefined;
  if (!target && !placement && !label) return null;
  return { ...(target ? { target } : {}), ...(placement ? { placement } : {}), ...(label ? { label } : {}) };
}

export function buildBrainstorms(
  questions: RawNode[],
  options: RawNode[],
  edges: RawEdge[],
  plan: Plan,
  roles: BrainstormRoles = BRAINSTORM,
  effectNodes: RawNode[] = [],
): Brainstorms {
  const asks: Record<string, Ask> = {};
  const choices: Record<string, Choice> = {};
  const order = new Map<string, string>();
  const producedEdge = roles.produced ?? "PRODUCED";

  for (const n of questions) {
    const p = n.properties ?? {};
    if (!isLive(p) || asks[n.ref_id]) continue;
    const isDismissed = p["dismissed"] === true || p["dismissed"] === "true";
    const disByRaw = typeof p["dismissed_by"] === "string" ? p["dismissed_by"].trim() : "";
    const disAtRaw = typeof p["dismissed_at"] === "string" ? p["dismissed_at"].trim() : "";
    asks[n.ref_id] = {
      id: n.ref_id,
      text: textOf(n),
      open: p["state"] !== "decided",
      by: saidBy(p),
      author: authorOf(p),
      hand: isHand(p),
      job: typeof p["job"] === "string" && p["job"] ? p["job"] : null,
      at: num(p["date_added_to_graph"] ?? p["created_at"]),
      about: null,
      options: [],
      subs: [],
      root: true,
      follows: false,
      label: "",
      outcome: parseOutcome(p["outcome"]),
      outcomeNote: typeof p["outcome_note"] === "string" ? p["outcome_note"] : "",
      outcomeAt: typeof p["outcome_at"] === "string" && p["outcome_at"] ? p["outcome_at"] : null,
      anchorHint: parseAnchorHint(p["anchor_hint"]),
      produced: [],
      dismissed: isDismissed,
      dismissedBy: isDismissed && disByRaw ? disByRaw : null,
      dismissedAt: isDismissed && disAtRaw ? disAtRaw : null,
    };
    order.set(n.ref_id, stampOf(n));
  }
  for (const n of options) {
    const p = n.properties ?? {};
    if (!isLive(p) || choices[n.ref_id]) continue;
    const s = p["state"];
    const fast = score(p["fast"]), good = score(p["good"]), cheap = score(p["cheap"]);
    // Brainstorm Method has the agent end a recommended option's text "(recommended)": the card marks it instead.
    const said = textOf(n);
    const marked = /\s*\(recommended\)\s*$/i.test(said);
    const isMinimized = p["minimized"] === true || p["minimized"] === "true";
    const minByRaw = typeof p["minimized_by"] === "string" ? p["minimized_by"].trim() : "";
    const minAtRaw = score(p["minimized_at"]);
    choices[n.ref_id] = {
      id: n.ref_id,
      text: marked ? said.replace(/\s*\(recommended\)\s*$/i, "") || said : said,
      state: s === "chosen" ? "chosen" : s === "rejected" ? "rejected" : "open",
      by: saidBy(p),
      author: authorOf(p),
      hand: isHand(p),
      asks: [],
      label: "",
      ratings: fast === null && good === null && cheap === null ? null : { fast, good, cheap },
      effects: [],
      recommended: marked || p["recommended"] === true || p["recommended"] === "true",
      minimized: isMinimized,
      minimizedBy: isMinimized && minByRaw ? minByRaw : null,
      minimizedAt: isMinimized && minAtRaw !== null ? minAtRaw : null,
      makes: parseMakes(p["makes"]),
      produced: [],
      said: typeof p["state_quote"] === "string" && p["state_quote"] ? { speaker: String(p["state_speaker"] ?? ""), quote: p["state_quote"] } : null,
    };
    order.set(n.ref_id, stampOf(n));
  }
  const effects = new Map<string, Effect>();
  for (const n of effectNodes) {
    const p = n.properties ?? {};
    if (!isLive(p)) continue;
    const sc = score(p["score"]);
    effects.set(n.ref_id, { name: String(p["name"] ?? n.name ?? "").trim(), description: String(p["description"] ?? "").trim(), score: sc, direction: sc !== null && sc > 0 ? "pro" : "con" });
  }
  const directProducedByAsk: Record<string, string[]> = {};
  for (const e of edges) {
    const q = asks[e.source];
    const targetCard = plan.cards[e.target];
    if (q && e.edge_type === roles.about && targetCard && !q.about) q.about = e.target;
    else if (q && e.edge_type === roles.leads && choices[e.target] && !q.options.includes(e.target)) q.options.push(e.target);
    else if (q && e.edge_type === roles.leads && asks[e.target] && e.target !== q.id) {
      asks[e.target]!.root = false;
      if (!q.subs.includes(e.target)) q.subs.push(e.target);
    } else if (choices[e.source] && e.edge_type === roles.leads && asks[e.target]) {
      asks[e.target]!.root = false;
      asks[e.target]!.follows = true;
      if (!choices[e.source]!.asks.includes(e.target)) choices[e.source]!.asks.push(e.target);
    } else if (choices[e.source] && e.edge_type === EFFECT.has && effects.has(e.target)) {
      choices[e.source]!.effects.push(effects.get(e.target)!);
    } else if (e.edge_type === producedEdge && targetCard && !targetCard.pencil && (targetCard.role === "work" || targetCard.role === "group")) {
      if (q) {
        const list = (directProducedByAsk[q.id] ??= []);
        if (!list.includes(e.target)) list.push(e.target);
      } else if (choices[e.source]) {
        const list = choices[e.source]!.produced;
        if (!list.includes(e.target)) list.push(e.target);
      }
    }
  }
  const byStamp = (a: string, b: string) => (order.get(a) ?? "").localeCompare(order.get(b) ?? "", undefined, { numeric: true }) || a.localeCompare(b);
  for (const q of Object.values(asks)) {
    q.options.sort(byStamp);
    q.subs.sort(byStamp);
  }
  for (const c of Object.values(choices)) c.asks.sort(byStamp);

  // Labels, as the canvas workflow's outline gives them: a sub-question is numbered (1, 2; 1.1), an option lettered
  // after its question (A, 1A), a follow-up passes its option's label down.
  const seen = new Set<string>();
  const labelUnder = (id: string, base: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const q = asks[id]!;
    const kids = [...q.options, ...q.subs].sort(byStamp);
    let qi = 0, oi = 0;
    for (const k of kids) {
      if (asks[k]) {
        asks[k]!.label = /[0-9]$/.test(base) ? `${base}.${++qi}` : `${base}${++qi}`;
        labelUnder(k, asks[k]!.label);
      } else {
        const c = choices[k]!;
        c.label = `${base}${letter(oi++)}`;
        for (const f of c.asks) labelUnder(f, c.label);
      }
    }
  };
  for (const q of Object.values(asks)) if (q.root) labelUnder(q.id, "");

  // Aggregate produced cards onto each root question (from the root itself and any descendant question/option)
  // and build reverse `producedBy[cardId] -> rootIds`.
  const producedBy: Record<string, string[]> = {};
  const collectProduced = (qId: string, out: string[], visited: Set<string>) => {
    if (visited.has(qId) || !asks[qId]) return;
    visited.add(qId);
    for (const tid of directProducedByAsk[qId] ?? []) if (!out.includes(tid)) out.push(tid);
    const q = asks[qId]!;
    for (const oid of q.options) {
      for (const tid of choices[oid]?.produced ?? []) if (!out.includes(tid)) out.push(tid);
      for (const fq of choices[oid]?.asks ?? []) collectProduced(fq, out, visited);
    }
    for (const sq of q.subs) collectProduced(sq, out, visited);
  };
  for (const q of Object.values(asks)) {
    if (q.root) {
      const list: string[] = [];
      collectProduced(q.id, list, new Set());
      q.produced = list;
      for (const tid of list) {
        const owners = (producedBy[tid] ??= []);
        if (!owners.includes(q.id)) owners.push(q.id);
      }
    } else {
      q.produced = [...(directProducedByAsk[q.id] ?? [])];
    }
  }

  // A topic (a question with sub-questions and no options of its own) is no decision: it is open while one under it is.
  const openMemo = new Map<string, boolean>();
  const openOf = (id: string, depth = 0): boolean => {
    const q = asks[id]!;
    if (q.dismissed) return false;
    if (q.options.length || !q.subs.length || depth > 30) return q.open;
    if (!openMemo.has(id)) openMemo.set(id, q.subs.some((k) => openOf(k, depth + 1)));
    return openMemo.get(id)!;
  };
  for (const q of Object.values(asks)) if (!q.options.length && q.subs.length) q.open = openOf(q.id);
  // Once a question is decided, what was not chosen was passed over.
  for (const q of Object.values(asks)) {
    if (q.open || !q.options.some((o) => choices[o]!.state === "chosen")) continue;
    for (const o of q.options) if (choices[o]!.state === "open") choices[o]!.state = "rejected";
  }

  const byCard: Record<string, string[]> = {};
  for (const q of Object.values(asks)) if (q.root && q.about) (byCard[q.about] ??= []).push(q.id);
  const ord = (a: string, b: string) =>
    Number(asks[a]!.dismissed) - Number(asks[b]!.dismissed) ||
    Number(asks[b]!.open) - Number(asks[a]!.open) ||
    asks[b]!.at - asks[a]!.at ||
    asks[a]!.text.localeCompare(asks[b]!.text);
  for (const id of Object.keys(byCard)) byCard[id]!.sort(ord);
  return { asks, choices, byCard, producedBy };
}

/** Find the root Question id of any question or option in the brainstorm graph. */
export function rootOfAsk(b: Brainstorms, id: string): string {
  const parent: Record<string, string> = {};
  for (const q of Object.values(b.asks)) {
    for (const o of q.options) parent[o] ??= q.id;
    for (const s of q.subs) parent[s] ??= q.id;
  }
  for (const o of Object.values(b.choices)) {
    for (const fq of o.asks) parent[fq] ??= o.id;
  }
  let cur = id;
  let lastAsk = b.asks[id] ? id : "";
  const seen = new Set<string>([cur]);
  while (parent[cur] && !seen.has(parent[cur]!)) {
    cur = parent[cur]!;
    seen.add(cur);
    if (b.asks[cur]) lastAsk = cur;
  }
  return lastAsk || id;
}

/** Count open and total decisions along the active path of a root brainstorm (including chosen follow-ups and sub-questions; dismissed decisions are excluded from open counts). */
export function brainstormSummary(
  b: Brainstorms,
  rootId: string,
): { open: boolean; dismissed: boolean; openDecisions: number; totalDecisions: number; optionCount: number; producedCount: number; outcome: OutcomeVerdict | null } {
  const root = b.asks[rootId];
  if (!root) return { open: false, dismissed: false, openDecisions: 0, totalDecisions: 0, optionCount: 0, producedCount: 0, outcome: null };
  if (root.dismissed) {
    return {
      open: false,
      dismissed: true,
      openDecisions: 0,
      totalDecisions: 0,
      optionCount: root.options.length,
      producedCount: root.produced.length,
      outcome: root.outcome,
    };
  }
  let openDecisions = 0;
  let totalDecisions = 0;
  let optionCount = 0;
  const seen = new Set<string>();
  const walk = (qId: string) => {
    if (seen.has(qId)) return;
    seen.add(qId);
    const q = b.asks[qId];
    if (!q || q.dismissed) return;
    const isTopic = q.options.length === 0 && q.subs.length > 0;
    if (!isTopic) {
      totalDecisions++;
      optionCount += q.options.length;
      const chosen = q.options.find((oid) => b.choices[oid]?.state === "chosen");
      if (q.open || !chosen) {
        openDecisions++;
      } else {
        for (const fq of b.choices[chosen]?.asks ?? []) walk(fq);
      }
    }
    for (const sq of q.subs) walk(sq);
  };
  walk(rootId);
  return {
    open: openDecisions > 0,
    dismissed: false,
    openDecisions,
    totalDecisions,
    optionCount,
    producedCount: root.produced.length,
    outcome: root.outcome,
  };
}

export const OUTCOME_LABEL: Record<OutcomeVerdict, string> = {
  worked_well: "Worked well",
  mixed: "Mixed",
  revisit: "Revisit",
};

export function outcomeLabel(v: OutcomeVerdict | null | undefined): string {
  return v ? OUTCOME_LABEL[v] : "";
}

/** Concise label for a brainstorm pill or breadcrumb (preserves the person's wording cleanly). */
export function shortQuestionTitle(text: string, max = 44): string {
  const clean = text.trim().replace(/\s+/g, " ");
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.55 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

/** Every root question about a goal or anything under it: open first, then decided, then dismissed. */
export function asksIn(plan: Plan, b: Brainstorms, goal: string): string[] {
  const out: string[] = [];
  for (const [card, ids] of Object.entries(b.byCard)) if (goalOf(plan, card) === goal) out.push(...ids);
  return out.sort(
    (x, y) =>
      Number(b.asks[x]!.dismissed) - Number(b.asks[y]!.dismissed) ||
      Number(brainstormSummary(b, y).open) - Number(brainstormSummary(b, x).open) ||
      b.asks[y]!.at - b.asks[x]!.at ||
      b.asks[x]!.text.localeCompare(b.asks[y]!.text),
  );
}

/** How many open root questions each goal holds. */
export function openByGoal(plan: Plan, b: Brainstorms): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [card, ids] of Object.entries(b.byCard)) {
    const g = goalOf(plan, card);
    const n = ids.filter((id) => brainstormSummary(b, id).open).length;
    if (g && n) out[g] = (out[g] ?? 0) + n;
  }
  return out;
}

/** The jobs that wrote a card's questions: one way a running job is tied to a card. */
export function jobsByCard(b: Brainstorms): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const q of Object.values(b.asks)) {
    if (!q.job || !q.about) continue;
    const list = (out[q.about] ??= []);
    if (!list.includes(q.job)) list.push(q.job);
  }
  return out;
}

/** A -1..1 rating as 1–3 pips. */
export const pips = (score: number | null | undefined) => (score === undefined || score === null ? 0 : Math.min(3, Math.max(1, Math.round(score + 2))));

/** Build `ops` input to start a new root brainstorm question (with optional anchor placement metadata). */
export function startBrainstormRequest(opts: { about: string; text: string; anchorHint?: AnchorHint | null }): OpsInput {
  const clean = opts.text.trim();
  return {
    op: "add_question",
    about: opts.about,
    text: clean,
    ...(opts.anchorHint ? { value: JSON.stringify(opts.anchorHint) } : {}),
  };
}

/** Build `ops` input to add an option under a question (optionally seeding its `makes` list). */
export function addOptionRequest(opts: { parent: string; text: string; makes?: string[] }): OpsInput {
  const cleanMakes = (opts.makes ?? []).map((m) => m.trim()).filter(Boolean).slice(0, 12);
  return {
    op: "add_option",
    parent: opts.parent,
    text: opts.text.trim(),
    ...(cleanMakes.length ? { value: JSON.stringify(cleanMakes) } : {}),
  };
}

/** Build `ops` input to minimize an option (remove from active consideration without deleting). */
export function minimizeOptionRequest(optionId: string): OpsInput {
  return { op: "minimize", ref_id: optionId };
}

/** Build `ops` input to revive a previously minimized option. */
export function reviveOptionRequest(optionId: string): OpsInput {
  return { op: "revive", ref_id: optionId };
}

/** Build `ops` input to dismiss a decision (minimizes and greys it out on the canvas; restorable via undismiss). */
export function dismissQuestionRequest(questionId: string): OpsInput {
  return { op: "dismiss", ref_id: questionId };
}

/** Build `ops` input to restore a dismissed decision back to its exact previous state. */
export function undismissQuestionRequest(questionId: string): OpsInput {
  return { op: "undismiss", ref_id: questionId };
}

/** Build `ops` input to persist an Outcome review (verdict and/or note) on a root Question. */
export function setOutcomeRequest(
  questionId: string,
  opts: { outcome?: OutcomeVerdict | ""; note?: string },
): OpsInput {
  return {
    op: "set_outcome",
    ref_id: questionId,
    ...(opts.outcome !== undefined ? { value: opts.outcome } : {}),
    ...(opts.note !== undefined ? { text: opts.note } : {}),
  };
}

export interface MergeFeatureSpec {
  title: string;
  step?: number;
  depsIdx?: number[];
  optionId?: string;
}

/** Build `ops` input to merge decided brainstorm features onto the map with lineage & dependency edges. */
export function mergeBrainstormRequest(opts: {
  rootId: string;
  targetMilestoneId: string;
  milestoneTitle?: string;
  features: MergeFeatureSpec[];
  optionIds?: string[];
}): OpsInput {
  const features = opts.features
    .map((f) => ({
      title: f.title.trim(),
      ...(typeof f.step === "number" && Number.isInteger(f.step) && f.step >= 1 ? { step: f.step } : {}),
      ...(f.depsIdx?.length ? { depsIdx: f.depsIdx } : {}),
      ...(f.optionId ? { optionId: f.optionId } : {}),
    }))
    .filter((f) => f.title.length > 0);
  const optionIds = [...new Set((opts.optionIds ?? []).filter(Boolean))];
  return {
    op: "merge_brainstorm",
    ref_id: opts.rootId,
    target: opts.targetMilestoneId,
    ...(opts.targetMilestoneId === "__new__" && opts.milestoneTitle?.trim() ? { text: opts.milestoneTitle.trim() } : {}),
    value: JSON.stringify({ features, optionIds }),
  };
}

const CONTEXT_ROLE_LABEL: Record<Role, string> = {
  goal: "initiative",
  group: "milestone",
  work: "feature",
};

export interface StartBrainstormJamieInput {
  questionId: string;
  questionText: string;
  /** Root brainstorm ref_id when asking about a follow-up question under another root; defaults to questionId. */
  rootId?: string | null;
  aboutCard?: { id: string; title: string; role: Role } | null;
  initiative?: { id: string; title: string } | null;
}

/**
 * Build the canvas context line and initial Jamie prompt for a newly created (or empty) brainstorm Question.
 * Uses the created `questionId` + `questionText` + card metadata directly so Jamie can be kicked off
 * immediately without waiting for `b.asks[newId]` to appear in React state.
 */
export function brainstormStartJamieTurn(opts: StartBrainstormJamieInput): { about: string; prompt: string } {
  const text = opts.questionText.trim();
  const rootId = opts.rootId && opts.rootId !== opts.questionId ? opts.rootId : opts.questionId;
  const rootClause = rootId !== opts.questionId ? ` (root ref_id ${rootId})` : "";
  const aboutDesc = opts.aboutCard
    ? ` about the ${CONTEXT_ROLE_LABEL[opts.aboutCard.role]} "${opts.aboutCard.title}" (ref_id ${opts.aboutCard.id})`
    : "";
  const initDesc =
    opts.initiative && opts.initiative.id !== opts.aboutCard?.id
      ? `, in the initiative "${opts.initiative.title}" (ref_id ${opts.initiative.id})`
      : "";
  const about =
    `On the Infinite Canvas: looking at the brainstorm question "${text}" (ref_id ${opts.questionId})${rootClause}${aboutDesc}${initDesc}. ` +
    `"This" and "it" mean the question ${opts.questionId}. ` +
    `Plan changes and brainstorms on these cards are a Canvas Planning job, written with the \`stadeum/canvas/canvas\` workflow ` +
    `(grow this existing brainstorm tree by passing root: "${rootId}" and adding options under parent: "${opts.questionId}" rather than creating a duplicate root question).`;
  const prompt = `Brainstorm "${text}": lay out 2–3 clear options with pros, cons, ratings, and the downstream features each option would create.`;
  return { about, prompt };
}

export interface BrainstormSnapshot {
  rootIds: Set<string>;
  optionIds: Set<string>;
}

export interface CompletedBrainstorm {
  rootId: string;
  newOptions: number;
  isNewRoot: boolean;
}

/** Capture the current brainstorm roots and options so later graph refreshes can detect finished brainstorm sessions. */
export function snapshotBrainstorms(b: Brainstorms): BrainstormSnapshot {
  const rootIds = new Set<string>();
  for (const q of Object.values(b.asks)) {
    if (q.root && q.about) rootIds.add(q.id);
  }
  return {
    rootIds,
    optionIds: new Set(Object.keys(b.choices)),
  };
}

/** Collect every Question id in the brainstorm tree rooted at `rootId` (root, sub-questions, and option follow-ups). */
function asksInTree(b: Brainstorms, rootId: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (qId: string) => {
    if (seen.has(qId)) return;
    seen.add(qId);
    const q = b.asks[qId];
    if (!q) return;
    out.push(qId);
    for (const sq of q.subs) walk(sq);
    for (const oid of q.options) {
      for (const fq of b.choices[oid]?.asks ?? []) walk(fq);
    }
  };
  walk(rootId);
  return out;
}

/**
 * Detect brainstorm sessions that just landed from an agent/job:
 * - a brand-new root Question written by an agent (`by !== "person"`), OR
 * - an existing root Question whose tree gained at least one new agent-authored Option (`by !== "person"`).
 * Manual edits by a person (`by === "person"`) are excluded so hand-written cards never trigger the popup.
 */
export function detectCompletedBrainstorms(prev: BrainstormSnapshot, next: Brainstorms): CompletedBrainstorm[] {
  const results: CompletedBrainstorm[] = [];
  for (const root of Object.values(next.asks)) {
    if (!root.root || !root.about) continue;
    const isNewRoot = !prev.rootIds.has(root.id) && root.by !== "person";
    let newOptions = 0;
    for (const askId of asksInTree(next, root.id)) {
      const ask = next.asks[askId];
      if (!ask) continue;
      for (const optId of ask.options) {
        if (prev.optionIds.has(optId)) continue;
        const opt = next.choices[optId];
        if (opt && opt.by !== "person") newOptions++;
      }
    }
    if (isNewRoot || newOptions > 0) {
      results.push({ rootId: root.id, newOptions, isNewRoot });
    }
  }
  results.sort((a, b) => {
    const atA = next.asks[a.rootId]?.at ?? 0;
    const atB = next.asks[b.rootId]?.at ?? 0;
    return atB - atA || b.newOptions - a.newOptions || a.rootId.localeCompare(b.rootId);
  });
  return results;
}

export interface SessionBrainstormTarget {
  /** Turn key id, so settling can stamp `settledAt`. */
  id: string;
  /** Root Question ref_id if known when started in this session. */
  rootId: string | null;
  /** Card ref_id (Initiative, Milestone, or Feature) it was started on. */
  cardId: string | null;
  /** Epoch ms when started in this session. */
  startedAt: number;
  /** Epoch ms when the Jamie turn settled (null while still active). */
  settledAt: number | null;
}

/** Grace window after a session's brainstorm turn settles so a debounced graph refresh still notifies this session. */
export const SESSION_BRAINSTORM_SETTLE_GRACE_MS = 30_000;
/** Safety cap for an active turn that never reports settled. */
export const SESSION_BRAINSTORM_MAX_ACTIVE_MS = 30 * 60_000;

/** Record a brainstorm turn started in this session so only this session receives its completion popup. */
export function recordSessionBrainstorm(
  list: readonly SessionBrainstormTarget[],
  target: SessionBrainstormTarget,
): SessionBrainstormTarget[] {
  const next = list.filter((t) => t.id !== target.id);
  return [...next, target];
}

/** Mark a session brainstorm turn as settled, keeping it briefly for debounced graph updates. */
export function settleSessionBrainstorm(
  list: readonly SessionBrainstormTarget[],
  id: string,
  now: number,
): SessionBrainstormTarget[] {
  let changed = false;
  const next = list.map((t) => {
    if (t.id !== id || t.settledAt !== null) return t;
    changed = true;
    return { ...t, settledAt: now };
  });
  return changed ? next : (list as SessionBrainstormTarget[]);
}

/** Drop expired session brainstorm targets. */
export function pruneSessionBrainstorms(
  list: readonly SessionBrainstormTarget[],
  now: number,
): SessionBrainstormTarget[] {
  const next = list.filter((t) =>
    t.settledAt !== null
      ? now - t.settledAt <= SESSION_BRAINSTORM_SETTLE_GRACE_MS
      : now - t.startedAt <= SESSION_BRAINSTORM_MAX_ACTIVE_MS,
  );
  return next.length === list.length ? (list as SessionBrainstormTarget[]) : next;
}

/**
 * Filter detected brainstorm completions to ONLY those initiated in THIS session.
 * Prevents other users' or other browser sessions' brainstorm activity from popping up alerts here.
 */
export function filterCompletedBrainstormsForSession(
  completed: readonly CompletedBrainstorm[],
  next: Brainstorms,
  targets: readonly SessionBrainstormTarget[],
  now: number,
): CompletedBrainstorm[] {
  if (!completed.length || !targets.length) return [];
  const live = pruneSessionBrainstorms(targets, now);
  if (!live.length) return [];
  return completed.filter((item) => {
    const rootAsk = next.asks[item.rootId];
    if (!rootAsk) return false;
    return live.some((t) => {
      if (t.rootId !== null) return t.rootId === item.rootId;
      return t.cardId !== null && rootAsk.about === t.cardId;
    });
  });
}

export interface ActiveBrainstormTurn {
  /** Unique key linking the canvas indicator to the Jamie chat turn. */
  id: string;
  /** Jamie conversation session id where the turn was launched. */
  session: string;
  /** Target map card id (Initiative, Milestone, or Feature), if any. */
  cardId: string | null;
  /** Target brainstorm Question id, if triggered on/inside a question. */
  questionId: string | null;
  /** Root brainstorm Question id, if triggered on/inside a question. */
  rootId: string | null;
  /** Short label (card title or question text) shown in "Working now". */
  label: string;
  /** Epoch ms when the brainstorm turn was started. */
  startedAt: number;
  /** Option count on `questionId` when started, so arriving options clear the indicator. */
  initialOptionCount: number;
}

/** Add or replace an active brainstorm turn (deduped by id or same target card/question). */
export function addActiveBrainstorm(
  list: readonly ActiveBrainstormTurn[],
  turn: ActiveBrainstormTurn,
): ActiveBrainstormTurn[] {
  const next = list.filter(
    (t) =>
      t.id !== turn.id &&
      !(turn.questionId && t.questionId === turn.questionId) &&
      !(!turn.questionId && turn.cardId && !t.questionId && t.cardId === turn.cardId),
  );
  return [...next, turn];
}

/** Remove an active brainstorm turn when its Jamie turn finishes, fails, or is stopped. */
export function removeActiveBrainstorm(
  list: readonly ActiveBrainstormTurn[],
  id: string,
): ActiveBrainstormTurn[] {
  const next = list.filter((t) => t.id !== id);
  return next.length === list.length ? (list as ActiveBrainstormTurn[]) : next;
}

/** Clear any active brainstorm turn whose target question has gained new options in the graph. */
export function pruneCompletedBrainstorms(
  list: readonly ActiveBrainstormTurn[],
  b: Brainstorms | null | undefined,
): ActiveBrainstormTurn[] {
  if (!list.length || !b) return list as ActiveBrainstormTurn[];
  const next = list.filter((t) => {
    if (!t.questionId) return true;
    const ask = b.asks[t.questionId];
    if (!ask) return true;
    return ask.options.length <= t.initialOptionCount;
  });
  return next.length === list.length ? (list as ActiveBrainstormTurn[]) : next;
}

/** Find the active brainstorm turn for a map card (Initiative, Milestone, or Feature). */
export function activeBrainstormForCard(
  list: readonly ActiveBrainstormTurn[],
  cardId: string,
): ActiveBrainstormTurn | null {
  return list.find((t) => t.cardId === cardId) ?? null;
}

/** Find the active brainstorm turn for a specific brainstorm Question. */
export function activeBrainstormForQuestion(
  list: readonly ActiveBrainstormTurn[],
  questionId: string,
): ActiveBrainstormTurn | null {
  return list.find((t) => t.questionId === questionId) ?? null;
}

/** Set of Question ids currently being brainstormed by Jamie. */
export function activeBrainstormQuestionIds(list: readonly ActiveBrainstormTurn[]): Set<string> {
  const out = new Set<string>();
  for (const t of list) if (t.questionId) out.add(t.questionId);
  return out;
}

