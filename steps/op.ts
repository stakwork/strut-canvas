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
  normBuildsIn,
  reposOf,
} from "./_canvas.js";
import { addByPerson, choose, unchoose } from "./_brainstorm.js";
import { removeCard, restoreCard } from "./_remove.js";

const WHO = "stadeum/canvas/op";
const CLAIM = "Claim";

const EDITABLE: Record<string, string[]> = {
  [INITIATIVE]: ["name", "status", "description", "target_date", "priority", "owner"],
  [BRIEF]: ["text", "name"],
  [STORY]: ["text", "name"],
  [REQUIREMENT]: ["text", "name"],
  [MILESTONE]: ["name", "sequence", "status", "description", "due_date", "track", "track_parent", "kind"],
  [FEATURE]: ["name", "status", "description", "sequence", "action_required", "action_why", "action_label", "action_url", "action_details"],
  [ARCHITECTURE]: ["name", "description", "diagram", "builds_in", "repos"],
  [QUESTION]: ["text", "name"],
  [OPTION]: ["text", "name"],
  [CLAIM]: ["claim_text", "name"],
};
/** Fields a person may empty; the rest need a value. */
const CLEARABLE = new Set(["diagram", "description", "target_date", "due_date", "repos", "priority", "track", "track_parent", "kind", "action_required", "action_why", "action_label", "action_url", "action_details"]);
const ACTION_KEYS = ["action_required", "action_why", "action_label", "action_url", "action_details"] as const;
const PRIORITY_VALUES = new Set(["p0", "p1", "p2"]);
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

const presentKeys = (props: Record<string, unknown>, keys: readonly string[]) =>
  keys.filter((k) => props[k] !== undefined && props[k] !== null);

