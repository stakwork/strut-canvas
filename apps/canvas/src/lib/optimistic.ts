// A person's act shown the moment it is made: the `ops` input applied to what
// the page last read, before the run that writes it ends. The read after the
// run (or the change feed) replaces it with what the graph holds; a refused
// act reads the graph again and the toast says why. Each returns null when
// the act changes nothing it knows how to draw. Pure.
import { isCompletionMilestone, stateOf, wouldCreateCycle, type Card, type OpsInput, type Plan } from "./plan";
import type { Why } from "./why";
import type { Brainstorms, OutcomeVerdict } from "./brainstorm";

const without = (list: string[] | undefined, gone: ReadonlySet<string>) => (list ?? []).filter((x) => !gone.has(x));

/** The plan with one act applied: a rename, a status, the blocked flag, a dependency, a removal, or an added feature. */
export function patchPlan(plan: Plan, input: OpsInput): Plan | null {
  if (input.op === "add" && input.kind === "feature" && input.parent && input.text?.trim()) {
    const parent = plan.cards[input.parent];
    if (!parent || parent.pencil || parent.role !== "group") return null;
    const title = input.text.trim();
    const baseId = `__pending_feature_${parent.id}_${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32)}`;
    let tempId = baseId;
    let suffix = 1;
    while (plan.cards[tempId]) tempId = `${baseId}_${++suffix}`;
    const nextCard: Card = {
      id: tempId,
      role: "work",
      title,
      state: "idle",
      status: "planned",
      seq: Number.MAX_SAFE_INTEGER,
      at: Date.now(),
      by: "person",
      props: { name: title, status: "planned" },
    };
    return {
      ...plan,
      cards: { ...plan.cards, [tempId]: nextCard },
      kids: { ...plan.kids, [parent.id]: [...(plan.kids[parent.id] ?? []), tempId] },
      parent: { ...plan.parent, [tempId]: parent.id },
    };
  }
  if (input.op === "add" && input.kind === "milestone" && input.parent && input.text?.trim()) {
    const parent = plan.cards[input.parent];
    if (!parent || parent.pencil || parent.role !== "goal") return null;
    const title = input.text.trim();
    const baseId = `__pending_milestone_${parent.id}_${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32)}`;
    let tempId = baseId;
    let suffix = 1;
    while (plan.cards[tempId]) tempId = `${baseId}_${++suffix}`;
    const extra: Record<string, unknown> = {};
    if (input.value) {
      try {
        const parsed = JSON.parse(input.value);
        if (parsed && typeof parsed === "object") {
          if (typeof parsed.track === "string" && parsed.track.trim()) extra["track"] = parsed.track.trim();
          if (typeof parsed.track_parent === "string" && parsed.track_parent.trim()) extra["track_parent"] = parsed.track_parent.trim();
          if (typeof parsed.kind === "string" && parsed.kind.trim()) extra["kind"] = parsed.kind.trim().toLowerCase();
          if (typeof parsed.description === "string" && parsed.description.trim()) extra["description"] = parsed.description.trim();
        }
      } catch {
        // Ignore non-JSON value.
      }
    }
    const nextCard: Card = {
      id: tempId,
      role: "group",
      title,
      state: "idle",
      status: "planned",
      seq: Number.MAX_SAFE_INTEGER,
      at: Date.now(),
      by: "person",
      props: { name: title, status: "planned", ...extra },
    };
    const existingKids = plan.kids[parent.id] ?? [];
    const isComp = extra["kind"] === "completion";
    let nextKids: string[];
    if (!isComp && !extra["track"] && !extra["track_parent"]) {
      const firstCompIdx = existingKids.findIndex((id) => isCompletionMilestone(plan.cards[id]));
      if (firstCompIdx >= 0) {
        nextKids = [...existingKids.slice(0, firstCompIdx), tempId, ...existingKids.slice(firstCompIdx)];
      } else {
        nextKids = [...existingKids, tempId];
      }
    } else {
      nextKids = [...existingKids, tempId];
    }
    return {
      ...plan,
      cards: { ...plan.cards, [tempId]: nextCard },
      kids: { ...plan.kids, [parent.id]: nextKids },
      parent: { ...plan.parent, [tempId]: parent.id },
    };
  }
  if (input.op === "rename_track" && input.ref_id) {
    const oldTrack = (input.field ?? "").trim();
    const newTrack = (input.value ?? "").trim();
    const parentRef = (input.target ?? "").trim();
    const msIds = (plan.kids[input.ref_id] ?? []).filter((id) => plan.cards[id]?.role === "group");
    let changed = false;
    const cards = { ...plan.cards };
    for (const id of msIds) {
      const m = cards[id]!;
      if (m.pencil) continue;
      const mTrack = typeof m.props["track"] === "string" ? m.props["track"].trim() : "";
      const mParent = typeof m.props["track_parent"] === "string" ? m.props["track_parent"].trim() : "";
      if (mTrack === oldTrack && mParent === parentRef) {
        const props = { ...m.props };
        if (newTrack) props["track"] = newTrack;
        else delete props["track"];
        cards[id] = { ...m, props };
        changed = true;
      }
    }
    return changed ? { ...plan, cards } : null;
  }
  const c = input.ref_id ? plan.cards[input.ref_id] : undefined;
  if (!c || c.pencil) return null;
  if (input.op === "remove") {
    const gone = new Set<string>();
    const walk = (id: string) => {
      gone.add(id);
      for (const k of plan.kids[id] ?? []) walk(k);
    };
    walk(c.id);
    const cards = Object.fromEntries(Object.entries(plan.cards).filter(([id]) => !gone.has(id)));
    const kids = Object.fromEntries(Object.entries(plan.kids).filter(([id]) => !gone.has(id)).map(([id, ks]) => [id, without(ks, gone)]));
    const parent = Object.fromEntries(Object.entries(plan.parent).filter(([id]) => !gone.has(id)));
    const deps = Object.fromEntries(Object.entries(plan.deps).filter(([id]) => !gone.has(id)).map(([id, ds]) => [id, without(ds, gone)]).filter(([, ds]) => ds.length > 0));
    const blocks = Object.fromEntries(Object.entries(plan.blocks).filter(([id]) => !gone.has(id)).map(([id, bs]) => [id, without(bs, gone)]).filter(([, bs]) => bs.length > 0));
    return { cards, kids, parent, deps, blocks, goals: without(plan.goals, gone) };
  }
  if (input.op === "add_dep" && input.target) {
    const target = plan.cards[input.target];
    if (!target || target.pencil || c.role !== "work" || target.role !== "work") return null;
    if ((plan.deps[c.id] ?? []).includes(target.id)) return null;
    if (wouldCreateCycle(plan, c.id, target.id)) return null;
    const deps = { ...plan.deps, [c.id]: [...(plan.deps[c.id] ?? []), target.id] };
    const blocks = { ...plan.blocks, [target.id]: [...(plan.blocks[target.id] ?? []), c.id] };
    return { ...plan, deps, blocks };
  }
  if (input.op === "remove_dep" && input.target) {
    const curDeps = plan.deps[c.id] ?? [];
    if (!curDeps.includes(input.target)) return null;
    const nextDeps = curDeps.filter((x) => x !== input.target);
    const nextBlocks = (plan.blocks[input.target] ?? []).filter((x) => x !== c.id);
    const deps = { ...plan.deps };
    if (nextDeps.length) deps[c.id] = nextDeps;
    else delete deps[c.id];
    const blocks = { ...plan.blocks };
    if (nextBlocks.length) blocks[input.target] = nextBlocks;
    else delete blocks[input.target];
    return { ...plan, deps, blocks };
  }
  if (input.op === "move_feature" && input.target) {
    const dest = plan.cards[input.target];
    if (!dest || dest.pencil || c.role !== "work" || dest.role !== "group") return null;
    const oldParent = plan.parent[c.id];
    if (oldParent === dest.id) return null;
    const kids = { ...plan.kids };
    if (oldParent && kids[oldParent]) {
      kids[oldParent] = kids[oldParent]!.filter((x) => x !== c.id);
    }
    const destKids = [...(kids[dest.id] ?? []).filter((x) => x !== c.id), c.id].sort((x, y) => {
      const a = plan.cards[x]!, b = plan.cards[y]!;
      if (a.role !== "work" || b.role !== "work") return a.seq - b.seq || a.title.localeCompare(b.title);
      const sa = typeof a.props["sequence"] === "number", sb = typeof b.props["sequence"] === "number";
      if (sa !== sb) return sa ? -1 : 1;
      if (sa && sb && a.seq !== b.seq) return a.seq - b.seq;
      if (!sa) {
        const pa = stateOf(a.status) === "idle" ? 1 : 0, pb = stateOf(b.status) === "idle" ? 1 : 0;
        if (pa !== pb) return pa - pb;
      }
      return a.seq - b.seq || a.title.localeCompare(b.title);
    });
    kids[dest.id] = destKids;
    return { ...plan, kids, parent: { ...plan.parent, [c.id]: dest.id } };
  }
  let next: Card | null = null;
  if (input.op === "edit" && input.field && input.value !== undefined) {
    if (input.field === "sequence") {
      const trimmed = input.value.trim();
      if (!trimmed) {
        const { sequence: _seq, ...rest } = c.props;
        next = { ...c, seq: Number.MAX_SAFE_INTEGER, props: rest };
      } else {
        const n = Number(trimmed);
        if (!Number.isFinite(n) || (c.role === "work" && (!Number.isInteger(n) || n < 1))) return null;
        next = { ...c, seq: n, props: { ...c.props, sequence: n } };
      }
    } else if ((input.field === "track" || input.field === "track_parent" || input.field === "kind") && !input.value.trim()) {
      const props = { ...c.props };
      delete props[input.field];
      next = { ...c, props };
    } else {
      const props = { ...c.props, [input.field]: input.value };
      next = { ...c, props, ...(input.field === "name" && input.value ? { title: input.value } : {}) };
    }
  } else if (input.op === "set_status" && input.value) {
    const v = input.value.toLowerCase();
    const { suggested_status: _s, suggested_status_reason: _sr, suggested_status_at: _sa, ...rest } = c.props;
    if (v === "blocked") next = { ...c, state: "block", props: { ...rest, blocked: true, ...(input.reason ? { blocked_reason: input.reason } : {}) } };
    else next = { ...c, status: v, state: stateOf(v, false), props: { ...rest, status: v, blocked: false } };
  } else if (input.op === "confirm_status") {
    const v = typeof c.props["suggested_status"] === "string" ? c.props["suggested_status"].trim().toLowerCase() : "";
    if (v) {
      const reason = typeof c.props["suggested_status_reason"] === "string" ? c.props["suggested_status_reason"].trim() : "";
      const { suggested_status: _s, suggested_status_reason: _sr, suggested_status_at: _sa, ...rest } = c.props;
      if (v === "blocked") next = { ...c, state: "block", props: { ...rest, blocked: true, ...(reason ? { blocked_reason: reason } : {}) } };
      else next = { ...c, status: v, state: stateOf(v, false), props: { ...rest, status: v, blocked: false } };
    }
  } else if (input.op === "dismiss_status") {
    const { suggested_status: _s, suggested_status_reason: _sr, suggested_status_at: _sa, ...rest } = c.props;
    next = { ...c, props: rest };
  }
  if (!next) return null;
  const cards = { ...plan.cards, [c.id]: next };
  if (input.op === "edit" && input.field === "sequence") {
    const pid = plan.parent[c.id];
    if (pid && plan.kids[pid]) {
      const sorted = [...plan.kids[pid]!].sort((x, y) => {
        const a = cards[x]!, b = cards[y]!;
        if (a.role !== "work" || b.role !== "work") return a.seq - b.seq || a.title.localeCompare(b.title);
        const sa = typeof a.props["sequence"] === "number", sb = typeof b.props["sequence"] === "number";
        if (sa !== sb) return sa ? -1 : 1;
        if (sa && sb && a.seq !== b.seq) return a.seq - b.seq;
        if (!sa) {
          const pa = stateOf(a.status) === "idle" ? 1 : 0, pb = stateOf(b.status) === "idle" ? 1 : 0;
          if (pa !== pb) return pa - pb;
        }
        return a.seq - b.seq || a.title.localeCompare(b.title);
      });
      return { ...plan, cards, kids: { ...plan.kids, [pid]: sorted } };
    }
  }
  return { ...plan, cards };
}

