import { z, defineStep } from "strut";
import { FEATURE, HAS_FEATURE, HAS_MILESTONE, INITIATIVE, MILESTONE, PLAN_TYPES, call, clip, getNode, getNodes, isTrue, jobsOf, linked, live } from "./_canvas.js";

const WHO = "stadeum/canvas/link-apply";

interface ChatLink {
  session: string;
  title?: string | null;
  linked_by?: "person" | "auto";
  linked_at?: string;
  why?: string | null;
}

interface PrInfo {
  url?: string;
  repo?: string | null;
  number?: number | null;
  state: string;
  failing: string[];
  title?: string;
}

interface WorkSignal {
  kind: "job" | "chat";
  id: string;
  title?: string;
  state: "running" | "done" | "failed";
  originating_session?: string;
  prs?: PrInfo[];
  why?: string;
}

const prSchema = z.object({
  url: z.string().optional(),
  repo: z.string().nullable().optional(),
  number: z.number().nullable().optional(),
  state: z.string().default("open"),
  failing: z.array(z.string()).default([]),
  title: z.string().optional(),
}).passthrough();

const verdict = z.object({
  kind: z.enum(["job", "chat"]).optional(),
  id: z.string().optional(),
  job: z.string().optional(),
  session: z.string().optional(),
  ref_id: z.string(),
  matched: z.boolean().optional(),
  built: z.boolean().optional(),
  why: z.string().default(""),
});

const candidate = z.object({
  ref_id: z.string(),
  node_type: z.string().optional(),
  name: z.string().optional(),
}).passthrough();

const groupSchema = z.object({
  kind: z.enum(["job", "chat"]).default("job"),
  id: z.string().optional(),
  job: z.string().optional(),
  session: z.string().optional(),
  title: z.string().optional(),
  state: z.enum(["running", "done", "failed"]).default("done"),
  originating_session: z.string().optional(),
  prs: z.array(prSchema).default([]),
  candidates: z.array(candidate).default([]),
}).passthrough();

const alreadyLinkedSchema = z.object({
  kind: z.enum(["job", "chat"]),
  id: z.string(),
  title: z.string().optional(),
  state: z.enum(["running", "done", "failed"]).default("done"),
  originating_session: z.string().optional(),
  prs: z.array(prSchema).default([]),
  card_ref: z.string(),
}).passthrough();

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

function unlinkedOf(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return out;
    for (const item of parsed) {
      const s = String(item ?? "").trim();
      if (s) out.add(s);
    }
  } catch { /* ignore */ }
  return out;
}

function inferStatusFromSignals(
  curStatus: string,
  curBlocked: boolean,
  signals: WorkSignal[],
): { status: "planned" | "active" | "done" | "blocked"; reason: string } | null {
  if (curStatus === "dropped" || !signals.length) return null;

  const jobSignals = signals.filter((s) => s.kind === "job");
  const chatSignals = signals.filter((s) => s.kind === "chat");

  // 1. Failing CI on an open/draft PR -> blocked
  for (const j of jobSignals) {
    const red = (j.prs ?? []).find((p) => p.failing && p.failing.length > 0);
    if (red) {
      if (curBlocked) return null;
      return {
        status: "blocked",
        reason: clip(`CI failing on ${red.title || red.repo || "pull request"}: ${red.failing.join(", ")}`, 200),
      };
    }
  }

  // 2. Failed job -> blocked
  const failedJob = jobSignals.find((j) => j.state === "failed");
  if (failedJob) {
    if (curBlocked) return null;
    return {
      status: "blocked",
      reason: clip(`Job "${failedJob.title || failedJob.id}" failed`, 200),
    };
  }

  // 3. All live PRs merged and nothing running -> done
  const allPrs = jobSignals.flatMap((j) => j.prs ?? []);
  const livePrs = allPrs.filter((p) => p.state !== "closed");
  const mergedPrs = livePrs.filter((p) => p.state === "merged");
  const runningJob = jobSignals.find((j) => j.state === "running");
  const runningChat = chatSignals.find((c) => c.state === "running");

  if (livePrs.length > 0 && mergedPrs.length === livePrs.length && !runningJob) {
    if (curStatus === "done") return null;
    return {
      status: "done",
      reason: `${mergedPrs.length} pull request${mergedPrs.length === 1 ? "" : "s"} merged`,
    };
  }

  // 4. Running job/chat or open PR or newly linked work on a planned card -> active
  if (runningJob) {
    if (curStatus === "active") return null;
    return {
      status: "active",
      reason: clip(`"${runningJob.title || runningJob.id}" is running`, 200),
    };
  }
  if (curStatus === "planned") {
    if (livePrs.length > 0) {
      return {
        status: "active",
        reason: clip(`Pull request open: ${livePrs[0]?.title || livePrs[0]?.repo || "in progress"}`, 200),
      };
    }
    const doneJob = jobSignals[0];
    if (doneJob) {
      return {
        status: "active",
        reason: clip(`Work started in job "${doneJob.title || doneJob.id}"`, 200),
      };
    }
    if (runningChat) {
      return {
        status: "active",
        reason: clip(`Chat "${runningChat.title || runningChat.id}" is active`, 200),
      };
    }
    const anyChat = chatSignals[0];
    if (anyChat) {
      return {
        status: "active",
        reason: clip(`Discussed in chat "${anyChat.title || anyChat.id}"`, 200),
      };
    }
  }

  return null;
}

