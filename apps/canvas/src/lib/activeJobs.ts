import { goalOf, type Plan } from "./plan.ts";

export interface WorkingEntry {
  job: string;
  title: string;
  kind?: "job" | "chat";
}

export interface ActiveJobInput {
  work?: {
    jobs_by_ref?: Record<string, Array<{ job: string; title: string; state: string }>>;
    links?: Record<string, Array<{ kind: string; state?: string; job?: string | null; title?: string | null; session?: string | null }>>;
  };
  live?: ReadonlyArray<{ job: string; title: string; about?: readonly string[] }>;
  brainstormJobs?: Record<string, readonly string[]>;
}

/** Collect every canvas card ref currently being worked on by a running job or chat. */
export function collectWorkingCards({ work, live, brainstormJobs }: ActiveJobInput): Map<string, WorkingEntry> {
  const out = new Map<string, WorkingEntry>();

  for (const [card, jobs] of Object.entries(work?.jobs_by_ref ?? {})) {
    const j = jobs.find((x) => x.state === "running");
    if (j) out.set(card, { job: j.job, title: j.title, kind: "job" });
  }

  for (const [card, ls] of Object.entries(work?.links ?? {})) {
    if (out.has(card)) continue;
    const ch = ls.find((l) => l.kind === "chat" && l.state === "running");
    if (ch) out.set(card, { job: ch.job ?? "", title: ch.title ?? ch.session ?? "Chat", kind: "chat" });
  }

  if (live?.length) {
    const busy = new Map(live.map((j) => [j.job, j.title]));
    // Live jobs linked directly to any canvas card via `about` (works on Home & Schematic views too).
    for (const j of live) {
      for (const ref of j.about ?? []) {
        if (ref && !out.has(ref)) {
          out.set(ref, { job: j.job, title: j.title, kind: "job" });
        }
      }
    }
    if (brainstormJobs) {
      for (const [card, jobs] of Object.entries(brainstormJobs)) {
        const j = jobs.find((id) => busy.has(id));
        if (j && !out.has(card)) out.set(card, { job: j, title: busy.get(j)!, kind: "job" });
      }
    }
  }

  return out;
}

/** Map any working card IDs (initiative, milestone, or feature) to their owning initiative IDs. */
export function activeGoalIdsFor(plan: Plan | undefined, workingCardIds: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  if (!plan || !workingCardIds.size) return out;
  for (const cid of workingCardIds) {
    const card = plan.cards[cid];
    if (!card) continue;
    if (card.role === "goal") {
      out.add(cid);
    } else {
      const g = goalOf(plan, cid);
      if (g) out.add(g);
    }
  }
  return out;
}
