import { z, defineStep } from "strut";

const WHO = "stadeum/canvas/commitments-apply";
const MIN_HOURS = 1;
const MAX_HOURS = 24 * 90;
const DEFAULT_HOURS = 24;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(ctx: any, type: string, cfg: Record<string, unknown>): Promise<any> {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`${WHO}: step ${type} not in registry`);
  const out = await def.run(def.input.parse(cfg), ctx);
  if (typeof out === "string") throw new Error(`${WHO}: ${type}: ${out}`);
  return out;
}

const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const firstName = (s: string): string => norm(s).split(" ")[0] ?? "";

interface Speaker { name: string; actor?: string }
/** The Person a name said on a call is, or undefined when there is no single clear one. Never makes a Person.
 *  A speaker with an `actor` (the line said who they are): their Person by actor, through strut's `people/person`
 *  when this server has it, else the one already in the graph. A name alone: the one Person with that name, or
 *  with that first name, leaving out service accounts (named by their actor, no name of their own). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function personFor(ctx: any, who: string, speakers: Speaker[]): Promise<string | undefined> {
  const key = norm(who);
  if (!key || key === "jamie") return undefined;
  const first = key.split(" ")[0]!;
  const same = speakers.filter((s) => norm(s.name) === key);
  const byFirst = speakers.filter((s) => firstName(s.name) === first);
  const actors = [...new Set((same.length ? same : byFirst).map((s) => s.actor?.trim() ?? "").filter(Boolean))];
  if (actors.length > 1) return undefined;
  if (actors.length === 1) {
    const actor = actors[0]!;
    // Only a person this server knows by name: a service account (or an actor nobody signed in as) has none, and is never linked.
    const named = await call(ctx, "people/names", { actors: [actor] }).catch(() => null);
    if (!String(named?.people?.[actor]?.name ?? "").trim()) return undefined;
    const person = ctx.registry?.["people/person"];
    if (person) {
      try {
        const out = await person.run(person.input.parse({ actor }), ctx);
        const ref = out?.ref_id ?? out?.node?.ref_id ?? out?.person?.ref_id;
        if (typeof ref === "string" && ref) return ref;
      } catch (e) {
        console.warn(`${WHO}: people/person ${actor}: ${String((e as Error)?.message ?? e)}`);
      }
    }
    const rows = (await call(ctx, "graph/query", { cypher: "MATCH (p:Person) WHERE p.actor = $actor RETURN p.ref_id AS ref LIMIT 2", params: { actor } }))?.rows ?? [];
    return rows.length === 1 ? String(rows[0].ref) : undefined;
  }
  const rows: Array<{ ref: unknown; name: unknown }> =
    (await call(ctx, "graph/query", { cypher: "MATCH (p:Person) WHERE p.name IS NOT NULL AND (p.actor IS NULL OR p.name <> p.actor) RETURN p.ref_id AS ref, p.name AS name", maxRows: 1000 }))?.rows ?? [];
  const exact = rows.filter((r) => norm(String(r.name)) === key);
  if (exact.length) return exact.length === 1 ? String(exact[0]!.ref) : undefined;
  if (key.includes(" ")) return undefined;
  const firsts = rows.filter((r) => firstName(String(r.name)) === key);
  return firsts.length === 1 ? String(firsts[0]!.ref) : undefined;
}

function clampHours(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_HOURS;
  return Math.round(Math.min(MAX_HOURS, Math.max(MIN_HOURS, n)) * 10) / 10;
}

function addHoursIso(baseIso: string, hours: number): string {
  const t = Date.parse(baseIso);
  const start = Number.isFinite(t) ? t : Date.now();
  return new Date(start + hours * 3_600_000).toISOString();
}

function isDuplicate(
  cand: { owner: string; name: string },
  existing: Array<{ owner: string; name: string }>,
): boolean {
  const co = firstName(cand.owner);
  const cn = norm(cand.name);
  if (!co || !cn) return true;
  for (const e of existing) {
    if (firstName(e.owner) !== co) continue;
    const en = norm(e.name);
    if (en === cn || (cn.length >= 12 && en.includes(cn)) || (en.length >= 12 && cn.includes(en))) {
      return true;
    }
  }
  return false;
}

const NewItem = z.object({
  name: z.string(),
  summary: z.string(),
  owner: z.string(),
  requester: z.string().optional().nullable(),
  source_quote: z.string().optional().nullable(),
  estimated_hours: z.number().optional().nullable(),
  call_job: z.string().optional().nullable(),
});

const CompletedItem = z.object({
  ref_id: z.string(),
  completed_evidence: z.string(),
  call_job: z.string().optional().nullable(),
});

const OpenRef = z.object({
  ref_id: z.string(),
  name: z.string(),
  owner: z.string(),
});

const CallMeta = z.object({
  job: z.string(),
  endedAt: z.string(),
});

export default defineStep({
  type: "stadeum/canvas/commitments-apply",
  effect: "write",
  description:
    "Apply extracted call commitments and completions to Stadeum's graph: computes remind_after in code from estimated_hours, " +
    "links each new one to its owner's (and requester's) Person -[OWNED_BY / REQUESTED_BY]-> when there is one clear one (by the speaker's actor through people/person, which finds or makes the Person of a person this server knows by name; by name alone only to an existing Person; never a service account), " +
    "deduplicates against open Commitment nodes, creates new Commitment nodes, and marks matched open commitments done. " +
    "With dry_run: true, computes everything without writing to the graph.",
  input: z.object({
    new_commitments: z.array(NewItem).default([]),
    completed_commitments: z.array(CompletedItem).default([]),
    open_commitments: z.array(OpenRef).default([]),
    calls: z.array(CallMeta).default([]),
    default_job: z.string(),
    default_call_at: z.string(),
    people: z
      .array(z.object({ name: z.string(), actor: z.string().optional().nullable() }).passthrough())
      .default([])
      .describe("Who spoke on the call (call-facts' facts.people): an owner or requester is linked to their Person through these"),
    dry_run: z.boolean().default(false),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const callTimeByJob = new Map<string, string>();
    for (const c of cfg.calls) callTimeByJob.set(c.job, c.endedAt);

    const openByRef = new Map<string, { ref_id: string; name: string; owner: string }>();
    const seenOpen: Array<{ owner: string; name: string }> = [];
    for (const o of cfg.open_commitments) {
      openByRef.set(o.ref_id, o);
      seenOpen.push({ owner: o.owner, name: o.name });
    }

    const speakers: Speaker[] = cfg.people.map((p) => ({ name: p.name, ...(p.actor ? { actor: p.actor } : {}) }));
    const persons = new Map<string, Promise<string | undefined>>();
    const personOf = (who: string) => {
      if (!persons.has(norm(who))) persons.set(norm(who), personFor(ctx, who, speakers).catch(() => undefined));
      return persons.get(norm(who))!;
    };
    const created: Array<Record<string, unknown>> = [];
    const skipped: Array<{ name: string; owner: string; reason: string }> = [];

    for (const item of cfg.new_commitments) {
      const name = item.name.trim();
      const summary = item.summary.trim() || name;
      const owner = item.owner.trim();
      const requester = typeof item.requester === "string" && item.requester.trim() ? item.requester.trim() : undefined;
      const sourceQuote = typeof item.source_quote === "string" && item.source_quote.trim() ? item.source_quote.trim() : undefined;
      if (!name || !owner || norm(owner) === "jamie") {
        skipped.push({ name: name || "(empty)", owner: owner || "(empty)", reason: "invalid_or_jamie" });
        continue;
      }
      if (isDuplicate({ owner, name }, seenOpen)) {
        skipped.push({ name, owner, reason: "duplicate_open" });
        continue;
      }

      const sourceRef = (typeof item.call_job === "string" && item.call_job.trim()) || cfg.default_job;
      const rawAt = callTimeByJob.get(sourceRef) ?? cfg.default_call_at;
      const createdAt = Number.isFinite(Date.parse(rawAt)) ? new Date(Date.parse(rawAt)).toISOString() : new Date().toISOString();
      const estimatedHours = clampHours(item.estimated_hours);
      const remindAfter = addHoursIso(createdAt, estimatedHours);

      const nodeData: Record<string, unknown> = {
        name,
        summary,
        owner,
        ...(requester ? { requester } : {}),
        status: "open",
        source_kind: "call",
        source_ref: sourceRef,
        ...(sourceQuote ? { source_quote: sourceQuote } : {}),
        created_at: createdAt,
        estimated_hours: estimatedHours,
        remind_after: remindAfter,
      };

      // The Person each name is, when there is one clear one: the name stays as text either way.
      const ownerPerson = await personOf(owner);
      const requesterPerson = requester ? await personOf(requester) : undefined;
      const people = { ...(ownerPerson ? { owner_person: ownerPerson } : {}), ...(requesterPerson ? { requester_person: requesterPerson } : {}) };
      if (cfg.dry_run) {
        created.push({ ref_id: `dry-run-${created.length + 1}`, ...nodeData, ...people });
      } else {
        const res = await call(ctx, "graph/create-node", {
          node_type: "Commitment",
          node_data: nodeData,
        });
        const refId = String(res?.ref_id ?? res?.node?.ref_id ?? "");
        for (const [edge, person] of [["OWNED_BY", ownerPerson], ["REQUESTED_BY", requesterPerson]] as const) {
          if (!refId || !person) continue;
          await call(ctx, "graph/create-triplet", { source_ref_id: refId, edge_type: edge, target_ref_id: person, create_schema_if_missing: true });
        }
        created.push({ ref_id: refId, ...nodeData, ...people });
      }
      seenOpen.push({ owner, name });
    }

    const completed: Array<Record<string, unknown>> = [];
    const seenCompleted = new Set<string>();
    for (const comp of cfg.completed_commitments) {
      const refId = comp.ref_id.trim();
      if (!refId || seenCompleted.has(refId) || !openByRef.has(refId)) continue;
      seenCompleted.add(refId);
      const sourceRef = (typeof comp.call_job === "string" && comp.call_job.trim()) || cfg.default_job;
      const rawAt = callTimeByJob.get(sourceRef) ?? cfg.default_call_at;
      const completedAt = Number.isFinite(Date.parse(rawAt)) ? new Date(Date.parse(rawAt)).toISOString() : new Date().toISOString();
      const rawEvidence = comp.completed_evidence.trim();
      const evidence = rawEvidence.includes(sourceRef) ? rawEvidence : `${rawEvidence} (${sourceRef})`;

      if (!cfg.dry_run) {
        await call(ctx, "graph/edit-node", {
          ref_id: refId,
          node_data: {
            status: "done",
            completed_at: completedAt,
            completed_evidence: evidence,
          },
        });
      }
      const openItem = openByRef.get(refId)!;
      completed.push({
        ref_id: refId,
        name: openItem.name,
        owner: openItem.owner,
        status: "done",
        completed_at: completedAt,
        completed_evidence: evidence,
      });
    }

    return {
      dry_run: cfg.dry_run,
      created_count: created.length,
      completed_count: completed.length,
      skipped_count: skipped.length,
      created,
      completed,
      skipped,
    };
  },
});