/** The why with one act applied: a requirement accepted, dropped or undecided; a story's, requirement's or brief's
 *  words; a story or requirement removed. */
export function patchWhy(why: Why, input: OpsInput): Why | null {
  const id = input.ref_id;
  if (!id) return null;
  const r = why.requirements[id];
  const s = why.stories[id];
  if (r && (input.op === "accept" || input.op === "drop" || input.op === "reset")) {
    const status = input.op === "accept" ? "accepted" : input.op === "drop" ? "dropped" : "proposed";
    return { ...why, requirements: { ...why.requirements, [id]: { ...r, status } } };
  }
  if (input.op === "edit" && input.field === "text" && input.value) {
    if (r) return { ...why, requirements: { ...why.requirements, [id]: { ...r, text: input.value } } };
    if (s) return { ...why, stories: { ...why.stories, [id]: { ...s, text: input.value } } };
    const goal = Object.keys(why.briefId).find((g) => why.briefId[g] === id);
    if (goal) return { ...why, brief: { ...why.brief, [goal]: input.value } };
    return null;
  }
  if (input.op === "remove" && (r || s)) {
    const gone = new Set([id, ...(s?.requirements ?? [])]);
    const requirements = Object.fromEntries(Object.entries(why.requirements).filter(([k]) => !gone.has(k)));
    const stories = Object.fromEntries(Object.entries(why.stories).filter(([k]) => !gone.has(k)).map(([k, v]) => [k, { ...v, requirements: without(v.requirements, gone) }]));
    const byGoal = Object.fromEntries(Object.entries(why.byGoal).map(([g, list]) => [g, without(list, gone)]));
    const answers = Object.fromEntries(Object.entries(why.answers).filter(([k]) => !gone.has(k)));
    const serves = Object.fromEntries(Object.entries(why.serves).map(([k, list]) => [k, without(list, gone)]));
    return { ...why, requirements, stories, byGoal, answers, serves };
  }
  return null;
}

