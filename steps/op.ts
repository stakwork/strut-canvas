import { z, defineStep } from "strut";
import {
  ARCHITECTURE,
  BRIEF,
  FEATURE,
  HAS_ARCHITECTURE,
  HAS_BRIEF,
  HAS_FEATURE,
  HAS_MILESTONE,
  HAS_REQUIREMENT,
  HAS_STORY,
  INITIATIVE,
  MILESTONE,
  OPTION,
  PLAN_TYPES,
  QUESTION,
  REQUIREMENT,
  STORY,
  actorOf,
  call,
  clip,
  getNode,
  getNodes,
  isTrue,
  linked,
  live,
  normStatus,
  initiativeNamed,
  jobsOf,
  normBuildsIn,
  reposOf,
} from "./_canvas.js";
import { addByPerson, choose, unchoose } from "./_brainstorm.js";
import { removeCard, restoreCard } from "./_remove.js";

const WHO = "stadeum/canvas/op";

const EDITABLE: Record<string, string[]> = {
  [INITIATIVE]: ["name", "status", "description", "target_date"],
  [BRIEF]: ["text", "name"],
  [STORY]: ["text", "name"],
  [REQUIREMENT]: ["text", "name"],
  [MILESTONE]: ["name", "sequence", "status", "description", "due_date"],
  [FEATURE]: ["name", "status", "description", "sequence"],
  [ARCHITECTURE]: ["name", "description", "diagram", "builds_in", "repos"],
  [QUESTION]: ["text", "name"],
  [OPTION]: ["text", "name"],
};
/** Fields a person may empty; the rest need a value. */
const CLEARABLE = new Set(["diagram", "description", "target_date", "due_date", "repos"]);
// A feature's sequence is optional (unset by default), so a person may clear it; a milestone's is required.
const clearable = (type: string, field: string) => CLEARABLE.has(field) || (type === FEATURE && field === "sequence");
const TEXT_NAMED = new Set([STORY, REQUIREMENT, QUESTION, OPTION]);
const ADD: Record<string, { edge: string; type: string; parent: string }> = {
  brief: { edge: HAS_BRIEF, type: BRIEF, parent: INITIATIVE },
  story: { edge: HAS_STORY, type: STORY, parent: INITIATIVE },
  requirement: { edge: HAS_REQUIREMENT, type: REQUIREMENT, parent: STORY },
  milestone: { edge: HAS_MILESTONE, type: MILESTONE, parent: INITIATIVE },
  feature: { edge: HAS_FEATURE, type: FEATURE, parent: MILESTONE },
  architecture: { edge: HAS_ARCHITECTURE, type: ARCHITECTURE, parent: FEATURE },
};

const SUGGESTED_KEYS = ["suggested_status", "suggested_status_reason", "suggested_status_at"] as const;

interface ChatLink {
  session: string;
  title?: string | null;
  linked_by?: "person" | "auto";
  linked_at?: string;
  why?: string | null;
}