async function writeSuggestionIfChanged(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: any,
  refId: string,
  nodeType: string,
  name: string,
  props: Record<string, unknown>,
  suggestion: { status: "planned" | "active" | "done" | "blocked"; reason: string } | null,
  nowIso: string,
  suggestionsOut: Array<{ ref_id: string; node_type: string; name: string; suggested_status: string; reason: string }>,
): Promise<boolean> {
  if (!suggestion) return false;
  const curStatus = String(props["status"] ?? "planned").toLowerCase();
  if (curStatus === "dropped") return false;
  if (suggestion.status === "blocked" && isTrue(props["blocked"])) return false;
  if (suggestion.status !== "blocked" && curStatus === suggestion.status) return false;
  if (props["suggested_status"] === suggestion.status && props["suggested_status_reason"] === suggestion.reason) return false;

  await call(ctx, "graph/edit-node", {
    ref_id: refId,
    node_data: {
      suggested_status: suggestion.status,
      suggested_status_reason: suggestion.reason,
      suggested_status_at: nowIso,
    },
  }, WHO);
  suggestionsOut.push({
    ref_id: refId,
    node_type: nodeType,
    name,
    suggested_status: suggestion.status,
    reason: suggestion.reason,
  });
  return true;
}

function rollupFromChildren(
  parentStatus: string,
  parentBlocked: boolean,
  childKindLabel: string,
  children: Array<{ name: string; status: string; blocked: boolean; suggested: string }>,
): { status: "planned" | "active" | "done" | "blocked"; reason: string } | null {
  if (parentStatus === "dropped") return null;
  const liveKids = children.filter((c) => c.status !== "dropped");
  if (!liveKids.length) return null;

  const blockedKid = liveKids.find((c) => c.blocked || c.suggested === "blocked");
  if (blockedKid && !parentBlocked) {
    return { status: "blocked", reason: clip(`${childKindLabel} "${blockedKid.name}" is blocked`, 200) };
  }

  const allDone = liveKids.every((c) => c.status === "done");
  if (allDone && parentStatus !== "done") {
    return {
      status: "done",
      reason: `All ${liveKids.length} ${childKindLabel.toLowerCase()}${liveKids.length === 1 ? "" : "s"} are done`,
    };
  }

  if (parentStatus === "planned") {
    const movingKid = liveKids.find((c) => c.status === "active" || c.status === "done" || c.suggested === "active" || c.suggested === "done");
    if (movingKid) {
      return { status: "active", reason: clip(`Work is underway on ${childKindLabel.toLowerCase()} "${movingKid.name}"`, 200) };
    }
  }

  return null;
}