/** The brainstorms with one act applied: an option chosen or un-chosen, a question's or option's words, a question or
 *  option removed. */
export function patchBrainstorms(b: Brainstorms, input: OpsInput): Brainstorms | null {
  const id = input.ref_id;
  if (!id) return null;
  const o = b.choices[id];
  const q = b.asks[id];
  const asker = o ? Object.values(b.asks).find((a) => a.options.includes(id)) : undefined;
  if (o && asker && (input.op === "choose" || input.op === "unchoose")) {
    const choices = { ...b.choices };
    if (input.op === "choose") {
      for (const k of asker.options) {
        if (choices[k]) {
          choices[k] = k === id
            ? { ...choices[k]!, state: "chosen", minimized: false, minimizedBy: null, minimizedAt: null }
            : { ...choices[k]!, state: "rejected" };
        }
      }
      return { ...b, choices, asks: { ...b.asks, [asker.id]: { ...asker, open: false } } };
    }
    choices[id] = { ...o, state: "open", said: null };
    const still = asker.options.some((k) => k !== id && choices[k]?.state === "chosen");
    if (!still) for (const k of asker.options) if (choices[k]?.state === "rejected") choices[k] = { ...choices[k]!, state: "open" };
    return { ...b, choices, asks: { ...b.asks, [asker.id]: { ...asker, open: !still } } };
  }
  if (o && input.op === "minimize") {
    if (o.state === "chosen") return null;
    return {
      ...b,
      choices: {
        ...b.choices,
        [id]: { ...o, minimized: true, minimizedBy: "You", minimizedAt: Date.now() },
      },
    };
  }
  if (o && input.op === "revive") {
    return {
      ...b,
      choices: {
        ...b.choices,
        [id]: { ...o, minimized: false, minimizedBy: null, minimizedAt: null },
      },
    };
  }
  if (q && (input.op === "dismiss" || input.op === "undismiss")) {
    const nextDismissed = input.op === "dismiss";
    const asks = {
      ...b.asks,
      [id]: {
        ...q,
        dismissed: nextDismissed,
        dismissedBy: nextDismissed ? "You" : null,
        dismissedAt: nextDismissed ? new Date().toISOString() : null,
      },
    };
    const openMemo = new Map<string, boolean>();
    const openOf = (k: string, depth = 0): boolean => {
      const a = asks[k];
      if (!a || a.dismissed) return false;
      if (a.options.length || !a.subs.length || depth > 30) return a.open;
      if (!openMemo.has(k)) openMemo.set(k, a.subs.some((s) => openOf(s, depth + 1)));
      return openMemo.get(k)!;
    };
    for (const a of Object.values(asks)) {
      if (!a.options.length && a.subs.length) {
        asks[a.id] = { ...a, open: openOf(a.id) };
      }
    }
    return { ...b, asks };
  }
  if (input.op === "set_outcome" && q) {
    const nextOutcome: OutcomeVerdict | null =
      input.value !== undefined
        ? input.value === "worked_well" || input.value === "mixed" || input.value === "revisit"
          ? input.value
          : null
        : q.outcome;
    const nextNote = input.text !== undefined ? input.text.trim() : q.outcomeNote;
    return {
      ...b,
      asks: {
        ...b.asks,
        [id]: { ...q, outcome: nextOutcome, outcomeNote: nextNote, outcomeAt: new Date().toISOString() },
      },
    };
  }
  if (input.op === "edit" && input.field === "text" && input.value) {
    if (q) return { ...b, asks: { ...b.asks, [id]: { ...q, text: input.value } } };
    if (o) return { ...b, choices: { ...b.choices, [id]: { ...o, text: input.value } } };
    return null;
  }
  if (input.op === "remove" && (q || o)) {
    // The card and what hangs under it: a question's options and sub-questions, an option's follow-ups, and theirs.
    const gone = new Set<string>();
    const walk = (k: string) => {
      if (gone.has(k)) return;
      gone.add(k);
      for (const x of b.asks[k]?.options ?? []) walk(x);
      for (const x of b.asks[k]?.subs ?? []) walk(x);
      for (const x of b.choices[k]?.asks ?? []) walk(x);
    };
    walk(id);
    const asks = Object.fromEntries(Object.entries(b.asks).filter(([k]) => !gone.has(k)).map(([k, a]) => [k, { ...a, options: without(a.options, gone), subs: without(a.subs, gone) }]));
    // Recompute topic openness in case the last open sub-decision under a topic was dismissed.
    const openMemo = new Map<string, boolean>();
    const openOf = (k: string, depth = 0): boolean => {
      const a = asks[k];
      if (!a) return false;
      if (a.options.length || !a.subs.length || depth > 30) return a.open;
      if (!openMemo.has(k)) openMemo.set(k, a.subs.some((s) => openOf(s, depth + 1)));
      return openMemo.get(k)!;
    };
    for (const a of Object.values(asks)) {
      if (!a.options.length && a.subs.length) a.open = openOf(a.id);
    }
    const choices = Object.fromEntries(Object.entries(b.choices).filter(([k]) => !gone.has(k)).map(([k, c]) => [k, { ...c, asks: without(c.asks, gone) }]));
    const byCard = Object.fromEntries(Object.entries(b.byCard).map(([k, list]) => [k, without(list, gone)]));
    const producedBy = Object.fromEntries(
      Object.entries(b.producedBy ?? {})
        .map(([k, list]) => [k, without(list, gone)])
        .filter(([, list]) => list.length > 0),
    );
    const calls = b.calls ? b.calls.filter((r) => !gone.has(r.id)) : undefined;
    return { asks, choices, byCard, producedBy, ...(calls ? { calls } : {}) };
  }
  return null;
}