function chatsOf(raw: unknown): ChatLink[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    const out: ChatLink[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (typeof item === "string") {
        const s = item.trim();
        if (s && !seen.has(s)) { seen.add(s); out.push({ session: s }); }
      } else if (item && typeof item === "object") {
        const s = String((item as any).session ?? "").trim();
        if (s && !seen.has(s)) {
          seen.add(s);
          const entry: ChatLink = { session: s };
          if ((item as any).title != null && String((item as any).title).trim()) entry.title = String((item as any).title).trim();
          if ((item as any).linked_by === "person" || (item as any).linked_by === "auto") entry.linked_by = (item as any).linked_by;
          if ((item as any).linked_at != null && String((item as any).linked_at).trim()) entry.linked_at = String((item as any).linked_at).trim();
          if ((item as any).why != null && String((item as any).why).trim()) entry.why = String((item as any).why).trim();
          out.push(entry);
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

function unlinkedOf(raw: unknown): string[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map((x) => String(x ?? "").trim()).filter(Boolean))];
  } catch {
    return [];
  }
}

const presentKeys = (props: Record<string, unknown>, keys: readonly string[]) =>
  keys.filter((k) => props[k] !== undefined && props[k] !== null);

const DEPENDS_ON = "DEPENDS_ON";
const PARENT_OF = "PARENT_OF";
const ABOUT = "ABOUT";
const PRODUCED = "PRODUCED";
const OUTCOME_VALUES = new Set(["worked_well", "mixed", "revisit"]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function editOptionExt(ctx: any, ref: string, nodeData: Record<string, unknown>, toDelete: string[]) {
  const payload = {
    ref_id: ref,
    ...(Object.keys(nodeData).length ? { node_data: nodeData } : {}),
    ...(toDelete.length ? { properties_to_be_deleted: toDelete } : {}),
  };
  try {
    return await call(ctx, "graph/edit-node", payload, WHO);
  } catch (err) {
    const msg = String((err as { message?: unknown })?.message ?? err);
    if (!/attribute is not declared/i.test(msg)) throw err;
    await call(
      ctx,
      "graph/create-schema",
      {
        type: OPTION,
        attributes: {
          minimized: "?boolean",
          minimized_by: "?string",
          minimized_at: "?int",
        },
      },
      WHO,
    );
    return await call(ctx, "graph/edit-node", payload, WHO);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function editQuestionExt(ctx: any, ref: string, nodeData: Record<string, unknown>, toDelete: string[]) {
  const payload = {
    ref_id: ref,
    ...(Object.keys(nodeData).length ? { node_data: nodeData } : {}),
    ...(toDelete.length ? { properties_to_be_deleted: toDelete } : {}),
  };
  try {
    return await call(ctx, "graph/edit-node", payload, WHO);
  } catch (err) {
    const msg = String((err as { message?: unknown })?.message ?? err);
    if (!/attribute is not declared/i.test(msg)) throw err;
    await call(
      ctx,
      "graph/create-schema",
      {
        type: QUESTION,
        attributes: {
          outcome: "?string",
          outcome_note: "?string",
          outcome_at: "?string",
          outcome_by: "?string",
          anchor_hint: "?string",
        },
      },
      WHO,
    );
    return await call(ctx, "graph/edit-node", payload, WHO);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function initOfQuestion(ctx: any, qRef: string): Promise<string | null> {
  let cur = qRef;
  const seen = new Set<string>([cur]);
  for (let i = 0; i < 24; i++) {
    const parents = await linked(ctx, cur, PARENT_OF, "reverse", { who: WHO });
    const next = parents.find((p) => !seen.has(p.ref_id));
    if (!next) break;
    seen.add(next.ref_id);
    cur = next.ref_id;
  }
  const abouts = await linked(ctx, cur, ABOUT, "forward", { who: WHO });
  const aboutNodes = await getNodes(ctx, abouts.map((a) => a.ref_id), WHO);
  for (const a of aboutNodes.values()) {
    if (!live(a.properties)) continue;
    if (a.node_type === INITIATIVE) return a.ref_id;
    if (a.node_type === MILESTONE) {
      const inits = await linked(ctx, a.ref_id, HAS_MILESTONE, "reverse", { who: WHO });
      const initNodes = await getNodes(ctx, inits.map((x) => x.ref_id), WHO);
      for (const ini of initNodes.values()) {
        if (live(ini.properties) && ini.node_type === INITIATIVE) return ini.ref_id;
      }
    }
    if (a.node_type === FEATURE) {
      const ini = await initOfFeature(ctx, a.ref_id);
      if (ini) return ini;
    }
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function initOfFeature(ctx: any, featRef: string): Promise<string | null> {
  const parents = await linked(ctx, featRef, HAS_FEATURE, "reverse", { who: WHO });
  const parentNodes = await getNodes(ctx, parents.map((p) => p.ref_id), WHO);
  for (const p of parentNodes.values()) {
    if (!live(p.properties)) continue;
    if (p.node_type === INITIATIVE) return p.ref_id;
    if (p.node_type === MILESTONE) {
      const inits = await linked(ctx, p.ref_id, HAS_MILESTONE, "reverse", { who: WHO });
      const initNodes = await getNodes(ctx, inits.map((i) => i.ref_id), WHO);
      for (const ini of initNodes.values()) {
        if (live(ini.properties) && ini.node_type === INITIATIVE) return ini.ref_id;
      }
    }
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function initiativeFeatures(ctx: any, initRef: string): Promise<string[]> {
  const [msLinks, looseLinks] = await Promise.all([
    linked(ctx, initRef, HAS_MILESTONE, "forward", { who: WHO }),
    linked(ctx, initRef, HAS_FEATURE, "forward", { who: WHO }),
  ]);
  const msNodes = await getNodes(ctx, msLinks.map((m) => m.ref_id), WHO);
  const liveMsIds = [...msNodes.values()].filter((m) => live(m.properties)).map((m) => m.ref_id);
  const msFeatLists = await Promise.all(liveMsIds.map((m) => linked(ctx, m, HAS_FEATURE, "forward", { who: WHO })));
  const allFeatIds = [...new Set([...msFeatLists.flat().map((f) => f.ref_id), ...looseLinks.map((f) => f.ref_id)])];
  const featNodes = await getNodes(ctx, allFeatIds, WHO);
  return [...featNodes.values()].filter((f) => live(f.properties)).map((f) => f.ref_id);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function depAdjacency(ctx: any, featIds: string[]): Promise<Map<string, Set<string>>> {
  const featSet = new Set(featIds);
  const adj = new Map<string, Set<string>>();
  for (let i = 0; i < featIds.length; i += 1000) {
    const batch = featIds.slice(i, i + 1000);
    const rest = featIds.length > 1000 ? [...featIds.slice(0, i), ...featIds.slice(i + 1000)] : [];
    const er = await call(ctx, "graph/graph-edges", { ref_ids: batch, ...(rest.length ? { among: rest.slice(0, 5000) } : {}) }, WHO);
    for (const e of (er?.edges ?? []) as Array<{ source: string; target: string; edge_type: string }>) {
      if (e.edge_type !== DEPENDS_ON || !featSet.has(e.source) || !featSet.has(e.target) || e.source === e.target) continue;
      if (!adj.has(e.source)) adj.set(e.source, new Set());
      adj.get(e.source)!.add(e.target);
    }
  }
  return adj;
}

function reaches(adj: Map<string, Set<string>>, start: string, goal: string): boolean {
  const seen = new Set<string>([start]);
  const q: string[] = [start];
  while (q.length) {
    const cur = q.shift()!;
    for (const next of adj.get(cur) ?? []) {
      if (next === goal) return true;
      if (!seen.has(next)) {
        seen.add(next);
        q.push(next);
      }
    }
  }
  return false;
}

export default defineStep({
  type: "stadeum/canvas/op",
  description:
    "A person's act on the canvas, with no model: accept | drop | reset (a requirement's status) | set_status { ref_id, value, reason? } " +
    "(planned, active, done, dropped on an initiative, milestone or feature; blocked sets the card's blocked flag beside its status, " +
    "any other value clears it; clears any suggested status) | confirm_status { ref_id } | dismiss_status { ref_id } | " +
    "link_work { ref_id, kind: chat|job, value, text?, reason? } | unlink_work { ref_id, kind: chat|job, value } | " +
    "add_dep { ref_id, target } | remove_dep { ref_id, target } (feature dependencies within the same initiative, rejecting self-edges and cycles) | " +
    "move_feature { ref_id, target } (move a feature to another milestone in the same initiative) | " +
    "edit { ref_id, field, value } | remove { ref_id, reason? } (the card and everything under it, kept so " +
    "it can be restored; refused once work has started on it) | restore { ref_id } | add { kind, parent?, text } (kind initiative, " +
    "brief, story, requirement, milestone, feature or architecture) | add_question { parent? | about, text, value? } | add_option { parent, text, value? } | " +
    "choose { ref_id, reason? } | unchoose { ref_id, reason? } | minimize { ref_id } | revive { ref_id } | set_outcome { ref_id, value?, text? } | " +
    "merge_brainstorm { ref_id, target, text?, value }. The Infinite Canvas app runs it through the `ops` workflow, as the viewer.",
  effect: "write",
  input: z.object({
    op: z.enum(["accept", "drop", "reset", "set_status", "confirm_status", "dismiss_status", "link_work", "unlink_work", "add_dep", "remove_dep", "move_feature", "edit", "remove", "restore", "add", "add_question", "add_option", "choose", "unchoose", "minimize", "revive", "set_outcome", "merge_brainstorm"]),
    ref_id: z.string().optional(),
    target: z.string().optional(),
    field: z.string().optional(),
    value: z.string().optional(),
    kind: z.enum(["initiative", "brief", "story", "requirement", "milestone", "feature", "architecture", "chat", "job"]).optional(),
    parent: z.string().optional(),
    about: z.string().optional(),
    text: z.string().optional(),
    reason: z.string().optional(),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const need = (v: unknown, what: string) => {
      const s = String(v ?? "").trim();
      if (!s) throw new Error(`${WHO}: ${what} is needed for ${cfg.op}`);
      return s;
    };
    const get = async (ref: string) => {
      const n = await getNode(ctx, ref, WHO);
      if (!n || !live(n.properties)) throw new Error(`${WHO}: ${ref} not found (wrong ref, or removed)`);
      return n;
    };
    const label = (p: Record<string, unknown>, name?: string) => clip(String(p["name"] ?? p["text"] ?? name ?? ""), 80);
    const by = actorOf(ctx);
    const stamp = () => ({ author: by ?? "person", created_by_kind: "human" });

    const setStatus = async (ref: string, raw: unknown, opts?: { opName?: string; reason?: string; node?: any }) => {
      const n = opts?.node ?? (await get(ref));
      if (!PLAN_TYPES.includes(n.node_type)) throw new Error(`${WHO}: a ${n.node_type} has no status to set`);
      const status = normStatus(raw, WHO);
      const was = (n.properties["status"] as string) ?? null;
      const wasBlocked = isTrue(n.properties["blocked"]);
      const toDelete = presentKeys(n.properties, SUGGESTED_KEYS);
      const opName = opts?.opName ?? "set_status";
      if (status === "blocked") {
        const reason = String(opts?.reason ?? cfg.reason ?? "").trim();
        await call(ctx, "graph/edit-node", {
          ref_id: ref,
          node_data: { blocked: true, ...(reason ? { blocked_reason: reason } : {}) },
          ...(toDelete.length ? { properties_to_be_deleted: toDelete } : {}),
        }, WHO);
        return { op: opName, ref_id: ref, node_type: n.node_type, status: "blocked", text: `${n.node_type} "${label(n.properties)}" is blocked${reason ? ` (${reason})` : ""}; its status stays ${was ?? "unset"}.` };
      }
      const data: Record<string, unknown> = {};
      if (was !== status) data["status"] = status;
      if (status === "done" && !n.properties["completed_at"]) data["completed_at"] = new Date().toISOString();
      if (wasBlocked) {
        data["blocked"] = false;
        if (n.properties["blocked_reason"] !== undefined && n.properties["blocked_reason"] !== null) toDelete.push("blocked_reason");
      }
      if (Object.keys(data).length || toDelete.length) {
        await call(ctx, "graph/edit-node", {
          ref_id: ref,
          ...(Object.keys(data).length ? { node_data: data } : {}),
          ...(toDelete.length ? { properties_to_be_deleted: toDelete } : {}),
        }, WHO);
      }
      return { op: opName, ref_id: ref, node_type: n.node_type, status, text: `${n.node_type} "${label(n.properties)}": ${wasBlocked ? "blocked" : was ?? "unset"} → ${status}.` };
    };

    switch (cfg.op) {
      case "set_status":
        return setStatus(need(cfg.ref_id, "ref_id"), need(cfg.value, "value"));
      case "confirm_status": {
        const ref = need(cfg.ref_id, "ref_id");
        const n = await get(ref);
        if (!PLAN_TYPES.includes(n.node_type)) throw new Error(`${WHO}: a ${n.node_type} has no suggested status to confirm`);
        const suggested = String(n.properties["suggested_status"] ?? "").trim();
        if (!suggested) throw new Error(`${WHO}: ${n.node_type} "${label(n.properties)}" has no suggested status to confirm`);
        const reason = String(cfg.reason ?? n.properties["suggested_status_reason"] ?? "").trim();
        return setStatus(ref, suggested, { opName: "confirm_status", reason, node: n });
      }
      case "dismiss_status": {
        const ref = need(cfg.ref_id, "ref_id");
        const n = await get(ref);
        if (!PLAN_TYPES.includes(n.node_type)) throw new Error(`${WHO}: a ${n.node_type} has no suggested status to dismiss`);
        const toDelete = presentKeys(n.properties, SUGGESTED_KEYS);
        const was = String(n.properties["suggested_status"] ?? "").trim() || null;
        if (toDelete.length) {
          await call(ctx, "graph/edit-node", { ref_id: ref, properties_to_be_deleted: toDelete }, WHO);
        }
        return {
          op: "dismiss_status",
          ref_id: ref,
          node_type: n.node_type,
          status: (n.properties["status"] as string) ?? null,
          dismissed: was,
          text: was
            ? `Dismissed suggested status "${was}" on ${n.node_type} "${label(n.properties)}".`
            : `${n.node_type} "${label(n.properties)}" had no suggested status.`,
        };
      }
      case "link_work": {
        const ref = need(cfg.ref_id, "ref_id");
        const kind = cfg.kind;
        if (kind !== "chat" && kind !== "job") throw new Error(`${WHO}: link_work needs kind "chat" or "job"`);
        const val = need(cfg.value, "value");
        const n = await get(ref);
        if (!PLAN_TYPES.includes(n.node_type)) throw new Error(`${WHO}: work can only be linked to an Initiative, Milestone or Feature, not a ${n.node_type}`);
        const unlinked = unlinkedOf(n.properties["unlinked_work"]);
        const nextUnlinked = unlinked.filter((x) => x !== val);
        const unlinkedChanged = nextUnlinked.length !== unlinked.length;
        const data: Record<string, unknown> = {};
        const toDelete: string[] = [];
        if (unlinkedChanged) {
          if (nextUnlinked.length) data["unlinked_work"] = JSON.stringify(nextUnlinked);
          else if (n.properties["unlinked_work"] !== undefined && n.properties["unlinked_work"] !== null) toDelete.push("unlinked_work");
        }
        if (kind === "job") {
          const jobs = jobsOf(n.properties["jobs"]);
          const already = jobs.includes(val);
          const nextJobs = already ? jobs : [...jobs, val];
          if (!already) data["jobs"] = JSON.stringify(nextJobs);
          if (Object.keys(data).length || toDelete.length) {
            await call(ctx, "graph/edit-node", {
              ref_id: ref,
              ...(Object.keys(data).length ? { node_data: data } : {}),
              ...(toDelete.length ? { properties_to_be_deleted: toDelete } : {}),
            }, WHO);
          }
          return {
            op: "link_work",
            ref_id: ref,
            node_type: n.node_type,
            kind,
            value: val,
            already,
            jobs: nextJobs,
            text: already
              ? `Job ${val} is already linked to ${n.node_type} "${label(n.properties)}".`
              : `Linked job ${val} to ${n.node_type} "${label(n.properties)}".`,
          };
        }
        const chats = chatsOf(n.properties["chats"]);
        const idx = chats.findIndex((c) => c.session === val);
        const title = String(cfg.text ?? "").trim() || null;
        const why = String(cfg.reason ?? "").trim() || null;
        let already = false;
        let nextChats = chats;
        if (idx >= 0) {
          already = true;
          const prev = chats[idx]!;
          const updated: ChatLink = {
            ...prev,
            linked_by: "person",
            ...(title && !prev.title ? { title } : {}),
            ...(why && !prev.why ? { why } : {}),
          };
          if (prev.linked_by !== updated.linked_by || prev.title !== updated.title || prev.why !== updated.why) {
            nextChats = chats.map((c, i) => (i === idx ? updated : c));
            data["chats"] = JSON.stringify(nextChats);
          }
        } else {
          const entry: ChatLink = {
            session: val,
            ...(title ? { title } : {}),
            linked_by: "person",
            linked_at: new Date().toISOString(),
            ...(why ? { why } : {}),
          };
          nextChats = [...chats, entry];
          data["chats"] = JSON.stringify(nextChats);
        }
        if (Object.keys(data).length || toDelete.length) {
          await call(ctx, "graph/edit-node", {
            ref_id: ref,
            ...(Object.keys(data).length ? { node_data: data } : {}),
            ...(toDelete.length ? { properties_to_be_deleted: toDelete } : {}),
          }, WHO);
        }
        return {
          op: "link_work",
          ref_id: ref,
          node_type: n.node_type,
          kind,
          value: val,
          already,
          chats: nextChats,
          text: already
            ? `Chat "${title ?? val}" is already linked to ${n.node_type} "${label(n.properties)}".`
            : `Linked chat "${title ?? val}" to ${n.node_type} "${label(n.properties)}".`,
        };
      }
      case "unlink_work": {
        const ref = need(cfg.ref_id, "ref_id");
        const kind = cfg.kind;
        if (kind !== "chat" && kind !== "job") throw new Error(`${WHO}: unlink_work needs kind "chat" or "job"`);
        const val = need(cfg.value, "value");
        const n = await get(ref);
        if (!PLAN_TYPES.includes(n.node_type)) throw new Error(`${WHO}: work can only be unlinked from an Initiative, Milestone or Feature, not a ${n.node_type}`);
        const unlinked = unlinkedOf(n.properties["unlinked_work"]);
        const nextUnlinked = unlinked.includes(val) ? unlinked : [...unlinked, val];
        const data: Record<string, unknown> = {};
        if (!unlinked.includes(val)) data["unlinked_work"] = JSON.stringify(nextUnlinked);
        let wasPresent = false;
        if (kind === "job") {
          const jobs = jobsOf(n.properties["jobs"]);
          const nextJobs = jobs.filter((j) => j !== val);
          wasPresent = nextJobs.length !== jobs.length;
          if (wasPresent) data["jobs"] = JSON.stringify(nextJobs);
        } else {
          const chats = chatsOf(n.properties["chats"]);
          const nextChats = chats.filter((c) => c.session !== val);
          wasPresent = nextChats.length !== chats.length;
          if (wasPresent) data["chats"] = JSON.stringify(nextChats);
        }
        if (Object.keys(data).length) {
          await call(ctx, "graph/edit-node", { ref_id: ref, node_data: data }, WHO);
        }
        return {
          op: "unlink_work",
          ref_id: ref,
          node_type: n.node_type,
          kind,
          value: val,
          removed: wasPresent,
          unlinked_work: nextUnlinked,
          text: wasPresent
            ? `Unlinked ${kind} ${val} from ${n.node_type} "${label(n.properties)}".`
            : `${kind === "chat" ? "Chat" : "Job"} ${val} was not linked to ${n.node_type} "${label(n.properties)}" (recorded as unlinked).`,
        };
      }
      case "add_dep": {
        const ref = need(cfg.ref_id, "ref_id");
        const target = need(cfg.target, "target");
        if (ref === target) throw new Error(`${WHO}: a feature cannot depend on itself`);
        const [a, b] = await Promise.all([get(ref), get(target)]);
        if (a.node_type !== FEATURE) throw new Error(`${WHO}: add_dep requires a Feature as ref_id, not a ${a.node_type}`);
        if (b.node_type !== FEATURE) throw new Error(`${WHO}: add_dep requires a Feature as target, not a ${b.node_type}`);
        const [initA, initB] = await Promise.all([initOfFeature(ctx, ref), initOfFeature(ctx, target)]);
        if (!initA || !initB || initA !== initB) {
          throw new Error(`${WHO}: "${label(a.properties)}" and "${label(b.properties)}" must belong to the same initiative`);
        }
        const featIds = await initiativeFeatures(ctx, initA);
        const adj = await depAdjacency(ctx, featIds);
        if (adj.get(ref)?.has(target)) {
          return {
            op: "add_dep",
            ref_id: ref,
            target,
            already: true,
            text: `"${label(a.properties)}" already depends on "${label(b.properties)}".`,
          };
        }
        if (reaches(adj, target, ref)) {
          throw new Error(`${WHO}: adding "${label(a.properties)}" → "${label(b.properties)}" would create a circular dependency. Nothing was changed.`);
        }
        await call(ctx, "graph/create-triplet", { source_ref_id: ref, edge_type: DEPENDS_ON, target_ref_id: target, create_schema_if_missing: true }, WHO);
        return {
          op: "add_dep",
          ref_id: ref,
          target,
          already: false,
          text: `"${label(a.properties)}" now depends on "${label(b.properties)}".`,
        };
      }
      case "remove_dep": {
        const ref = need(cfg.ref_id, "ref_id");
        const target = need(cfg.target, "target");
        const a = await get(ref);
        if (a.node_type !== FEATURE) throw new Error(`${WHO}: remove_dep requires a Feature as ref_id, not a ${a.node_type}`);
        const b = await getNode(ctx, target, WHO);
        const er = await call(ctx, "graph/graph-edges", { ref_ids: [ref], among: [target] }, WHO);
        const exists = ((er?.edges ?? []) as Array<{ source: string; target: string; edge_type: string }>).some(
          (e) => e.edge_type === DEPENDS_ON && e.source === ref && e.target === target,
        );
        const targetLabel = b ? label(b.properties) : target;
        if (!exists) {
          return {
            op: "remove_dep",
            ref_id: ref,
            target,
            removed: false,
            text: `"${label(a.properties)}" did not depend on "${targetLabel}".`,
          };
        }
        await call(ctx, "graph/delete-edge", { source_ref_id: ref, edge_type: DEPENDS_ON, target_ref_id: target }, WHO);
        return {
          op: "remove_dep",
          ref_id: ref,
          target,
          removed: true,
          text: `Removed dependency: "${label(a.properties)}" no longer depends on "${targetLabel}".`,
        };
      }
      case "move_feature": {
        const ref = need(cfg.ref_id, "ref_id");
        const target = need(cfg.target, "target");
        const [feat, dest] = await Promise.all([get(ref), get(target)]);
        if (feat.node_type !== FEATURE) throw new Error(`${WHO}: move_feature requires a Feature as ref_id, not a ${feat.node_type}`);
        if (dest.node_type !== MILESTONE) throw new Error(`${WHO}: move_feature requires a Milestone as target, not a ${dest.node_type}`);
        const [initF, destInits] = await Promise.all([
          initOfFeature(ctx, ref),
          linked(ctx, target, HAS_MILESTONE, "reverse", { who: WHO }),
        ]);
        const destInitNodes = await getNodes(ctx, destInits.map((i) => i.ref_id), WHO);
        const initD = [...destInitNodes.values()].find((n) => live(n.properties) && n.node_type === INITIATIVE)?.ref_id ?? null;
        if (!initF || !initD || initF !== initD) {
          throw new Error(`${WHO}: "${label(feat.properties)}" and milestone "${label(dest.properties)}" must belong to the same initiative`);
        }
        const curParents = await linked(ctx, ref, HAS_FEATURE, "reverse", { who: WHO });
        const hasTarget = curParents.some((p) => p.ref_id === target);
        const others = curParents.filter((p) => p.ref_id !== target);
        if (hasTarget && others.length === 0) {
          return {
            op: "move_feature",
            ref_id: ref,
            target,
            already: true,
            text: `"${label(feat.properties)}" is already in milestone "${label(dest.properties)}".`,
          };
        }
        if (!hasTarget) {
          await call(ctx, "graph/create-triplet", { source_ref_id: target, edge_type: HAS_FEATURE, target_ref_id: ref }, WHO);
        }
        for (const p of others) {
          await call(ctx, "graph/delete-edge", { source_ref_id: p.ref_id, edge_type: HAS_FEATURE, target_ref_id: ref }, WHO);
        }
        return {
          op: "move_feature",
          ref_id: ref,
          target,
          already: false,
          text: `Moved "${label(feat.properties)}" to milestone "${label(dest.properties)}".`,
        };
      }
      case "choose": {
        const ref = need(cfg.ref_id, "ref_id");
        const before = await get(ref);
        // Switching choices in one click: if a different sibling option under the same question is already chosen, un-choose it first.
        const parents = await linked(ctx, ref, PARENT_OF, "reverse", { who: WHO });
        for (const p of parents) {
          const siblings = await linked(ctx, p.ref_id, PARENT_OF, "forward", { types: [OPTION], who: WHO });
          const otherIds = siblings.map((s) => s.ref_id).filter((id) => id !== ref);
          if (!otherIds.length) continue;
          const sibNodes = await getNodes(ctx, otherIds, WHO);
          for (const s of sibNodes.values()) {
            if (live(s.properties) && s.properties["state"] === "chosen") {
              await unchoose(ctx, s.ref_id, "switched choice", WHO);
              const callAloud = ["state_call_job", "state_call_lines"].filter((k) => s.properties[k] !== undefined && s.properties[k] !== null);
              if (callAloud.length) await call(ctx, "graph/edit-node", { ref_id: s.ref_id, properties_to_be_deleted: callAloud }, WHO);
            }
          }
        }
        const r = await choose(ctx, ref, cfg.reason?.trim() || "chosen", WHO);
        if (isTrue(before.properties["minimized"])) {
          const toDel = presentKeys(before.properties, ["minimized_by", "minimized_at"]);
          await editOptionExt(ctx, ref, { minimized: false }, toDel);
        }
        return { op: cfg.op, ref_id: r.ref_id, text: `Chose "${clip(String(r.text ?? ""), 80)}".` };
      }
      case "unchoose": {
        const ref = need(cfg.ref_id, "ref_id");
        const before = await get(ref);
        const r = await unchoose(ctx, ref, cfg.reason?.trim() || "changed my mind", WHO);
        // A choice said aloud on a recorded call: its lines go with it (the installed `_brainstorm` helper takes off only state_speaker/state_quote).
        const callAloud = ["state_call_job", "state_call_lines"].filter((k) => before.properties[k] !== undefined && before.properties[k] !== null);
        if (callAloud.length) await call(ctx, "graph/edit-node", { ref_id: ref, properties_to_be_deleted: callAloud }, WHO);
        return { op: cfg.op, ref_id: r.ref_id, text: `Took back "${clip(String(r.text ?? ""), 80)}".` };
      }
      case "minimize": {
        const ref = need(cfg.ref_id, "ref_id");
        const n = await get(ref);
        if (n.node_type !== OPTION) throw new Error(`${WHO}: minimize is for an Option, not a ${n.node_type}`);
        if (n.properties["state"] === "chosen") {
          throw new Error(`${WHO}: "${label(n.properties)}" is currently chosen — un-choose it before minimizing.`);
        }
        const who = by ?? "person";
        await editOptionExt(ctx, ref, { minimized: true, minimized_by: who, minimized_at: Date.now() }, []);
        return {
          op: "minimize",
          ref_id: ref,
          node_type: OPTION,
          minimized: true,
          minimized_by: who,
          text: `Minimized "${label(n.properties)}".`,
        };
      }
      case "revive": {
        const ref = need(cfg.ref_id, "ref_id");
        const n = await get(ref);
        if (n.node_type !== OPTION) throw new Error(`${WHO}: revive is for an Option, not a ${n.node_type}`);
        const toDel = presentKeys(n.properties, ["minimized_by", "minimized_at"]);
        if (isTrue(n.properties["minimized"]) || toDel.length) {
          await editOptionExt(ctx, ref, { minimized: false }, toDel);
        }
        return {
          op: "revive",
          ref_id: ref,
          node_type: OPTION,
          minimized: false,
          text: `Revived "${label(n.properties)}".`,
        };
      }
      case "remove": {
        const r = await removeCard(ctx, need(cfg.ref_id, "ref_id"), { reason: cfg.reason, who: WHO });
        const n = r.removed.length;
        return { op: cfg.op, ref_id: r.ref_id, node_type: r.node_type, removed: r.removed, initiative_ref: r.initiative_ref, text: `Removed ${r.node_type} "${r.name}"${n > 1 ? ` and ${n - 1} card(s) under it` : ""}. You can restore it.` };
      }
      case "restore": {
        const r = await restoreCard(ctx, need(cfg.ref_id, "ref_id"), WHO);
        const n = r.restored.length;
        return { op: cfg.op, ref_id: r.ref_id, node_type: r.node_type, restored: r.restored, initiative_ref: r.initiative_ref, text: `Restored ${r.node_type} "${r.name}"${n > 1 ? ` and ${n - 1} card(s) under it` : ""}.` };
      }
      case "add_question":
      case "add_option": {
        const isQ = cfg.op === "add_question";
        const text = need(cfg.text, "text");
        const r = await addByPerson(ctx, { kind: isQ ? "question" : "option", text, parent: cfg.parent?.trim() || undefined, about: cfg.about?.trim() || undefined }, WHO);
        const extra = cfg.value?.trim();
        if (isQ && extra) {
          await editQuestionExt(ctx, r.ref_id, { anchor_hint: extra }, []);
        } else if (!isQ && extra) {
          let makes: string[] = [];
          try {
            const parsed = JSON.parse(extra);
            if (Array.isArray(parsed)) makes = parsed.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, 12);
          } catch {
            makes = extra.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 12);
          }
          if (makes.length) {
            await call(ctx, "graph/edit-node", { ref_id: r.ref_id, node_data: { makes: JSON.stringify(makes) } }, WHO);
          }
        }
        return { op: cfg.op, ref_id: r.ref_id, root: r.root, written: [{ ref_id: r.ref_id, node_type: r.node_type, name: text }], text: `Added your ${isQ ? "question" : "option"} "${clip(text, 80)}".` };
      }
      case "set_outcome": {
        const ref = need(cfg.ref_id, "ref_id");
        const n = await get(ref);
        if (n.node_type !== QUESTION) throw new Error(`${WHO}: set_outcome is for a Question, not a ${n.node_type}`);
        const data: Record<string, unknown> = {};
        const toDelete: string[] = [];
        let nextOutcome: string | null = typeof n.properties["outcome"] === "string" ? n.properties["outcome"] : null;
        let nextNote: string = typeof n.properties["outcome_note"] === "string" ? n.properties["outcome_note"] : "";
        if (cfg.value !== undefined) {
          const v = cfg.value.trim().toLowerCase();
          if (!v) {
            nextOutcome = null;
            for (const k of ["outcome", "outcome_at", "outcome_by"]) {
              if (n.properties[k] !== undefined && n.properties[k] !== null) toDelete.push(k);
            }
          } else {
            if (!OUTCOME_VALUES.has(v)) throw new Error(`${WHO}: outcome must be worked_well, mixed, or revisit (got "${v}")`);
            nextOutcome = v;
            data["outcome"] = v;
            data["outcome_at"] = new Date().toISOString();
            data["outcome_by"] = by ?? "person";
          }
        }
        if (cfg.text !== undefined) {
          const note = cfg.text.trim();
          nextNote = note;
          if (!note) {
            if (n.properties["outcome_note"] !== undefined && n.properties["outcome_note"] !== null) toDelete.push("outcome_note");
          } else {
            data["outcome_note"] = note;
            if (!data["outcome_at"]) data["outcome_at"] = new Date().toISOString();
            if (!data["outcome_by"]) data["outcome_by"] = by ?? "person";
          }
        }
        if (Object.keys(data).length || toDelete.length) {
          await editQuestionExt(ctx, ref, data, toDelete);
        }
        return {
          op: "set_outcome",
          ref_id: ref,
          outcome: nextOutcome,
          outcome_note: nextNote,
          text: nextOutcome
            ? `Saved outcome (${nextOutcome.replace(/_/g, " ")}) on "${label(n.properties)}".`
            : `Updated outcome review on "${label(n.properties)}".`,
        };
      }
      case "merge_brainstorm": {
        const ref = need(cfg.ref_id, "ref_id");
        const target = need(cfg.target, "target");
        const rawSpec = need(cfg.value, "value");
        const q = await get(ref);
        if (q.node_type !== QUESTION) throw new Error(`${WHO}: merge_brainstorm requires a Question as ref_id, not a ${q.node_type}`);
        const initRef = await initOfQuestion(ctx, ref);
        if (!initRef) throw new Error(`${WHO}: brainstorm "${label(q.properties)}" does not lead to a live initiative`);
        let spec: { features?: Array<{ title?: string; step?: number; depsIdx?: number[]; optionId?: string }>; optionIds?: string[] };
        try {
          spec = JSON.parse(rawSpec);
        } catch {
          throw new Error(`${WHO}: merge_brainstorm value must be JSON { features: [...] }`);
        }
        const features = (Array.isArray(spec?.features) ? spec.features : [])
          .map((f) => ({
            title: String(f?.title ?? "").trim(),
            step: typeof f?.step === "number" && Number.isInteger(f.step) && f.step >= 1 ? f.step : undefined,
            depsIdx: Array.isArray(f?.depsIdx) ? f.depsIdx.filter((i) => Number.isInteger(i) && i >= 0) : [],
            optionId: typeof f?.optionId === "string" && f.optionId.trim() ? f.optionId.trim() : undefined,
          }))
          .filter((f) => f.title.length > 0)
          .slice(0, 20);
        if (!features.length) throw new Error(`${WHO}: merge_brainstorm needs at least one feature title`);
        const optIds = [...new Set((Array.isArray(spec?.optionIds) ? spec.optionIds : []).map((x) => String(x ?? "").trim()).filter(Boolean))];
        const validOptNodes = optIds.length ? await getNodes(ctx, optIds, WHO) : new Map();
        const validOptSet = new Set([...validOptNodes.values()].filter((o) => live(o.properties) && o.node_type === OPTION).map((o) => o.ref_id));

        const written: Array<{ ref_id: string; node_type: string; name: string }> = [];
        let msRef = target;
        let msName = "";
        let createdMs = false;
        if (target === "__new__") {
          const msTitle = (cfg.text?.trim() || label(q.properties, "New milestone")).slice(0, 120);
          const msLinks = await linked(ctx, initRef, HAS_MILESTONE, "forward", { who: WHO });
          const gotMs = await getNodes(ctx, msLinks.map((m) => m.ref_id), WHO);
          const liveMs = [...gotMs.values()].filter((m) => live(m.properties));
          const seq = Math.max(0, ...liveMs.map((m) => Number(m.properties["sequence"]) || 0)) + 1;
          const r = await call(
            ctx,
            "graph/create-triplet",
            {
              source_ref_id: initRef,
              edge_type: HAS_MILESTONE,
              target_type: MILESTONE,
              target_data: {
                name: msTitle,
                sequence: seq,
                status: "planned",
                description: `Created from brainstorm: ${label(q.properties)}`,
                ...stamp(),
              },
            },
            WHO,
          );
          msRef = r?.target_ref_id ?? r?.ref_id;
          if (!msRef) throw new Error(`${WHO}: creating destination milestone failed`);
          msName = msTitle;
          createdMs = true;
          written.push({ ref_id: msRef, node_type: MILESTONE, name: msTitle });
          await call(ctx, "graph/create-triplet", { source_ref_id: ref, edge_type: PRODUCED, target_ref_id: msRef, create_schema_if_missing: true }, WHO);
          for (const oid of validOptSet) {
            await call(ctx, "graph/create-triplet", { source_ref_id: oid, edge_type: PRODUCED, target_ref_id: msRef, create_schema_if_missing: true }, WHO);
          }
        } else {
          const dest = await get(target);
          if (dest.node_type !== MILESTONE) throw new Error(`${WHO}: merge_brainstorm target must be a Milestone or "__new__", not a ${dest.node_type}`);
          const destInits = await linked(ctx, target, HAS_MILESTONE, "reverse", { who: WHO });
          const destInitNodes = await getNodes(ctx, destInits.map((i) => i.ref_id), WHO);
          const destInit = [...destInitNodes.values()].find((n) => live(n.properties) && n.node_type === INITIATIVE)?.ref_id ?? null;
          if (destInit !== initRef) throw new Error(`${WHO}: destination milestone "${label(dest.properties)}" must belong to the same initiative`);
          msName = label(dest.properties);
        }

        // Compute existing max sequence in destination milestone so new steps append cleanly.
        const existingLinks = await linked(ctx, msRef, HAS_FEATURE, "forward", { who: WHO });
        const existingNodes = await getNodes(ctx, existingLinks.map((f) => f.ref_id), WHO);
        let stepOffset = 0;
        for (const f of existingNodes.values()) {
          if (!live(f.properties)) continue;
          const s = Number(f.properties["sequence"]);
          if (Number.isInteger(s) && s > stepOffset) stepOffset = s;
        }

        const createdIds: string[] = [];
        for (let idx = 0; idx < features.length; idx++) {
          const f = features[idx]!;
          const seq = f.step !== undefined ? stepOffset + f.step : features.length > 1 ? stepOffset + idx + 1 : undefined;
          const fData: Record<string, unknown> = {
            name: f.title,
            status: "planned",
            description: `Produced by brainstorm: ${label(q.properties)}`,
            ...(seq !== undefined ? { sequence: seq } : {}),
            ...stamp(),
          };
          const fr = await call(
            ctx,
            "graph/create-triplet",
            { source_ref_id: msRef, edge_type: HAS_FEATURE, target_type: FEATURE, target_data: fData },
            WHO,
          );
          const fRef = fr?.target_ref_id ?? fr?.ref_id;
          if (!fRef) throw new Error(`${WHO}: creating feature "${f.title}" failed`);
          createdIds.push(fRef);
          written.push({ ref_id: fRef, node_type: FEATURE, name: f.title });
          await call(ctx, "graph/create-triplet", { source_ref_id: ref, edge_type: PRODUCED, target_ref_id: fRef, create_schema_if_missing: true }, WHO);
          const optForFeat = f.optionId && validOptSet.has(f.optionId) ? f.optionId : null;
          if (optForFeat) {
            await call(ctx, "graph/create-triplet", { source_ref_id: optForFeat, edge_type: PRODUCED, target_ref_id: fRef, create_schema_if_missing: true }, WHO);
          } else {
            for (const oid of validOptSet) {
              await call(ctx, "graph/create-triplet", { source_ref_id: oid, edge_type: PRODUCED, target_ref_id: fRef, create_schema_if_missing: true }, WHO);
            }
          }
        }

        // Wire intra-batch DEPENDS_ON edges (prerequisite -> dependent means dependent -[:DEPENDS_ON]-> prerequisite).
        for (let idx = 0; idx < features.length; idx++) {
          const f = features[idx]!;
          const depRef = createdIds[idx]!;
          for (const preIdx of f.depsIdx) {
            if (preIdx < idx && createdIds[preIdx]) {
              await call(
                ctx,
                "graph/create-triplet",
                { source_ref_id: depRef, edge_type: DEPENDS_ON, target_ref_id: createdIds[preIdx]!, create_schema_if_missing: true },
                WHO,
              );
            }
          }
        }

        return {
          op: "merge_brainstorm",
          ref_id: ref,
          target: msRef,
          created_milestone: createdMs,
          feature_refs: createdIds,
          written,
          text: `Added ${createdIds.length} feature${createdIds.length === 1 ? "" : "s"} to ${createdMs ? `new milestone "${msName}"` : `"${msName}"`}.`,
        };
      }
      case "accept":
      case "drop":
      case "reset": {
        const n = await get(need(cfg.ref_id, "ref_id"));
        if (n.node_type !== REQUIREMENT) throw new Error(`${WHO}: ${cfg.op} is for a requirement, not a ${n.node_type}`);
        const status = cfg.op === "accept" ? "accepted" : cfg.op === "drop" ? "dropped" : "proposed";
        // A keep or drop sent from the Requirements card carried who and their line (the prd step): a change here replaces it.
        const fromCard = ["status_by", "status_at", "status_run", "status_quote"].filter((k) => n.properties[k] !== undefined && n.properties[k] !== null);
        await call(ctx, "graph/edit-node", { ref_id: n.ref_id, node_data: { status }, ...(fromCard.length ? { properties_to_be_deleted: fromCard } : {}) }, WHO);
        return { op: cfg.op, ref_id: n.ref_id, status, text: `Requirement "${label(n.properties)}" is ${status}.` };
      }
      case "edit": {
        const n = await get(need(cfg.ref_id, "ref_id"));
        const allowed = EDITABLE[n.node_type];
        if (!allowed) throw new Error(`${WHO}: a ${n.node_type} is not edited here`);
        const field = need(cfg.field, "field");
        if (!allowed.includes(field)) throw new Error(`${WHO}: ${field} is not editable on a ${n.node_type} (${allowed.join(", ")})`);
        if (field === "status") return setStatus(n.ref_id, need(cfg.value, "value"));
        const raw = clearable(n.node_type, field) ? String(cfg.value ?? "").trim() : need(cfg.value, "value");
        if ((field === "target_date" || field === "due_date") && raw && (!/^\d{4}-\d{2}-\d{2}/.test(raw) || Number.isNaN(Date.parse(raw)))) {
          throw new Error(`${WHO}: ${field} is a date (YYYY-MM-DD), not "${raw}". Nothing was written.`);
        }
        if (!raw) {
          if (n.properties[field] !== undefined) await call(ctx, "graph/edit-node", { ref_id: n.ref_id, properties_to_be_deleted: [field] }, WHO);
          return { op: cfg.op, ref_id: n.ref_id, text: `Cleared ${field}.` };
        }
        const data: Record<string, unknown> = { [field]: field === "sequence" ? Number(raw) : field === "builds_in" ? normBuildsIn(raw, WHO) : field === "repos" ? JSON.stringify(reposOf(raw, WHO)) : raw };
        if (field === "sequence") {
          const seq = Number(data["sequence"]);
          if (!Number.isFinite(seq) || (n.node_type === FEATURE && (!Number.isInteger(seq) || seq < 1))) {
            throw new Error(`${WHO}: ${n.node_type === FEATURE ? "feature sequence must be a positive integer" : "sequence is a number"}`);
          }
        }
        if (TEXT_NAMED.has(n.node_type) && field === "text") data["name"] = clip(raw);
        await call(ctx, "graph/edit-node", { ref_id: n.ref_id, node_data: data }, WHO);
        return { op: cfg.op, ref_id: n.ref_id, text: `Updated the ${n.node_type}'s ${field}.` };
      }
      case "add": {
        const kind = cfg.kind;
        if (!kind) throw new Error(`${WHO}: add needs a kind`);
        const text = need(cfg.text, "text");
        if (kind === "initiative") {
          const dup = await initiativeNamed(ctx, text, null, WHO);
          if (dup) throw new Error(`${WHO}: there is already an initiative named "${dup.name ?? text}" (${dup.ref_id}). Nothing was written. Open it, or pick another name.`);
          const r = await call(ctx, "graph/create-node", { node_type: INITIATIVE, node_data: { name: text, status: "planned", ...stamp() } }, WHO);
          return { op: cfg.op, ref_id: r.ref_id, written: [{ ref_id: r.ref_id, node_type: INITIATIVE, name: text }], text: `Created the initiative "${clip(text, 80)}".` };
        }
        const spec = ADD[kind]!;
        const par = await get(need(cfg.parent, "parent"));
        if (par.node_type !== spec.parent) throw new Error(`${WHO}: a ${kind} goes under a ${spec.parent}, not a ${par.node_type}`);
        let data: Record<string, unknown>;
        if (kind === "brief") data = { name: clip(text), text, ...stamp() };
        else if (kind === "story" || kind === "requirement") data = { name: clip(text), text, status: "proposed", ...stamp() };
        else if (kind === "feature") data = { name: text, status: "planned", ...stamp() };
        else if (kind === "architecture") data = { name: clip(text.split("\n")[0]!, 200), ...(text.includes("\n") ? { description: text } : {}), ...stamp() };
        else {
          const ms = await linked(ctx, par.ref_id, HAS_MILESTONE, "forward", { who: WHO });
          const got = await getNodes(ctx, ms.map((m) => m.ref_id), WHO);
          const liveMs = [...got.values()].filter((m) => live(m.properties));
          const afterId = cfg.target?.trim() || "";
          const afterNode = afterId ? liveMs.find((m) => m.ref_id === afterId) : undefined;
          let seq: number;
          if (afterNode) {
            const afterSeq = Number(afterNode.properties["sequence"]) || 0;
            seq = afterSeq + 1;
            const toShift = liveMs.filter((m) => m.ref_id !== afterId && (Number(m.properties["sequence"]) || 0) >= seq);
            await Promise.all(
              toShift.map((m) =>
                call(ctx, "graph/edit-node", { ref_id: m.ref_id, node_data: { sequence: (Number(m.properties["sequence"]) || 0) + 1 } }, WHO),
              ),
            );
          } else {
            seq = Math.max(0, ...liveMs.map((m) => Number(m.properties["sequence"]) || 0)) + 1;
          }
          data = { name: text, sequence: seq, status: "planned", ...stamp() };
        }
        const r = await call(ctx, "graph/create-triplet", { source_ref_id: par.ref_id, edge_type: spec.edge, target_type: spec.type, target_data: data }, WHO);
        const ref = r?.target_ref_id ?? r?.ref_id;
        if (!ref) throw new Error(`${WHO}: writing the ${kind} failed: ${JSON.stringify(r)}`);
        return { op: cfg.op, ref_id: ref, written: [{ ref_id: ref, node_type: spec.type, name: data["name"] }], text: `Added the ${kind} "${clip(text, 80)}".` };
      }
    }
  },
});