const DEPENDS_ON = "DEPENDS_ON";
const PARENT_OF = "PARENT_OF";
const ABOUT = "ABOUT";
const PRODUCED = "PRODUCED";
const OWNS = "OWNS";
const PERSON = "Person";
const OUTCOME_VALUES = new Set(["worked_well", "mixed", "revisit"]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function resolvePerson(ctx: any, rawSpec: string): Promise<{ ref_id: string; name: string; actor: string }> {
  const spec = rawSpec.trim();
  const byId = await getNode(ctx, spec, WHO);
  if (byId && byId.node_type === PERSON && live(byId.properties)) {
    return {
      ref_id: byId.ref_id,
      name: String(byId.properties["name"] ?? byId.name ?? "").trim() || byId.ref_id,
      actor: String(byId.properties["actor"] ?? "").trim(),
    };
  }
  const res = (await call(
    ctx,
    "graph/query",
    {
      cypher:
        "MATCH (p:Person) WHERE p.removed_at IS NULL " +
        "RETURN p.ref_id AS ref_id, p.name AS name, p.actor AS actor, p.alt_names AS alt_names",
      maxRows: 500,
    },
    WHO,
  )) as { rows?: Array<Record<string, unknown>> } | null;
  const rows = Array.isArray(res?.rows) ? res!.rows : [];
  const low = spec.toLowerCase();
  const matches = rows.filter((r) => {
    const actor = typeof r["actor"] === "string" ? r["actor"].trim().toLowerCase() : "";
    const name = typeof r["name"] === "string" ? r["name"].trim().toLowerCase() : "";
    const alts = Array.isArray(r["alt_names"])
      ? r["alt_names"].map((a) => String(a ?? "").trim().toLowerCase())
      : [];
    return actor === low || name === low || alts.includes(low);
  });
  if (matches.length === 1) {
    const m = matches[0]!;
    return {
      ref_id: String(m["ref_id"]),
      name: typeof m["name"] === "string" && m["name"].trim() ? m["name"].trim() : String(m["ref_id"]),
      actor: typeof m["actor"] === "string" ? m["actor"].trim() : "",
    };
  }
  if (matches.length > 1) {
    throw new Error(`${WHO}: "${spec}" matches multiple people (${matches.map((m) => `${m["name"]} (${m["ref_id"]})`).join(", ")}); pass a Person ref_id.`);
  }
  throw new Error(`${WHO}: no live Person matches "${spec}".`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ensureMilestoneTrackSchema(ctx: any) {
  await call(
    ctx,
    "graph/create-schema",
    {
      type: MILESTONE,
      attributes: {
        track: "?string",
        track_parent: "?string",
        kind: "?string",
      },
    },
    WHO,
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ensureFeatureActionSchema(ctx: any) {
  await call(
    ctx,
    "graph/create-schema",
    {
      type: FEATURE,
      attributes: {
        action_required: "?string",
        action_why: "?string",
        action_label: "?string",
        action_url: "?string",
        action_details: "?string",
      },
    },
    WHO,
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ensureClaimCanvasSchema(ctx: any) {
  await call(
    ctx,
    "graph/create-schema",
    {
      type: CLAIM,
      attributes: {
        canvas_board: "?string",
        canvas_x: "?float",
        canvas_y: "?float",
        removed_at: "?int",
        removed_by: "?string",
        removed_reason: "?string",
      },
    },
    WHO,
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function editClaimExt(ctx: any, ref: string, nodeData: Record<string, unknown>, toDelete: string[]) {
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
    await ensureClaimCanvasSchema(ctx);
    return await call(ctx, "graph/edit-node", payload, WHO);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function createClaimExt(ctx: any, nodeData: Record<string, unknown>) {
  try {
    return await call(ctx, "graph/create-node", { node_type: CLAIM, node_data: nodeData }, WHO);
  } catch (err) {
    const msg = String((err as { message?: unknown })?.message ?? err);
    if (!/attribute is not declared/i.test(msg)) throw err;
    await ensureClaimCanvasSchema(ctx);
    return await call(ctx, "graph/create-node", { node_type: CLAIM, node_data: nodeData }, WHO);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function claimReaches(ctx: any, start: string, goal: string): Promise<boolean> {
  if (start === goal) return true;
  const seen = new Set<string>([start]);
  const q: string[] = [start];
  while (q.length && seen.size < 250) {
    const cur = q.shift()!;
    const nexts = await linked(ctx, cur, PARENT_OF, "forward", { types: [CLAIM], who: WHO });
    for (const n of nexts) {
      if (n.ref_id === goal) return true;
      if (!seen.has(n.ref_id)) {
        seen.add(n.ref_id);
        q.push(n.ref_id);
      }
    }
  }
  return false;
}

function parseClaimPlacement(raw: string | undefined): { board?: string; x?: number; y?: number } {
  const s = String(raw ?? "").trim();
  if (!s) return {};
  try {
    const p = JSON.parse(s) as Record<string, unknown>;
    const out: { board?: string; x?: number; y?: number } = {};
    if (typeof p["board"] === "string" && p["board"].trim()) out.board = p["board"].trim();
    if (typeof p["x"] === "number" && Number.isFinite(p["x"])) out.x = Math.round(p["x"]);
    if (typeof p["y"] === "number" && Number.isFinite(p["y"])) out.y = Math.round(p["y"]);
    return out;
  } catch {
    return {};
  }
}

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
          dismissed: "?boolean",
          dismissed_by: "?string",
          dismissed_at: "?string",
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
    "add_dep { ref_id, target } | remove_dep { ref_id, target } (feature dependencies within the same initiative, rejecting self-edges and cycles) | " +
    "move_feature { ref_id, target } (move a feature to another milestone in the same initiative) | " +
    "edit { ref_id, field, value } | remove { ref_id, reason? } (the card and everything under it, kept so " +
    "it can be restored; refused once work has started on it) | restore { ref_id } | add { kind, parent?, text } (kind initiative, " +
    "brief, story, requirement, milestone, feature or architecture) | add_question { parent? | about, text, value? } | add_option { parent, text, value? } | " +
    "choose { ref_id, reason? } | unchoose { ref_id, reason? } | minimize { ref_id } | revive { ref_id } | dismiss { ref_id } | undismiss { ref_id } | set_outcome { ref_id, value?, text? } | " +
    "merge_brainstorm { ref_id, target, text?, value }. The Infinite Canvas app runs it through the `ops` workflow, as the viewer.",
  effect: "write",
  input: z.object({
    op: z.enum(["accept", "drop", "reset", "set_status", "set_owner", "confirm_status", "dismiss_status", "add_dep", "remove_dep", "move_feature", "rename_track", "edit", "remove", "restore", "add", "add_question", "add_option", "choose", "unchoose", "minimize", "revive", "dismiss", "undismiss", "set_outcome", "merge_brainstorm", "add_claim", "move_claim", "link_claim", "unlink_claim"]),
    ref_id: z.string().optional(),
    target: z.string().optional(),
    field: z.string().optional(),
    value: z.string().optional(),
    kind: z.enum(["initiative", "brief", "story", "requirement", "milestone", "feature", "architecture"]).optional(),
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
    const label = (p: Record<string, unknown>, name?: string) => clip(String(p["name"] ?? p["claim_text"] ?? p["text"] ?? name ?? ""), 80);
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
      if (n.node_type === FEATURE && (status === "done" || status === "dropped")) {
        for (const k of presentKeys(n.properties, ACTION_KEYS)) if (!toDelete.includes(k)) toDelete.push(k);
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

    const setOwner = async (ref: string, rawTarget: string | undefined) => {
      const n = await get(ref);
      if (n.node_type !== INITIATIVE) throw new Error(`${WHO}: set_owner is for an Initiative, not a ${n.node_type}`);
      const existing = await linked(ctx, ref, OWNS, "reverse", { types: [PERSON], who: WHO }).catch(() => []);
      const spec = String(rawTarget ?? "").trim();
      if (!spec) {
        if (!existing.length) {
          return { op: "set_owner", ref_id: ref, node_type: INITIATIVE, value: "", already: true, text: `Initiative "${label(n.properties)}" has no owner.` };
        }
        for (const p of existing) {
          await call(ctx, "graph/delete-edge", { source_ref_id: p.ref_id, edge_type: OWNS, target_ref_id: ref }, WHO);
        }
        return { op: "set_owner", ref_id: ref, node_type: INITIATIVE, value: "", already: false, text: `Cleared owner on Initiative "${label(n.properties)}".` };
      }
      const person = await resolvePerson(ctx, spec);
      const alreadyHas = existing.some((p) => p.ref_id === person.ref_id);
      const others = existing.filter((p) => p.ref_id !== person.ref_id);
      if (alreadyHas && others.length === 0) {
        return {
          op: "set_owner",
          ref_id: ref,
          target: person.ref_id,
          node_type: INITIATIVE,
          value: person.name,
          already: true,
          text: `${person.name} already owns Initiative "${label(n.properties)}".`,
        };
      }
      if (!alreadyHas) {
        await call(ctx, "graph/create-triplet", { source_ref_id: person.ref_id, edge_type: OWNS, target_ref_id: ref, create_schema_if_missing: true }, WHO);
      }
      for (const p of others) {
        await call(ctx, "graph/delete-edge", { source_ref_id: p.ref_id, edge_type: OWNS, target_ref_id: ref }, WHO);
      }
      return {
        op: "set_owner",
        ref_id: ref,
        target: person.ref_id,
        node_type: INITIATIVE,
        value: person.name,
        already: false,
        text: `Set owner of Initiative "${label(n.properties)}" to ${person.name}.`,
      };
    };

    switch (cfg.op) {
      case "set_status":
        return setStatus(need(cfg.ref_id, "ref_id"), need(cfg.value, "value"));
      case "set_owner":
        return setOwner(need(cfg.ref_id, "ref_id"), cfg.target ?? cfg.value);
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
      case "dismiss": {
        const ref = need(cfg.ref_id, "ref_id");
        const n = await get(ref);
        if (n.node_type !== QUESTION) throw new Error(`${WHO}: dismiss is for a Question, not a ${n.node_type}`);
        const who = by ?? "person";
        await editQuestionExt(ctx, ref, { dismissed: true, dismissed_by: who, dismissed_at: new Date().toISOString() }, []);
        return {
          op: "dismiss",
          ref_id: ref,
          node_type: QUESTION,
          dismissed: true,
          dismissed_by: who,
          text: `Dismissed "${label(n.properties)}".`,
        };
      }
      case "undismiss": {
        const ref = need(cfg.ref_id, "ref_id");
        const n = await get(ref);
        if (n.node_type !== QUESTION) throw new Error(`${WHO}: undismiss is for a Question, not a ${n.node_type}`);
        const toDel = presentKeys(n.properties, ["dismissed_by", "dismissed_at"]);
        if (isTrue(n.properties["dismissed"]) || toDel.length) {
          await editQuestionExt(ctx, ref, { dismissed: false }, toDel);
        }
        return {
          op: "undismiss",
          ref_id: ref,
          node_type: QUESTION,
          dismissed: false,
          text: `Restored "${label(n.properties)}".`,
        };
      }
      case "remove": {
        const ref = need(cfg.ref_id, "ref_id");
        const existing = await getNode(ctx, ref, WHO);
        if (existing?.node_type === CLAIM) {
          if (!live(existing.properties)) {
            return { op: cfg.op, ref_id: ref, node_type: CLAIM, removed: [], text: `Claim "${label(existing.properties)}" was already removed.` };
          }
          const who = by ?? "person";
          const reason = String(cfg.reason ?? "").trim();
          await editClaimExt(ctx, ref, { removed_at: Date.now(), removed_by: who, ...(reason ? { removed_reason: reason } : {}) }, []);
          return { op: cfg.op, ref_id: ref, node_type: CLAIM, removed: [ref], text: `Removed Claim "${label(existing.properties)}". You can restore it.` };
        }
        const r = await removeCard(ctx, ref, { reason: cfg.reason, who: WHO });
        const n = r.removed.length;
        return { op: cfg.op, ref_id: r.ref_id, node_type: r.node_type, removed: r.removed, initiative_ref: r.initiative_ref, text: `Removed ${r.node_type} "${r.name}"${n > 1 ? ` and ${n - 1} card(s) under it` : ""}. You can restore it.` };
      }
      case "restore": {
        const ref = need(cfg.ref_id, "ref_id");
        const existing = await getNode(ctx, ref, WHO);
        if (existing?.node_type === CLAIM) {
          const toDel = presentKeys(existing.properties, ["removed_at", "removed_by", "removed_reason"]);
          if (toDel.length) await editClaimExt(ctx, ref, {}, toDel);
          return { op: cfg.op, ref_id: ref, node_type: CLAIM, restored: [ref], text: `Restored Claim "${label(existing.properties)}".` };
        }
        const r = await restoreCard(ctx, ref, WHO);
        const n = r.restored.length;
        return { op: cfg.op, ref_id: r.ref_id, node_type: r.node_type, restored: r.restored, initiative_ref: r.initiative_ref, text: `Restored ${r.node_type} "${r.name}"${n > 1 ? ` and ${n - 1} card(s) under it` : ""}.` };
      }
      case "add_claim": {
        const claimText = need(cfg.text, "text");
        const placement = parseClaimPlacement(cfg.value);
        const claimId = `canvas-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const speaker = by ?? "person";
        const nodeData: Record<string, unknown> = {
          id: claimId,
          name: clip(claimText, 120),
          claim_text: claimText,
          speaker_name: speaker,
          ...(placement.board ? { canvas_board: placement.board } : {}),
          ...(placement.x !== undefined ? { canvas_x: placement.x } : {}),
          ...(placement.y !== undefined ? { canvas_y: placement.y } : {}),
        };
        const created = await createClaimExt(ctx, nodeData);
        const ref = created?.ref_id;
        if (!ref) throw new Error(`${WHO}: creating Claim failed: ${JSON.stringify(created)}`);

        const parentRef = cfg.parent?.trim();
        if (parentRef) {
          const parentNode = await get(parentRef);
          if (parentNode.node_type !== CLAIM) throw new Error(`${WHO}: add_claim parent must be a Claim, not a ${parentNode.node_type}`);
          await call(ctx, "graph/create-triplet", { source_ref_id: parentRef, edge_type: PARENT_OF, target_ref_id: ref, create_schema_if_missing: true }, WHO);
        }

        const aboutRef = cfg.about?.trim();
        if (aboutRef) {
          const aboutNode = await get(aboutRef);
          if (aboutNode.node_type === CLAIM) {
            await call(ctx, "graph/create-triplet", { source_ref_id: ref, edge_type: PARENT_OF, target_ref_id: aboutRef, create_schema_if_missing: true }, WHO);
          } else {
            await call(ctx, "graph/create-triplet", { source_ref_id: ref, edge_type: ABOUT, target_ref_id: aboutRef, create_schema_if_missing: true }, WHO);
          }
        }

        return {
          op: "add_claim",
          ref_id: ref,
          node_type: CLAIM,
          written: [{ ref_id: ref, node_type: CLAIM, name: nodeData["name"] }],
          text: `Added Claim "${clip(claimText, 80)}".`,
        };
      }
      case "move_claim": {
        const ref = need(cfg.ref_id, "ref_id");
        const n = await get(ref);
        if (n.node_type !== CLAIM) throw new Error(`${WHO}: move_claim requires a Claim, not a ${n.node_type}`);
        const placement = parseClaimPlacement(need(cfg.value, "value"));
        if (placement.x === undefined || placement.y === undefined) {
          throw new Error(`${WHO}: move_claim value must be JSON with numeric x and y`);
        }
        const patch: Record<string, unknown> = {
          canvas_x: placement.x,
          canvas_y: placement.y,
          ...(placement.board ? { canvas_board: placement.board } : {}),
        };
        await editClaimExt(ctx, ref, patch, []);
        return {
          op: "move_claim",
          ref_id: ref,
          node_type: CLAIM,
          value: JSON.stringify(placement),
          text: `Moved Claim "${label(n.properties)}".`,
        };
      }
      case "link_claim": {
        const ref = need(cfg.ref_id, "ref_id");
        const target = need(cfg.target, "target");
        if (ref === target) throw new Error(`${WHO}: a claim cannot link to itself`);
        const [a, b] = await Promise.all([get(ref), get(target)]);
        if (a.node_type !== CLAIM) throw new Error(`${WHO}: link_claim requires a Claim as ref_id, not a ${a.node_type}`);
        if (b.node_type === CLAIM) {
          const reverse = cfg.field?.trim().toLowerCase() === "reverse";
          const fromId = reverse ? target : ref;
          const toId = reverse ? ref : target;
          const fromNode = reverse ? b : a;
          const toNode = reverse ? a : b;
          const er = await call(ctx, "graph/graph-edges", { ref_ids: [fromId], among: [toId] }, WHO);
          const exists = ((er?.edges ?? []) as Array<{ source: string; target: string; edge_type: string }>).some(
            (e) => e.edge_type === PARENT_OF && e.source === fromId && e.target === toId,
          );
          if (exists) {
            return { op: "link_claim", ref_id: fromId, target: toId, kind: "chain", already: true, text: `Claim "${label(fromNode.properties)}" already leads to "${label(toNode.properties)}".` };
          }
          if (await claimReaches(ctx, toId, fromId)) {
            throw new Error(`${WHO}: chaining "${label(fromNode.properties)}" → "${label(toNode.properties)}" would create a circular reasoning loop. Nothing was changed.`);
          }
          await call(ctx, "graph/create-triplet", { source_ref_id: fromId, edge_type: PARENT_OF, target_ref_id: toId, create_schema_if_missing: true }, WHO);
          return { op: "link_claim", ref_id: fromId, target: toId, kind: "chain", already: false, text: `Chained "${label(fromNode.properties)}" → "${label(toNode.properties)}".` };
        }
        const er = await call(ctx, "graph/graph-edges", { ref_ids: [ref], among: [target] }, WHO);
        const exists = ((er?.edges ?? []) as Array<{ source: string; target: string; edge_type: string }>).some(
          (e) => e.edge_type === ABOUT && e.source === ref && e.target === target,
        );
        if (exists) {
          return { op: "link_claim", ref_id: ref, target, kind: "about", already: true, text: `Claim "${label(a.properties)}" is already linked to "${label(b.properties)}".` };
        }
        await call(ctx, "graph/create-triplet", { source_ref_id: ref, edge_type: ABOUT, target_ref_id: target, create_schema_if_missing: true }, WHO);
        return { op: "link_claim", ref_id: ref, target, kind: "about", already: false, text: `Linked Claim "${label(a.properties)}" to ${b.node_type} "${label(b.properties)}".` };
      }
      case "unlink_claim": {
        const ref = need(cfg.ref_id, "ref_id");
        const target = need(cfg.target, "target");
        const a = await get(ref);
        if (a.node_type !== CLAIM) throw new Error(`${WHO}: unlink_claim requires a Claim as ref_id, not a ${a.node_type}`);
        const b = await getNode(ctx, target, WHO);
        const targetLabel = b ? label(b.properties) : target;
        const er = await call(ctx, "graph/graph-edges", { ref_ids: [ref], among: [target] }, WHO);
        const edges = (er?.edges ?? []) as Array<{ source: string; target: string; edge_type: string }>;
        const isReverse = cfg.field?.trim().toLowerCase() === "reverse";
        const chainEdge = edges.find(
          (e) => e.edge_type === PARENT_OF && (isReverse ? e.source === target && e.target === ref : e.source === ref && e.target === target),
        ) ?? edges.find((e) => e.edge_type === PARENT_OF && ((e.source === ref && e.target === target) || (e.source === target && e.target === ref)));
        if (chainEdge) {
          await call(ctx, "graph/delete-edge", { source_ref_id: chainEdge.source, edge_type: PARENT_OF, target_ref_id: chainEdge.target }, WHO);
          return { op: "unlink_claim", ref_id: ref, target, kind: "chain", removed: true, text: `Unlinked chain between "${label(a.properties)}" and "${targetLabel}".` };
        }
        const aboutEdge = edges.find((e) => e.edge_type === ABOUT && e.source === ref && e.target === target);
        if (aboutEdge) {
          await call(ctx, "graph/delete-edge", { source_ref_id: ref, edge_type: ABOUT, target_ref_id: target }, WHO);
          return { op: "unlink_claim", ref_id: ref, target, kind: "about", removed: true, text: `Unlinked Claim "${label(a.properties)}" from "${targetLabel}".` };
        }
        return { op: "unlink_claim", ref_id: ref, target, removed: false, text: `Claim "${label(a.properties)}" was not linked to "${targetLabel}".` };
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
        if (n.node_type === INITIATIVE && field === "owner") return setOwner(n.ref_id, cfg.value ?? cfg.target);
        const raw = clearable(n.node_type, field) ? String(cfg.value ?? "").trim() : need(cfg.value, "value");
        if ((field === "target_date" || field === "due_date") && raw && (!/^\d{4}-\d{2}-\d{2}/.test(raw) || Number.isNaN(Date.parse(raw)))) {
          throw new Error(`${WHO}: ${field} is a date (YYYY-MM-DD), not "${raw}". Nothing was written.`);
        }
        if (field === "priority" && raw) {
          const pVal = raw.toLowerCase();
          if (!PRIORITY_VALUES.has(pVal)) {
            throw new Error(`${WHO}: priority must be p0, p1, or p2 (got "${raw}"). Nothing was written.`);
          }
        }
        if (!raw) {
          if (n.properties[field] !== undefined) await call(ctx, "graph/edit-node", { ref_id: n.ref_id, properties_to_be_deleted: [field] }, WHO);
          return { op: cfg.op, ref_id: n.ref_id, text: `Cleared ${field}.` };
        }
        const data: Record<string, unknown> = {
          [field]:
            field === "sequence"
              ? Number(raw)
              : field === "priority"
                ? raw.toLowerCase()
                : field === "builds_in"
                  ? normBuildsIn(raw, WHO)
                  : field === "repos"
                    ? JSON.stringify(reposOf(raw, WHO))
                    : raw,
        };
        if (field === "sequence") {
          const seq = Number(data["sequence"]);
          if (!Number.isFinite(seq) || (n.node_type === FEATURE && (!Number.isInteger(seq) || seq < 1))) {
            throw new Error(`${WHO}: ${n.node_type === FEATURE ? "feature sequence must be a positive integer" : "sequence is a number"}`);
          }
        }
        if (TEXT_NAMED.has(n.node_type) && field === "text") data["name"] = clip(raw);
        if (n.node_type === CLAIM && field === "claim_text") data["name"] = clip(raw, 120);
        try {
          await call(ctx, "graph/edit-node", { ref_id: n.ref_id, node_data: data }, WHO);
        } catch (err) {
          const msg = String((err as { message?: unknown })?.message ?? err);
          if (n.node_type === INITIATIVE && field === "priority" && /attribute is not declared/i.test(msg)) {
            await call(ctx, "graph/create-schema", { type: INITIATIVE, attributes: { priority: "?string" } }, WHO);
            await call(ctx, "graph/edit-node", { ref_id: n.ref_id, node_data: data }, WHO);
          } else if (n.node_type === MILESTONE && (field === "track" || field === "track_parent" || field === "kind") && /attribute is not declared/i.test(msg)) {
            await ensureMilestoneTrackSchema(ctx);
            await call(ctx, "graph/edit-node", { ref_id: n.ref_id, node_data: data }, WHO);
          } else if (n.node_type === FEATURE && (ACTION_KEYS as readonly string[]).includes(field) && /attribute is not declared/i.test(msg)) {
            await ensureFeatureActionSchema(ctx);
            await call(ctx, "graph/edit-node", { ref_id: n.ref_id, node_data: data }, WHO);
          } else {
            throw err;
          }
        }
        return { op: cfg.op, ref_id: n.ref_id, text: `Updated the ${n.node_type}'s ${field}.` };
      }
      case "rename_track": {
        const initRef = need(cfg.ref_id, "ref_id");
        const initNode = await get(initRef);
        if (initNode.node_type !== INITIATIVE) throw new Error(`${WHO}: rename_track requires an Initiative as ref_id, not a ${initNode.node_type}`);
        const oldTrack = String(cfg.field ?? "").trim();
        const newTrack = String(cfg.value ?? "").trim();
        const parentRef = String(cfg.target ?? "").trim();
        const msLinks = await linked(ctx, initRef, HAS_MILESTONE, "forward", { who: WHO });
        const msNodes = await getNodes(ctx, msLinks.map((m) => m.ref_id), WHO);
        const matches = [...msNodes.values()].filter((m) => {
          if (!live(m.properties) || m.node_type !== MILESTONE) return false;
          const mTrack = String(m.properties["track"] ?? "").trim();
          const mParent = String(m.properties["track_parent"] ?? "").trim();
          return mTrack === oldTrack && mParent === parentRef;
        });
        if (!matches.length) {
          return { op: "rename_track", ref_id: initRef, target: parentRef || undefined, value: newTrack, text: `No milestones matched track "${oldTrack}".` };
        }
        for (const m of matches) {
          const payload = newTrack
            ? { ref_id: m.ref_id, node_data: { track: newTrack } }
            : { ref_id: m.ref_id, properties_to_be_deleted: ["track"] };
          try {
            await call(ctx, "graph/edit-node", payload, WHO);
          } catch (err) {
            const msg = String((err as { message?: unknown })?.message ?? err);
            if (/attribute is not declared/i.test(msg)) {
              await ensureMilestoneTrackSchema(ctx);
              await call(ctx, "graph/edit-node", payload, WHO);
            } else {
              throw err;
            }
          }
        }
        return {
          op: "rename_track",
          ref_id: initRef,
          target: parentRef || undefined,
          value: newTrack,
          text: newTrack ? `Renamed track "${oldTrack || "(default)"}" to "${newTrack}" (${matches.length} milestone${matches.length === 1 ? "" : "s"}).` : `Cleared track name on ${matches.length} milestone${matches.length === 1 ? "" : "s"}.`,
        };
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
          let trackName = "";
          let trackParent = "";
          let milestoneKind = "";
          let milestoneDesc = "";
          if (cfg.value?.trim()) {
            const rawVal = cfg.value.trim();
            if (rawVal.startsWith("{")) {
              try {
                const parsed = JSON.parse(rawVal) as { track?: unknown; track_parent?: unknown; kind?: unknown; description?: unknown };
                trackName = String(parsed.track ?? "").trim();
                trackParent = String(parsed.track_parent ?? "").trim();
                milestoneKind = String(parsed.kind ?? "").trim().toLowerCase();
                milestoneDesc = String(parsed.description ?? "").trim();
              } catch {
                trackName = rawVal;
              }
            } else {
              trackName = rawVal;
            }
          }
          if (trackParent) {
            const parentMs = liveMs.find((m) => m.ref_id === trackParent);
            if (!parentMs) throw new Error(`${WHO}: track_parent "${trackParent}" is not a live milestone in this initiative`);
          }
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
          } else if (milestoneKind !== "completion" && !trackName && !trackParent) {
            // Keep any Completion milestone at the end of the main road when extending with a regular milestone.
            const completionMs = liveMs
              .filter((m) => String(m.properties["kind"] ?? "").trim().toLowerCase() === "completion")
              .sort((a, b) => (Number(a.properties["sequence"]) || 0) - (Number(b.properties["sequence"]) || 0));
            if (completionMs.length > 0) {
              const firstCompSeq = Number(completionMs[0]!.properties["sequence"]) || (liveMs.length);
              seq = Math.max(1, firstCompSeq);
              const toShift = liveMs.filter((m) => (Number(m.properties["sequence"]) || 0) >= seq);
              await Promise.all(
                toShift.map((m) =>
                  call(ctx, "graph/edit-node", { ref_id: m.ref_id, node_data: { sequence: (Number(m.properties["sequence"]) || 0) + 1 } }, WHO),
                ),
              );
            } else {
              seq = Math.max(0, ...liveMs.map((m) => Number(m.properties["sequence"]) || 0)) + 1;
            }
          } else {
            seq = Math.max(0, ...liveMs.map((m) => Number(m.properties["sequence"]) || 0)) + 1;
          }
          data = {
            name: text,
            sequence: seq,
            status: "planned",
            ...(trackName ? { track: trackName } : {}),
            ...(trackParent ? { track_parent: trackParent } : {}),
            ...(milestoneKind ? { kind: milestoneKind } : {}),
            ...(milestoneDesc ? { description: milestoneDesc } : {}),
            ...stamp(),
          };
        }
        let r: any;
        try {
          r = await call(ctx, "graph/create-triplet", { source_ref_id: par.ref_id, edge_type: spec.edge, target_type: spec.type, target_data: data }, WHO);
        } catch (err) {
          const msg = String((err as { message?: unknown })?.message ?? err);
          if (kind === "milestone" && /attribute is not declared/i.test(msg)) {
            await ensureMilestoneTrackSchema(ctx);
            r = await call(ctx, "graph/create-triplet", { source_ref_id: par.ref_id, edge_type: spec.edge, target_type: spec.type, target_data: data }, WHO);
          } else {
            throw err;
          }
        }
        const ref = r?.target_ref_id ?? r?.ref_id;
        if (!ref) throw new Error(`${WHO}: writing the ${kind} failed: ${JSON.stringify(r)}`);
        return { op: cfg.op, ref_id: ref, written: [{ ref_id: ref, node_type: spec.type, name: data["name"] }], text: `Added the ${kind} "${clip(text, 80)}".` };
      }
    }
  },
});