export default defineStep({
  type: "stadeum/canvas/link-apply",
  description:
    "Link's last step, code only: records matched jobs and Jamie chats (plus originating chats of matched jobs) on Initiative, Milestone, and Feature cards " +
    "(with linked_by: 'auto' and why, always skipping unlinked_work), and writes suggested_status / suggested_status_reason / suggested_status_at " +
    "(including parent Milestone and Initiative rollups) whenever inferred status differs from current status — never overwriting status directly and never suggesting on dropped cards.",
  effect: "write",
  input: z.object({
    job: z.string().optional(),
    candidates: z.array(candidate).default([]),
    verdicts: z.array(verdict).default([]),
    groups: z.array(groupSchema).optional(),
    pairs: z.array(verdict).default([]),
    already_linked: z.array(alreadyLinkedSchema).default([]),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const nowIso = new Date().toISOString();
    const groups = cfg.groups
      ? cfg.groups
      : cfg.job
        ? [{ kind: "job" as const, id: cfg.job, job: cfg.job, state: "done" as const, prs: [], candidates: cfg.candidates }]
        : null;
    if (!groups) throw new Error(`${WHO}: give a job (with its candidates and verdicts), or a pass's groups and pairs`);
    const pairs = cfg.groups ? cfg.pairs : cfg.verdicts.map((v) => ({ ...v, kind: "job" as const, id: cfg.job }));

    const linkedJobs: Array<{ job: string; feature: string; card: string; node_type: string; name: string; why: string }> = [];
    const linkedChats: Array<{ session: string; card: string; node_type: string; name: string; why: string }> = [];
    const signalsByCard = new Map<string, WorkSignal[]>();
    const pushSignal = (ref: string, sig: WorkSignal) => {
      const list = signalsByCard.get(ref) ?? [];
      list.push(sig);
      signalsByCard.set(ref, list);
    };

    // 1. Apply newly judged matches
    for (const g of groups) {
      const kind = g.kind ?? (g.session && !g.job ? "chat" : "job");
      const id = String(g.id ?? (kind === "chat" ? g.session : g.job) ?? "").trim();
      if (!id) continue;
      const allowed = new Set(g.candidates.map((c) => c.ref_id));
      const matchedPairs = pairs.filter((p) => {
        const pId = String(p.id ?? (kind === "chat" ? p.session : p.job) ?? "").trim();
        const pKind = p.kind ?? (p.session && !p.job ? "chat" : "job");
        const isMatch = p.matched !== undefined ? p.matched : Boolean(p.built);
        return isMatch && pId === id && pKind === kind && allowed.has(p.ref_id);
      });

      for (const p of matchedPairs) {
        const n = await getNode(ctx, p.ref_id, WHO);
        if (!n || !live(n.properties) || !PLAN_TYPES.includes(n.node_type)) continue;
        const unlinked = unlinkedOf(n.properties["unlinked_work"]);
        if (unlinked.has(id)) continue;

        const name = String(n.properties["name"] ?? n.name ?? "").trim();
        const why = String(p.why ?? "").trim();
        const patch: Record<string, unknown> = {};

        if (kind === "job") {
          const jobs = jobsOf(n.properties["jobs"]);
          if (!jobs.includes(id)) {
            patch["jobs"] = JSON.stringify([...jobs, id]);
          }
          // Also auto-link originating Jamie chat if present and not unlinked
          const orig = g.originating_session ? String(g.originating_session).trim() : "";
          if (orig && !unlinked.has(orig)) {
            const chats = chatsOf(n.properties["chats"]);
            if (!chats.some((c) => c.session === orig)) {
              const entry: ChatLink = {
                session: orig,
                ...(g.title ? { title: g.title } : {}),
                linked_by: "auto",
                linked_at: nowIso,
                why: why || `Originating chat for job ${id}`,
              };
              patch["chats"] = JSON.stringify([...chats, entry]);
              linkedChats.push({ session: orig, card: p.ref_id, node_type: n.node_type, name, why: entry.why ?? "" });
            }
          }
          if (Object.keys(patch).length) {
            await call(ctx, "graph/edit-node", { ref_id: p.ref_id, node_data: patch }, WHO);
          }
          linkedJobs.push({ job: id, feature: p.ref_id, card: p.ref_id, node_type: n.node_type, name, why });
        } else {
          const chats = chatsOf(n.properties["chats"]);
          if (!chats.some((c) => c.session === id)) {
            const entry: ChatLink = {
              session: id,
              ...(g.title ? { title: g.title } : {}),
              linked_by: "auto",
              linked_at: nowIso,
              ...(why ? { why } : {}),
            };
            patch["chats"] = JSON.stringify([...chats, entry]);
            await call(ctx, "graph/edit-node", { ref_id: p.ref_id, node_data: patch }, WHO);
            linkedChats.push({ session: id, card: p.ref_id, node_type: n.node_type, name, why });
          }
        }

        pushSignal(p.ref_id, {
          kind,
          id,
          title: g.title,
          state: g.state ?? "done",
          originating_session: g.originating_session,
          prs: g.prs ?? [],
          why,
        });
      }
    }

    // 2. Process already-linked work in scope (refresh originating chat & suggested_status)
    for (const al of cfg.already_linked) {
      pushSignal(al.card_ref, {
        kind: al.kind,
        id: al.id,
        title: al.title,
        state: al.state ?? "done",
        originating_session: al.originating_session,
        prs: al.prs ?? [],
      });
      if (al.kind === "job" && al.originating_session) {
        const n = await getNode(ctx, al.card_ref, WHO);
        if (n && live(n.properties) && PLAN_TYPES.includes(n.node_type)) {
          const unlinked = unlinkedOf(n.properties["unlinked_work"]);
          const orig = String(al.originating_session).trim();
          if (orig && !unlinked.has(orig)) {
            const chats = chatsOf(n.properties["chats"]);
            if (!chats.some((c) => c.session === orig)) {
              const name = String(n.properties["name"] ?? n.name ?? "").trim();
              const entry: ChatLink = {
                session: orig,
                ...(al.title ? { title: al.title } : {}),
                linked_by: "auto",
                linked_at: nowIso,
                why: `Originating chat for job ${al.id}`,
              };
              await call(ctx, "graph/edit-node", { ref_id: al.card_ref, node_data: { chats: JSON.stringify([...chats, entry]) } }, WHO);
              linkedChats.push({ session: orig, card: al.card_ref, node_type: n.node_type, name, why: entry.why ?? "" });
            }
          }
        }
      }
    }

    // 3. Compute & write suggested_status on every touched card
    const suggestions: Array<{ ref_id: string; node_type: string; name: string; suggested_status: string; reason: string }> = [];
    const touchedFeatureRefs = new Set<string>();
    const touchedMilestoneRefs = new Set<string>();

    const cardRefs = [...signalsByCard.keys()];
    const cardNodes = cardRefs.length ? await getNodes(ctx, cardRefs, WHO) : new Map();
    for (const ref of cardRefs) {
      const n = cardNodes.get(ref);
      if (!n || !live(n.properties) || !PLAN_TYPES.includes(n.node_type)) continue;
      if (n.node_type === FEATURE) touchedFeatureRefs.add(ref);
      if (n.node_type === MILESTONE) touchedMilestoneRefs.add(ref);
      const curStatus = String(n.properties["status"] ?? "planned").toLowerCase();
      const curBlocked = isTrue(n.properties["blocked"]);
      const name = String(n.properties["name"] ?? n.name ?? "").trim();
      const suggestion = inferStatusFromSignals(curStatus, curBlocked, signalsByCard.get(ref) ?? []);
      await writeSuggestionIfChanged(ctx, ref, n.node_type, name, n.properties, suggestion, nowIso, suggestions);
    }

    // 4. Parent Milestone roll-up suggestions for touched Features
    const parentMilestoneRefs = new Set<string>(touchedMilestoneRefs);
    for (const fRef of touchedFeatureRefs) {
      const parents = await linked(ctx, fRef, HAS_FEATURE, "reverse", { who: WHO }).catch(() => []);
      for (const p of parents) if (p.ref_id) parentMilestoneRefs.add(p.ref_id);
    }

    const parentInitiativeRefs = new Set<string>();
    for (const mRef of parentMilestoneRefs) {
      const mNode = await getNode(ctx, mRef, WHO);
      if (!mNode || !live(mNode.properties) || mNode.node_type !== MILESTONE) continue;
      const mStatus = String(mNode.properties["status"] ?? "planned").toLowerCase();
      const mBlocked = isTrue(mNode.properties["blocked"]);
      const mName = String(mNode.properties["name"] ?? mNode.name ?? "").trim();
      const featEdges = await linked(ctx, mRef, HAS_FEATURE, "forward", { who: WHO }).catch(() => []);
      const featNodes = featEdges.length ? await getNodes(ctx, featEdges.map((e) => e.ref_id), WHO) : new Map();
      const kids = [...featNodes.values()]
        .filter((f) => live(f.properties))
        .map((f) => ({
          name: String(f.properties["name"] ?? f.name ?? "").trim(),
          status: String(f.properties["status"] ?? "planned").toLowerCase(),
          blocked: isTrue(f.properties["blocked"]),
          suggested: String(f.properties["suggested_status"] ?? "").toLowerCase(),
        }));
      const rollup = rollupFromChildren(mStatus, mBlocked, "Feature", kids);
      await writeSuggestionIfChanged(ctx, mRef, MILESTONE, mName, mNode.properties, rollup, nowIso, suggestions);

      const initParents = await linked(ctx, mRef, HAS_MILESTONE, "reverse", { who: WHO }).catch(() => []);
      for (const ip of initParents) if (ip.ref_id) parentInitiativeRefs.add(ip.ref_id);
    }

    // 5. Parent Initiative roll-up suggestions for affected Milestones
    for (const iRef of parentInitiativeRefs) {
      const iNode = await getNode(ctx, iRef, WHO);
      if (!iNode || !live(iNode.properties) || iNode.node_type !== INITIATIVE) continue;
      const iStatus = String(iNode.properties["status"] ?? "planned").toLowerCase();
      const iBlocked = isTrue(iNode.properties["blocked"]);
      const iName = String(iNode.properties["name"] ?? iNode.name ?? "").trim();
      const msEdges = await linked(ctx, iRef, HAS_MILESTONE, "forward", { who: WHO }).catch(() => []);
      const msNodes = msEdges.length ? await getNodes(ctx, msEdges.map((e) => e.ref_id), WHO) : new Map();
      const kids = [...msNodes.values()]
        .filter((m) => live(m.properties))
        .map((m) => ({
          name: String(m.properties["name"] ?? m.name ?? "").trim(),
          status: String(m.properties["status"] ?? "planned").toLowerCase(),
          blocked: isTrue(m.properties["blocked"]),
          suggested: String(m.properties["suggested_status"] ?? "").toLowerCase(),
        }));
      const rollup = rollupFromChildren(iStatus, iBlocked, "Milestone", kids);
      await writeSuggestionIfChanged(ctx, iRef, INITIATIVE, iName, iNode.properties, rollup, nowIso, suggestions);
    }

    const jobsCount = new Set(linkedJobs.map((l) => l.job)).size;
    const chatsCount = new Set(linkedChats.map((l) => l.session)).size;
    const summaryLines = [
      `link: ${jobsCount} job(s) linked to ${linkedJobs.length} card(s); ${chatsCount} chat(s) linked to ${linkedChats.length} card(s); ${suggestions.length} status suggestion(s).`,
      ...linkedJobs.map((l) => `- job ${l.job} -> [${l.node_type}] "${l.name}"`),
      ...linkedChats.map((l) => `- chat ${l.session} -> [${l.node_type}] "${l.name}"`),
      ...suggestions.map((s) => `- suggest [${s.node_type}] "${s.name}" -> ${s.suggested_status} (${s.reason})`),
    ];

    return {
      linked: linkedJobs,
      chats_linked: linkedChats,
      jobs: jobsCount,
      chats: chatsCount,
      suggestions,
      text: summaryLines.join("\n"),
    };
  },
});
